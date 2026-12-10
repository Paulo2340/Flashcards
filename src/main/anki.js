// Integração com o Anki via add-on AnkiConnect (código 2055492159)
const fsp = require('fs').promises;
const TurndownService = require('turndown');
const { render, replaceBracketMath, ASSETS_DIR } = require('../shared/markdown');
const { sanitizeName } = require('./vault');

class AnkiError extends Error {}

class AnkiClient {
  constructor(url) {
    this.url = url || 'http://127.0.0.1:8765';
  }

  async call(action, params = {}) {
    let res;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, version: 6, params }),
      });
    } catch (e) {
      throw new AnkiError(
        'Não foi possível conectar ao Anki. Verifique se o Anki está aberto e se o add-on AnkiConnect (código 2055492159) está instalado.'
      );
    }
    const data = await res.json();
    if (data.error) throw new AnkiError(`AnkiConnect (${action}): ${data.error}`);
    return data.result;
  }

  version() { return this.call('version'); }
  deckNames() { return this.call('deckNames'); }
  modelNames() { return this.call('modelNames'); }
  modelFieldNames(modelName) { return this.call('modelFieldNames', { modelName }); }
}

// ---------- Conversões de nome pasta <-> baralho ----------

function deckForFolder(folderRel, settings) {
  const root = (settings.rootDeck || '').trim();
  const parts = folderRel ? folderRel.split('/') : [];
  if (!parts.length) return root || settings.defaultDeck || 'Flashcards';
  return (root ? root + '::' : '') + parts.join('::');
}

function folderForDeck(deck, settings) {
  const root = (settings.rootDeck || '').trim();
  let d = deck;
  if (root) {
    if (d === root) return '';
    if (d.startsWith(root + '::')) d = d.slice(root.length + 2);
  }
  return d.split('::').map((p) => sanitizeName(p) || '_').join('/');
}

function escapeQuery(s) {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\*/g, '\\*').replace(/_/g, '\\_');
}

// ---------- HTML do Anki -> Markdown ----------

