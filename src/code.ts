import {
  FramePayload, TextBox, Segment, Weight, MsgToUI, MsgToCode,
  FrameInfo, RasterTextInfo, ExportSettings, FaceRequest, PendingGroup, faceId,
} from "./types";
// Only the byte-free catalog and charset: the font files live in the UI bundle.
import { AVAILABLE_FONTS } from "./fonts/available";
import { coverageProblem, isLatin, isVietnamese } from "./fonts/charset";

const PANEL_WIDTH = 300;
const SETTINGS_KEY = "export-settings-v1";

figma.showUI(__html__, { width: PANEL_WIDTH, height: 420, themeColors: true });

type ExportableNode = FrameNode | ComponentNode | InstanceNode;

function post(msg: MsgToUI) {
  figma.ui.postMessage(msg);
}

function selectedFrames(): ExportableNode[] {
  return figma.currentPage.selection.filter(
    (n) => n.type === "FRAME" || n.type === "COMPONENT" || n.type === "INSTANCE"
  ) as ExportableNode[];
}

// Can a text layer be drawn as real text? A layer with any unsupported run
// stays in the raster as a whole, where it looks exactly as designed.
//
// problem: why it can never be real text in this export
// - font: a width style (Condensed, Expanded…) no font file here matches
// - vietnamese: Vietnamese text in a family that has no Vietnamese subset
// - glyphs: characters outside every subset we use (CJK, arrows, emoji…)
// - styled: gradient or image fills, or visible effects
// needs: faces that aren't bundled; the layer becomes real text only if the UI
// downloads all of them. "remote" lists faces already downloaded, with whether
// their Vietnamese subset is available.
type TextProblem =
  | { kind: "font"; name: string }
  | { kind: "vietnamese"; name: string }
  | { kind: "glyphs" }
  | { kind: "styled" };

interface TextAnalysis {
  problem: TextProblem | null;
  needs: FaceRequest[];
}

type RemoteMap = Map<string, boolean>; // faceId -> has Vietnamese

// Width variants share the family name in Figma but have no matching file;
// drawing them with the normal width would not match the design.
const WIDTH_STYLE = /condensed|expanded|extended|compressed|narrow|wide|semicond/i;

function hasVietnameseText(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isVietnamese(cp) && !isLatin(cp)) return true;
  }
  return false;
}

function analyzeText(t: TextNode, frame: ExportableNode, remote: RemoteMap): TextAnalysis {
  const needs = new Map<string, FaceRequest>();
  for (const s of t.getStyledTextSegments(["fontName"])) {
    const { family, style } = s.fontName;
    if (WIDTH_STYLE.test(style)) return { problem: { kind: "font", name: `${family} ${style}` }, needs: [] };
    const weight = styleToWeight(style);
    const italic = /italic|oblique/i.test(style);
    const id = faceId(family, weight, italic);
    const info = AVAILABLE_FONTS[family];

    let hasVi: boolean | undefined;
    if (info && info.faces.indexOf(`${weight}-${italic ? "italic" : "normal"}`) >= 0) hasVi = info.vietnamese;
    else if (remote.has(id)) hasVi = remote.get(id);

    if (hasVi === undefined) {
      // Not available yet: only rule out what no download could fix.
      if (coverageProblem(s.characters, true) === "glyphs") return { problem: { kind: "glyphs" }, needs: [] };
      const prev = needs.get(id);
      const needsVietnamese = hasVietnameseText(s.characters) || (prev ? prev.needsVietnamese : false);
      needs.set(id, { family, style, weight, italic, needsVietnamese });
      continue;
    }
    const coverage = coverageProblem(s.characters, hasVi);
    if (coverage === "vietnamese") return { problem: { kind: "vietnamese", name: family }, needs: [] };
    if (coverage === "glyphs") return { problem: { kind: "glyphs" }, needs: [] };
  }
  if (!hasPlainStyle(t) || !hasSupportedLayout(t, frame)) return { problem: { kind: "styled" }, needs: [] };
  return { problem: null, needs: Array.from(needs.values()) };
}

