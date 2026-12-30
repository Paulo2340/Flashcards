// Vault: pasta no disco onde cada subpasta é um assunto e cada cartão é um arquivo .md
//
// Arquivo:  <primeira linha da frente, até 60 caracteres> [<id>].md
//
//   ---
//   id: 308
//   uid: 51d06123ec0f93c6
//   baralho: Probabilidade::Eventos e Probabilidades
//   ---
//
//   ## Frente
//
//   Qual a definição de probabilidade segundo Bayes
//
//   ## Verso
//
//   Dado um evento $A$ ...
//
// - id: número sequencial, único no vault
// - uid: identificador do vault/usuário (o mesmo em todos os cartões)
// - baralho: nome do baralho no Anki (a pasta, com "::")
// - tags: só é escrito quando o cartão tem tags
// Imagens ficam em <vault>/media e são referenciadas como ![](media/img_xxx.png).
// O vínculo com o Anki (id da nota) fica em <vault>/_anki.json, para não sujar os cartões.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const yaml = require('js-yaml');
const { ASSETS_DIR } = require('../shared/markdown');
const { MAP_EXT, isMapFile, parseMap, serializeMap } = require('./mindmap');

const ANKI_MAP_FILE = '_anki.json';
const FM_RE = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/;
const FRONT_H_RE = /^#{1,6}[ \t]+(frente|front)[ \t]*#*[ \t]*$/im;
const BACK_H_RE = /^#{1,6}[ \t]+(verso|back)[ \t]*#*[ \t]*$/im;
const LEGACY_SEP_RE = /^[ \t]*<!--\s*verso\s*-->[ \t]*$/im;
const INVALID_NAME = /[<>:"/\\|?*\u0000-\u001f]/g;
const KNOWN_KEYS = ['id', 'uid', 'baralho', 'tags'];
const DROPPED_KEYS = ['anki_id', 'anki_model', 'created', 'modified'];

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function newUid() {
  // 16 hex com pelo menos uma letra (para o YAML não ler como número)
  for (;;) {
    const u = crypto.randomBytes(8).toString('hex');
    if (/[a-f]/.test(u)) return u;
  }
}

function sanitizeName(name) {
  let n = String(name || '').replace(INVALID_NAME, '_').replace(/\s+/g, ' ').trim();
  n = n.replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n = '_' + n;
  return n.slice(0, 120);
}

// Nome do arquivo a partir da frente: primeira linha com texto, até 60 caracteres.
// $ ` " * ? < > | somem; \ / : viram "-".
function slugFromFront(front) {
  const lines = String(front || '').split(/\r?\n/);
  for (const line of lines) {
    let t = line
      .replace(/!\[\[[^\]]*\]\]/g, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, '')
      .replace(/[$`"*?<>|\u0000-\u001f]/g, '')
      .replace(/[\\/:]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t) continue;
    t = t.slice(0, 60).trim().replace(/[. ]+$/, '');
    if (t) return t;
  }
  return 'cartão';
}

function fileNameFor(front, id) {
  return `${slugFromFront(front)} [${id}].md`;
}

function trimBlock(s) {
  return s.replace(/^\s*\n/, '').replace(/\s+$/, '');
}

function parseCard(text) {
  let fm = {};
  let body = text.replace(/\r\n/g, '\n');
  const m = body.match(FM_RE);
  if (m) {
    try { fm = yaml.load(m[1], { schema: yaml.FAILSAFE_SCHEMA }) || {}; } catch (_) { fm = {}; }
    if (typeof fm !== 'object' || Array.isArray(fm)) fm = {};
    body = body.slice(m[0].length);
  }

  let front = body;
  let back = '';
  const fh = body.match(FRONT_H_RE);
  const afterFront = fh ? fh.index + fh[0].length : 0;
  const bh = body.slice(afterFront).match(BACK_H_RE);
  if (fh || bh) {
    front = bh ? body.slice(afterFront, afterFront + bh.index) : body.slice(afterFront);
    back = bh ? body.slice(afterFront + bh.index + bh[0].length) : '';
  } else {
    const sm = body.match(LEGACY_SEP_RE); // formato antigo deste programa
    if (sm) {
      front = body.slice(0, sm.index);
      back = body.slice(sm.index + sm[0].length);
    }
  }

  let tags = fm.tags;
  if (typeof tags === 'string') tags = tags.split(/[,\s]+/);
  if (!Array.isArray(tags)) tags = [];
  const idNum = /^\d+$/.test(String(fm.id || '').trim()) ? Number(fm.id) : null;
  return {
    meta: fm,
    id: idNum,
    uid: fm.uid ? String(fm.uid) : null,
    deck: fm.baralho ? String(fm.baralho) : null,
    legacyAnkiId: /^\d+$/.test(String(fm.anki_id || '')) ? Number(fm.anki_id) : null,
    tags: tags.map(String).filter(Boolean),
    front: trimBlock(front),
    back: trimBlock(back),
  };
}

function dumpScalar(key, value) {
  return yaml.dump({ [key]: value }, { flowLevel: 1, lineWidth: -1 }).trimEnd();
}

function serializeCard(card) {
  const lines = [
    `id: ${card.id}`,
    dumpScalar('uid', String(card.uid)),
    dumpScalar('baralho', String(card.deck || '')),
  ];
  if (card.tags && card.tags.length) lines.push(dumpScalar('tags', card.tags));
  const meta = card.meta || {};
  for (const k of Object.keys(meta)) {
    if (KNOWN_KEYS.includes(k) || DROPPED_KEYS.includes(k)) continue;
    lines.push(dumpScalar(k, meta[k]));
  }
  const front = (card.front || '').trimEnd();
  const back = (card.back || '').trimEnd();
  return `---\n${lines.join('\n')}\n---\n\n## Frente\n\n${front}${front ? '\n' : ''}\n## Verso\n\n${back}${back ? '\n' : ''}`;
}

class Vault {
  /**
   * @param {string} root
   * @param {{deckForFolder?: (folderRel: string) => string}} opts
   */
  constructor(root, opts = {}) {
    this.root = path.resolve(root);
    this.deckForFolder = opts.deckForFolder || ((f) => (f ? f.split('/').join('::') : 'Flashcards'));
    this.ankiMap = null;
  }

  abs(rel) {
    const p = path.resolve(this.root, rel || '');
    const r = path.relative(this.root, p);
    if (r.startsWith('..') || path.isAbsolute(r)) throw new Error('Caminho fora do vault: ' + rel);
    return p;
  }

  rel(abs) {
    return toPosix(path.relative(this.root, abs));
  }

  async ensure() {
    await fsp.mkdir(this.root, { recursive: true });
  }

  static isHidden(name) {
    return name.startsWith('.') || name.startsWith('_') || name === ASSETS_DIR || name === 'node_modules';
  }

  // ---------- Vínculo com o Anki (_anki.json: { "<id>": <id da nota> }) ----------
  loadAnkiMap() {
    if (this.ankiMap) return this.ankiMap;
    try {
      this.ankiMap = JSON.parse(fs.readFileSync(path.join(this.root, ANKI_MAP_FILE), 'utf8')) || {};
    } catch (_) {
      this.ankiMap = {};
    }
    return this.ankiMap;
  }

  async setAnkiId(cardId, ankiId) {
    const map = this.loadAnkiMap();
    const key = String(cardId);
    if (ankiId) {
      if (map[key] === ankiId) return;
      map[key] = ankiId;
    } else {
      if (!(key in map)) return;
      delete map[key];
    }
    await fsp.writeFile(path.join(this.root, ANKI_MAP_FILE), JSON.stringify(map, null, 2), 'utf8');
  }

  // ---------- Árvore ----------
  async tree() {
    const walk = async (absDir) => {
      const entries = await fsp.readdir(absDir, { withFileTypes: true }).catch(() => []);
      const children = [];
      let count = 0;
      let maps = 0;
      for (const e of entries) {
        if (e.isDirectory() && !Vault.isHidden(e.name)) {
          children.push(await walk(path.join(absDir, e.name)));
        } else if (e.isFile() && e.name.toLowerCase().endsWith('.md') && !Vault.isHidden(e.name)) {
          count++;
        } else if (e.isFile() && isMapFile(e.name) && !Vault.isHidden(e.name)) {
          maps++;
        }
      }
      children.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
      const total = count + children.reduce((s, c) => s + c.total, 0);
      const totalMaps = maps + children.reduce((s, c) => s + c.totalMaps, 0);
      return { name: path.basename(absDir), path: this.rel(absDir), count, total, totalMaps, children };
    };
    const t = await walk(this.root);
    t.name = path.basename(this.root);
    t.path = '';
    return t;
  }

  async allFolders(folderRel = '') {
    const out = [];
    const walk = async (absDir) => {
      out.push(this.rel(absDir));
      const entries = await fsp.readdir(absDir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (e.isDirectory() && !Vault.isHidden(e.name)) await walk(path.join(absDir, e.name));
      }
    };
    await walk(this.abs(folderRel));
    return out;
  }

  async listCardFiles(folderRel = '', recursive = false) {
    const out = [];
    const walk = async (absDir) => {
      const entries = await fsp.readdir(absDir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        const p = path.join(absDir, e.name);
        if (e.isFile() && e.name.toLowerCase().endsWith('.md') && !Vault.isHidden(e.name)) out.push(this.rel(p));
        else if (recursive && e.isDirectory() && !Vault.isHidden(e.name)) await walk(p);
      }
    };
    await walk(this.abs(folderRel));
    return out;
  }

  async readCard(rel) {
    const abs = this.abs(rel);
    const [text, st] = await Promise.all([fsp.readFile(abs, 'utf8'), fsp.stat(abs)]);
    const card = parseCard(text);
    const dir = path.posix.dirname(rel);
    const map = this.loadAnkiMap();
    const ankiId = (card.id !== null && map[String(card.id)]) || card.legacyAnkiId || null;
    return Object.assign(card, {
      ankiId,
      path: rel,
      folder: dir === '.' ? '' : dir,
      name: path.basename(rel, '.md'),
      mtime: st.mtimeMs,
    });
  }

  async listCards(folderRel = '', recursive = false) {
    const files = await this.listCardFiles(folderRel, recursive);
    const cards = await Promise.all(files.map((f) => this.readCard(f).catch(() => null)));
    return cards
      .filter(Boolean)
      .sort((a, b) => a.folder.localeCompare(b.folder, 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
  }

  // Maior id e uid mais usado no vault (para numerar cartões novos)
  async vaultIdentity() {
    const cards = await this.listCards('', true);
    let maxId = 0;
    const uids = new Map();
    const ids = new Set();
    for (const c of cards) {
      if (c.id !== null) { maxId = Math.max(maxId, c.id); ids.add(c.id); }
      if (c.uid) uids.set(c.uid, (uids.get(c.uid) || 0) + 1);
    }
    // Cartões excluídos que ainda estão num mapa: não reutiliza o número, senão o mapa
    // passaria a mostrar o cartão novo no lugar do antigo.
    for (const f of await this.listMapFiles()) {
      const map = await this.readMap(f).catch(() => null);
      for (const n of map ? map.data.nodes : []) if (n.type === 'card') maxId = Math.max(maxId, n.card);
    }
    let uid = null;
    let best = 0;
    for (const [u, n] of uids) if (n > best) { uid = u; best = n; }
    return { maxId, uid, ids };
  }

  /**
   * Salva (cria ou atualiza) um cartão. Renomeia o arquivo conforme a frente e o id.
   * card: { path?, folder, front, back, tags, ankiId }
   */
  async saveCard(card) {
    let existing = null;
    if (card.path && fs.existsSync(this.abs(card.path))) {
      existing = await this.readCard(card.path);
    }
    const folder = card.folder !== undefined && card.folder !== null ? card.folder : existing ? existing.folder : '';

    let id = existing ? existing.id : null;
    let uid = existing ? existing.uid : null;
    if (id === null || !uid) {
      const ident = await this.vaultIdentity();
      if (id === null) id = ident.maxId + 1;
      if (!uid) uid = ident.uid || newUid();
    }

    const merged = {
      id,
      uid,
      deck: this.deckForFolder(folder),
      meta: existing ? existing.meta : {},
      front: card.front !== undefined ? card.front : existing ? existing.front : '',
      back: card.back !== undefined ? card.back : existing ? existing.back : '',
      tags: card.tags !== undefined ? card.tags : existing ? existing.tags : [],
    };
    await fsp.mkdir(this.abs(folder), { recursive: true });

    const target = this.rel(path.join(this.abs(folder), fileNameFor(merged.front, id)));
    await fsp.writeFile(this.abs(target), serializeCard(merged), 'utf8');
    if (existing && target.toLowerCase() !== existing.path.toLowerCase()) {
      await fsp.unlink(this.abs(existing.path)).catch(() => {});
    }

    const ankiId = card.ankiId !== undefined ? card.ankiId : existing ? existing.ankiId : null;
    await this.setAnkiId(id, ankiId);
    return this.readCard(target);
  }

  // Atualiza o campo "baralho" dos cartões depois de mover/renomear pastas
  async refreshDecks(folderRel = '') {
    for (const c of await this.listCards(folderRel, true)) {
      if (c.id === null || c.deck !== this.deckForFolder(c.folder)) {
        await this.saveCard({ path: c.path }).catch(() => {});
      }
    }
  }

  async createFolder(parentRel, name) {
    const n = sanitizeName(name);
    if (!n || Vault.isHidden(n)) throw new Error('Nome de pasta inválido');
    const rel = this.rel(path.join(this.abs(parentRel), n));
    const abs = this.abs(rel);
    if (fs.existsSync(abs)) throw new Error('Já existe uma pasta com esse nome');
    await fsp.mkdir(abs, { recursive: true });
    return rel;
  }

  async ensureFolder(rel) {
    await fsp.mkdir(this.abs(rel), { recursive: true });
    return rel;
  }

  async renameFolder(rel, newName) {
    if (!rel) throw new Error('Não é possível renomear a raiz do vault');
    const n = sanitizeName(newName);
    if (!n || Vault.isHidden(n)) throw new Error('Nome de pasta inválido');
    const abs = this.abs(rel);
    const dest = path.join(path.dirname(abs), n);
    if (fs.existsSync(dest) && dest.toLowerCase() !== abs.toLowerCase()) throw new Error('Já existe uma pasta com esse nome');
    await fsp.rename(abs, dest);
    const newRel = this.rel(dest);
    await this.refreshDecks(newRel);
    return newRel;
  }

  async moveFolder(rel, destParentRel) {
    if (!rel) throw new Error('Não é possível mover a raiz');
    const abs = this.abs(rel);
    const destParent = this.abs(destParentRel);
    if ((destParent + path.sep).toLowerCase().startsWith((abs + path.sep).toLowerCase())) {
      throw new Error('Não é possível mover uma pasta para dentro dela mesma');
    }
    const dest = path.join(destParent, path.basename(abs));
    if (fs.existsSync(dest)) throw new Error('Já existe uma pasta com esse nome no destino');
    await fsp.rename(abs, dest);
    const newRel = this.rel(dest);
    await this.refreshDecks(newRel);
    return newRel;
  }

  async moveCard(rel, destFolderRel) {
    const saved = await this.saveCard({ path: rel, folder: destFolderRel || '' });
    return saved.path;
  }

  // ---------- Mapas mentais (<nome>.mapa.json; formato em mindmap.js) ----------
  async listMapFiles(folderRel = '') {
    const out = [];
    for (const folder of await this.allFolders(folderRel)) {
      const entries = await fsp.readdir(this.abs(folder), { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (e.isFile() && isMapFile(e.name) && !Vault.isHidden(e.name)) out.push(folder ? `${folder}/${e.name}` : e.name);
      }
    }
    return out;
  }

  // Caminho de um mapa; recusa qualquer outro tipo de arquivo
  mapAbs(rel) {
    if (!isMapFile(String(rel || ''))) throw new Error('Não é um mapa mental: ' + rel);
    return this.abs(rel);
  }

  mapTarget(folderRel, name) {
    const n = sanitizeName(name);
    if (!n || Vault.isHidden(n)) throw new Error('Nome de mapa inválido');
    return path.join(this.abs(folderRel), n + MAP_EXT);
  }

  async readMap(rel) {
    const abs = this.mapAbs(rel);
    const [text, st] = await Promise.all([fsp.readFile(abs, 'utf8'), fsp.stat(abs)]);
    const dir = path.posix.dirname(rel);
    return {
      path: rel,
      folder: dir === '.' ? '' : dir,
      name: path.posix.basename(rel).slice(0, -MAP_EXT.length),
      mtime: st.mtimeMs,
      data: parseMap(text),
    };
  }

  // Resumo dos mapas da pasta e das subpastas; os danificados aparecem com broken = true
  async listMaps(folderRel = '') {
    const files = await this.listMapFiles(folderRel);
    const maps = await Promise.all(files.map(async (rel) => {
      const dir = path.posix.dirname(rel);
      const info = { path: rel, folder: dir === '.' ? '' : dir, name: path.posix.basename(rel).slice(0, -MAP_EXT.length), cards: 0, links: 0, broken: false };
      try {
        const { data } = await this.readMap(rel);
        info.cards = data.nodes.filter((n) => n.type === 'card').length;
        info.links = data.links.length;
      } catch (_) { info.broken = true; }
      return info;
    }));
    return maps.sort((a, b) => a.folder.localeCompare(b.folder, 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
  }

  async createMap(folderRel, name, data) {
    const abs = this.mapTarget(folderRel, name);
    if (fs.existsSync(abs)) throw new Error('Já existe um mapa com esse nome nesta pasta');
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, serializeMap(data), 'utf8');
    return this.readMap(this.rel(abs));
  }

  // Só grava em mapas que existem: um mapa excluído por fora não volta sozinho
  async saveMap(rel, data) {
    const abs = this.mapAbs(rel);
    if (!fs.existsSync(abs)) throw new Error('Este mapa não existe mais no vault');
    await fsp.writeFile(abs, serializeMap(data), 'utf8');
    return { path: rel, mtime: (await fsp.stat(abs)).mtimeMs };
  }

  async relocateMap(rel, dest) {
    const abs = this.mapAbs(rel);
    if (dest === abs) return rel;
    if (fs.existsSync(dest) && dest.toLowerCase() !== abs.toLowerCase()) throw new Error('Já existe um mapa com esse nome nesta pasta');
    await fsp.rename(abs, dest);
    return this.rel(dest);
  }

  async renameMap(rel, name) {
    return this.relocateMap(rel, this.mapTarget(path.posix.dirname(rel), name));
  }

  async moveMap(rel, destFolderRel) {
    return this.relocateMap(rel, path.join(this.abs(destFolderRel), path.posix.basename(rel)));
  }

  // Salva imagem em media/img_<hash>.<ext>; retorna o caminho relativo ao vault
  async saveAsset(name, buffer) {
    const dir = path.join(this.root, ASSETS_DIR);
    await fsp.mkdir(dir, { recursive: true });
    let ext = (path.extname(name) || '.png').toLowerCase();
    if (ext === '.jpeg') ext = '.jpg';
    const hash = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16);
    const file = `img_${hash}${ext}`;
    const abs = path.join(dir, file);
    if (!fs.existsSync(abs)) await fsp.writeFile(abs, buffer);
    return `${ASSETS_DIR}/${file}`;
  }

  // Salva uma mídia vinda do Anki mantendo o nome; retorna o caminho relativo
  async saveNamedAsset(name, buffer) {
    const dir = path.join(this.root, ASSETS_DIR);
    await fsp.mkdir(dir, { recursive: true });
    const safe = sanitizeName(name) || 'imagem.png';
    const abs = path.join(dir, safe);
    if (!fs.existsSync(abs)) await fsp.writeFile(abs, buffer);
    return `${ASSETS_DIR}/${safe}`;
  }

  assetExists(name) {
    return fs.existsSync(path.join(this.root, ASSETS_DIR, sanitizeName(name)));
  }

  // Procura uma imagem pelo nome em todo o vault (fallback)
  async findFile(basename) {
    const target = basename.toLowerCase();
    const walk = async (absDir) => {
      const entries = await fsp.readdir(absDir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        const p = path.join(absDir, e.name);
        if (e.isFile() && e.name.toLowerCase() === target) return p;
      }
      for (const e of entries) {
        if (e.isDirectory() && !e.name.startsWith('.')) {
          const r = await walk(path.join(absDir, e.name));
          if (r) return r;
        }
      }
      return null;
    };
    return walk(this.root);
  }

  async search(query) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const cards = await this.listCards('', true);
    return cards.filter((c) =>
      c.front.toLowerCase().includes(q) || c.back.toLowerCase().includes(q) || c.tags.some((t) => t.toLowerCase().includes(q))
    );
  }

  async indexByAnkiId() {
    const map = new Map();
    for (const c of await this.listCards('', true)) if (c.ankiId) map.set(c.ankiId, c);
    return map;
  }
}

module.exports = { Vault, parseCard, serializeCard, slugFromFront, sanitizeName, fileNameFor };
