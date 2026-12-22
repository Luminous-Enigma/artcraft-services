// Soul Mark theme packs and engine releases: how an app checks the Soul Mark Themes repo for
// something newer, and how it downloads a pack safely. Framework-free; it needs only fetch and
// crypto.subtle, which browsers, Node 22 and Tauri's web view all have. Android has the same
// steps in Kotlin (adapters/android/kotlin/SoulMarkPacks.kt).
//
// A theme pack holds pictures and ready-made looks (theme codes). It never holds code: the engine
// that keeps text readable only changes with an app update. Readability never depends on a pack:
// Glass is measured over pure black and pure white, so any picture is safe behind it, and every
// look is a theme code the app's own engine composes and guards.
//
// The steps, each one the person's choice:
//   1. checkForUpdates(): asks GitHub for the newest pack-v* and engine-v* releases.
//   2. fetchManifest(tag): the pack's list of contents, with a sha256 fingerprint for every file.
//   3. downloadPack(): fetches every file and checks every fingerprint. Only when all match does it
//      hand the files back to be saved; one bad file and nothing is kept.
import { decodeGlass } from "./glass";
import { GLASS_PICTURES } from "./glass-presets";
import { decodeNeon } from "./neon";
import { decodeSeeds } from "./soul-mark";
import { ENGINE_VERSION } from "./version";

export { ENGINE_VERSION };

/** Where Soul Mark lives, for links in an app's About and for update checks. */
export const SOUL_MARK_REPO = "Luminous-Enigma/Soul-Mark-Themes";
export const SOUL_MARK_REPO_URL = `https://github.com/${SOUL_MARK_REPO}`;
export const SOUL_MARK_RELEASES_URL = `${SOUL_MARK_REPO_URL}/releases`;
/** GitHub's list of releases (allows any web page to read it, 60 checks an hour per address). */
export const RELEASES_API_URL = `https://api.github.com/repos/${SOUL_MARK_REPO}/releases?per_page=100`;
/** The pack's folder in the repo; files are read at the release's tag, so they never change under it. */
export const PACK_DIR = "soul-mark/v2/packs";
/** The manifest format this engine reads. A pack in a newer format asks for an app update. */
export const PACK_FORMAT = 1;
/** Limits that keep a pack small and its paths safe to save. */
export const PACK_LIMITS = { files: 400, fileBytes: 3_000_000, totalBytes: 150_000_000 };

export type ReleaseKind = "pack" | "engine";

export interface PackPicture {
  /** The id a Glass theme code names (SM4-…-<id>-…). */
  id: string;
  name: string;
  /** Light or dark: which glass it suits first. Readability never depends on it. */
  tone: "light" | "dark";
  /** The picture for wide screens and for tall ones (paths inside the pack). */
  wide: string;
  tall: string;
}

export interface PackLook {
  name: string;
  /** A Soul Mark theme code: SM1 to SM4 today. */
  code: string;
}

export interface PackFile {
  path: string;
  bytes: number;
  sha256: string;
}

export interface PackManifest {
  format: number;
  version: string;
  /** The oldest engine that shows everything in this pack. */
  engine: string;
  notes: string;
  pictures: PackPicture[];
  looks: PackLook[];
  files: PackFile[];
}

export interface Release {
  kind: ReleaseKind;
  tag: string;
  version: string;
  /** The release's page on GitHub. */
  url: string;
  notes: string;
}

export interface UpdateCheck {
  pack: (Release & { newer: boolean }) | null;
  engine: (Release & { newer: boolean }) | null;
}

/** A pack problem, in words a person can read. Nothing from the pack is kept when one is thrown. */
export class PackError extends Error {}

type Fetch = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** The same rule Glass's theme code uses for a picture's id. */
const PICTURE_ID = /^[a-z0-9]+(?:-[a-z][a-z0-9]*)*$/;
const FILE_PATH = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*\.(?:jpg|jpeg|png|webp)$/;
const BUILT_IN_PICTURES = new Set(GLASS_PICTURES.map((p) => p.id));

/** Compares two versions like "1.2.0": below 0 when a is older, 0 when the same, above 0 when newer. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

export function parseVersion(v: string): [number, number, number] {
  const m = SEMVER.exec(v.trim().replace(/^v/, ""));
  if (!m) throw new PackError(`"${v}" is not a version like 1.2.0.`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** The newest published (not draft, not pre-release) release of a kind, from GitHub's release list. */