function decodeEntities(s) {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function createTurndown(images) {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
    br: '  ',
  });
  td.addRule('ankiImage', {
    filter: 'img',
    replacement: (_c, node) => {
      let src = node.getAttribute('src') || '';
      if (/^(https?:|data:)/i.test(src)) return `![](${src})`;
      try { src = decodeURIComponent(src); } catch (_) { /* mantém */ }
      const safe = sanitizeName(src.split(/[\/]/).pop()) || 'imagem.png';
      images.set(safe, src);
      return `![](${ASSETS_DIR}/${encodeURI(safe).replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
    },
  });
  // <br> vira quebra de linha simples (o renderizador usa breaks: true)
  td.addRule('lineBreak', { filter: 'br', replacement: () => '\n' });
  td.addRule('underline', { filter: ['u'], replacement: (c) => `<u>${c}</u>` });
  td.addRule('colored', {
    filter: (node) => node.nodeName === 'SPAN' && /color/i.test(node.getAttribute('style') || ''),
    replacement: (c, node) => `<span style="${node.getAttribute('style')}">${c}</span>`,
  });
  return td;
}

function htmlToMarkdown(html, images) {
  if (!html) return '';
  const math = [];
  const hold = (content, display) => {
    math.push({ content: decodeEntities(content).trim(), display });
    return `MATHPLACEHOLDER${math.length - 1}X`;
  };
  let h = String(html);
  h = replaceBracketMath(h, (c) => hold(c, true));
  h = h.replace(/\\\(([\s\S]*?)\\\)/g, (_, c) => hold(c, false));
  h = h.replace(/\[\$\$\]([\s\S]*?)\[\/\$\$\]/g, (_, c) => hold(c, true));
  h = h.replace(/\[\$\]([\s\S]*?)\[\/\$\]/g, (_, c) => hold(c, false));
  h = h.replace(/\[latex\]([\s\S]*?)\[\/latex\]/gi, (_, c) => hold(c, true));

  let md = createTurndown(images).turndown(h);
  md = md.replace(/MATHPLACEHOLDER(\d+)X/g, (_, i) => {
    const m = math[Number(i)];
    return m.display ? `\n$$\n${m.content}\n$$\n` : `$${m.content}$`;
  });
  return md.replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- Escolha de tipo de nota ----------

async function resolveModel(client, settings) {
  const models = await client.modelNames();
  let model = settings.ankiModel;
  if (!model || !models.includes(model)) {
    model = ['Basic', 'Básico', 'Basico', 'Básica'].find((m) => models.includes(m));
  }
  if (!model) {
    for (const m of models) {
      const f = await client.modelFieldNames(m);
      if (f.length >= 2 && !/cloze|omiss/i.test(m)) { model = m; break; }
    }
  }
  if (!model) throw new AnkiError('Nenhum tipo de nota com 2 campos encontrado no Anki.');
  const fields = await client.modelFieldNames(model);
  return { model, fields };
}

function sanitizeTag(t) {
  return String(t).trim().replace(/\s+/g, '_');
}

// ---------- Envio: Vault -> Anki ----------

async function exportToAnki({ vault, settings, folderRel = '', progress = () => {} }) {
  const client = new AnkiClient(settings.ankiUrl);
  await client.version();
  const { model, fields } = await resolveModel(client, settings);

  const report = { added: 0, updated: 0, skipped: 0, errors: [], decks: 0, images: 0 };

  // Baralhos para todas as pastas (inclusive vazias)
  const folders = await vault.allFolders(folderRel);
  for (const f of folders) {
    if (f === '' && !(settings.rootDeck || '').trim()) continue; // raiz sem baralho-pai: só cria se tiver cartões
    await client.call('createDeck', { deck: deckForFolder(f, settings) });
    report.decks++;
  }

  const cards = await vault.listCards(folderRel, true);
  if (cards.some((c) => c.folder === '')) {
    await client.call('createDeck', { deck: deckForFolder('', settings) });
  }

  const ids = cards.filter((c) => c.ankiId).map((c) => c.ankiId);
  const infos = ids.length ? await client.call('notesInfo', { notes: ids }) : [];
  const existing = new Map();
  infos.forEach((n) => { if (n && n.noteId) existing.set(n.noteId, n); });

  const uploaded = new Set();
  let i = 0;
  for (const card of cards) {
    i++;
    progress({ done: i, total: cards.length, label: card.name });
    try {
      const f = render(card.front, { mode: 'anki', cardDir: card.folder });
      const b = render(card.back, { mode: 'anki', cardDir: card.folder });
      for (const img of [...f.images, ...b.images]) {
        if (uploaded.has(img.rel)) continue;
        let data;
        try {
          data = await fsp.readFile(vault.abs(img.rel));
        } catch (_) {
          const found = await vault.findFile(img.name);
          if (!found) { report.errors.push(`${card.name}: imagem não encontrada (${img.name})`); continue; }
          data = await fsp.readFile(found);
        }
        await client.call('storeMediaFile', { filename: img.name, data: data.toString('base64') });
        uploaded.add(img.rel);
        report.images++;
      }

      const deck = deckForFolder(card.folder, settings);
      const tags = card.tags.map(sanitizeTag).filter(Boolean);
      const note = card.ankiId ? existing.get(card.ankiId) : null;

      if (note) {
        const names = Object.entries(note.fields).sort((a, b) => a[1].order - b[1].order).map((e) => e[0]);
        await client.call('updateNote', {
          note: { id: note.noteId, fields: { [names[0]]: f.html, [names[1]]: b.html }, tags },
        });
        if (note.cards && note.cards.length) {
          await client.call('changeDeck', { cards: note.cards, deck });
        }
        report.updated++;
      } else {
        try {
          const id = await client.call('addNote', {
            note: {
              deckName: deck,
              modelName: model,
              fields: { [fields[0]]: f.html, [fields[1]]: b.html },
              tags,
              options: { allowDuplicate: false, duplicateScope: 'deck' },
            },
          });
          await vault.saveCard({ path: card.path, ankiId: id });
          report.added++;
        } catch (e) {
          if (/duplicate/i.test(e.message)) {
            report.skipped++;
            report.errors.push(`${card.name}: já existe um cartão igual nesse baralho (ignorado)`);
          } else if (/empty/i.test(e.message)) {
            report.skipped++;
            report.errors.push(`${card.name}: frente vazia (ignorado)`);
          } else throw e;
        }
      }
    } catch (e) {
      report.errors.push(`${card.name}: ${e.message}`);
    }
  }
  return report;
}

// ---------- Importação: Anki -> Vault ----------

async function importFromAnki({ vault, settings, decks, progress = () => {} }) {
  const client = new AnkiClient(settings.ankiUrl);
  await client.version();
  const report = { created: 0, updated: 0, folders: 0, images: 0, errors: [] };

  const allDecks = await client.deckNames();
  // inclui subbaralhos dos selecionados
  const selected = new Set();
  for (const d of decks) {
    for (const a of allDecks) if (a === d || a.startsWith(d + '::')) selected.add(a);
  }
  for (const d of selected) {
    await vault.ensureFolder(folderForDeck(d, settings));
    report.folders++;
  }

  // cartões -> baralho de cada nota
  const noteDeck = new Map();
  for (const d of decks) {
    const cardIds = await client.call('findCards', { query: `deck:"${escapeQuery(d)}"` });
    if (!cardIds.length) continue;
    const infos = await client.call('cardsInfo', { cards: cardIds });
    for (const c of infos) if (!noteDeck.has(c.note)) noteDeck.set(c.note, c.deckName);
  }
  const noteIds = [...noteDeck.keys()];
  const index = await vault.indexByAnkiId();
  const media = new Map(); // nome seguro -> nome no Anki

  const BATCH = 200;
  let done = 0;
  for (let s = 0; s < noteIds.length; s += BATCH) {
    const notes = await client.call('notesInfo', { notes: noteIds.slice(s, s + BATCH) });
    for (const n of notes) {
      done++;
      progress({ done, total: noteIds.length, label: 'Nota ' + n.noteId });
      try {
        const fieldList = Object.entries(n.fields).sort((a, b) => a[1].order - b[1].order);
        const images = new Map();
        const front = htmlToMarkdown(fieldList[0] ? fieldList[0][1].value : '', images);
        const back = htmlToMarkdown(fieldList[1] ? fieldList[1][1].value : '', images);
        images.forEach((orig, safe) => media.set(safe, orig));
        const tags = (n.tags || []).filter((t) => t.toLowerCase() !== 'leech');
        const folder = folderForDeck(noteDeck.get(n.noteId), settings);
        const prev = index.get(n.noteId);
        if (prev) {
          await vault.saveCard({ path: prev.path, folder: prev.folder, front, back, tags, ankiId: n.noteId });
          report.updated++;
        } else {
          await vault.saveCard({ folder, front, back, tags, ankiId: n.noteId });
          report.created++;
        }
      } catch (e) {
        report.errors.push(`Nota ${n.noteId}: ${e.message}`);
      }
    }
  }

  // baixa as imagens usadas
  let mi = 0;
  for (const [name, orig] of media) {
    mi++;
    progress({ done: mi, total: media.size, label: 'Imagem ' + name });
    if (vault.assetExists(name)) continue;
    try {
      const data = await client.call('retrieveMediaFile', { filename: orig });
      if (!data) { report.errors.push(`Imagem não encontrada no Anki: ${name}`); continue; }
      await vault.saveNamedAsset(name, Buffer.from(data, 'base64'));
      report.images++;
    } catch (e) {
      report.errors.push(`Imagem ${name}: ${e.message}`);
    }
  }
  return report;
}

async function listDecks(settings) {
  const client = new AnkiClient(settings.ankiUrl);
  const decks = await client.deckNames();
  const stats = {};
  try {
    const s = await client.call('getDeckStats', { decks });
    for (const k of Object.keys(s)) stats[s[k].name] = s[k].total_in_deck;
  } catch (_) { /* versões antigas */ }
  return decks.sort((a, b) => a.localeCompare(b, 'pt-BR')).map((name) => ({ name, total: stats[name] }));
}

async function status(settings) {
  const client = new AnkiClient(settings.ankiUrl);
  const version = await client.version();
  const models = await client.modelNames();
  return { version, models };
}


// ---------- Revisão: cartões pendentes no Anki ----------

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' };

function deckQuery(deck) {
  return 'deck:"' + escapeQuery(deck) + '"';
}

async function findAll(client, query) {
  return client.call('findCards', { query });
}

async function cardsInfoBatched(client, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 200) out.push(...(await client.call('cardsInfo', { cards: ids.slice(i, i + 200) })));
  return out;
}

// Baralhos com a contagem de novos / aprendendo / revisão de hoje (como na tela inicial do Anki)
// Executa várias ações numa só requisição; cada item vira { result } ou { error }
async function multi(client, actions) {
  if (!actions.length) return [];
  try {
    const res = await client.call('multi', { actions });
    return res.map((r) => (r && typeof r === 'object' && !Array.isArray(r) && ('error' in r || 'result' in r)
      ? (r.error ? { error: r.error } : { result: r.result })
      : { result: r }));
  } catch (e) {
    if (e instanceof AnkiError && /conectar/.test(e.message)) throw e;
    const out = [];
    for (const a of actions) {
      try { out.push({ result: await client.call(a.action, a.params) }); } catch (err) { out.push({ error: err.message }); }
    }
    return out;
  }
}

// Contagem calculada por buscas, para baralhos em que o getDeckStats falha
// (ex.: o baralho "Padrão" vazio responde "Deck counts unavailable").
async function countsByQuery(client, deck) {
  const base = deckQuery(deck) + ' -is:suspended -is:buried ';
  const [rev, learn, nw, introduced, reviewed, cfg] = await multi(client, [
    { action: 'findCards', params: { query: base + 'is:due is:review -is:learn' } },
    { action: 'findCards', params: { query: base + 'is:due is:learn' } },
    { action: 'findCards', params: { query: base + 'is:new' } },
    { action: 'findCards', params: { query: deckQuery(deck) + ' introduced:1' } },
    { action: 'findCards', params: { query: deckQuery(deck) + ' rated:1 -introduced:1' } },
    { action: 'getDeckConfig', params: { deck } },
  ]);
  const len = (r) => (r && Array.isArray(r.result) ? r.result.length : 0);
  const conf = cfg && cfg.result && typeof cfg.result === 'object' ? cfg.result : {};
  const newPerDay = conf.new && Number.isFinite(conf.new.perDay) ? conf.new.perDay : 20;
  const revPerDay = conf.rev && Number.isFinite(conf.rev.perDay) ? conf.rev.perDay : 200;
  return {
    newCount: Math.min(len(nw), Math.max(0, newPerDay - len(introduced))),
    learnCount: len(learn),
    reviewCount: Math.min(len(rev), Math.max(0, revPerDay - len(reviewed))),
  };
}

// Contagens de novos / aprendendo / revisão de hoje, baralho por baralho
async function deckCounts(client, decks) {
  const res = await multi(client, decks.map((d) => ({ action: 'getDeckStats', params: { decks: [d] } })));
  const out = {};
  for (let i = 0; i < decks.length; i++) {
    const r = res[i] || {};
    const v = r.result && typeof r.result === 'object' ? Object.values(r.result)[0] : null;
    out[decks[i]] = v && typeof v.new_count === 'number'
      ? { newCount: v.new_count, learnCount: v.learn_count || 0, reviewCount: v.review_count || 0 }
      : await countsByQuery(client, decks[i]);
  }
  return out;
}

// Baralhos com a contagem de novos / aprendendo / revisão de hoje (como na tela inicial do Anki)
async function dueDecks(settings) {
  const client = new AnkiClient(settings.ankiUrl);
  const decks = (await client.deckNames()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const counts = await deckCounts(client, decks);
  return decks.map((name) => ({ name, ...counts[name] }));
}

// Prepara o HTML que o Anki gera para a pergunta/resposta: tira estilos/scripts e embute as imagens
async function cleanAnkiHtml(client, html, mediaCache) {
  let h = String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[sound:[^\]]*\]/g, '');
  const names = new Set();
  h.replace(/<img[^>]*?src=["']([^"']+)["']/gi, (_, src) => { names.add(src); return _; });
  for (const src of names) {
    if (/^(https?:|data:)/i.test(src) || mediaCache.has(src)) continue;
    let name = src;
    try { name = decodeURIComponent(src); } catch (_) { /* mantém */ }
    let data = false;
    try { data = await client.call('retrieveMediaFile', { filename: name }); } catch (_) { data = false; }
    const ext = (name.split('.').pop() || '').toLowerCase();
    mediaCache.set(src, data ? 'data:' + (MIME[ext] || 'image/png') + ';base64,' + data : '');
  }
  return h.replace(/(<img[^>]*?src=["'])([^"']+)(["'])/gi, (m, a, src, b) => (mediaCache.get(src) ? a + mediaCache.get(src) + b : m));
}

/**
 * Fila de revisão de um baralho (inclui subbaralhos): cartões vencidos (aprendendo + revisão)
 * e, opcionalmente, os novos até o limite diário do baralho.
 * Cartões ligados ao vault são mostrados a partir do markdown do vault.
 */
async function reviewQueue({ vault, settings, deck, includeNew = true, exclude = [] }) {
  const client = new AnkiClient(settings.ankiUrl);
  await client.version();
  const q = deckQuery(deck) + ' -is:suspended -is:buried';
  const dueIds = await findAll(client, q + ' is:due');
  let newIds = [];
  if (includeNew) {
    const limit = (await deckCounts(client, [deck]))[deck].newCount;
    if (limit > 0) {
      const all = await findAll(client, q + ' is:new');
      const infos = await cardsInfoBatched(client, all);
      newIds = infos.sort((a, b) => a.due - b.due).slice(0, limit).map((c) => c.cardId);
    }
  }
  const skip = new Set(exclude);
  const ids = [...new Set([...dueIds, ...newIds])].filter((id) => !skip.has(id));
  const infos = await cardsInfoBatched(client, ids);
  // ordem: aprendendo, revisão (mais atrasados primeiro), novos
  const rank = (c) => (c.queue === 1 || c.queue === 3 ? 0 : c.queue === 2 ? 1 : 2);
  infos.sort((a, b) => rank(a) - rank(b) || a.due - b.due);

  const index = vault ? await vault.indexByAnkiId() : new Map();
  const mediaCache = new Map();
  const items = [];
  for (const c of infos) {
    const linked = index.get(c.note);
    const item = {
      cardId: c.cardId,
      noteId: c.note,
      deck: c.deckName,
      queue: c.queue,
      kind: c.queue === 0 ? 'new' : c.queue === 2 ? 'review' : 'learn',
      modelName: c.modelName,
    };
    if (linked && (c.ord === 0 || c.ord === 1) && !/cloze|omiss/i.test(c.modelName || '')) {
      item.source = 'vault';
      item.path = linked.path;
      item.cardDir = linked.folder;
      item.front = c.ord === 0 ? linked.front : linked.back;
      item.back = c.ord === 0 ? linked.back : linked.front;
    } else {
      item.source = 'anki';
      item.questionHtml = await cleanAnkiHtml(client, c.question, mediaCache);
      item.answerHtml = await cleanAnkiHtml(client, c.answer, mediaCache);
    }
    items.push(item);
  }
  const learnLater = (await findAll(client, deckQuery(deck) + ' is:learn -is:due -is:suspended')).length;
  return { deck, items, learnLater };
}

function describeNext(info) {
  if (!info) return '';
  if (info.queue === 1 || info.queue === 3 || info.type === 1 || info.type === 3) {
    // aprendendo: "due" é um timestamp em segundos (fila 1) ou um dia (fila 3)
    if (info.queue === 1 && info.due > 1e9) {
      const mins = Math.max(1, Math.round((info.due * 1000 - Date.now()) / 60000));
      return mins < 60 ? 'em ' + mins + ' min' : 'em ' + Math.round(mins / 60) + ' h';
    }
    return 'amanhã';
  }
  const d = info.interval;
  if (d <= 0) return 'hoje';
  if (d === 1) return 'em 1 dia';
  if (d < 31) return 'em ' + d + ' dias';
  if (d < 365) return 'em ' + (d / 30).toFixed(d < 300 ? 1 : 0).replace('.', ',') + ' meses';
  return 'em ' + (d / 365).toFixed(1).replace('.', ',') + ' anos';
}

// Responde no Anki: ease 1=De novo, 2=Difícil, 3=Bom, 4=Fácil. O Anki calcula a próxima revisão.
async function answerCard(settings, cardId, ease) {
  const client = new AnkiClient(settings.ankiUrl);
  let res;
  try {
    res = await client.call('answerCards', { answers: [{ cardId, ease }] });
  } catch (e) {
    if (/unsupported action/i.test(e.message)) {
      throw new AnkiError('Seu AnkiConnect é antigo e não aceita respostas. Atualize-o no Anki: Ferramentas › Complementos › selecione AnkiConnect › Verificar atualizações.');
    }
    throw e;
  }
  if (Array.isArray(res) && res[0] === false) throw new AnkiError('O Anki não encontrou esse cartão (ele foi apagado?).');
  const [info] = await client.call('cardsInfo', { cards: [cardId] });
  return { interval: info ? info.interval : null, next: describeNext(info) };
}

module.exports = { dueDecks, reviewQueue, answerCard, describeNext, exportToAnki, importFromAnki, listDecks, status, htmlToMarkdown, deckForFolder, folderForDeck, AnkiError };
