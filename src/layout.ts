import { PDFFont } from "pdf-lib";
import { TextBox, Segment } from "./types";

// Figma y-down, top-left origin -> PDF y-up, bottom-left origin.
export function toPdfY(pageHeight: number, figmaY: number): number {
  return pageHeight - figmaY;
}

// Resolve Figma lineHeight to pixels for a given font size.
export function resolveLineHeight(
  lh: TextBox["lineHeight"],
  fontSize: number,
  font: PDFFont
): number {
  if (lh.unit === "PIXELS") return lh.value;
  if (lh.unit === "PERCENT") return (lh.value / 100) * fontSize;
  // AUTO: font.heightAtSize can return inflated values for OTF/CFF fonts that
  // store OS/2 winAscent+winDescent (includes external leading) instead of
  // hhea typographic ascender+descender. Cap at 1.3× fontSize; if the value
  // exceeds that, fall back to the 1.2× that Figma uses for Inter by default.
  const h = font.heightAtSize(fontSize, { descender: true });
  return h <= fontSize * 1.3 ? h : fontSize * 1.2;
}

// First-baseline Y in Figma coords (y-down from frame top), accounting for
// vertical alignment and half-leading.
export function firstBaselineY(
  box: TextBox,
  fontSize: number,
  font: PDFFont,
  lineHeightPx: number,
  lineCount: number,
  extraHeight = 0
): number {
  // OTF CFF fonts can report inflated ascent/emHeight via OS/2 win* values.
  // Cap ascent at 0.85× lineHeightPx and emHeight at lineHeightPx so that
  // halfLeading never causes the baseline to land outside the line slot.
  const rawAscent = font.heightAtSize(fontSize, { descender: false });
  const rawEmHeight = font.heightAtSize(fontSize, { descender: true });
  const ascent   = Math.min(rawAscent,   lineHeightPx * 0.85);
  const emHeight = Math.min(rawEmHeight, lineHeightPx);
  const halfLeading = (lineHeightPx - emHeight) / 2;
  let topPad = 0;
  const blockHeight = lineHeightPx * lineCount + extraHeight;
  if (box.alignV === "CENTER") topPad = (box.height - blockHeight) / 2;
  else if (box.alignV === "BOTTOM") topPad = box.height - blockHeight;
  // Figma (like CSS) only distributes leading *between* lines for TOP-aligned boxes —
  // no half-leading is added above the first line.  For CENTER/BOTTOM the topPad
  // already positions the block; add halfLeading inside the block for those cases.
  const firstLineLeading = box.alignV === "TOP" ? 0 : Math.max(0, halfLeading);
  return box.y + topPad + firstLineLeading + ascent;
}

// letterSpacing in px for pdf-lib characterSpacing.
export function letterSpacingPx(seg: Segment): number {
  return seg.letterSpacing.unit === "PERCENT"
    ? (seg.letterSpacing.value / 100) * seg.fontSize
    : seg.letterSpacing.value;
}

// A run ready to place on the page.
export interface PlacedRun {
  text: string;
  font: PDFFont;      // the family's Latin font: metrics and the default
  stack: GlyphFont[]; // fonts to try per character, in order
  size: number;
  color: Segment["color"];
  opacity: number;  // 0..1
  spacing: number;  // letterSpacing in px
  hyperlink: string | null;
  textDecoration: "NONE" | "UNDERLINE" | "STRIKETHROUGH";
}

/** One embedded font and the code points it really has glyphs for. */
export interface GlyphFont {
  font: PDFFont;
  chars: Set<number>;
}

export function glyphFont(font: PDFFont): GlyphFont {
  return { font, chars: new Set(font.getCharacterSet()) };
}

/**
 * Split text into pieces that share one font: the first font in the run's
 * stack that has the glyph (family Vietnamese, family Latin, then the Inter
 * fallback). A character no font has gets font null: it is measured with the
 * primary font but not drawn. The sandbox keeps such layers as image, so this
 * only guards against gaps inside a subset's declared range.
 */
export function segmentRun(run: PlacedRun, text: string): { text: string; font: PDFFont | null }[] {
  const segs: { text: string; font: PDFFont | null }[] = [];
  let cur = "";
  let curFont: PDFFont | null | undefined;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    let font: PDFFont | null = null;
    for (const g of run.stack) {
      if (g.chars.has(cp)) { font = g.font; break; }
    }
    // Control characters (line breaks) have no glyph; keep them with the
    // current piece so they never split a run.
    if (font === null && cp < 0x20) font = curFont === undefined ? run.font : curFont;
    if (curFont === undefined) curFont = font;
    if (font !== curFont) {
      segs.push({ text: cur, font: curFont });
      cur = "";
      curFont = font;
    }
    cur += ch;
  }
  if (cur) segs.push({ text: cur, font: curFont === undefined ? null : curFont });
  return segs;
}

