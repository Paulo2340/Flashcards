// Sincronização do vault com a nuvem, arquivo por arquivo.
//
// O vault local (memfs/IndexedDB) continua sendo a fonte do app: tudo funciona
// offline, e a sincronização roda por cima, em duas etapas:
//
//   1. puxar: lê da nuvem o que mudou desde a última vez (cursor = updated_at)
//   2. enviar: manda o que mudou aqui desde a última sincronização
//
// Para saber "o que mudou", guardamos a "base": o hash de cada arquivo na última
// vez em que local e nuvem estavam iguais. Para cada arquivo:
//   local == base  e nuvem != base  -> mudou só na nuvem: baixa
//   local != base  e nuvem == base  -> mudou só aqui: envia
//   os dois mudaram                 -> fica a versão salva por último
// Exclusões viram registros com deleted = true, para chegar aos outros aparelhos.
//
// `remote` é a nuvem (Supabase em remote-supabase.js; um falso nos testes):
//   userId
//   list(since)                 -> [{ path, content, is_binary, hash, size, deleted, updated_at }]
//   upsert(rows)                -> grava linhas (mesmo formato, sem updated_at)
//   uploadBlob(hash, bytes, type), downloadBlob(hash) -> Uint8Array
import { createHash } from './shims/crypto.js';

const OVERLAP_MS = 60 * 1000; // relê um minuto antes do cursor (transações simultâneas)
const CHUNK = 200;
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
};

const enc = new TextEncoder();
const hashCache = new Map(); // path -> { data, hash }

function hashOf(path, data) {
  const c = hashCache.get(path);
  if (c && c.data === data) return c.hash;
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  const hash = createHash('sha1').update(bytes).digest('hex');
  hashCache.set(path, { data, hash });
  return hash;
}

/**
 * @param {object} o
 * @param {object} o.remote
 * @param {object} o.fs        memfs (listFiles, applyChanges, replaceTree, getMeta, setMeta)
 * @param {string} o.root      raiz do vault no memfs ('/vault')
 * @param {(path: string) => boolean} o.skip  caminhos que não sincronizam (lixeira)
 */
