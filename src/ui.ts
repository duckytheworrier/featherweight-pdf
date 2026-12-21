import { PDFDocument, PDFPage, PDFArray, PDFName, PDFString, rgb, setCharacterSpacing } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { getFaceFiles, FALLBACK_FAMILY } from "./fonts";
import { isLatin, isVietnamese } from "./fonts/charset";
import { resolveFaces, ResolvedFace, FontCache } from "./fonts/remote";
import {
  FramePayload, FrameInfo, MsgToUI, MsgToCode, Weight,
  ExportSettings, DEFAULT_SETTINGS, RasterTextInfo, Segment,
  FaceRequest, PendingGroup, RemoteFace, faceId,
} from "./types";
import {
  toPdfY,
  resolveLineHeight,
  firstBaselineY,
  letterSpacingPx,
  wrapRuns,
  alignedX,
  segmentRun,
  glyphFont,
  GlyphFont,
  runWidth,
  glyphCount,
  PlacedRun,
} from "./layout";
import type { PDFFont } from "pdf-lib";

// ---------------------------------------------------------------------------
// Panel font: Figma's UI is set in Inter, and the plugin already bundles it for
// the PDF, so load the same bytes into the panel instead of shipping more.
// ---------------------------------------------------------------------------
function loadPanelFont() {
  if (typeof FontFace === "undefined") return;
  for (const weight of [400, 500, 600] as Weight[]) {
    const bytes = getFaceFiles(FALLBACK_FAMILY, weight, false)!.la;
    const face = new FontFace("Panel Inter", bytes.slice().buffer, { weight: String(weight) });
    face.load().then((f) => (document.fonts as unknown as Set<FontFace>).add(f)).catch(() => {});
  }
}
loadPanelFont();

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const panelEl = $("panel");
const listEl = $<HTMLOListElement>("page-list");
const countEl = $("page-count");
const resetBtn = $<HTMLButtonElement>("reset-order");
const listHintEl = $("list-hint");
const emptyEl = $("empty");
const formatEl = $("format");
const qualityField = $("quality-field");
const qualityEl = $<HTMLInputElement>("quality");
const qualityValueEl = $("quality-value");
const scaleEl = $("scale");
const formatHintEl = $("format-hint");
const fileEl = $<HTMLInputElement>("filename");
const warnEl = $("raster-warning");
const warnTextEl = $("raster-warning-text");
const errorEl = $("error");
const errorTextEl = $("error-text");
const resultEl = $("result");
const resultFileEl = $("result-file");
const resultSizeEl = $("result-size");
const resultNoteEl = $("result-note");
const progressEl = $("progress");
const progressTrack = $("progress-track");
const progressBar = $("progress-bar");
const progressLabel = $("progress-label");
const runBtn = $<HTMLButtonElement>("run");

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
type Phase = "idle" | "exporting" | "done" | "error";

const state = {
  frames: [] as FrameInfo[],      // in export order
  customOrder: false,             // user moved a page away from canvas order
  settings: { ...DEFAULT_SETTINGS } as ExportSettings,
  fileNameEdited: false,
  rasterText: { layers: 0, fonts: [], noVietnamese: [], styled: 0, glyphs: 0 } as RasterTextInfo,
  faces: [] as FaceRequest[],          // fonts the selection needs that aren't bundled
  pending: [] as PendingGroup[],       // layers waiting on those fonts
  fontStatus: new Map<string, ResolvedFace>(),
  resolvingFonts: false,
  phase: "idle" as Phase,
  error: "",
  result: null as null | { file: string; bytes: number; pages: number },
};

function send(msg: MsgToCode) {
  parent.postMessage({ pluginMessage: msg }, "*");
}

// ---------------------------------------------------------------------------
// Downloaded fonts. The iframe has no lasting storage, so the cache lives in
// the sandbox's clientStorage and is reached through messages.
// ---------------------------------------------------------------------------
let cacheRequest = 0;
const cacheWaiting = new Map<number, (data: Uint8Array | null) => void>();
const fontCache: FontCache = {
  get(key) {
    const requestId = ++cacheRequest;
    return new Promise((resolve) => {
      // A lost reply must never leave Export waiting: treat it as a cache miss.
      const timer = setTimeout(() => { cacheWaiting.delete(requestId); resolve(null); }, 10000);
      cacheWaiting.set(requestId, (data) => { clearTimeout(timer); resolve(data); });
      send({ type: "font-cache-get", requestId, key });
    });
  },
  put(key, data) {
    send({ type: "font-cache-put", key, data });
  },
};