// The real text layer can only draw one solid color per run. Gradient or image
// fills and visible effects (shadows, blurs) would be lost, so those layers stay
// in the raster, where they look exactly as designed.
function hasPlainStyle(t: TextNode): boolean {
  if (t.effects.some((e) => e.visible)) return false;
  // Outlines, truncation (an ellipsis after max lines) and blend modes are not
  // drawn by the real text layer either.
  if (t.strokes.some((p) => p.visible !== false)) return false;
  if (t.textTruncation === "ENDING") return false;
  if (!isPlainBlend(t.blendMode)) return false;
  const fillSets: ReadonlyArray<ReadonlyArray<Paint>> = t.fills !== figma.mixed
    ? [t.fills as ReadonlyArray<Paint>]
    : t.getStyledTextSegments(["fills"]).map((s) => s.fills);
  return fillSets.every((fills) => {
    const visible = fills.filter((f) => f.visible !== false);
    return visible.length === 1 && visible[0].type === "SOLID";
  });
}

function isPlainBlend(mode: BlendMode): boolean {
  return mode === "NORMAL" || mode === "PASS_THROUGH";
}

// Placement the real text layer can reproduce: no rotation or flip anywhere up
// the tree, no mixed line heights, no paragraph indents or list spacing, and no
// ancestor that masks, blends or clips the layer. Anything else stays in the
// raster, where it looks exactly as designed.
function hasSupportedLayout(t: TextNode, frame: ExportableNode): boolean {
  const m = t.absoluteTransform;
  if (!(m[0][0] > 0 && m[1][1] > 0 && Math.abs(m[0][1]) < 1e-3 && Math.abs(m[1][0]) < 1e-3)) return false;
  if (t.lineHeight === figma.mixed) return false;
  if (t.paragraphIndent !== 0 || t.listSpacing !== 0 || typeof t.paragraphSpacing !== "number") return false;
  const box = t.absoluteBoundingBox;
  let n: BaseNode | null = t;
  while (n) {
    const node = n as SceneNode;
    if (n !== t && n !== frame) {
      if ("isMask" in node && node.isMask) return false;
      if ("blendMode" in node && !isPlainBlend(node.blendMode)) return false;
    }
    if (n !== t && "clipsContent" in node && node.clipsContent) {
      // Text sticking out of a clipping parent is cut in the raster only.
      const c = node.absoluteBoundingBox;
      if (!box || !c) return false;
      const e = 0.5;
      if (box.x < c.x - e || box.y < c.y - e || box.x + box.width > c.x + c.width + e || box.y + box.height > c.y + c.height + e) return false;
    }
    if (n === frame) break;
    n = n.parent;
  }
  return true;
}

// Opacity of the layers between the text and the frame: they fade the raster
// text, so they must fade the real text too.
function ancestorOpacity(t: TextNode, frame: ExportableNode): number {
  let o = 1;
  let n: BaseNode | null = t.parent;
  while (n && n !== frame) {
    if ("opacity" in n) o *= (n as SceneNode & { opacity: number }).opacity;
    n = n.parent;
  }
  return o;
}

function canBeRealText(t: TextNode, frame: ExportableNode, remote: RemoteMap): boolean {
  const a = analyzeText(t, frame, remote);
  return a.problem === null && a.needs.length === 0;
}

function visibleTextNodes(frame: ExportableNode): TextNode[] {
  return (frame.findAllWithCriteria({ types: ["TEXT"] }) as TextNode[])
    .filter((t) => isEffectivelyVisible(t, frame));
}

// ---------------------------------------------------------------------------
// Text hidden during export. Opacity is restored in a finally block, but that
// never runs if the user closes the plugin mid-export, so it is also restored
// on close and, as a last resort, from a record kept on the document that the
// next launch reads.
// ---------------------------------------------------------------------------
const RECOVERY_KEY = "hidden-text-v1";
// setPluginData allows 100 kB per entry; a frame with thousands of text layers
// can exceed that, so the record is split across numbered entries.
const RECOVERY_CHUNK = 90000;
const hidden = new Map<TextNode, number>();
let recoveryChunks = 0;

function writeRecovery(json: string) {
  const count = json ? Math.ceil(json.length / RECOVERY_CHUNK) : 0;
  for (let i = 0; i < Math.max(count, recoveryChunks); i++) {
    const part = i < count ? json.slice(i * RECOVERY_CHUNK, (i + 1) * RECOVERY_CHUNK) : "";
    figma.root.setPluginData(`${RECOVERY_KEY}:${i}`, part);
  }
  figma.root.setPluginData(RECOVERY_KEY, count ? String(count) : "");
  recoveryChunks = count;
}