export function newestRelease(releases: unknown, kind: ReleaseKind): Release | null {
  if (!Array.isArray(releases)) return null;
  const prefix = `${kind}-v`;
  let best: Release | null = null;
  for (const r of releases) {
    if (!r || typeof r !== "object") continue;
    const { tag_name, draft, prerelease, html_url, body } = r as Record<string, unknown>;
    if (typeof tag_name !== "string" || !tag_name.startsWith(prefix) || draft || prerelease) continue;
    const version = tag_name.slice(prefix.length);
    if (!SEMVER.test(version)) continue;
    if (best && compareVersions(version, best.version) <= 0) continue;
    best = {
      kind,
      tag: tag_name,
      version,
      url: typeof html_url === "string" ? html_url : `${SOUL_MARK_RELEASES_URL}/tag/${tag_name}`,
      notes: typeof body === "string" ? body : "",
    };
  }
  return best;
}

/**
 * Asks the repo for its newest pack and engine. `current` is what the app has now; leave one out
 * to only learn the newest. Throws PackError when GitHub can't be reached; the app keeps what it has.
 */
export async function checkForUpdates(
  current: { pack?: string; engine?: string },
  fetchFn: Fetch = globalThis.fetch as unknown as Fetch,
): Promise<UpdateCheck> {
  const releases = await getJson(RELEASES_API_URL, fetchFn);
  const mark = (r: Release | null, have?: string) =>
    r ? { ...r, newer: have === undefined || compareVersions(r.version, have) > 0 } : null;
  return {
    pack: mark(newestRelease(releases, "pack"), current.pack),
    engine: mark(newestRelease(releases, "engine"), current.engine ?? ENGINE_VERSION),
  };
}

/** The raw address of a file in the pack at a release's tag. */
export function packFileUrl(tag: string, path: string): string {
  return `https://raw.githubusercontent.com/${SOUL_MARK_REPO}/${encodeURIComponent(tag)}/${PACK_DIR}/${path}`;
}

/** Downloads and reads a release's manifest. */
export async function fetchManifest(tag: string, fetchFn: Fetch = globalThis.fetch as unknown as Fetch): Promise<PackManifest> {
  const manifest = readManifest(await getJson(packFileUrl(tag, "manifest.json"), fetchFn));
  if (`pack-v${manifest.version}` !== tag) throw new PackError(`The pack at ${tag} says it is version ${manifest.version}.`);
  return manifest;
}

/**
 * Reads a manifest and checks it before anything is downloaded: safe paths, a fingerprint and
 * size for every file, every picture's two files listed, every look a theme code.
 */
export function readManifest(raw: unknown): PackManifest {
  const m = raw as Partial<PackManifest> | null;
  if (!m || typeof m !== "object") throw new PackError("The pack's list of contents is not readable.");
  if (m.format !== PACK_FORMAT) {
    throw new PackError(
      typeof m.format === "number" && m.format > PACK_FORMAT
        ? "This pack needs a newer version of the app."
        : "The pack's list of contents is not in a format this app knows.",
    );
  }
  if (typeof m.version !== "string" || !SEMVER.test(m.version)) throw new PackError("The pack has no version.");
  if (typeof m.engine !== "string" || !SEMVER.test(m.engine)) throw new PackError("The pack doesn't say which engine it needs.");
  if (!Array.isArray(m.files) || !Array.isArray(m.pictures) || !Array.isArray(m.looks)) {
    throw new PackError("The pack's list of contents is missing a part.");
  }
  if (m.files.length > PACK_LIMITS.files) throw new PackError("The pack has too many files.");
  const files = new Map<string, PackFile>();
  let total = 0;
  for (const f of m.files) {
    if (!f || typeof f.path !== "string" || !FILE_PATH.test(f.path)) throw new PackError("A file in the pack has an unsafe name.");
    if (typeof f.sha256 !== "string" || !SHA256.test(f.sha256)) throw new PackError(`${f.path} has no fingerprint.`);
    if (!Number.isInteger(f.bytes) || f.bytes <= 0 || f.bytes > PACK_LIMITS.fileBytes) throw new PackError(`${f.path} is too large.`);
    if (files.has(f.path)) throw new PackError(`${f.path} is listed twice.`);
    files.set(f.path, { path: f.path, bytes: f.bytes, sha256: f.sha256 });
    total += f.bytes;
  }
  if (total > PACK_LIMITS.totalBytes) throw new PackError("The pack is too large.");
  const ids = new Set<string>();
  const pictures = m.pictures.map((p): PackPicture => {
    if (!p || typeof p.id !== "string" || !PICTURE_ID.test(p.id)) throw new PackError("A picture in the pack has an unusable id.");
    if (ids.has(p.id)) throw new PackError(`The picture ${p.id} is listed twice.`);
    ids.add(p.id);
    if (typeof p.name !== "string" || !p.name.trim()) throw new PackError(`The picture ${p.id} has no name.`);
    if (p.tone !== "light" && p.tone !== "dark") throw new PackError(`The picture ${p.id} is neither light nor dark.`);
    for (const side of [p.wide, p.tall]) {
      if (typeof side !== "string" || !files.has(side)) throw new PackError(`The picture ${p.id} is missing a file.`);
    }
    return { id: p.id, name: p.name.trim(), tone: p.tone, wide: p.wide, tall: p.tall };
  });
  const looks = m.looks.map((l): PackLook => {
    if (!l || typeof l.name !== "string" || !l.name.trim() || typeof l.code !== "string") {
      throw new PackError("A look in the pack has no name or theme code.");
    }
    return { name: l.name.trim(), code: l.code.trim() };
  });
  return {
    format: m.format,
    version: m.version,
    engine: m.engine,
    notes: typeof m.notes === "string" ? m.notes : "",
    pictures,
    looks,
    files: [...files.values()],
  };
}