let fontsRun = 0;
async function prepareFonts() {
  const run = ++fontsRun;
  const reqs = state.faces;
  if (!reqs.length) { state.resolvingFonts = false; return; }
  state.resolvingFonts = true;
  renderFooter();
  const status = await resolveFaces(reqs, fontCache);
  if (run !== fontsRun) return; // the selection changed meanwhile
  state.fontStatus = status;
  state.resolvingFonts = false;
  renderFooter();
}

// Faces the sandbox may treat as available for this export.
function readyFaces(): RemoteFace[] {
  const out: RemoteFace[] = [];
  state.fontStatus.forEach((r, id) => { if (r.status === "ready") out.push({ id, vietnamese: r.vietnamese }); });
  return out;
}

// What stays image-only once downloads are counted: the sandbox's fixed
// causes plus the layers whose fonts couldn't be loaded.
type EffectiveRasterText = RasterTextInfo & { offline: string[]; networkDown: boolean };

function effectiveRasterText(): EffectiveRasterText {
  const rt = state.rasterText;
  const fonts = new Set(rt.fonts);
  const noVi = new Set(rt.noVietnamese);
  const offline = new Set<string>(); // fonts that couldn't be downloaded right now
  let networkDown = false;
  let layers = rt.layers;
  const byId = new Map(state.faces.map((f) => [faceId(f.family, f.weight, f.italic), f] as [string, FaceRequest]));
  for (const g of state.pending) {
    let ok = true;
    for (const id of g.faces) {
      const req = byId.get(id);
      const r = state.fontStatus.get(id);
      if (!req) continue;
      const needsVi = (g.vietnamese || []).indexOf(id) >= 0;
      if (!r || r.status === "offline" || r.status === "failed") {
        offline.add(req.family);
        if (!r || r.status === "offline") networkDown = true;
        ok = false;
      } else if (r.status === "unavailable") {
        fonts.add(r.missing === "style" ? `${req.family} ${req.style}` : req.family);
        ok = false;
      } else if (needsVi && !r.vietnamese) {
        if (r.vietnameseStatus) {
          offline.add(req.family);
          if (r.vietnameseStatus === "offline") networkDown = true;
        } else noVi.add(req.family);
        ok = false;
      }
    }
    if (!ok) layers += g.layers;
  }
  return {
    ...rt, layers,
    fonts: Array.from(fonts).sort(),
    noVietnamese: Array.from(noVi).sort(),
    offline: Array.from(offline).sort(),
    networkDown,
  };
}

// Top to bottom, then left to right, with a little tolerance so frames on the
// same visual row still read left to right.
function canvasOrder(frames: FrameInfo[]): FrameInfo[] {
  return frames.slice().sort((a, b) => (Math.abs(a.y - b.y) > 8 ? a.y - b.y : a.x - b.x));
}

function plural(n: number, one: string, many = one + "s") {
  return `${n} ${n === 1 ? one : many}`;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\.pdf$/i, "").trim();
}

function defaultFileName(): string {
  return state.frames.length ? sanitizeFileName(state.frames[0].name) || "export" : "export";
}

// ---------------------------------------------------------------------------
// Selection → page list
// ---------------------------------------------------------------------------
function applySelection(frames: FrameInfo[], rasterText: RasterTextInfo, faces: FaceRequest[], pending: PendingGroup[]) {
  const incoming = new Map(frames.map((f) => [f.id, f] as [string, FrameInfo]));
  if (state.customOrder) {
    // Keep the user's order for pages still selected; new pages join at the end
    // in canvas order.
    const kept = state.frames.filter((f) => incoming.has(f.id)).map((f) => incoming.get(f.id)!);
    const keptIds = new Set(kept.map((f) => f.id));
    const added = canvasOrder(frames.filter((f) => !keptIds.has(f.id)));
    state.frames = kept.concat(added);
    if (state.frames.length < 2) state.customOrder = false;
  } else {
    state.frames = canvasOrder(frames);
  }
  state.rasterText = rasterText;
  state.faces = faces;
  state.pending = pending;
  if (state.phase !== "exporting") {
    state.result = null;
    if (state.phase !== "idle") state.phase = "idle";
  }
  renderPages();
  renderFooter();
  prepareFonts();
}