function readRecovery(): string {
  const head = figma.root.getPluginData(RECOVERY_KEY);
  if (!head) return "";
  const count = Number(head);
  if (!(count > 0)) return head; // v1.0 stored the JSON directly
  recoveryChunks = count;
  let json = "";
  for (let i = 0; i < count; i++) json += figma.root.getPluginData(`${RECOVERY_KEY}:${i}`);
  return json;
}

function saveRecovery() {
  const record: Record<string, number> = {};
  hidden.forEach((opacity, t) => { record[t.id] = opacity; });
  try { writeRecovery(hidden.size ? JSON.stringify(record) : ""); } catch (_) {}
}

function restoreHidden(nodes: TextNode[] = Array.from(hidden.keys())) {
  for (const t of nodes) {
    const o = hidden.get(t);
    if (o === undefined) continue;
    try { if (!t.removed) t.opacity = o; } catch (_) {}
    hidden.delete(t);
  }
  saveRecovery();
}

async function recoverFromInterruptedExport() {
  let raw = "";
  try { raw = readRecovery(); } catch (_) { return; }
  if (!raw) return;
  try {
    const record = JSON.parse(raw) as Record<string, number>;
    for (const id of Object.keys(record)) {
      const node = await figma.getNodeByIdAsync(id);
      if (node && node.type === "TEXT" && node.opacity === 0) node.opacity = record[id];
    }
  } catch (_) {
    // A broken record must never block the plugin.
  }
  try { writeRecovery(""); } catch (_) {}
}

figma.on("close", () => restoreHidden());

// ---------------------------------------------------------------------------
// Downloaded fonts are cached in clientStorage (the UI iframe has no storage of
// its own that survives restarts). Figma allows about 5 MB per plugin, so the
// cache keeps under FONT_CACHE_BUDGET and drops the oldest fonts first.
// ---------------------------------------------------------------------------
const FONT_INDEX_KEY = "font-cache-index-v1";
const FONT_CACHE_BUDGET = 4 * 1024 * 1024;
type FontIndex = { key: string; size: number }[];

async function readFontIndex(): Promise<FontIndex> {
  const index = await figma.clientStorage.getAsync(FONT_INDEX_KEY);
  return Array.isArray(index) ? (index as FontIndex) : [];
}

async function fontCacheGet(key: string): Promise<Uint8Array | null> {
  const index = await readFontIndex();
  if (!index.some((e) => e.key === key)) return null;
  const data = await figma.clientStorage.getAsync("font:" + key);
  return data instanceof Uint8Array ? data : null;
}

let fontCacheQueue: Promise<void> = Promise.resolve();

async function fontCachePut(key: string, data: Uint8Array) {
  if (data.length > FONT_CACHE_BUDGET) return;
  let index = (await readFontIndex()).filter((e) => e.key !== key);
  let total = index.reduce((n, e) => n + e.size, 0) + data.length;
  while (total > FONT_CACHE_BUDGET && index.length) {
    const old = index.shift()!;
    total -= old.size;
    await figma.clientStorage.deleteAsync("font:" + old.key);
  }
  await figma.clientStorage.setAsync("font:" + key, data);
  index.push({ key, size: data.length });
  await figma.clientStorage.setAsync(FONT_INDEX_KEY, index);
}

function sendSelection() {
  const frames = selectedFrames();
  const info: FrameInfo[] = frames.map((f) => ({
    id: f.id,
    name: f.name,
    width: Math.round(f.width),
    height: Math.round(f.height),
    x: f.absoluteTransform[0][2],
    y: f.absoluteTransform[1][2],
  }));
  const fonts = new Set<string>();
  const noVietnamese = new Set<string>();
  const rasterText: RasterTextInfo = { layers: 0, fonts: [], noVietnamese: [], styled: 0, glyphs: 0 };
  // Layers that only need downloads, grouped by the exact set of faces.
  const faces = new Map<string, FaceRequest>();
  const groups = new Map<string, PendingGroup>();
  for (const f of frames) {
    for (const t of visibleTextNodes(f)) {
      const { problem, needs } = analyzeText(t, f, new Map());
      if (problem) {
        rasterText.layers++;
        if (problem.kind === "font") fonts.add(problem.name);
        else if (problem.kind === "vietnamese") noVietnamese.add(problem.name);
        else if (problem.kind === "styled") rasterText.styled++;
        else rasterText.glyphs++;
        continue;
      }
      if (!needs.length) continue;
      const ids = needs.map((n) => faceId(n.family, n.weight, n.italic)).sort();
      const viIds = needs.filter((n) => n.needsVietnamese).map((n) => faceId(n.family, n.weight, n.italic)).sort();
      for (const n of needs) {
        const id = faceId(n.family, n.weight, n.italic);
        const prev = faces.get(id);
        faces.set(id, prev ? { ...prev, needsVietnamese: prev.needsVietnamese || n.needsVietnamese } : n);
      }
      const key = ids.join("|") + "#" + viIds.join("|");
      const g = groups.get(key);
      if (g) g.layers++;
      else groups.set(key, { layers: 1, faces: ids, vietnamese: viIds });
    }
  }
  rasterText.fonts = Array.from(fonts).sort();
  rasterText.noVietnamese = Array.from(noVietnamese).sort();
  post({
    type: "selection",
    frames: info,
    rasterText,
    faces: Array.from(faces.values()),
    pending: Array.from(groups.values()),
  });
}