/** True when this pack needs a newer engine than the app has: the app shows what it can. */
export function needsNewerEngine(manifest: PackManifest, engine: string = ENGINE_VERSION): boolean {
  return compareVersions(manifest.engine, engine) > 0;
}

/**
 * Which of a pack's looks this engine can show: a theme code it decodes, over a picture it has
 * (built in or in the pack). The rest wait for an app update; they never break the app.
 */
export function usableLooks(manifest: PackManifest): { usable: PackLook[]; later: PackLook[] } {
  const pictures = new Set([...BUILT_IN_PICTURES, ...manifest.pictures.map((p) => p.id)]);
  const usable: PackLook[] = [];
  const later: PackLook[] = [];
  for (const look of manifest.looks) {
    const glass = /^SM4-/i.test(look.code) ? decodeGlass(look.code) : null;
    const ok = glass
      ? pictures.has(glass.picture)
      : /^SM3-/i.test(look.code)
        ? !!decodeNeon(look.code)
        : /^SM[12]-/i.test(look.code)
          ? !!decodeSeeds(look.code)
          : false;
    (ok ? usable : later).push(look);
  }
  return { usable, later };
}

/**
 * Downloads every file the app doesn't already have and checks each one's fingerprint and size.
 * Returns them all only when every file matches, so the app saves a whole pack or nothing.
 * `have(file)` lets the app skip files it already holds with the same fingerprint.
 */
export async function downloadPack(
  tag: string,
  manifest: PackManifest,
  options: {
    fetch?: Fetch;
    have?: (file: PackFile) => boolean | Promise<boolean>;
    onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<Map<string, Uint8Array>> {
  const fetchFn = options.fetch ?? (globalThis.fetch as unknown as Fetch);
  const wanted: PackFile[] = [];
  for (const f of manifest.files) if (!(await options.have?.(f))) wanted.push(f);
  const out = new Map<string, Uint8Array>();
  let done = 0;
  for (const f of wanted) {
    const res = await safeFetch(packFileUrl(tag, f.path), fetchFn);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength !== f.bytes) throw new PackError(`${f.path} didn't download whole. Nothing was changed.`);
    if ((await sha256Hex(bytes)) !== f.sha256) {
      throw new PackError(`${f.path} doesn't match its fingerprint. Nothing was changed.`);
    }
    out.set(f.path, bytes);
    options.onProgress?.(++done, wanted.length);
  }
  return out;
}

/** The sha256 of some bytes, as lowercase hex. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function getJson(url: string, fetchFn: Fetch): Promise<unknown> {
  const res = await safeFetch(url, fetchFn);
  try {
    return await res.json();
  } catch {
    throw new PackError("Soul Mark Themes sent something unreadable. Try again later.");
  }
}

async function safeFetch(url: string, fetchFn: Fetch) {
  let res: Awaited<ReturnType<Fetch>>;
  try {
    res = await fetchFn(url);
  } catch {
    throw new PackError("Can't reach Soul Mark Themes right now. Check the connection and try again.");
  }
  if (!res.ok) {
    throw new PackError(
      res.status === 403 || res.status === 429
        ? "GitHub asked to wait before checking again. Try again in an hour."
        : `Soul Mark Themes answered with an error (${res.status}). Try again later.`,
    );
  }
  return res;
}