function renderPages() {
  const n = state.frames.length;
  countEl.textContent = n ? String(n) : "";
  emptyEl.hidden = n > 0;
  listEl.hidden = n === 0;
  listHintEl.hidden = n < 2;
  resetBtn.hidden = !state.customOrder;

  const focusedId = (document.activeElement as HTMLElement | null)?.dataset?.id;
  listEl.textContent = "";
  state.frames.forEach((f, i) => {
    const li = document.createElement("li");
    li.className = "page";
    li.dataset.id = f.id;
    li.tabIndex = -1;
    li.setAttribute("aria-label", `Page ${i + 1}: ${f.name}, ${f.width} by ${f.height}`);
    li.innerHTML = `
      <svg class="grip" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <g fill="currentColor"><circle cx="6" cy="4.5" r="1"/><circle cx="10" cy="4.5" r="1"/>
        <circle cx="6" cy="8" r="1"/><circle cx="10" cy="8" r="1"/>
        <circle cx="6" cy="11.5" r="1"/><circle cx="10" cy="11.5" r="1"/></g>
      </svg>
      <span class="index num"></span><span class="name"></span><span class="dims num"></span>`;
    (li.querySelector(".index") as HTMLElement).textContent = String(i + 1);
    (li.querySelector(".name") as HTMLElement).textContent = f.name;
    (li.querySelector(".dims") as HTMLElement).textContent = `${f.width} × ${f.height}`;
    li.title = f.name;
    if (n > 1) {
      li.addEventListener("pointerdown", (e) => startDrag(e, li));
      li.addEventListener("keydown", (e) => onRowKey(e, f.id));
    }
    listEl.appendChild(li);
  });
  // One tab stop for the whole list: arrow keys move between rows.
  const rows = Array.from(listEl.children) as HTMLElement[];
  const current = rows.find((r) => r.dataset.id === (focusedId || rovingId)) || rows[0];
  if (current) current.tabIndex = 0;
  if (focusedId) (listEl.querySelector(`[data-id="${CSS.escape(focusedId)}"]`) as HTMLElement | null)?.focus();

  if (!state.fileNameEdited) fileEl.value = n ? defaultFileName() : "";
  fileEl.placeholder = defaultFileName();
}

let rovingId = "";
listEl.addEventListener("focusin", (e) => {
  const row = (e.target as HTMLElement).closest(".page") as HTMLElement | null;
  if (!row) return;
  rovingId = row.dataset.id || "";
  (Array.from(listEl.children) as HTMLElement[]).forEach((r) => { r.tabIndex = r === row ? 0 : -1; });
});

function movePage(id: string, to: number) {
  if (state.phase === "exporting") return;
  const from = state.frames.findIndex((f) => f.id === id);
  if (from < 0 || to < 0 || to >= state.frames.length || from === to) return;
  const [f] = state.frames.splice(from, 1);
  state.frames.splice(to, 0, f);
  const canonical = canvasOrder(state.frames);
  state.customOrder = canonical.some((c, i) => c.id !== state.frames[i].id);
  state.result = null;
  if (state.phase === "done") state.phase = "idle";
  renderPages();
  renderFooter();
}

function onRowKey(e: KeyboardEvent, id: string) {
  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const rows = Array.from(listEl.children) as HTMLElement[];
      const i = rows.indexOf(e.currentTarget as HTMLElement);
      rows[i + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
      e.preventDefault();
    }
    return;
  }
  e.preventDefault();
  const i = state.frames.findIndex((f) => f.id === id);
  movePage(id, i + (e.key === "ArrowUp" ? -1 : 1));
  (listEl.querySelector(`[data-id="${CSS.escape(id)}"]`) as HTMLElement | null)?.focus();
}