/** Characters as the PDF draws them: code points, not UTF-16 units. */
export function glyphCount(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

// Measure text width using the font each character is drawn with.
export function runWidth(run: PlacedRun, text: string): number {
  if (!text) return 0;
  let w = 0;
  for (const seg of segmentRun(run, text)) {
    w += (seg.font || run.font).widthOfTextAtSize(seg.text, run.size);
  }
  // Letter spacing follows every glyph, as in Figma and the PDF Tc operator.
  w += run.spacing * glyphCount(text);
  return w;
}

// Greedy word-wrap: splits runs on whitespace and hard line-breaks, accumulates
// widths with font metrics, emits a new line when maxWidth is exceeded.
// Returns an array of lines; each line is an array of PlacedRun.
// hardBreaks, when given, is filled with one flag per line: true when the line
// ended at a paragraph break (not a soft wrap or a line separator).
export function wrapRuns(runs: PlacedRun[], maxWidth: number, hardBreaks?: boolean[]): PlacedRun[][] {
  // Use char codes to avoid escape sequences that can be corrupted by file writers.
  const LF = String.fromCharCode(10);
  const LS = String.fromCharCode(0x2028); // Unicode line separator
  const SPACE = String.fromCharCode(32);

  const lines: PlacedRun[][] = [];
  let currentLine: PlacedRun[] = [];
  let currentWidth = 0;

  function flushLine(hard = false) {
    lines.push(currentLine);
    if (hardBreaks) hardBreaks.push(hard);
    currentLine = [];
    currentWidth = 0;
  }

  function pushToken(run: PlacedRun, token: string) {
    if (!token) return;
    let tw = runWidth(run, token);

    if (currentWidth + tw > maxWidth && currentLine.length > 0) {
      flushLine();
      // Strip the leading space that was attached to this token — it would
      // render as visible indentation at the start of the new line.
      if (token.charCodeAt(0) === 32) {
        token = token.slice(1);
        if (!token) return;
        tw = runWidth(run, token);
      }
    }

    if (maxWidth !== Infinity && tw > maxWidth) {
      // A word wider than the whole box is broken at the box edge, like Figma.
      let chunk = "";
      for (const ch of token) {
        if (chunk && currentWidth + runWidth(run, chunk + ch) > maxWidth) {
          place(run, chunk);
          flushLine();
          chunk = "";
        }
        chunk += ch;
      }
      place(run, chunk);
      return;
    }
    place(run, token);
  }

  function place(run: PlacedRun, token: string) {
    const tw = runWidth(run, token);
    const last = currentLine[currentLine.length - 1];
    if (
      last &&
      last.font === run.font &&
      last.stack === run.stack &&
      last.size === run.size &&
      last.color === run.color &&
      last.opacity === run.opacity &&
      last.spacing === run.spacing &&
      last.hyperlink === run.hyperlink &&
      last.textDecoration === run.textDecoration
    ) {
      currentLine[currentLine.length - 1] = { ...last, text: last.text + token };
    } else {
      currentLine.push({ ...run, text: token });
    }
    currentWidth += tw;
  }

  for (const run of runs) {
    // Walk character-by-character to split on hard line breaks and spaces.
    let word = "";
    for (let i = 0; i < run.text.length; i++) {
      const ch = run.text[i];
      if (ch === LF || ch === LS) {
        if (word) { pushToken(run, word); word = ""; }
        flushLine(ch === LF);
      } else if (ch === SPACE) {
        if (word) { pushToken(run, word); word = ""; }
        // Attach the space to the next word so it contributes to that word's
        // width measurement.  pushToken strips it when starting a new line.
        word = SPACE;
      } else {
        word += ch;
      }
    }
    if (word) pushToken(run, word);
  }

  if (currentLine.length > 0) flushLine();
  return lines.length > 0 ? lines : [[]];
}

// X offset for a line given horizontal alignment and measured line width.
export function alignedX(box: TextBox, lineWidth: number): number {
  if (box.alignH === "CENTER") return box.x + (box.width - lineWidth) / 2;
  if (box.alignH === "RIGHT") return box.x + box.width - lineWidth;
  return box.x; // LEFT and JUSTIFIED
}
