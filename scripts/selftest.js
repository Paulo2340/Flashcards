// Teste automatizado: vault + markdown + sincronização com um AnkiConnect simulado.
// Uso: npm test
// Opcional: FLASHCARDS_REAL_VAULT=<pasta> testa a leitura/regravação de uma CÓPIA desse vault.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { Vault, parseCard, serializeCard, slugFromFront } = require('../src/main/vault');
const { render, renderHtmlMath } = require('../src/shared/markdown');
const anki = require('../src/main/anki');

// ---------- AnkiConnect falso ----------
function fakeAnki() {
  const db = { decks: new Set(['Default']), notes: new Map(), cards: new Map(), media: new Map(), nextId: 1000, today: 100, newLimit: 20, answers: [] };
  let pos = 0;
  const newCard = (note, ord) => ({ note, ord, queue: 0, type: 0, due: pos++, interval: 0 });
  db.newCard = newCard;
  const models = { Basic: ['Front', 'Back'], Cloze: ['Text', 'Back Extra'] };
  const actions = {
    version: () => 6,
    deckNames: () => [...db.decks],
    modelNames: () => Object.keys(models),
    modelFieldNames: ({ modelName }) => models[modelName],
    createDeck: ({ deck }) => { const parts = deck.split('::'); for (let i = 1; i <= parts.length; i++) db.decks.add(parts.slice(0, i).join('::')); return 1; },
    storeMediaFile: ({ filename, data }) => { db.media.set(filename, data); return filename; },
    retrieveMediaFile: ({ filename }) => db.media.get(filename) || false,
    addNote: ({ note }) => {
      for (const n of db.notes.values()) {
        const k = Object.keys(n.fields)[0];
        if (n.deck === note.deckName && n.fields[k] === note.fields[k]) throw new Error('cannot create note because it is a duplicate');
      }
      const id = db.nextId++;
      const cid = db.nextId++;
      db.notes.set(id, { id, model: note.modelName, fields: note.fields, tags: note.tags, deck: note.deckName, cards: [cid] });
      db.cards.set(cid, newCard(id, 0));
      actions.createDeck({ deck: note.deckName });
      return id;
    },
    notesInfo: ({ notes }) => notes.map((id) => {
      const n = db.notes.get(id);
      if (!n) return {};
      const fields = {};
      Object.entries(n.fields).forEach(([k, v], i) => { fields[k] = { value: v, order: i }; });
      return { noteId: id, modelName: n.model, tags: n.tags, fields, cards: n.cards };
    }),
    updateNote: ({ note }) => { const n = db.notes.get(note.id); Object.assign(n.fields, note.fields); n.tags = note.tags; return null; },
    changeDeck: ({ cards, deck }) => { for (const c of cards) db.notes.get(db.cards.get(c).note).deck = deck; actions.createDeck({ deck }); return null; },
    findCards: ({ query }) => {
      const deck = query.match(/^deck:"((?:[^"\\]|\\.)*)"/)[1].replace(/\\(.)/g, '$1');
      const now = Date.now() / 1000;
      const isDue = (c) => (c.queue === 2 && c.due <= db.today) || (c.queue === 1 && c.due <= now);
      return [...db.cards.entries()].filter(([, c]) => {
        const d = db.notes.get(c.note).deck;
        if (!(d === deck || d.startsWith(deck + '::'))) return false;
        if (/(^| )is:due/.test(query) && !isDue(c)) return false;
        if (/-is:due/.test(query) && isDue(c)) return false;
        if (/(^| )is:new/.test(query) && c.queue !== 0) return false;
        if (/(^| )is:learn/.test(query) && c.queue !== 1) return false;
        return true;
      }).map(([id]) => id);
    },
    cardsInfo: ({ cards }) => cards.map((cid) => {
      const c = db.cards.get(cid);
      const n = db.notes.get(c.note);
      const f = Object.values(n.fields);
      const q = c.ord === 0 ? f[0] : f[1];
      const a = c.ord === 0 ? f[1] : f[0];
      return {
        cardId: cid, note: c.note, deckName: n.deck, ord: c.ord, queue: c.queue, type: c.type, due: c.due, interval: c.interval, modelName: n.model,
        question: '<style>.card{}</style>' + q, answer: '<style>.card{}</style>' + q + '<hr id=answer>' + a,
      };
    }),
    multi: ({ actions: list }) => list.map((a) => {
      try { return { result: actions[a.action](a.params || {}), error: null }; } catch (e) { return { result: null, error: e.message }; }
    }),
    getDeckConfig: () => ({ new: { perDay: db.newLimit }, rev: { perDay: 200 } }),
    getDeckStats: ({ decks }) => {
      // como no Anki real: o baralho "Padrão" vazio derruba a chamada inteira
      if (decks.includes('Padrão')) throw new Error('Deck counts unavailable.');
      const out = {};
      decks.forEach((name, i) => {
        const cs = actions.findCards({ query: 'deck:"' + name + '"' }).map((id) => db.cards.get(id));
        out[i] = {
          name,
          new_count: Math.min(db.newLimit, cs.filter((c) => c.queue === 0).length),
          learn_count: cs.filter((c) => c.queue === 1).length,
          review_count: cs.filter((c) => c.queue === 2 && c.due <= db.today).length,
          total_in_deck: cs.length,
        };
      });
      return out;
    },
    answerCards: ({ answers }) => answers.map(({ cardId, ease }) => {
      const c = db.cards.get(cardId);
      if (!c) return false;
      db.answers.push({ cardId, ease });
      const now = Math.floor(Date.now() / 1000);
      if (ease === 1) Object.assign(c, { queue: 1, type: 1, due: now - 1, interval: 0 });
      else if (ease === 2 && c.queue !== 2) Object.assign(c, { queue: 1, type: 1, due: now + 600, interval: 0 });
      else {
        const ivl = Math.max(1, Math.round((c.interval || 1) * (ease === 4 ? 4 : ease === 3 ? 2.5 : 1.2)));
        Object.assign(c, { queue: 2, type: 2, due: db.today + ivl, interval: ivl });
      }
      return true;
    }),
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const { action, params } = JSON.parse(body);
      let out;
      try { out = { result: actions[action](params || {}), error: null }; } catch (e) { out = { result: null, error: e.message }; }
      res.end(JSON.stringify(out));
    });
  });
  return { db, server };
}