export function createSync({ remote, fs, root, skip = () => false }) {
  const metaKey = 'sync:' + remote.userId;
  let running = null;
  let again = false;

  async function loadState() {
    return (await fs.getMeta(metaKey)) || { base: {}, cursor: null, lastSync: null };
  }
  function localFiles() {
    const map = new Map();
    for (const f of fs.listFiles(root)) if (!skip(f.path)) map.set(f.path, f);
    return map;
  }

  /** Mudanças locais ainda não enviadas. */
  async function pendingCount() {
    const state = await loadState();
    const local = localFiles();
    let n = 0;
    for (const [p, f] of local) if (state.base[p] !== hashOf(p, f.data)) n++;
    for (const p of Object.keys(state.base)) if (!local.has(p)) n++;
    return n;
  }

  /** Primeira vez desta conta neste navegador: há cartões dos dois lados? */
  async function firstSyncInfo() {
    const state = await fs.getMeta(metaKey);
    if (state) return null;
    const rows = (await remote.list(null)).filter((r) => !r.deleted && !skip(r.path));
    const count = (list) => list.filter((p) => p.toLowerCase().endsWith('.md')).length;
    return {
      remoteCards: count(rows.map((r) => r.path)),
      localCards: count([...localFiles().keys()]),
      rows,
    };
  }

  /** Resolve a primeira sincronização: 'merge' (junta), 'remote' (usa a nuvem) ou 'local' (usa este navegador). */
  async function startWith(choice, info) {
    const state = { base: {}, cursor: null, lastSync: null };
    if (choice === 'remote') {
      await fs.replaceTree(root, fs.listFiles(root).filter((f) => skip(f.path)));
    } else if (choice === 'local') {
      // Finge que a nuvem já estava sincronizada: o que não existe aqui vira exclusão,
      // e o que é diferente aqui é enviado por cima.
      for (const r of info.rows) state.base[r.path] = r.hash;
      state.cursor = info.rows.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), '') || null;
    }
    await fs.setMeta(metaKey, state);
  }

  async function pull(state, report) {
    const since = state.cursor ? new Date(Date.parse(state.cursor) - OVERLAP_MS).toISOString() : null;
    const rows = await remote.list(since);
    const latest = new Map();
    for (const r of rows) {
      if (skip(r.path)) continue;
      const prev = latest.get(r.path);
      if (!prev || r.updated_at >= prev.updated_at) latest.set(r.path, r);
      if (!state.cursor || r.updated_at > state.cursor) state.cursor = r.updated_at;
    }
    const local = localFiles();
    const writes = [];
    const removes = [];
    for (const r of latest.values()) {
      const f = local.get(r.path);
      const lh = f ? hashOf(r.path, f.data) : null;
      const bh = state.base[r.path] || null;
      if (r.deleted) {
        if (lh === null) delete state.base[r.path];
        else if (lh === bh) { removes.push(root + '/' + r.path); delete state.base[r.path]; }
        // senão: foi alterado aqui depois de excluído lá; a versão daqui volta para a nuvem
        continue;
      }
      if (lh === r.hash) { state.base[r.path] = r.hash; continue; }
      if (r.hash === bh) continue; // não mudou na nuvem; a mudança daqui sobe no envio
      const remoteNewer = !f || lh === bh || Date.parse(r.updated_at) >= f.mtime;
      if (!remoteNewer) continue; // os dois mudaram e a daqui é mais nova
      const data = r.is_binary ? await remote.downloadBlob(r.hash) : r.content || '';
      writes.push({ path: root + '/' + r.path, data });
      state.base[r.path] = r.hash;
    }
    await fs.applyChanges(writes, removes);
    report.pulled += writes.length + removes.length;
  }

  async function push(state, report) {
    const local = localFiles();
    const rows = [];
    for (const [p, f] of local) {
      const h = hashOf(p, f.data);
      if (state.base[p] === h) continue;
      const binary = typeof f.data !== 'string';
      if (binary) {
        const ext = p.split('.').pop().toLowerCase();
        await remote.uploadBlob(h, f.data, MIME[ext] || 'application/octet-stream');
      }
      rows.push({ path: p, content: binary ? null : f.data, is_binary: binary, hash: h, size: binary ? f.data.length : enc.encode(f.data).length, deleted: false });
    }
    for (const p of Object.keys(state.base)) {
      if (!local.has(p) && !skip(p)) rows.push({ path: p, content: null, is_binary: false, hash: '', size: 0, deleted: true });
    }
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      await remote.upsert(chunk);
      for (const r of chunk) {
        if (r.deleted) delete state.base[r.path];
        else state.base[r.path] = r.hash;
      }
      await fs.setMeta(metaKey, state); // progresso salvo a cada lote
    }
    report.pushed += rows.length;
  }

  async function runOnce() {
    const state = await loadState();
    const report = { pulled: 0, pushed: 0 };
    await pull(state, report);
    await fs.setMeta(metaKey, state);
    await push(state, report);
    state.lastSync = Date.now();
    await fs.setMeta(metaKey, state);
    return report;
  }

  /** Sincroniza agora. Chamadas durante uma sincronização geram só mais uma rodada. */
  function sync() {
    if (running) { again = true; return running; }
    const locked = (fn) => (typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('flashcards-menta-sync', fn) // uma aba por vez
      : fn());
    running = (async () => {
      const total = { pulled: 0, pushed: 0 };
      try {
        do {
          again = false;
          const r = await locked(runOnce);
          total.pulled += r.pulled;
          total.pushed += r.pushed;
        } while (again);
        return total;
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return { sync, pendingCount, firstSyncInfo, startWith, lastSync: async () => (await loadState()).lastSync };
}
