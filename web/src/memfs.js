// Sistema de arquivos virtual guardado no IndexedDB do navegador.
//
// O código do app desktop (src/main/vault.js e src/main/anki.js) usa `fs` do Node.
// Na versão web, `fs` aponta para este módulo: os arquivos ficam em memória para
// leitura rápida (inclusive as chamadas síncronas existsSync/readFileSync) e cada
// escrita é gravada no IndexedDB antes de a promessa terminar.
//
// Registro no IndexedDB (store "fs", chave "path"):
//   { path: '/vault/Assunto/Cartão [1].md', type: 'file', data: string | Uint8Array, mtime }
//   { path: '/vault/Assunto', type: 'dir', mtime }
import { Buffer } from 'buffer';

const DB_NAME = 'flashcards-menta';
const DB_VERSION = 1;
const STORE = 'fs';

const files = new Map(); // path -> { data, mtime }
const dirs = new Map(); // path -> mtime
const children = new Map(); // dir -> Set(nome)
const listeners = new Set();
let db = null;
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('flashcards-menta-fs') : null;

// ---------- Caminhos ----------
function norm(p) {
  const parts = [];
  for (const seg of String(p).replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return '/' + parts.join('/');
}
function parentOf(p) {
  const i = p.lastIndexOf('/');
  return i <= 0 ? '/' : p.slice(0, i);
}
function baseOf(p) {
  return p.slice(p.lastIndexOf('/') + 1);
}
function fsError(code, syscall, p) {
  const e = new Error(`${code}: ${syscall} '${p}'`);
  e.code = code;
  e.syscall = syscall;
  e.path = p;
  return e;
}

// ---------- Índice em memória ----------
function link(p) {
  if (p === '/') return;
  const parent = parentOf(p);
  if (!children.has(parent)) children.set(parent, new Set());
  children.get(parent).add(baseOf(p));
}
function unlinkIndex(p) {
  const set = children.get(parentOf(p));
  if (set) set.delete(baseOf(p));
}
function memDir(p, mtime = Date.now()) {
  if (p === '/' || dirs.has(p)) return [];
  const created = memDir(parentOf(p), mtime);
  dirs.set(p, mtime);
  link(p);
  created.push(p);
  return created;
}
function descendants(p) {
  const out = [];
  const prefix = p === '/' ? '/' : p + '/';
  for (const k of files.keys()) if (k.startsWith(prefix)) out.push(k);
  for (const k of dirs.keys()) if (k.startsWith(prefix)) out.push(k);
  return out;
}

// ---------- IndexedDB ----------
function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function openDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'path' });
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('Feche as outras abas do Flashcards e recarregue a página.'));
  });
}
/** Aplica escritas e remoções numa única transação e espera o commit. */
function persist(puts, deletes = [], remote = false) {
  if (!db) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const st = tx.objectStore(STORE);
    for (const p of deletes) st.delete(p);
    for (const p of puts) {
      if (files.has(p)) {
        const f = files.get(p);
        st.put({ path: p, type: 'file', data: f.data, mtime: f.mtime });
      } else if (dirs.has(p)) {
        st.put({ path: p, type: 'dir', mtime: dirs.get(p) });
      }
    }
    tx.oncomplete = () => {
      if (channel) channel.postMessage({ changed: true });
      notify(remote);
      resolve();
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Não foi possível salvar no navegador (espaço cheio?)'));
  });
}
async function loadAll() {
  files.clear();
  dirs.clear();
  children.clear();
  const all = await req(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
  for (const r of all) {
    if (r.type === 'dir') memDir(r.path, r.mtime);
  }
  for (const r of all) {
    if (r.type !== 'file') continue;
    memDir(parentOf(r.path), r.mtime);
    files.set(r.path, { data: r.data, mtime: r.mtime });
    link(r.path);
  }
}
// remote = true quando a mudança veio de outra aba
function notify(remote) {
  for (const fn of listeners) {
    try { fn({ remote }); } catch (_) { /* ignora */ }
  }
}

export async function init() {
  if (db) db.close();
  db = await openDb();
  await loadAll();
  // Outra aba salvou algo: recarrega a cópia em memória.
  if (channel) {
    channel.onmessage = async () => {
      await loadAll().catch(() => {});
      notify(true);
    };
  }
}
export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export async function getMeta(key) {
  return req(db.transaction('meta', 'readonly').objectStore('meta').get(key));
}
export async function setMeta(key, value) {
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(value, key);
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
}

// ---------- API no estilo do Node ----------
class Dirent {
  constructor(name, dir) { this.name = name; this._dir = dir; }
  isFile() { return !this._dir; }
  isDirectory() { return this._dir; }
}

function toStored(data, encoding) {
  if (typeof data === 'string') return encoding && encoding !== 'utf8' && encoding !== 'utf-8' ? new Uint8Array(Buffer.from(data, encoding)) : data;
  if (data instanceof Uint8Array) return new Uint8Array(data); // cópia (Buffer também é Uint8Array)
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
  return String(data);
}
function fromStored(data, encoding) {
  const enc = typeof encoding === 'object' && encoding ? encoding.encoding : encoding;
  if (enc) return typeof data === 'string' ? data : new TextDecoder().decode(data);
  return typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
}

export function existsSync(p) {
  const n = norm(p);
  return n === '/' || files.has(n) || dirs.has(n);
}
export function readFileSync(p, encoding) {
  const n = norm(p);
  if (!files.has(n)) throw fsError('ENOENT', 'open', n);
  return fromStored(files.get(n).data, encoding);
}
export function readdirSync(p, opts = {}) {
  const n = norm(p);
  if (n !== '/' && !dirs.has(n)) throw fsError('ENOENT', 'scandir', n);
  const names = [...(children.get(n) || [])].sort();
  if (!opts.withFileTypes) return names;
  return names.map((name) => new Dirent(name, dirs.has(n === '/' ? '/' + name : n + '/' + name)));
}
export function statSync(p) {
  const n = norm(p);
  if (files.has(n)) {
    const f = files.get(n);
    const size = typeof f.data === 'string' ? new TextEncoder().encode(f.data).length : f.data.length;
    return { mtimeMs: f.mtime, size, isFile: () => true, isDirectory: () => false };
  }
  if (n === '/' || dirs.has(n)) return { mtimeMs: dirs.get(n) || 0, size: 0, isFile: () => false, isDirectory: () => true };
  throw fsError('ENOENT', 'stat', n);
}

export const promises = {
  async mkdir(p, opts = {}) {
    const n = norm(p);
    if (files.has(n)) throw fsError('EEXIST', 'mkdir', n);
    if (dirs.has(n)) {
      if (opts.recursive) return undefined;
      throw fsError('EEXIST', 'mkdir', n);
    }
    if (!opts.recursive && parentOf(n) !== '/' && !dirs.has(parentOf(n))) throw fsError('ENOENT', 'mkdir', n);
    const created = memDir(n);
    await persist(created);
    return created[0];
  },
  async readdir(p, opts) { return readdirSync(p, opts); },
  async readFile(p, encoding) { return readFileSync(p, encoding); },
  async stat(p) { return statSync(p); },
  async writeFile(p, data, encoding) {
    const n = norm(p);
    if (dirs.has(n)) throw fsError('EISDIR', 'open', n);
    const created = memDir(parentOf(n));
    files.set(n, { data: toStored(data, encoding), mtime: Date.now() });
    link(n);
    await persist([...created, n]);
  },
  async unlink(p) {
    const n = norm(p);
    if (!files.has(n)) throw fsError('ENOENT', 'unlink', n);
    files.delete(n);
    unlinkIndex(n);
    await persist([], [n]);
  },
  async rename(from, to) {
    const a = norm(from);
    const b = norm(to);
    if (a === b) return;
    if (!existsSync(a)) throw fsError('ENOENT', 'rename', a);
    if ((b + '/').startsWith(a + '/')) throw fsError('EINVAL', 'rename', a);
    const deletes = [];
    const puts = memDir(parentOf(b));
    const move = (src) => {
      const dst = b + src.slice(a.length);
      if (files.has(src)) {
        files.set(dst, files.get(src));
        files.delete(src);
      } else {
        dirs.set(dst, dirs.get(src));
        dirs.delete(src);
        const kids = children.get(src);
        children.delete(src);
        if (kids) children.set(dst, kids);
      }
      unlinkIndex(src);
      link(dst);
      deletes.push(src);
      puts.push(dst);
    };
    // Um rename de pasta case-insensitive ("a" -> "A") tem de soltar o destino antes.
    const subtree = descendants(a).sort((x, y) => x.length - y.length);
    if (files.has(b)) { files.delete(b); unlinkIndex(b); }
    move(a);
    for (const p of subtree) move(p);
    const keep = new Set(puts);
    await persist(puts, deletes.filter((d) => !keep.has(d)));
  },
  async rm(p, opts = {}) {
    const n = norm(p);
    if (!existsSync(n)) {
      if (opts.force) return;
      throw fsError('ENOENT', 'rm', n);
    }
    const gone = [n, ...descendants(n)];
    for (const g of gone) {
      files.delete(g);
      dirs.delete(g);
      children.delete(g);
      unlinkIndex(g);
    }
    await persist([], gone);
  },
};

/** Todos os arquivos sob um caminho (para backup). */
export function listFiles(root) {
  const prefix = norm(root) + '/';
  const out = [];
  for (const [p, f] of files) if (p.startsWith(prefix)) out.push({ path: p.slice(prefix.length), data: f.data, mtime: f.mtime });
  return out;
}
/** Substitui uma árvore inteira (importação) numa transação só. */
export async function replaceTree(root, entries) {
  const r = norm(root);
  const old = [r, ...descendants(r)];
  for (const g of old) {
    files.delete(g);
    dirs.delete(g);
    children.delete(g);
    unlinkIndex(g);
  }
  const puts = memDir(r);
  for (const { path, data } of entries) {
    const n = norm(r + '/' + path);
    puts.push(...memDir(parentOf(n)));
    files.set(n, { data: toStored(data), mtime: Date.now() });
    link(n);
    puts.push(n);
  }
  const keep = new Set(puts);
  await persist(puts, old.filter((p) => !keep.has(p)));
}
/**
 * Aplica mudanças vindas da nuvem numa transação só. Avisa os ouvintes como
 * mudança "remota", para a interface recarregar sem disparar outra sincronização.
 */
export async function applyChanges(writes, removes = []) {
  const puts = [];
  const gone = [];
  for (const p of removes) {
    const n = norm(p);
    if (!files.has(n)) continue;
    files.delete(n);
    unlinkIndex(n);
    gone.push(n);
  }
  for (const { path, data } of writes) {
    const n = norm(path);
    puts.push(...memDir(parentOf(n)));
    files.set(n, { data: toStored(data), mtime: Date.now() });
    link(n);
    puts.push(n);
  }
  if (!puts.length && !gone.length) return;
  await persist(puts, gone, true);
}
export function fileData(p) {
  const f = files.get(norm(p));
  return f ? f : null;
}

export default { promises, existsSync, readFileSync, readdirSync, statSync };
