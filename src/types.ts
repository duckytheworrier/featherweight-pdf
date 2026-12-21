export type Weight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

export interface Segment {
  text: string;
  family: string;   // bundled family name, as Figma reports it
  fontSize: number;
  weight: Weight;
  italic: boolean;
  color: { r: number; g: number; b: number }; // 0..1
  opacity: number;  // fill.opacity * node.opacity, 0..1
  letterSpacing: { value: number; unit: "PIXELS" | "PERCENT" };
  hyperlink: string | null; // URL from Figma hyperlink; null if none or NODE-type
  textDecoration: "NONE" | "UNDERLINE" | "STRIKETHROUGH";
  start: number;
  end: number;
}

export interface TextBox {
  x: number;        // left, relative to frame, px
  y: number;        // top, relative to frame, px
  width: number;
  height: number;
  noWrap: boolean;  // true when textAutoResize === "WIDTH_AND_HEIGHT" — never wrap
  characters: string;
  segments: Segment[];
  paragraphSpacing: number; // px added after each hard paragraph break
  lineHeight: { unit: "PIXELS" | "PERCENT" | "AUTO"; value: number };
  alignH: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
  alignV: "TOP" | "CENTER" | "BOTTOM";
}

export interface FramePayload {
  id: string;
  name: string;
  width: number;     // px
  height: number;    // px
  pngScale: number;  // e.g. 2
  png: Uint8Array;   // PNG bytes of the frame with selectable text hidden
  texts: TextBox[];
}

/** A selected frame as the panel lists it, before export. */
export interface FrameInfo {
  id: string;
  name: string;
  width: number;
  height: number;
  x: number; // absolute canvas position, used for the default page order
  y: number;
}

/** Text that can't be drawn as real text and stays in the raster only. */
export interface RasterTextInfo {
  layers: number;          // text layers affected, for any reason
  fonts: string[];         // fonts unavailable even for download: "SF Pro", "Roboto Thin"
  noVietnamese: string[];  // families with Vietnamese text but no Vietnamese subset
  styled: number;          // layers with gradient/image fills or effects
  glyphs: number;          // layers with characters no bundled font covers
}

/** A font face that isn't bundled and must be downloaded for some layers. */
export interface FaceRequest {
  family: string;   // as Figma reports it
  style: string;    // Figma style name, for messages ("Light Italic")
  weight: Weight;
  italic: boolean;
  needsVietnamese: boolean;
}

/** Layers whose only obstacle is fonts that could be downloaded. */
export interface PendingGroup {
  layers: number;
  faces: string[];       // faceId()s of FaceRequests, all needed by these layers
  vietnamese: string[];  // the subset of faces these layers use for Vietnamese text
}

/** A downloaded face the sandbox may now treat as available. */
export interface RemoteFace {
  id: string;           // faceId()
  vietnamese: boolean;  // the Vietnamese subset was downloaded too
}

/** Stable id for a face: "Roboto|300|italic". */
export function faceId(family: string, weight: Weight, italic: boolean): string {
  return `${family}|${weight}|${italic ? "italic" : "normal"}`;
}

export type ImageFormat = "jpeg" | "png";

export interface ExportSettings {
  format: ImageFormat;
  quality: number; // JPEG quality 0.5–1
  scale: 1 | 2 | 3;
}

export const DEFAULT_SETTINGS: ExportSettings = { format: "jpeg", quality: 0.85, scale: 2 };

export type MsgToUI =
  | {
      type: "selection";
      frames: FrameInfo[];
      rasterText: RasterTextInfo;       // layers that stay image whatever happens
      faces: FaceRequest[];             // fonts to download, by faceId
      pending: PendingGroup[];          // layers that become real text if their faces download
    }
  | { type: "font-cache"; requestId: number; data: Uint8Array | null }
  | { type: "settings"; settings: ExportSettings | null }
  | { type: "progress"; done: number; total: number }
  | { type: "export"; frames: FramePayload[] }
  | { type: "error"; message: string };

export type MsgToCode =
  | { type: "run"; ids: string[]; scale: number; remote: RemoteFace[] }
  | { type: "font-cache-get"; requestId: number; key: string }
  | { type: "font-cache-put"; key: string; data: Uint8Array }
  | { type: "save-settings"; settings: ExportSettings }
  | { type: "resize"; height: number };
