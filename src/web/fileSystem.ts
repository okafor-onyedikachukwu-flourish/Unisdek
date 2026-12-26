/**
 * Unisdek's file store for the web version (the PWA). expo-file-system has no web version, so
 * metro.config.js swaps this in for it on the web. It offers the part of the File / Directory /
 * Paths API the app uses.
 *
 * Files live in memory as Blobs. Files under Paths.document (the scans folder: photos of piles
 * and the waiting list) are also kept in the browser's IndexedDB, so they survive a reload;
 * initWebFiles() loads them back before the app starts. Paths.cache is memory only.
 *
 * A stored file's `uri` is an object URL (blob:…), so <Image> can show it, and new File(uri)
 * finds the file again. Photos from the camera, the picker or the image manipulator arrive as
 * data: or blob: URLs; they are read when first needed.
 */

type Entry = {
  /** The file's content, once known. */
  blob: Blob | null;
  /** Where to fetch the content from, while blob is null (a data: or blob: URL from elsewhere). */
  src: string | null;
  /** The URL that shows the file: an object URL for blob, else src. */
  url: string;
};

const DB_NAME = 'unidesc-files';
const STORE = 'files';
const PERSIST = '/document/';

const files = new Map<string, Entry>();
const dirs = new Set<string>(['/document', '/cache']);
/** URL → path, so new File(uri) finds a stored file. */
const byUrl = new Map<string, string>();
let externalCount = 0;

// ---------------------------------------------------------------------------------------------
// IndexedDB (persistence of /document/…)
// ---------------------------------------------------------------------------------------------

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbPromise ??= new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

async function idb(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest | void): Promise<unknown> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Saving to IndexedDB happens in the background, one change after another. */
let saving: Promise<unknown> = Promise.resolve();
function persist(path: string) {
  if (!path.startsWith(PERSIST)) return;
  saving = saving
    .then(async () => {
      const e = files.get(path);
      if (!e) return idb('readwrite', (s) => s.delete(path));
      const blob = e.blob ?? (e.src ? await (await fetch(e.src)).blob() : null);
      if (!blob) return;
      return idb('readwrite', (s) => s.put(blob, path));
    })
    .catch(() => undefined);
}

/** Loads the files kept in IndexedDB. Call once, before the app starts. */
export async function initWebFiles(): Promise<void> {
  try {
    const keys = ((await idb('readonly', (s) => s.getAllKeys())) ?? []) as string[];
    for (const key of keys) {
      const blob = (await idb('readonly', (s) => s.get(key))) as Blob | undefined;
      if (!blob) continue;
      setEntry(key, { blob, src: null, url: URL.createObjectURL(blob) }, false);
    }
  } catch {
    // No IndexedDB (private browsing in some browsers): files last until the page closes.
  }
}

// ---------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------

function clean(path: string): string {
  const parts: string[] = [];
  for (const p of path.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') parts.pop();
    else parts.push(p);
  }
  return '/' + parts.join('/');
}

function parentOf(path: string) {
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

function isUrl(s: string) {
  return /^(blob:|data:|https?:)/.test(s);
}

/** The path a URI or path stands for. URLs from elsewhere get a place of their own. */
function pathOf(uri: string): string {
  const known = byUrl.get(uri);
  if (known) return known;
  if (uri.startsWith('file://')) return clean(decodeURIComponent(uri.slice('file://'.length)));
  if (isUrl(uri)) {
    const ext = /^data:image\/(\w+)/.exec(uri)?.[1]?.replace('jpeg', 'jpg') ?? 'jpg';
    const path = `/external/${++externalCount}.${ext}`;
    setEntry(path, { blob: null, src: uri, url: uri }, false);
    return path;
  }
  return clean(uri);
}

function setEntry(path: string, e: Entry, save = true) {
  const old = files.get(path);
  if (old && old.url !== e.url) forgetUrl(old);
  files.set(path, e);
  byUrl.set(e.url, path);
  dirs.add(parentOf(path));
  if (save) persist(path);
}

function forgetUrl(e: Entry) {
  if (byUrl.get(e.url) !== undefined) byUrl.delete(e.url);
  if (e.blob && e.url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(e.url);
    } catch {
      // Already gone.
    }
  }
}

