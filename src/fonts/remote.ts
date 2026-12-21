// On-demand fonts for the UI thread.
//
// The bundle covers a few popular families offline. Any other face is fetched
// from Fontsource (open-licensed fonts, the same files the bundle comes from),
// cached in the sandbox's clientStorage so the next export works offline, and
// registered here so buildPdf can embed it like a bundled face.
//
// Hosts must match manifest.json networkAccess.allowedDomains.
import type { FaceRequest, Weight } from "../types";
import { faceId } from "../types";
import type { FaceFiles } from "./types";

const API = "https://api.fontsource.org/v1/fonts/";
const TIMEOUT_MS = 10000;

// offline: no connection (or timed out). failed: the server answered with an
// error. Both are tried again on the next selection.
export type FaceStatus = "ready" | "unavailable" | "offline" | "failed";

export interface ResolvedFace {
  status: FaceStatus;
  vietnamese: boolean;          // Vietnamese subset loaded (ready faces only)
  missing?: "family" | "style"; // why it's unavailable
  // Ready from cache, but the Vietnamese subset still needs a download that
  // failed with this status.
  vietnameseStatus?: "offline" | "failed";
}

/** Storage the sandbox provides (figma.clientStorage, via messages). */
export interface FontCache {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, data: Uint8Array): void;
}

const loaded = new Map<string, FaceFiles>();   // faceId -> bytes
const settled = new Map<string, ResolvedFace>(); // ready/unavailable; offline is retried

export function getRemoteFaceFiles(family: string, weight: Weight, italic: boolean): FaceFiles | undefined {
  return loaded.get(faceId(family, weight, italic));
}

/** Fontsource id: "Playfair Display" -> "playfair-display". */
export function fontsourceId(family: string): string {
  return family.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

class Offline extends Error {}
class ServerError extends Error {}

const networkStatus = (e: unknown): "offline" | "failed" => (e instanceof ServerError ? "failed" : "offline");

// The timer runs until `read` has consumed the body, so a connection that
// stalls after the headers can't leave the panel waiting forever.
async function fetchTimed<T>(url: string, read: (res: Response) => Promise<T>): Promise<T> {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
    } catch (_) {
      // Network down, DNS failure, blocked by the manifest or timed out.
      throw new Offline();
    }
    return await read(res);
  } catch (e) {
    if (e instanceof Offline || e instanceof ServerError) throw e;
    // An unreadable answer is the server's fault; a dropped or timed-out body is the network's.
    throw e instanceof SyntaxError ? new ServerError() : new Offline();
  } finally {
    clearTimeout(timer);
  }
}

function fetchBytes(url: string): Promise<Uint8Array> {
  return fetchTimed(url, async (res) => {
    if (!res.ok) throw new ServerError();
    return new Uint8Array(await res.arrayBuffer());
  });
}

type Variants = Record<string, Record<string, Record<string, { url?: { woff?: string } }>>>;
const metadata = new Map<string, Promise<Variants | null>>();

// null: Fontsource doesn't have the family. Throws Offline when unreachable.
function familyVariants(id: string): Promise<Variants | null> {
  let p = metadata.get(id);
  if (!p) {
    p = (async () => {
      return fetchTimed(API + encodeURIComponent(id), async (res) => {
        if (res.status === 404) return null;
        if (!res.ok) throw new ServerError();
        const json = await res.json();
        return ((json && json.variants) || null) as Variants | null;
      });
    })();
    // Don't remember a failed lookup: the next selection tries again.
    p.catch(() => metadata.delete(id));
    metadata.set(id, p);
  }
  return p;
}

// Cache keys use the Fontsource id, not the URL, so cached faces resolve
// without a network call. An empty entry records "this family has no
// Vietnamese subset".
const cacheKey = (id: string, weight: Weight, italic: boolean, subset: "latin" | "vietnamese") =>
  `${id}|${weight}|${italic ? "italic" : "normal"}|${subset}`;

async function resolveFace(req: FaceRequest, cache: FontCache): Promise<ResolvedFace> {
  const id = fontsourceId(req.family);
  const fid = faceId(req.family, req.weight, req.italic);
  if (!id) return { status: "unavailable", vietnamese: false, missing: "family" };

  const laKey = cacheKey(id, req.weight, req.italic, "latin");
  const viKey = cacheKey(id, req.weight, req.italic, "vietnamese");
  let la = await cache.get(laKey).catch(() => null);
  let vi = await cache.get(viKey).catch(() => null);

  if (!la || (req.needsVietnamese && vi === null)) {
    let variants: Variants | null;
    try {
      variants = await familyVariants(id);
    } catch (e) {
      // With Latin cached, text without Vietnamese still works.
      if (la) {
        loaded.set(fid, { la });
        return { status: "ready", vietnamese: false, vietnameseStatus: networkStatus(e) };
      }
      return { status: networkStatus(e), vietnamese: false };
    }
    if (!variants) return { status: "unavailable", vietnamese: false, missing: "family" };
    const subsets = variants[String(req.weight)]?.[req.italic ? "italic" : "normal"];
    const laUrl = subsets?.latin?.url?.woff;
    if (!laUrl) return { status: "unavailable", vietnamese: false, missing: "style" };
    const viUrl = subsets?.vietnamese?.url?.woff;
    try {
      if (!la) {
        la = await fetchBytes(laUrl);
        cache.put(laKey, la);
      }
      if (req.needsVietnamese && vi === null) {
        vi = viUrl ? await fetchBytes(viUrl) : new Uint8Array(0);
        cache.put(viKey, vi);
      }
    } catch (e) {
      if (la) {
        loaded.set(fid, { la });
        return { status: "ready", vietnamese: false, vietnameseStatus: networkStatus(e) };
      }
      return { status: networkStatus(e), vietnamese: false };
    }
  }

  const hasVi = !!vi && vi.length > 0;
  loaded.set(fid, hasVi ? { la, vi: vi! } : { la });
  return { status: "ready", vietnamese: hasVi };
}

/**
 * Make the requested faces available, downloading what isn't cached.
 * Returns a status for every request, keyed by faceId.
 */
export async function resolveFaces(reqs: FaceRequest[], cache: FontCache): Promise<Map<string, ResolvedFace>> {
  const out = new Map<string, ResolvedFace>();
  await Promise.all(reqs.map(async (req) => {
    const fid = faceId(req.family, req.weight, req.italic);
    const known = settled.get(fid);
    // A face loaded without its Vietnamese subset is resolved again when
    // Vietnamese text needs it.
    if (known && !(known.status === "ready" && req.needsVietnamese && !known.vietnamese)) {
      out.set(fid, known);
      return;
    }
    let r: ResolvedFace;
    try {
      r = await resolveFace(req, cache);
    } catch (e) {
      r = { status: networkStatus(e), vietnamese: false };
    }
    // Network trouble is retried on the next selection.
    if ((r.status === "ready" || r.status === "unavailable") && !r.vietnameseStatus) settled.set(fid, r);
    out.set(fid, r);
  }));
  return out;
}