// Pointer drag: the grabbed row follows the pointer, the others slide out of
// its way, and the order commits on release.
function startDrag(e: PointerEvent, row: HTMLElement) {
  if (e.button !== 0 || state.phase === "exporting") return;
  const rows = Array.from(listEl.children) as HTMLElement[];
  const from = rows.indexOf(row);
  const h = row.offsetHeight;
  const startY = e.clientY;
  const scrollStart = listEl.scrollTop;
  let to = from;
  let moved = false;

  row.setPointerCapture(e.pointerId);

  const onMove = (ev: PointerEvent) => {
    const dy = ev.clientY - startY + (listEl.scrollTop - scrollStart);
    if (!moved && Math.abs(dy) < 3) return;
    if (!moved) {
      moved = true;
      row.classList.add("dragging");
      rows.forEach((r) => r !== row && r.classList.add("settling"));
    }
    const min = -from * h;
    const max = (rows.length - 1 - from) * h;
    const clamped = Math.max(min, Math.min(max, dy));
    row.style.transform = `translateY(${clamped}px)`;
    to = Math.max(0, Math.min(rows.length - 1, from + Math.round(clamped / h)));
    rows.forEach((r, i) => {
      if (r === row) return;
      let shift = 0;
      if (from < to && i > from && i <= to) shift = -h;
      if (from > to && i < from && i >= to) shift = h;
      r.style.transform = shift ? `translateY(${shift}px)` : "";
    });
    // Scroll the list when dragging near its edges.
    const box = listEl.getBoundingClientRect();
    if (ev.clientY < box.top + 12) listEl.scrollTop -= 6;
    else if (ev.clientY > box.bottom - 12) listEl.scrollTop += 6;
  };

  const onUp = () => {
    row.removeEventListener("pointermove", onMove);
    row.removeEventListener("pointerup", onUp);
    row.removeEventListener("pointercancel", onUp);
    if (!moved) return;
    rows.forEach((r) => { r.style.transform = ""; r.classList.remove("settling", "dragging"); });
    movePage(row.dataset.id!, to);
  };

  row.addEventListener("pointermove", onMove);
  row.addEventListener("pointerup", onUp);
  row.addEventListener("pointercancel", onUp);
}

resetBtn.onclick = () => {
  state.frames = canvasOrder(state.frames);
  state.customOrder = false;
  renderPages();
  renderFooter();
};

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function setupSegmented(group: HTMLElement, onPick: (value: string) => void) {
  const buttons = Array.from(group.querySelectorAll("button")) as HTMLButtonElement[];
  buttons.forEach((b, i) => {
    b.onclick = () => onPick(b.dataset.value!);
    b.onkeydown = (e) => {
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = buttons[(i + step + buttons.length) % buttons.length];
      next.focus();
      onPick(next.dataset.value!);
    };
  });
}

function markSegmented(group: HTMLElement, value: string) {
  group.querySelectorAll("button").forEach((b) => {
    const on = (b as HTMLButtonElement).dataset.value === value;
    b.setAttribute("aria-checked", String(on));
    (b as HTMLButtonElement).tabIndex = on ? 0 : -1;
  });
}

function renderSettings() {
  const s = state.settings;
  markSegmented(formatEl, s.format);
  markSegmented(scaleEl, String(s.scale));
  qualityField.hidden = s.format !== "jpeg";
  const q = Math.round(s.quality * 100);
  qualityEl.value = String(q);
  qualityValueEl.textContent = String(q);
  qualityEl.style.setProperty("--fill", `${((q - 50) / 50) * 100}%`);
  formatHintEl.textContent = s.format === "jpeg"
    ? "Smallest for photos and gradients. Any page that comes out smaller as PNG stays PNG."
    : "Lossless and sharp for flat UI, but large with photos or gradients.";
}

function updateSettings(patch: Partial<ExportSettings>) {
  state.settings = { ...state.settings, ...patch };
  send({ type: "save-settings", settings: state.settings });
  if (state.phase === "done") { state.phase = "idle"; state.result = null; renderFooter(); }
  renderSettings();
}

setupSegmented(formatEl, (v) => updateSettings({ format: v as ExportSettings["format"] }));
setupSegmented(scaleEl, (v) => updateSettings({ scale: Number(v) as ExportSettings["scale"] }));
qualityEl.oninput = () => updateSettings({ quality: Number(qualityEl.value) / 100 });

fileEl.oninput = () => {
  state.fileNameEdited = fileEl.value.trim() !== "";
};
fileEl.onblur = () => {
  if (!state.fileNameEdited) fileEl.value = state.frames.length ? defaultFileName() : "";
};
fileEl.onkeydown = (e) => {
  if (e.key === "Enter" && !runBtn.disabled) runBtn.click();
};