async function main() {
  // ---------- Markdown ----------
  const md = 'Energia: $E = mc^2$ custa $5 e $10\n\n$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$\n\n\\(a < b\\) e ![[graf.png]]';
  const pv = render(md, { mode: 'preview', cardDir: 'Fisica' });
  assert(pv.html.includes('class="katex"'), 'katex renderizado');
  assert(pv.html.includes('custa $5 e $10'), 'cifrão monetário preservado');
  assert(pv.html.includes('vaultimg://local/media/graf.png'), 'imagem ![[ ]] via protocolo');
  assert(render('![](media/img_1.png)', { cardDir: 'A/B' }).html.includes('vaultimg://local/media/img_1.png'), 'media/ relativo à raiz');
  assert(render('![](./x.png)', { cardDir: 'A/B' }).html.includes('vaultimg://local/A/B/x.png'), './ relativo ao cartão');
  const ak = render(md, { mode: 'anki', cardDir: 'Fisica' });
  assert(ak.html.includes('\\(E = mc^2\\)'), 'inline para MathJax');
  assert(ak.html.includes('\\[\\int_0^1 x\\,dx = \\frac{1}{2}'), 'bloco para MathJax');
  assert(ak.html.includes('\\(a &lt; b\\)'), 'escape em MathJax');
  assert(ak.html.includes('<img src="graf.png"'), 'imagem para mídia do Anki');
  const formula = String.raw`\begin{aligned}a &= \frac{1}{2} \\ b &= \sqrt{x}\end{aligned}`;
  for (const count of [1, 2, 4]) {
    const slashes = '\\'.repeat(count);
    const open = slashes + '[';
    const close = slashes + ']';
    const variants = [
      [`${open}${formula}${close}`, `\\[${formula}\\]`],
      [`${open}\n${formula}\n${close}`, `\\[\n${formula}\n\\]`],
      [`Antes ${open}${formula}${close} depois.`, `Antes \\[${formula}\\] depois.`],
      [`Antes\n${open}\n${formula}\n${close}\nDepois`, `Antes\n\\[\n${formula}\n\\]\nDepois`],
      [`> ${open}\n> ${formula}\n> ${close}`, `> \\[\n> ${formula}\n> \\]`],
      [`- ${open}\n  ${formula}\n  ${close}`, `- \\[\n  ${formula}\n  \\]`],
    ];
    for (const [input, standard] of variants) {
      const preview = render(input).html;
      assert(preview.includes('class="katex-display"'), `fórmula em bloco com ${count} barra(s): ${input}`);
      assert(!preview.includes('katex-error'), 'LaTeX interno preservado');
      assert.strictEqual(preview, render(standard).html, 'mesma pré-visualização do delimitador padrão');
      assert.strictEqual(render(input, { mode: 'anki' }).html, render(standard, { mode: 'anki' }).html, 'MathJax canônico no Anki');
    }
    const html = `<div>Antes ${open}${formula}${close} depois.</div>`;
    assert.strictEqual(renderHtmlMath(html), renderHtmlMath(`<div>Antes \\[${formula}\\] depois.</div>`), 'revisão HTML com delimitadores escapados');
    assert.strictEqual(anki.htmlToMarkdown(html, new Map()), `Antes \n$$\n${formula}\n$$\n depois.`, 'importação preserva comandos e quebras LaTeX');
    assert(!render(`${open}x^2`).html.includes('class="katex"'), 'abertura sem fechamento permanece texto');
    assert(!render('`' + open + 'x^2' + close + '`').html.includes('class="katex"'), 'código na linha permanece literal');
    assert(!render('```tex\n' + open + 'x^2' + close + '\n```').html.includes('class="katex"'), 'bloco de código permanece literal');
  }
  assert(!render(String.raw`Texto \\[x^2\] fim.`).html.includes('class="katex"'), 'delimitadores incompatíveis permanecem texto');
  assert(render('[link](https://example.com)').html.includes('<a href='), 'links Markdown preservados');
  console.log('✓ markdown');

  // ---------- Formato do cartão ----------
  const sample = '---\nid: 308\nuid: 51d06123ec0f93c6\nbaralho: Probabilidade\n---\n\n## Frente\n\nQual a definição de probabilidade segundo Bayes\n\n## Verso\n\nDado um evento $A$ e um espaço amostral $S$\n\n- item\n';
  const ps = parseCard(sample);
  assert.strictEqual(ps.id, 308);
  assert.strictEqual(ps.uid, '51d06123ec0f93c6');
  assert.strictEqual(ps.deck, 'Probabilidade');
  assert.strictEqual(ps.front, 'Qual a definição de probabilidade segundo Bayes');
  assert.strictEqual(ps.back, 'Dado um evento $A$ e um espaço amostral $S$\n\n- item');
  assert.strictEqual(serializeCard({ ...ps, tags: [] }), sample, 'reescrita idêntica ao original');
  assert.strictEqual(slugFromFront('Defina o que é uma $\\sigma-\\text{álgebra}$ de eventos'), 'Defina o que é uma -sigma--text{álgebra} de eventos');
  assert.strictEqual(slugFromFront('Prove que : \n$$a = -(-a)$$'), 'Prove que -');
  assert.strictEqual(slugFromFront('\n![](media/img_b1.png)'), 'cartão');
  assert.strictEqual(slugFromFront('Explique a estrutura `while` em Python, e mais coisas aqui para passar de 60'), 'Explique a estrutura while em Python, e mais coisas aqui par');
  // formato antigo deste programa continua sendo lido
  const legacy = parseCard('---\nid: 9f2c-uuid\ntags: [a]\nanki_id: 77\n---\n\nFrente\n\n<!-- verso -->\n\nVerso\n');
  assert.strictEqual(legacy.front, 'Frente');
  assert.strictEqual(legacy.back, 'Verso');
  assert.strictEqual(legacy.id, null);
  assert.strictEqual(legacy.legacyAnkiId, 77);
  console.log('✓ formato do cartão');

  // ---------- Vault ----------
  const settings = { rootDeck: 'Facul', defaultDeck: 'Flashcards', ankiModel: '' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-test-'));
  const v = new Vault(path.join(dir, 'vault'), { deckForFolder: (f) => anki.deckForFolder(f, settings) });
  await v.ensure();
  fs.mkdirSync(path.join(v.root, 'Prob'));
  fs.writeFileSync(path.join(v.root, 'Prob', 'Qual a definição de probabilidade segundo Bayes [308].md'), sample);
  await v.createFolder('', 'Física');
  await v.createFolder('Física', 'Mecânica');
  fs.mkdirSync(path.join(v.root, 'media'));
  fs.writeFileSync(path.join(v.root, 'media', 'graf.png'), Buffer.from([137, 80, 78, 71]));
  let c1 = await v.saveCard({ folder: 'Física/Mecânica', front: md, back: 'Resposta **forte**', tags: ['fis', 'mec'] });
  assert.strictEqual(c1.id, 309, 'id sequencial');
  assert.strictEqual(c1.uid, '51d06123ec0f93c6', 'uid do vault reaproveitado');
  assert(c1.path.endsWith('Energia- E = mc^2 custa 5 e 10 [309].md'), c1.path);
  const raw = fs.readFileSync(v.abs(c1.path), 'utf8');
  assert(raw.startsWith('---\nid: 309\nuid: 51d06123ec0f93c6\nbaralho: Facul::Física::Mecânica\ntags: [fis, mec]\n---\n\n## Frente\n\n'), raw);
  const parsed = parseCard(raw);
  assert.strictEqual(parsed.front, md, 'frente preservada byte a byte');
  assert.strictEqual(parsed.back, 'Resposta **forte**');
  c1 = await v.saveCard({ path: c1.path, front: 'Segunda lei de Newton $F=ma$' });
  assert(c1.path.endsWith('Segunda lei de Newton F=ma [309].md'), 'renomeia pela frente: ' + c1.path);
  assert.strictEqual(fs.readdirSync(v.abs('Física/Mecânica')).length, 1, 'arquivo antigo removido');
  const img = await v.saveAsset('foto.PNG', Buffer.from('abc'));
  assert(/^media\/img_[0-9a-f]{16}\.png$/.test(img), img);
  // renomear pasta atualiza o baralho
  await v.renameFolder('Prob', 'Probabilidade');
  const moved = (await v.listCards('Probabilidade'))[0];
  assert.strictEqual(moved.deck, 'Facul::Probabilidade');
  assert.strictEqual(moved.id, 308);
  const tree = await v.tree();
  assert.strictEqual(tree.total, 2);
  assert(!tree.children.some((c) => c.name === 'media'), 'media oculta na árvore');
  console.log('✓ vault');

  // ---------- Anki: envio ----------
  const { db, server } = fakeAnki();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  settings.ankiUrl = `http://127.0.0.1:${server.address().port}`;
  c1 = await v.saveCard({ path: c1.path, front: 'Newton: $F=ma$ ![](media/graf.png)', back: String.raw`\\[\frac{F}{m}=a\\]` });
  let r = await anki.exportToAnki({ vault: v, settings });
  assert.strictEqual(r.added, 2, JSON.stringify(r));
  assert(db.decks.has('Facul::Física::Mecânica'));
  assert(db.media.has('graf.png'), 'imagem enviada');
  const sent = [...db.notes.values()].find((n) => n.deck === 'Facul::Física::Mecânica');
  assert(sent.fields.Front.includes('\\(F=ma\\)'));
  assert(sent.fields.Back.includes(String.raw`\[\frac{F}{m}=a`), 'delimitador escapado enviado como MathJax padrão');
  c1 = await v.readCard(c1.path);
  assert(c1.ankiId, 'vínculo com o Anki guardado');
  assert(!/anki/i.test(fs.readFileSync(v.abs(c1.path), 'utf8')), 'cartão sem campos do Anki');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(v.root, '_anki.json'), 'utf8'))['309'], c1.ankiId);

  // reenviar atualiza, não duplica
  await v.saveCard({ path: c1.path, back: 'Atualizado' });
  r = await anki.exportToAnki({ vault: v, settings });
  assert.strictEqual(r.added, 0);
  assert.strictEqual(r.updated, 2);
  assert(db.notes.get(c1.ankiId).fields.Back.includes('Atualizado'));
  console.log('✓ envio para o Anki');

  // ---------- Anki: importação ----------
  const nid = actionsAdd(db, 'Facul::Química::Orgânica', '<div>Fórmula do metano? \\(CH_4 &lt; x\\)</div>', 'Resp <b>forte</b><br>[$$]x^2[/$$] <img src="mol%20a.png">');
  db.media.set('mol a.png', Buffer.from('img').toString('base64'));
  r = await anki.importFromAnki({ vault: v, settings, decks: ['Facul'] });
  assert.strictEqual(r.created, 1, JSON.stringify(r));
  assert.strictEqual(r.updated, 2);
  const q = (await v.listCards('Química/Orgânica')).find((c) => c.ankiId === nid);
  assert(q, 'pasta criada a partir do baralho');
  assert.strictEqual(q.id, 310);
  assert.strictEqual(q.deck, 'Facul::Química::Orgânica');
  assert(q.path.endsWith('Fórmula do metano CH_4 x [310].md'), q.path);
  assert(q.front.includes('$CH_4 < x$'), 'math convertido: ' + q.front);
  assert(q.back.includes('**forte**') && q.back.includes('$$\nx^2\n$$') && q.back.includes('![](media/mol%20a.png)'), q.back);
  assert(fs.existsSync(path.join(v.root, 'media', 'mol a.png')), 'imagem baixada');
  assert(render(q.back, { cardDir: q.folder }).html.includes('vaultimg://local/media/mol%20a.png'));
  const all = await v.listCards('', true);
  assert.strictEqual(all.length, 3, 'sem duplicatas');
  console.log('✓ importação do Anki');

  // ---------- Revisão: puxar pendentes do Anki e responder ----------
  const extra = actionsAdd(db, 'Facul::Extra', 'Cloze sem vault \\(a^2 &lt; b\\)', 'resp <img src="graf.png">');
  // cartão invertido (ord 1) de uma nota ligada ao vault
  const revCid = db.nextId++;
  db.cards.set(revCid, { ...db.newCard(c1.ankiId, 1) });
  db.notes.get(c1.ankiId).cards.push(revCid);
  // um cartão de revisão vencido
  const reviewCid = db.notes.get(nid).cards[0];
  Object.assign(db.cards.get(reviewCid), { queue: 2, type: 2, due: db.today - 2, interval: 3 });

  db.decks.add('Padrão');
  const dd = await anki.dueDecks(settings);
  assert.deepStrictEqual(dd.find((d) => d.name === 'Padrão'), { name: 'Padrão', newCount: 0, learnCount: 0, reviewCount: 0 }, 'baralho com erro calculado por busca');
  assert.strictEqual(dd.find((d) => d.name === 'Facul').reviewCount, 1, 'demais baralhos com contagem do Anki');
  assert.strictEqual(dd.find((d) => d.name === 'Facul').newCount, 4);
  let rq = await anki.reviewQueue({ vault: v, settings, deck: 'Facul', includeNew: true });
  assert.strictEqual(rq.items.length, 5, JSON.stringify(rq.items.map((i) => i.kind)));
  assert.strictEqual(rq.items[0].cardId, reviewCid, 'revisões vencidas antes dos novos');
  assert.strictEqual(rq.items[0].kind, 'review');
  assert.strictEqual(rq.items[0].source, 'vault');
  assert.strictEqual(rq.items[0].front, q.front, 'conteúdo vem do vault');
  const rev = rq.items.find((i) => i.cardId === revCid);
  const c1now = await v.readCard(rev.path);
  assert.strictEqual(rev.front, c1now.back, 'cartão invertido mostra o verso como pergunta');
  assert.strictEqual(rev.back, c1now.front);
  const ext = rq.items.find((i) => i.noteId === extra);
  assert.strictEqual(ext.source, 'anki');
  assert(!ext.questionHtml.includes('<style'), 'estilos removidos');
  assert(ext.answerHtml.includes('src="data:image/png;base64,'), 'imagem embutida');
  assert(renderHtmlMath(ext.questionHtml).includes('class="katex"'), 'fórmula do Anki renderizada');
  db.newLimit = 2;
  rq = await anki.reviewQueue({ vault: v, settings, deck: 'Facul', includeNew: true });
  assert.strictEqual(rq.items.filter((i) => i.kind === 'new').length, 2, 'respeita o limite diário de novos');
  rq = await anki.reviewQueue({ vault: v, settings, deck: 'Facul', includeNew: false });
  assert.strictEqual(rq.items.length, 1, 'sem novos');
  rq = await anki.reviewQueue({ vault: v, settings, deck: 'Facul::Física', includeNew: true });
  assert(rq.items.every((i) => i.deck.startsWith('Facul::Física')), 'filtra pelo baralho');

  let ans = await anki.answerCard(settings, reviewCid, 3);
  assert.deepStrictEqual(db.answers.at(-1), { cardId: reviewCid, ease: 3 }, 'resposta enviada ao Anki');
  assert.strictEqual(ans.next, 'em 8 dias', ans.next);
  ans = await anki.answerCard(settings, revCid, 1);
  assert.strictEqual(ans.next, 'em 1 min', ans.next);
  ans = await anki.answerCard(settings, extra + 1, 2);
  assert.strictEqual(ans.next, 'em 10 min', ans.next);
  rq = await anki.reviewQueue({ vault: v, settings, deck: 'Facul', includeNew: false });
  assert.deepStrictEqual(rq.items.map((i) => i.cardId), [revCid], 'cartão "De novo" volta; o de 10 min ainda não');
  assert.strictEqual(rq.learnLater, 1);
  const decksDue = await anki.dueDecks(settings);
  assert.strictEqual(decksDue.find((d) => d.name === 'Facul').learnCount, 2);
  assert.strictEqual(anki.describeNext({ queue: 2, type: 2, interval: 45 }), 'em 1,5 meses');
  console.log('✓ revisão com o Anki');

  // ---------- Mapas mentais ----------
  const mv = new Vault(path.join(dir, 'mapas'));
  await mv.ensure();
  await mv.createFolder('', 'Bio');
  const cel1 = await mv.saveCard({ folder: 'Bio', front: 'Célula', back: 'x' });
  const cel2 = await mv.saveCard({ folder: 'Bio', front: 'Núcleo', back: 'y' });
  let mm = await mv.createMap('Bio', 'Visão: geral');
  assert.strictEqual(mm.path, 'Bio/Visão_ geral.mapa.json');
  await assert.rejects(mv.createMap('Bio', 'Visão: geral'), /Já existe/);
  await assert.rejects(mv.createMap('Bio', '_oculto'), /inválido/);
  await mv.saveMap(mm.path, {
    nodes: [
      { id: 'a', type: 'card', card: cel1.id, path: cel1.path, title: 'Célula', x: 1.23, y: 0 },
      { id: 'b', type: 'card', card: cel2.id, path: cel2.path, title: 'Núcleo', x: 300, y: NaN },
      { id: 'b', type: 'note', text: 'repetido' },
      { id: 'n', type: 'note', text: 'Nota', x: 0, y: 200, color: 'blue' },
    ],
    links: [
      { id: 'l', from: 'a', to: 'b', label: 'contém', dir: 'to' },
      { id: 'm', from: 'a', to: 'sumiu', label: '', dir: 'to' },
      { id: 'k', from: 'a', to: 'a', label: '', dir: 'to' },
    ],
  });
  mm = await mv.readMap(mm.path);
  assert.deepStrictEqual(mm.data.nodes.map((n) => [n.id, n.x, n.y]), [['a', 1.2, 0], ['b', 300, 0], ['n', 0, 200]]);
  assert.deepStrictEqual(mm.data.links, [{ id: 'l', from: 'a', to: 'b', label: 'contém', dir: 'to' }]);
  assert.strictEqual((await mv.listCards('', true)).length, 2, 'mapa não vira cartão');
  assert.strictEqual((await mv.tree()).children[0].totalMaps, 1);
  let mapPath = await mv.renameMap(mm.path, 'Resumo');
  assert.strictEqual(mapPath, 'Bio/Resumo.mapa.json');
  mapPath = await mv.moveMap(mapPath, '');
  assert.strictEqual(mapPath, 'Resumo.mapa.json');
  assert.deepStrictEqual((await mv.listMaps('')).map((x) => [x.name, x.folder, x.cards, x.links]), [['Resumo', '', 2, 1]]);
  fs.unlinkSync(mv.abs(cel2.path));
  assert.strictEqual((await mv.saveCard({ folder: 'Bio', front: 'Novo', back: '' })).id, cel2.id + 1, 'não reutiliza o id que está num mapa');
  await assert.rejects(mv.saveMap('Bio/nada.mapa.json', {}), /não existe mais/);
  assert.throws(() => mv.mapAbs(cel1.path), /Não é um mapa/);
  assert.throws(() => mv.mapAbs('../fora.mapa.json'), /fora do vault/);
  fs.writeFileSync(mv.abs('Bio/Ruim.mapa.json'), '{');
  await assert.rejects(mv.readMap('Bio/Ruim.mapa.json'), /danificado/);
  assert.strictEqual((await mv.listMaps('Bio'))[0].broken, true);
  console.log('✓ mapas mentais');

  // ---------- Vault real (cópia; o original não é tocado) ----------
  const real = process.env.FLASHCARDS_REAL_VAULT;
  if (real && fs.existsSync(real)) {
    const copy = path.join(dir, 'real');
    fs.cpSync(real, copy, { recursive: true });
    const rv = new Vault(copy, { deckForFolder: (f) => anki.deckForFolder(f, { rootDeck: '' }) });
    const cards = await rv.listCards('', true);
    let same = 0;
    for (const c of cards) {
      assert(c.id !== null && c.uid, 'id/uid lidos: ' + c.path);
      assert.strictEqual(c.deck, rv.deckForFolder(c.folder), 'baralho = pasta: ' + c.path);
      for (const im of render(c.front + '\n' + c.back, { mode: 'anki', cardDir: c.folder }).images) {
        assert(fs.existsSync(rv.abs(im.rel)), 'imagem existe: ' + im.rel);
      }
      const saved = await rv.saveCard({ path: c.path });
      const again = parseCard(fs.readFileSync(rv.abs(saved.path), 'utf8'));
      assert.strictEqual(again.front, c.front);
      assert.strictEqual(again.back, c.back);
      if (saved.path === c.path) same++;
      else console.log('  nome diferente:', c.path, '->', saved.path);
    }
    console.log(`✓ vault real: ${cards.length} cartões lidos; ${same} regravados com o mesmo nome de arquivo`);
  }

  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('\nTodos os testes passaram.');
}

function actionsAdd(db, deck, front, back) {
  const id = db.nextId++;
  const cid = db.nextId++;
  db.notes.set(id, { id, model: 'Basic', fields: { Front: front, Back: back }, tags: ['quimica'], deck, cards: [cid] });
  db.cards.set(cid, db.newCard(id, 0));
  const parts = deck.split('::');
  for (let i = 1; i <= parts.length; i++) db.decks.add(parts.slice(0, i).join('::'));
  return id;
}

module.exports = { fakeAnki };
if (require.main === module) main().catch((e) => { console.error('✗', e); process.exit(1); });