// The font scan walks every text layer in the selection, so wait for the
// selection to settle instead of scanning on every intermediate change.
let selectionTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSelection() {
  if (selectionTimer !== undefined) clearTimeout(selectionTimer);
  selectionTimer = setTimeout(() => { selectionTimer = undefined; sendSelection(); }, 120);
}

// Undo any interrupted export first, then send settings before the page list
// so the panel renders saved choices straight away.
recoverFromInterruptedExport()
  .then(() => figma.clientStorage.getAsync(SETTINGS_KEY))
  .then((settings) => post({ type: "settings", settings: (settings as ExportSettings) || null }))
  .catch(() => post({ type: "settings", settings: null }))
  .then(sendSelection);

figma.on("selectionchange", scheduleSelection);

figma.ui.onmessage = async (msg: MsgToCode) => {
  if (msg.type === "resize") {
    figma.ui.resize(PANEL_WIDTH, Math.max(160, Math.min(640, Math.ceil(msg.height))));
    return;
  }
  if (msg.type === "save-settings") {
    figma.clientStorage.setAsync(SETTINGS_KEY, msg.settings).catch(() => {});
    return;
  }
  if (msg.type === "font-cache-get") {
    let data: Uint8Array | null = null;
    try { data = await fontCacheGet(msg.key); } catch (_) {}
    post({ type: "font-cache", requestId: msg.requestId, data });
    return;
  }
  if (msg.type === "font-cache-put") {
    // Puts edit a shared index, so they run one at a time. A full or failing
    // cache only means the font downloads again next time.
    const { key, data } = msg;
    fontCacheQueue = fontCacheQueue.then(() => fontCachePut(key, data)).catch(() => {});
    return;
  }
  if (msg.type !== "run") return;

  const pngScale = msg.scale || 2;
  const remote: RemoteMap = new Map((msg.remote || []).map((r) => [r.id, r.vietnamese] as [string, boolean]));
  try {
    // Export in the order the panel shows; drop frames deselected since.
    const byId = new Map(selectedFrames().map((f) => [f.id, f] as [string, ExportableNode]));
    const frames = msg.ids
      .map((id) => byId.get(id))
      .filter((f): f is ExportableNode => !!f);

    if (frames.length === 0) {
      post({ type: "error", message: "Nothing to export. Select at least one frame on the canvas." });
      return;
    }

    const payloads: FramePayload[] = [];
    for (let i = 0; i < frames.length; i++) {
      post({ type: "progress", done: i, total: frames.length });
      payloads.push(await buildFramePayload(frames[i], pngScale, remote));
    }
    post({ type: "export", frames: payloads });
  } catch (e) {
    post({ type: "error", message: String(e) });
  }
};

// True only if the node and every ancestor up to (and including) the frame are
// visible. Figma's raster export already omits hidden layers, so the text layer
// must match — otherwise hidden text would become selectable in the PDF.
function isEffectivelyVisible(node: SceneNode, frame: ExportableNode): boolean {
  let n: BaseNode | null = node;
  while (n && n !== frame.parent) {
    if ("visible" in n && !(n as SceneNode).visible) return false;
    n = n.parent;
  }
  return true;
}