// ---------------------------------------------------------------------------
// Footer: warning, error, progress, result, primary action
// ---------------------------------------------------------------------------
function renderFooter() {
  const n = state.frames.length;
  const exporting = state.phase === "exporting";

  // While fonts load, the warning waits rather than flashing every layer.
  const rt = effectiveRasterText();
  const fontsBusy = state.resolvingFonts;
  warnEl.hidden = fontsBusy || rt.layers === 0 || n === 0;
  if (rt.layers && !fontsBusy) {
    const cause = describeRasterCause(rt);
    warnTextEl.innerHTML = "";
    const strong = document.createElement("strong");
    strong.textContent = `${plural(rt.layers, "layer")} ${cause}`;
    warnTextEl.append(strong, ` ${rt.layers === 1 ? "is" : "are"} image-only: not selectable or searchable.`);
    if (rt.offline.length) {
      const what = rt.offline.length === 1 ? "this font" : "these fonts";
      warnTextEl.append(rt.networkDown
        ? ` You're offline, so ${what} couldn't be downloaded.`
        : ` ${what[0].toUpperCase() + what.slice(1)} couldn't be downloaded. Try again later.`);
    }
  }

  errorEl.hidden = state.phase !== "error";
  errorTextEl.textContent = "";
  if (state.error) {
    const { message, detail } = describeError(state.error);
    errorTextEl.append(message);
    // Raw errors go to the console for bug reports, never into the panel.
    if (detail) console.error("[Featherweight PDF]", detail);
  }

  progressEl.hidden = !exporting;

  const r = state.result;
  resultEl.hidden = !(state.phase === "done" && r);
  if (r) {
    const over = r.bytes > 2 * 1024 * 1024;
    resultEl.classList.toggle("over", over);
    resultFileEl.textContent = r.file;
    resultSizeEl.textContent = formatBytes(r.bytes);
    const s = state.settings;
    resultNoteEl.textContent = !over
      ? `${plural(r.pages, "page")}. Under 2 MB. Sanity restored.`
      : s.format === "png"
        ? `${plural(r.pages, "page")}. Over 2 MB: switch to JPEG to shrink it.`
        : s.scale > 1
          ? `${plural(r.pages, "page")}. Over 2 MB: try ${s.scale - 1}× resolution or lower quality.`
          : `${plural(r.pages, "page")}. Over 2 MB: lower the quality or export fewer pages.`;
  }

  // Lock everything that changes the output while an export is running.
  const lock = (el: HTMLButtonElement | HTMLInputElement) => { el.disabled = exporting; };
  formatEl.querySelectorAll("button").forEach((b) => lock(b as HTMLButtonElement));
  scaleEl.querySelectorAll("button").forEach((b) => lock(b as HTMLButtonElement));
  lock(qualityEl); lock(fileEl); lock(resetBtn);
  listEl.classList.toggle("locked", exporting);

  runBtn.disabled = n === 0 || exporting || fontsBusy;
  runBtn.textContent = exporting ? "Exporting…"
    : fontsBusy ? "Loading fonts…"
    : n === 0 ? "Export" : `Export ${plural(n, "page")}`;
  panelEl.setAttribute("aria-busy", String(exporting));
}

// Name why layers stay image-only, as briefly as the causes allow:
// "in SF Pro", "with gradients or effects", "(SF Pro, Vietnamese in Poppins)".
function describeRasterCause(rt: EffectiveRasterText): string {
  const list = (names: string[]) =>
    names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ");
  const parts: { solo: string; joined: string }[] = [];
  if (rt.fonts.length) parts.push({ solo: `in ${list(rt.fonts)}`, joined: list(rt.fonts) });
  if (rt.offline.length) {
    parts.push({ solo: `in ${list(rt.offline)}`, joined: list(rt.offline) });
  }
  if (rt.noVietnamese.length) {
    const v = `Vietnamese in ${list(rt.noVietnamese)}`;
    parts.push({ solo: `with ${v}`, joined: v });
  }
  if (rt.styled) parts.push({ solo: "with gradients or effects", joined: "gradients or effects" });
  if (rt.glyphs) parts.push({ solo: "with special characters", joined: "special characters" });
  if (parts.length === 1) return parts[0].solo;
  return `(${parts.map((p) => p.joined).join(", ")})`;
}

// Turn a raw failure into what happened and what to do.
function describeError(raw: string): { message: string; detail: string } {
  const r = raw.replace(/^Error:\s*/, "");
  if (/^Nothing to export/.test(r)) return { message: r, detail: "" };
  if (/memory|allocation|too large|RangeError/i.test(r))
    return { message: "Ran out of memory building the PDF. Lower the resolution or export fewer pages at a time.", detail: r };
  if (/export|render/i.test(r) && !/pdf/i.test(r))
    return { message: "Figma couldn't render one of the frames. Check that it isn't empty or huge, then try again.", detail: r };
  return { message: "Couldn't build the PDF. Try again; if it keeps failing, try PNG or a lower resolution.", detail: r };
}

