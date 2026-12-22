import { create } from "zustand";
import {
  type PackManifest,
  type Release,
  checkForUpdates,
  compareVersions,
  downloadPack,
  fetchManifest,
  PackError,
  readManifest,
} from "./packs";

/**
 * The Soul Mark theme pack in this app: new Glass pictures and looks from Soul
 * Mark Themes, with no app update. The steps (check, read, download, check
 * every sha256) are Soul Mark's own (packs.ts, copied unchanged); this keeps
 * the downloaded pack in IndexedDB on this device and says what the Appearance
 * settings show. Nothing downloads until the person clicks Download.
 */

/** The pack this app's own pictures come from (public/glass). */
export const BUILT_IN_PACK = "1.0.0";

const DB_NAME = "soul-mark-packs";
const LAST_CHECK_KEY = "artcraft-soul-mark-pack-check";
const DAY_MS = 24 * 60 * 60 * 1000;

export type PackStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "up-to-date" }
  | { kind: "available"; tag: string; manifest: PackManifest; notes: string }
  | { kind: "downloading"; done: number; total: number }
  | { kind: "installed"; version: string }
  | { kind: "failed"; message: string };

interface Installed {
  manifest: PackManifest;
  /** An object URL for each file, by its path in the pack. */
  urls: Record<string, string>;
}

interface PackStore {
  installed: Installed | null;
  status: PackStatus;
  /** A newer Soul Mark engine than this app has; it comes with an app update. */
  newerEngine: Release | null;
  load: () => Promise<void>;
  check: (force: boolean) => Promise<void>;
  download: () => Promise<void>;
  remove: () => Promise<void>;
}

export const usePackStore = create<PackStore>()((set, get) => ({
  installed: null,
  status: { kind: "idle" },
  newerEngine: null,

  load: async () => {
    try {
      const saved = await readSaved();
      if (saved) set({ installed: saved });
    } catch {
      // No IndexedDB (a private window, say): the built-in pictures are used.
    }
  },

  check: async (force) => {
    const now = Date.now();
    if (!force && now - lastCheck() < DAY_MS) return;
    const busy = get().status.kind;
    if (busy === "checking" || busy === "downloading") return;
    set({ status: { kind: "checking" } });
    try {
      const have = get().installed?.manifest.version ?? BUILT_IN_PACK;
      const updates = await checkForUpdates({ pack: have });
      rememberCheck(now);
      set({ newerEngine: updates.engine?.newer ? updates.engine : null });
      const pack = updates.pack;
      if (!pack || compareVersions(pack.version, have) <= 0) {
        set({ status: { kind: "up-to-date" } });
        return;
      }
      const manifest = await fetchManifest(pack.tag);
      set({
        status: { kind: "available", tag: pack.tag, manifest, notes: pack.notes },
      });
    } catch (e) {
      set({
        status: force
          ? { kind: "failed", message: messageOf(e) }
          : { kind: "idle" },
      });
    }
  },

  download: async () => {
    const found = get().status;
    if (found.kind !== "available") return;
    set({
      status: { kind: "downloading", done: 0, total: found.manifest.files.length },
    });
    try {
      const files = await downloadPack(found.tag, found.manifest, {
        onProgress: (done, total) =>
          set({ status: { kind: "downloading", done, total } }),
      });
      await save(found.manifest, files);
      const saved = await readSaved();
      revoke(get().installed);
      set({
        installed: saved,
        status: { kind: "installed", version: found.manifest.version },
      });
    } catch (e) {
      set({ status: { kind: "failed", message: messageOf(e) } });
    }
  },

  remove: async () => {
    try {
      await clearSaved();
    } catch {
      // Nothing saved: nothing to remove.
    }
    revoke(get().installed);
    set({ installed: null, status: { kind: "idle" } });
  },
}));

/** The downloaded pack's file for a Glass picture, sized for this window; null to use the built-in one. */
export function packPictureUrl(id: string): string | null {
  const installed = usePackStore.getState().installed;
  const picture = installed?.manifest.pictures.find((p) => p.id === id);
  if (!installed || !picture) return null;
  const tall = window.innerHeight > window.innerWidth;
  return installed.urls[tall ? picture.tall : picture.wide] ?? null;
}

/** The family a pack look's theme code opens, or null for a code this app doesn't know yet. */
export function familyOfCode(
  code: string,
): "soul-mark" | "gradients" | "neon" | "glass" | null {
  const head = code.trim().slice(0, 4).toUpperCase();
  return head === "SM1-"
    ? "soul-mark"
    : head === "SM2-"
      ? "gradients"
      : head === "SM3-"
        ? "neon"
        : head === "SM4-"
          ? "glass"
          : null;
}

/** Megabytes to download, to one decimal place. */
export function packMegabytes(manifest: PackManifest): string {
  return (manifest.files.reduce((a, f) => a + f.bytes, 0) / 1e6).toFixed(1);
}

function messageOf(e: unknown): string {
  return e instanceof PackError
    ? e.message
    : "The pack couldn't be downloaded. Nothing was changed.";
}

function lastCheck(): number {
  try {
    return Number(localStorage.getItem(LAST_CHECK_KEY)) || 0;
  } catch {
    return 0;
  }
}

function rememberCheck(now: number) {
  try {
    localStorage.setItem(LAST_CHECK_KEY, String(now));
  } catch {
    // No storage: the next visit checks again, which is fine.
  }
}

function revoke(installed: Installed | null) {
  for (const url of Object.values(installed?.urls ?? {})) URL.revokeObjectURL(url);
}

// ── IndexedDB: one store for the manifest, one for the files ─────────────────

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("meta");
      req.result.createObjectStore("files");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Saves a whole pack in one transaction: all of it, or none. */
async function save(manifest: PackManifest, files: Map<string, Uint8Array>) {
  const db = await openDb();
  const tx = db.transaction(["meta", "files"], "readwrite");
  tx.objectStore("files").clear();
  for (const [path, bytes] of files) {
    tx.objectStore("files").put(new Blob([bytes as BlobPart], { type: mime(path) }), path);
  }
  tx.objectStore("meta").put(manifest, "current");
  await done(tx);
  db.close();
}

async function readSaved(): Promise<Installed | null> {
  const db = await openDb();
  const tx = db.transaction(["meta", "files"], "readonly");
  const get = <T>(store: string, key: string) =>
    new Promise<T | undefined>((resolve, reject) => {
      const r = tx.objectStore(store).get(key);
      r.onsuccess = () => resolve(r.result as T | undefined);
      r.onerror = () => reject(r.error);
    });
  const raw = await get<unknown>("meta", "current");
  if (!raw) {
    db.close();
    return null;
  }
  const manifest = readManifest(raw);
  const urls: Record<string, string> = {};
  for (const f of manifest.files) {
    const blob = await get<Blob>("files", f.path);
    if (blob) urls[f.path] = URL.createObjectURL(blob);
  }
  db.close();
  return { manifest, urls };
}

async function clearSaved() {
  const db = await openDb();
  const tx = db.transaction(["meta", "files"], "readwrite");
  tx.objectStore("meta").clear();
  tx.objectStore("files").clear();
  await done(tx);
  db.close();
}

function mime(path: string): string {
  return path.endsWith(".png")
    ? "image/png"
    : path.endsWith(".webp")
      ? "image/webp"
      : "image/jpeg";
}