async function buildFramePayload(frame: ExportableNode, pngScale: number, remote: RemoteMap): Promise<FramePayload> {
  // Read dimensions BEFORE touching anything — auto-layout frames recompute
  // when children change, so we capture the true design dimensions up front.
  const frameWidth = frame.width;
  const frameHeight = frame.height;

  // Text that can't be real text stays visible in the raster and gets no text layer.
  const textNodes = visibleTextNodes(frame).filter((t) => canBeRealText(t, frame, remote));

  // 1) Collect text geometry BEFORE making any changes.
  const boxes = textNodes.map((t) => extractTextBox(frame, t));

  // 2) Hide text for the raster export, then restore.
  // opacity=0 rather than visible=false: hiding removes a node from auto-layout,
  // so "hug" frames shrink and siblings shift, and the raster would be wrong.
  // opacity=0 keeps the layout exactly as designed.
  const hiddenHere: TextNode[] = [];
  try {
    for (const t of textNodes) {
      const before = t.opacity;
      try {
        t.opacity = 0;
        hidden.set(t, before);
        hiddenHere.push(t);
      } catch (_) {
        // Can't edit this layer (e.g. read-only); it stays in the raster.
      }
    }
    saveRecovery();
    const png = await frame.exportAsync({
      format: "PNG",
      constraint: { type: "SCALE", value: pngScale },
    });
    // Only layers that were really hidden get a text layer; the rest are
    // already in the raster and would be drawn twice.
    const hiddenSet = new Set(hiddenHere);
    const texts: TextBox[] = boxes.filter((_, i) => hiddenSet.has(textNodes[i]));
    return {
      id: frame.id,
      name: frame.name,
      width: frameWidth,
      height: frameHeight,
      pngScale: pngScale,
      png,
      texts,
    };
  } finally {
    restoreHidden(hiddenHere);
  }
}

function extractTextBox(frame: ExportableNode, t: TextNode): TextBox {
  // position relative to frame using absolute transforms
  const fa = frame.absoluteTransform;
  const ta = t.absoluteTransform;
  const x = ta[0][2] - fa[0][2];
  const y = ta[1][2] - fa[1][2];

  // Figma does NOT include list markers in TextNode.characters — they are rendered
  // automatically from per-paragraph listOptions metadata.  Build a map of
  // paragraph-start character indices → the marker text to prepend.
  const bulletMap = buildBulletMap(t);

  const fullText = t.characters;
  const styled = t.getStyledTextSegments([
    "fontName", "fontSize", "fills", "letterSpacing",
    "hyperlink", "textDecoration", "textCase",
  ]);
  // Node-level opacity multiplies every fill's opacity.
  const nodeOpacity = (t.opacity ?? 1) * ancestorOpacity(t, frame);
  const segments: Segment[] = [];

  for (const s of styled) {
    const fontName = s.fontName as FontName;
    const family = fontName.family;
    const weight = styleToWeight(fontName.style);
    const italic = /italic|oblique/i.test(fontName.style);
    const fill = (s.fills as Paint[]).find((f) => f.type === "SOLID") as SolidPaint | undefined;
    const color = fill ? fill.color : { r: 0, g: 0, b: 0 };
    // SolidPaint.opacity is the fill layer opacity; multiply with node opacity.
    const fillOpacity = fill ? (fill.opacity ?? 1) : 1;
    const opacity = fillOpacity * nodeOpacity;
    const ls = s.letterSpacing as LetterSpacing;
    const hl = s.hyperlink as { type: "URL" | "NODE"; value: string } | null;
    const tc = s.textCase as string ?? "ORIGINAL";

    const baseProps = {
      fontSize: s.fontSize as number,
      family, weight, italic, color, opacity,
      letterSpacing: { value: ls.value, unit: ls.unit === "PERCENT" ? "PERCENT" : "PIXELS" } as const,
      start: s.start,
      end: s.end,
    };

    // Bullet insertions that fall within this segment's character range.
    const bulletPositions = [...bulletMap.entries()]
      .filter(([pos]) => pos >= s.start && pos < s.end)
      .sort((a, b) => a[0] - b[0]);

    let cursor = s.start;
    const rawText = s.characters;

    for (const [pos, bullet] of bulletPositions) {
      if (pos > cursor) {
        segments.push({
          ...baseProps,
          text: applyTextCase(rawText.slice(cursor - s.start, pos - s.start), tc, fullText, cursor),
          hyperlink: hl?.type === "URL" ? hl.value : null,
          textDecoration: (s.textDecoration as "NONE" | "UNDERLINE" | "STRIKETHROUGH") ?? "NONE",
        });
      }
      // Marker segment inherits font/size/color from its paragraph's first run.
      segments.push({
        ...baseProps,
        text: bullet,
        hyperlink: null,
        textDecoration: "NONE" as const,
      });
      cursor = pos;
    }

    const remaining = rawText.slice(cursor - s.start);
    if (remaining) {
      segments.push({
        ...baseProps,
        text: applyTextCase(remaining, tc, fullText, cursor),
        hyperlink: hl?.type === "URL" ? hl.value : null,
        textDecoration: (s.textDecoration as "NONE" | "UNDERLINE" | "STRIKETHROUGH") ?? "NONE",
      });
    }
  }

  const lh = t.lineHeight as LineHeight;
  return {
    x, y,
    width: t.width,
    height: t.height,
    // WIDTH_AND_HEIGHT = auto-expanding single-line box — must never word-wrap in PDF.
    noWrap: t.textAutoResize === "WIDTH_AND_HEIGHT",
    characters: t.characters,
    segments,
    paragraphSpacing: typeof t.paragraphSpacing === "number" ? t.paragraphSpacing : 0,
    lineHeight:
      lh.unit === "AUTO"
        ? { unit: "AUTO", value: 0 }
        : { unit: lh.unit, value: lh.value },
    alignH: t.textAlignHorizontal,
    alignV: t.textAlignVertical,
  };
}