function setProgress(fraction: number, label: string) {
  const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  progressBar.style.transform = `scaleX(${pct / 100})`;
  progressTrack.setAttribute("aria-valuenow", String(pct));
  progressLabel.textContent = label;
}

runBtn.onclick = () => {
  if (!state.frames.length || state.resolvingFonts) return;
  state.phase = "exporting";
  state.error = "";
  state.result = null;
  setProgress(0, `Rendering page 1 of ${state.frames.length}`);
  renderFooter();
  send({ type: "run", ids: state.frames.map((f) => f.id), scale: state.settings.scale, remote: readyFaces() });
};

function fail(message: string) {
  state.phase = "error";
  state.error = message;
  renderFooter();
}

// Keep the Figma window as tall as the content.
// The sandbox caps the height; past the cap the settings scroll and the footer
// stays put.
const scrollEl = $("scroll");
const contentEl = $("content");
const footerEl = $("footer");
let lastHeight = 0;
const fit = () => {
  const h = Math.ceil(contentEl.offsetHeight + footerEl.offsetHeight);
  if (h !== lastHeight) { lastHeight = h; send({ type: "resize", height: h }); }
  scrollEl.classList.toggle("scrolled", scrollEl.scrollHeight > scrollEl.clientHeight + 1);
};
const fitObserver = new ResizeObserver(fit);
fitObserver.observe(contentEl);
fitObserver.observe(footerEl);
fitObserver.observe(scrollEl);

renderSettings();
renderPages();
renderFooter();

// ---------------------------------------------------------------------------
// Messages from the sandbox
// ---------------------------------------------------------------------------
window.onmessage = async (e: MessageEvent) => {
  const msg = e.data?.pluginMessage as MsgToUI | undefined;
  if (!msg) return;

  switch (msg.type) {
    case "settings":
      if (msg.settings) state.settings = { ...DEFAULT_SETTINGS, ...msg.settings };
      renderSettings();
      return;
    case "selection":
      applySelection(msg.frames, msg.rasterText, msg.faces || [], msg.pending || []);
      return;
    case "font-cache": {
      const resolve = cacheWaiting.get(msg.requestId);
      cacheWaiting.delete(msg.requestId);
      resolve?.(msg.data ? new Uint8Array(msg.data) : null);
      return;
    }
    case "progress":
      // Rendering in Figma is the first half of the bar.
      setProgress((msg.done / msg.total) * 0.5,
        msg.done < msg.total ? `Rendering page ${msg.done + 1} of ${msg.total}` : "Building PDF");
      return;
    case "error":
      fail(msg.message);
      return;
    case "export": {
      const file = (sanitizeFileName(fileEl.value) || defaultFileName()) + ".pdf";
      try {
        const bytes = await buildPdf(msg.frames, state.settings);
        setProgress(1, "Saving");
        download(bytes, file);
        state.result = { file, bytes: bytes.length, pages: msg.frames.length };
        state.phase = "done";
      } catch (err) {
        state.phase = "error";
        state.error = String(err);
      }
      renderFooter();
      return;
    }
  }
};

// ---------------------------------------------------------------------------
// Background image encoding
// ---------------------------------------------------------------------------
// Figma only exports PNG, so JPEG is re-encoded here. PDF pages have no
// transparency in JPEG, so the canvas is filled white first. If the JPEG comes
// out larger than the PNG (common for flat UI), the PNG is kept.
async function encodeBackground(
  png: Uint8Array,
  settings: ExportSettings
): Promise<{ kind: "png" | "jpeg"; bytes: Uint8Array }> {
  if (settings.format === "png") return { kind: "png", bytes: png };
  const bitmap = await createImageBitmap(new Blob([png as BlobPart], { type: "image/png" }));
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", settings.quality));
  if (!blob) return { kind: "png", bytes: png };
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  return jpeg.length < png.length ? { kind: "jpeg", bytes: jpeg } : { kind: "png", bytes: png };
}