function blobEntry(blob: Blob): Entry {
  return { blob, src: null, url: URL.createObjectURL(blob) };
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function dataUrlToBlob(url: string): Blob {
  const comma = url.indexOf(',');
  const head = url.slice(5, comma);
  const type = head.split(';')[0] || 'application/octet-stream';
  const body = url.slice(comma + 1);
  return head.includes(';base64') ? new Blob([base64ToBytes(body) as BlobPart], { type }) : new Blob([decodeURIComponent(body)], { type });
}

function typeFor(path: string) {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return (
    {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      pdf: 'application/pdf',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      csv: 'text/csv',
      db: 'application/x-sqlite3',
    } as Record<string, string>
  )[ext] ?? 'application/octet-stream';
}

async function contentOf(e: Entry): Promise<Blob> {
  if (e.blob) return e.blob;
  if (!e.src) return new Blob([]);
  e.blob = e.src.startsWith('data:') ? dataUrlToBlob(e.src) : await (await fetch(e.src)).blob();
  return e.blob;
}

type Base = Directory | File | string;
const join = (base: Base, name?: string) =>
  name === undefined
    ? typeof base === 'string'
      ? pathOf(base)
      : base.path
    : clean(`${typeof base === 'string' ? pathOf(base) : base.path}/${name}`);

// ---------------------------------------------------------------------------------------------
// File and Directory
// ---------------------------------------------------------------------------------------------

export class File {
  readonly path: string;

  constructor(base: Base, name?: string) {
    this.path = join(base, name);
  }

  get uri(): string {
    return files.get(this.path)?.url ?? `file://${this.path}`;
  }

  get name(): string {
    return this.path.slice(this.path.lastIndexOf('/') + 1);
  }

  get extension(): string {
    const n = this.name;
    return n.includes('.') ? n.slice(n.lastIndexOf('.')) : '';
  }

  get exists(): boolean {
    return files.has(this.path);
  }

  get size(): number {
    return files.get(this.path)?.blob?.size ?? 0;
  }

  get type(): string {
    return typeFor(this.path);
  }

  get parentDirectory(): Directory {
    return new Directory(parentOf(this.path));
  }

  create() {
    if (!files.has(this.path)) setEntry(this.path, blobEntry(new Blob([], { type: typeFor(this.path) })));
  }

  delete() {
    const e = files.get(this.path);
    if (!e) throw new Error(`No file at ${this.path}`);
    files.delete(this.path);
    forgetUrl(e);
    persist(this.path);
  }

  writeSync(data: string | Uint8Array | ArrayBuffer, options?: { encoding?: 'utf8' | 'base64' }) {
    const type = typeFor(this.path);
    const part: BlobPart =
      typeof data === 'string' ? (options?.encoding === 'base64' ? (base64ToBytes(data) as BlobPart) : data) : (data as BlobPart);
    setEntry(this.path, blobEntry(new Blob([part], { type })));
  }

  write(data: string | Uint8Array | ArrayBuffer, options?: { encoding?: 'utf8' | 'base64' }): Promise<void> {
    this.writeSync(data, options);
    return Promise.resolve();
  }

  async bytes(): Promise<Uint8Array> {
    const e = files.get(this.path);
    if (!e) throw new Error(`No file at ${this.path}`);
    return new Uint8Array(await (await contentOf(e)).arrayBuffer());
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return (await this.bytes()).buffer as ArrayBuffer;
  }

  async text(): Promise<string> {
    const e = files.get(this.path);
    if (!e) throw new Error(`No file at ${this.path}`);
    return (await contentOf(e)).text();
  }

  async base64(): Promise<string> {
    const bytes = await this.bytes();
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  /** The file's content as a Blob (web only: for downloads). */
  async blob(): Promise<Blob> {
    const e = files.get(this.path);
    if (!e) throw new Error(`No file at ${this.path}`);
    return contentOf(e);
  }

  private target(to: File | Directory): string {
    return to instanceof Directory ? clean(`${to.path}/${this.name}`) : to.path;
  }

  moveSync(to: File | Directory) {
    const e = files.get(this.path);
    if (!e) throw new Error(`No file at ${this.path}`);
    const dest = this.target(to);
    files.delete(this.path);
    persist(this.path);
    // Keep the same URL: whatever shows the photo goes on showing it.
    setEntry(dest, e);
    (this as { path: string }).path = dest;
  }

  move(to: File | Directory): Promise<void> {
    this.moveSync(to);
    return Promise.resolve();
  }

  copySync(to: File | Directory) {
    const e = files.get(this.path);
    if (!e) throw new Error(`No file at ${this.path}`);
    const dest = this.target(to);
    setEntry(dest, e.blob ? blobEntry(e.blob) : { blob: null, src: e.src, url: e.src ?? e.url });
  }

  copy(to: File | Directory): Promise<void> {
    this.copySync(to);
    return Promise.resolve();
  }
}

export class Directory {
  readonly path: string;

  constructor(base: Base, name?: string) {
    this.path = join(base, name);
  }

  get uri(): string {
    return `file://${this.path}/`;
  }

  get name(): string {
    return this.path.slice(this.path.lastIndexOf('/') + 1);
  }

  get exists(): boolean {
    if (dirs.has(this.path)) return true;
    const prefix = this.path + '/';
    for (const p of files.keys()) if (p.startsWith(prefix)) return true;
    return false;
  }

  get parentDirectory(): Directory {
    return new Directory(parentOf(this.path));
  }

  create(_options?: { intermediates?: boolean; idempotent?: boolean }) {
    let p = this.path;
    while (p && p !== '/') {
      dirs.add(p);
      p = parentOf(p);
    }
  }

  delete() {
    const prefix = this.path + '/';
    for (const p of [...files.keys()]) if (p.startsWith(prefix)) new File(p).delete();
    for (const d of [...dirs]) if (d === this.path || d.startsWith(prefix)) dirs.delete(d);
  }

  list(): (File | Directory)[] {
    const prefix = this.path + '/';
    const out: (File | Directory)[] = [];
    for (const p of files.keys()) if (p.startsWith(prefix) && !p.slice(prefix.length).includes('/')) out.push(new File(p));
    for (const d of dirs) if (d.startsWith(prefix) && !d.slice(prefix.length).includes('/')) out.push(new Directory(d));
    return out;
  }
}

export const Paths = {
  get document() {
    return new Directory('/document');
  },
  get cache() {
    return new Directory('/cache');
  },
};

export default { File, Directory, Paths };