// Returns a map of paragraph-start character index → bullet/number marker text.
// Figma renders these markers outside the raw characters string, so we must
// reconstruct them to make the PDF text layer match the raster.
function buildBulletMap(t: TextNode): Map<number, string> {
  const chars = t.characters;
  if (!chars) return new Map();

  const listSegs = t.getStyledTextSegments(["listOptions"]);

  const getListTypeAt = (idx: number): "ORDERED" | "UNORDERED" | "NONE" => {
    for (const s of listSegs) {
      if (idx >= s.start && idx < s.end) return s.listOptions.type as "ORDERED" | "UNORDERED" | "NONE";
    }
    return "NONE";
  };

  const map = new Map<number, string>();
  let orderedCounter = 1;
  let prevWasOrdered = false;

  const processParagraphStart = (idx: number) => {
    if (idx >= chars.length) return;
    const type = getListTypeAt(idx);
    if (type === "UNORDERED") {
      map.set(idx, "• ");
      prevWasOrdered = false;
    } else if (type === "ORDERED") {
      if (!prevWasOrdered) orderedCounter = 1;
      map.set(idx, `${orderedCounter}. `);
      orderedCounter++;
      prevWasOrdered = true;
    } else {
      if (prevWasOrdered) orderedCounter = 1;
      prevWasOrdered = false;
    }
  };

  processParagraphStart(0);
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === '\n') processParagraphStart(i + 1);
  }
  return map;
}

// Apply Figma textCase transformation to a slice of the text. `full` is the
// whole string and `offset` where the slice starts in it, so a word split across
// styled runs is still capitalized once, at its first letter.
function applyTextCase(text: string, tc: string, full: string, offset: number): string {
  switch (tc) {
    case "UPPER": return text.toUpperCase();
    case "LOWER": return text.toLowerCase();
    case "TITLE": {
      let out = "";
      let i = offset;
      for (const ch of text) {
        out += isWordStart(full, i) ? ch.toUpperCase() : ch;
        i += ch.length;
      }
      return out;
    }
    case "SMALL_CAPS": return text.toUpperCase(); // approximate — no true small-caps in pdf-lib
    default: return text; // ORIGINAL
  }
}

// Letters of any script, including accented Vietnamese ones that \w misses.
function isLetter(c: string | undefined): boolean {
  return !!c && c.toLowerCase() !== c.toUpperCase();
}

function isWordStart(full: string, i: number): boolean {
  if (!isLetter(full[i])) return false;
  const prev = full[i - 1];
  if (prev === undefined) return true;
  if (isLetter(prev) || (prev >= "0" && prev <= "9")) return false;
  // "don't": a letter after an apostrophe inside a word continues it.
  if ((prev === "'" || prev === "\u2019") && isLetter(full[i - 2])) return false;
  return true;
}

// Map Figma style strings to numeric weights.
function styleToWeight(style: string): Weight {
  const s = style.toLowerCase();
  if (s.includes("thin") || s.includes("hairline")) return 100;
  if (/(extra|ultra)[ -]?light/.test(s)) return 200;
  if (s.includes("light")) return 300;
  if (s.includes("medium")) return 500;
  if (/(semi|demi)[ -]?bold/.test(s)) return 600;
  if (/(extra|ultra)[ -]?bold/.test(s)) return 800;
  if (s.includes("black") || s.includes("heavy")) return 900;
  if (s.includes("bold")) return 700;
  return 400; // Regular
}