// Draw a run, giving each character the first font in the run's stack that has it.
// Returns the new X position after drawing.
function drawRoutedRun(
  page: PDFPage,
  run: PlacedRun,
  startX: number,
  y: number
): number {
  if (!run.text) return startX;

  let x = startX;
  for (const seg of segmentRun(run, run.text)) {
    if (!seg.text) continue;
    // A glyph no font has is skipped rather than drawn as a .notdef box; the
    // cursor still advances so the rest of the line stays aligned.
    const font = seg.font || run.font;
    if (seg.font) {
      // pdf-lib 1.17 has no characterSpacing option, so set the PDF Tc
      // operator directly. It is part of the graphics state that drawText
      // inherits, and is reset afterwards so it never leaks into other runs.
      if (run.spacing) page.pushOperators(setCharacterSpacing(run.spacing));
      page.drawText(seg.text, {
        x,
        y,
        size: run.size,
        font,
        color: rgb(run.color.r, run.color.g, run.color.b),
        opacity: run.opacity,
      });
      if (run.spacing) page.pushOperators(setCharacterSpacing(0));
    }
    // Tc adds the spacing after every glyph, so the next piece starts after it.
    x += font.widthOfTextAtSize(seg.text, run.size) + run.spacing * glyphCount(seg.text);
  }
  return x;
}

async function buildPdf(frames: FramePayload[], settings: ExportSettings): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);

  // Embed latin + vietnamese woff1 per unique (weight, italic) combo.
  // woff1 uses zlib/tinyInflate — fast in Figma webview (no Brotli hang).
  // subset:true works correctly with fontsource woff1 files → small PDFs.
  // Each subset is embedded once, and only when some text needs it: every
  // embedded font costs bytes even if no glyph from it is drawn.
  const embedded = new Map<string, GlyphFont>();
  const getSubset = async (family: string, weight: Weight, italic: boolean, subset: "la" | "vi") => {
    const key = `${family}|${weight}|${italic}|${subset}`;
    let g = embedded.get(key);
    if (!g) {
      const files = getFaceFiles(family, weight, italic);
      // The sandbox only sends faces that are bundled or were downloaded.
      if (!files) throw new Error(`Font not loaded: ${family} ${weight}${italic ? " italic" : ""}`);
      const bytes = subset === "vi" ? files.vi : files.la;
      if (!bytes) return undefined;
      g = glyphFont(await pdf.embedFont(bytes, { subset: true }));
      embedded.set(key, g);
    }
    return g;
  };
  const hasVietnamese = (text: string) => {
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (isVietnamese(cp) && !isLatin(cp)) return true;
    }
    return false;
  };

  // Font stack for one run: the family (Vietnamese subset first, as before),
  // plus Inter in the same weight when the family lacks a glyph the text uses.
  // Stacks are shared so wrapRuns can merge neighbouring runs.
  const stacks = new Map<string, GlyphFont[]>();
  const getStack = async (seg: Segment): Promise<{ font: PDFFont; stack: GlyphFont[] }> => {
    const la = (await getSubset(seg.family, seg.weight, seg.italic, "la"))!;
    const needsVi = hasVietnamese(seg.text);
    const vi = needsVi ? await getSubset(seg.family, seg.weight, seg.italic, "vi") : undefined;
    const own = vi ? [vi, la] : [la];
    let needsFallback = false;
    if (seg.family !== FALLBACK_FAMILY) {
      for (const ch of seg.text) {
        const cp = ch.codePointAt(0)!;
        if (cp >= 0x20 && !own.some((g) => g.chars.has(cp))) { needsFallback = true; break; }
      }
    }
    const key = `${seg.family}|${seg.weight}|${seg.italic}|${needsVi}|${needsFallback}`;
    let stack = stacks.get(key);
    if (!stack) {
      stack = own.slice();
      if (needsFallback) {
        const fbVi = needsVi ? await getSubset(FALLBACK_FAMILY, seg.weight, seg.italic, "vi") : undefined;
        const fbLa = await getSubset(FALLBACK_FAMILY, seg.weight, seg.italic, "la");
        if (fbVi) stack.push(fbVi);
        if (fbLa) stack.push(fbLa);
      }
      stacks.set(key, stack);
    }
    return { font: la.font, stack };
  };

  // Building is the second half of the progress bar (rendering was the first).
  for (let p = 0; p < frames.length; p++) {
    const frame = frames[p];
    setProgress(0.5 + (p / frames.length) * 0.45,
      `${settings.format === "jpeg" ? "Compressing" : "Building"} page ${p + 1} of ${frames.length}`);
    const page = pdf.addPage([frame.width, frame.height]);

    // 1) Raster background, full-bleed at the frame's logical size.
    const bg = await encodeBackground(new Uint8Array(frame.png), settings);
    const image = bg.kind === "jpeg" ? await pdf.embedJpg(bg.bytes) : await pdf.embedPng(bg.bytes);
    page.drawImage(image, { x: 0, y: 0, width: frame.width, height: frame.height });

    // 2) Real selectable text on top.
    for (const box of frame.texts) {
      if (box.segments.length === 0) continue;

      const runs: PlacedRun[] = [];
      for (const seg of box.segments) {
        const { font, stack } = await getStack(seg);
        runs.push({
          text: seg.text,
          font,
          stack,
          size: seg.fontSize,
          color: seg.color,
          opacity: seg.opacity,
          spacing: letterSpacingPx(seg),
          hyperlink: seg.hyperlink,
          textDecoration: seg.textDecoration,
        });
      }

      // noWrap = text box auto-sizes to content width — never wrap in PDF.
      const maxWidth = box.noWrap ? Infinity : box.width;
      const hardBreaks: boolean[] = [];
      const lines = wrapRuns(runs, maxWidth, hardBreaks);
      // Paragraph spacing is added after each paragraph break except the last line.
      const paragraphGaps = hardBreaks.slice(0, lines.length - 1).filter(Boolean).length;

      // Line height from Figma's setting for the dominant (largest) font size.
      const dominantSeg = box.segments.reduce((a, b) =>
        b.fontSize > a.fontSize ? b : a
      );
      const dominantFont = (await getSubset(dominantSeg.family, dominantSeg.weight, dominantSeg.italic, "la"))!.font;
      const lhPx = resolveLineHeight(box.lineHeight, dominantSeg.fontSize, dominantFont);

      let baselineY = firstBaselineY(
        box, dominantSeg.fontSize, dominantFont, lhPx, lines.length, paragraphGaps * (box.paragraphSpacing || 0)
      );

      for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        // Measure line width with correct per-character font routing.
        let lineWidth = 0;
        for (const run of line) {
          lineWidth += runWidth(run, run.text);
        }

        let runX = alignedX(box, lineWidth);
        const pdfY = toPdfY(frame.height, baselineY);

        for (const run of line) {
          const startX = runX;
          runX = drawRoutedRun(page, run, runX, pdfY);
          if (run.hyperlink) {
            addLink(page, startX, pdfY - run.size * 0.2, runX, pdfY + run.size * 0.8, run.hyperlink);
          }
          drawDecoration(page, run, startX, runX, pdfY);
        }

        baselineY += lhPx + (hardBreaks[li] ? box.paragraphSpacing || 0 : 0);
      }
    }
  }

  setProgress(0.95, "Saving PDF");
  return pdf.save();
}

// Draw underline or strikethrough for a run. pdf-lib has no built-in text
// decoration, so we manually draw a thin line at the correct y offset.
function drawDecoration(
  page: PDFPage,
  run: PlacedRun,
  x1: number,
  x2: number,
  baselineY: number
) {
  if (run.textDecoration === "NONE") return;
  const thickness = Math.max(0.5, run.size * 0.06);
  // Underline: slightly below baseline. Strikethrough: ~30% above baseline.
  const offsetY = run.textDecoration === "STRIKETHROUGH"
    ? run.size * 0.3
    : -(run.size * 0.1);
  page.drawLine({
    start: { x: x1, y: baselineY + offsetY },
    end:   { x: x2, y: baselineY + offsetY },
    thickness,
    color: rgb(run.color.r, run.color.g, run.color.b),
    opacity: run.opacity,
  });
}

// Add a PDF URI link annotation covering [x1,y1]→[x2,y2] (PDF y-up coords).
function addLink(page: PDFPage, x1: number, y1: number, x2: number, y2: number, url: string) {
  const annotRef = page.doc.context.register(
    page.doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [x1, y1, x2, y2],
      Border: [0, 0, 0],
      A: {
        S: "URI",
        URI: PDFString.of(url),
      },
    })
  );
  let annots = page.node.get(PDFName.of("Annots")) as PDFArray | undefined;
  if (!annots) {
    annots = page.doc.context.obj([]) as PDFArray;
    page.node.set(PDFName.of("Annots"), annots);
  }
  annots.push(annotRef);
}

function download(bytes: Uint8Array, name: string) {
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  // Some webviews read the blob after click() returns: revoke a bit later.
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}
