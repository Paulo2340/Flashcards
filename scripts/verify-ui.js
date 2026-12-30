// Executa o aplicativo real com um vault de demonstração isolado.
// Uso: node_modules/.bin/electron scripts/verify-ui.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { serializeCard, slugFromFront } = require('../src/main/vault');

const root = path.resolve(__dirname, '..', '.impeccable');
const review = path.join(root, 'review');
const data = path.join(root, 'qa', 'session-' + Date.now());
const vaultPath = path.join(data, 'Vault de demonstração');
const folder = 'Matemática Profunda/Fundamentos Aritméticos e Algébricos';
fs.mkdirSync(review, { recursive: true });
fs.mkdirSync(data, { recursive: true });
process.env.FLASHCARDS_USERDATA = data;
process.env.FLASHCARDS_UI_VERIFY = '1';
app.commandLine.appendSwitch('force-device-scale-factor', '1');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
let firstPath;
let checks = 0;

function seed() {
  fs.mkdirSync(vaultPath, { recursive: true });
  let nextId = 401;
  const save = (folder, front, back) => {
    const id = nextId++;
    const rel = folder + '/' + slugFromFront(front) + ` [${id}].md`;
    fs.mkdirSync(path.dirname(path.join(vaultPath, rel)), { recursive: true });
    fs.writeFileSync(path.join(vaultPath, rel), serializeCard({ id, uid:'abcdef0123456789', deck:folder.split('/').join('::'), front, back }));
    return {id, path:rel};
  };
  const fronts = [
    'Prove que:\n$$a \\cdot 0 = 0$$',
    'Prove que:\n$$(-1)a = -a$$',
    'Prove que:\n$$(-a)b = (-b)a = -(ab)$$',
    'Quais as propriedades básicas dos inteiros na multiplicação?',
    'Se $a+b=0$, temos que $a=-b$ e $b=-a$.',
    'Defina o elemento neutro da multiplicação.',
    'Enuncie a propriedade distributiva.',
    'O que caracteriza um número inteiro?',
    'Como demonstrar a unicidade do elemento neutro?',
  ];
  const map = {};
  for (let i = 0; i < fronts.length; i++) {
    const c = save(folder, fronts[i], 'Pela distributividade, $a(0+0)=a0+a0$.\n\nSubtraindo $a0$ de ambos os lados, obtemos $a \\cdot 0=0$.');
    map[c.id] = 1000 + i;
    if (!i) firstPath = c.path;
  }
  for (const name of ['CEIA', 'Filosofia', 'História da Igreja', 'Inglês', 'Padrão', 'Português', 'Probabilidade/Eventos e Probabilidades', 'Python']) {
    save(name, 'Cartão de demonstração: ' + name.split('/').pop(), 'Conteúdo ilustrativo para verificar a interface.');
  }
  fs.writeFileSync(path.join(vaultPath, '_anki.json'), JSON.stringify(map));
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ vaultPath, appearance: 'mint', theme: 'dark', editorMode: 'edit' }));
}

async function verify(win) {
  win.webContents.setBackgroundThrottling(false);
  const run = async (code) => {
    try { return await win.webContents.executeJavaScript(code, true); }
    catch (error) { throw new Error(code + '\n' + error.message + '\n' + errors.join('\n')); }
  };
  const waitFor = async (code) => {
    for (let i = 0; i < 100; i++) {
      if (await run(code)) return;
      await sleep(100);
    }
    throw new Error('Tempo esgotado: ' + code);
  };
  const capture = async (name, width, height) => {
    // Invalida a superfície também quando duas capturas têm a mesma dimensão.
    win.setContentSize(width + 1, height);
    await sleep(80);
    win.setContentSize(width, height);
    await sleep(250);
    await run('document.fonts.ready');
    await run(`typeof graph !== 'undefined' && graph.active && (resizeGraph(), drawGraph())`);
    const metrics = await run(`(() => {
      const rect = (s) => { const r=document.querySelector(s).getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; };
      const overflow = [...document.querySelectorAll('.top-actions .btn, .seg button, .toolbar button, #tagsInput, .sides')]
        .filter(e => e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().bottom > innerHeight + 1).map(e=>e.id||e.textContent);
      return { viewport: {width:innerWidth,height:innerHeight}, sidebar:rect('.sidebar'),list:rect('.cardlist'),editor:rect('.editor'),sides:rect('.sides'),overflow };
    })()`);
    assert.deepEqual(metrics.overflow, [], name + ': controles fora da janela');
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(review, name + '.png'), image.toPNG());
    // A captura de janela oculta não inclui o canvas acelerado: salva o grafo à parte.
    const canvas = await run(`typeof graph !== 'undefined' && graph.active ? $('graphCanvas').toDataURL('image/png') : null`);
    if (canvas) fs.writeFileSync(path.join(review, name + '-canvas.png'), Buffer.from(canvas.split(',')[1], 'base64'));
    return metrics;
  };

  await waitFor(`state.tree && !$('app').classList.contains('hidden')`);
  await run(`selectFolder(${JSON.stringify(folder)})`);
  await run(`openCard(${JSON.stringify(firstPath)})`);
  assert.equal(await run(`$('frontInput').value.includes(${JSON.stringify('a \\cdot 0')})`), true);
  assert.equal(await run(`$('cardCount').textContent`), '9 cartões');
  checks += 2;
  const metrics = {};
  metrics.reference = await capture('reference-size', 1672, 941);
  metrics.desktop = await capture('desktop', 1400, 880);
  await run(`setMode('split')`);
  assert.equal(await run(`$('frontPreview').querySelectorAll('.katex').length > 0`), true);
  metrics.split = await capture('split', 1400, 880);
  checks++;
  await run(`setMode('preview')`);
  assert.equal(await run(`getComputedStyle($('frontInput')).display`), 'none');
  checks++;
  await run(`setMode('edit')`);
  metrics.compact = await capture('compact', 1050, 700);
  metrics.minimum = await capture('minimum', 900, 560);
  win.setContentSize(1400, 880);

  // A busca e a gravação passam pelos IPCs e pelos arquivos reais da fixture.
  await run(`$('searchInput').value='distributiva'; onSearch()`);
  await waitFor(`state.cards.length===1 && state.searchQuery==='distributiva'`);
  checks++;
  await run(`selectFolder(${JSON.stringify(folder)})`);
  await run(`newCard()`);
  await run(`$('frontInput').value='Teste de gravação Menta'; $('frontInput').dispatchEvent(new Event('input')); $('backInput').value='Resposta com $x^2$'; $('backInput').dispatchEvent(new Event('input')); $('tagsInput').value='teste interface'; $('tagsInput').dispatchEvent(new Event('input')); flushSave()`);
  const saved = await run(`api.readCard(state.card.path)`);
  assert.equal(saved.front, 'Teste de gravação Menta');
  assert.equal(saved.back, 'Resposta com $x^2$');
  assert.deepEqual(saved.tags, ['teste', 'interface']);
  checks += 3;
  await run(`$('frontInput').focus(); $('frontInput').select(); document.querySelector('#toolbar [data-wrap="<u>"]').click(); flushSave()`);
  assert.equal(await run(`$('frontInput').value`), '<u>Teste de gravação Menta</u>');
  assert.equal(await run(`api.renderMarkdown($('frontInput').value).includes('<u>')`), true);
  checks += 2;
  await run(`startStudy()`);
  assert.equal(await run(`$('study').classList.contains('hidden')`), false);
  await run(`flipStudy()`);
  assert.equal(await run(`$('studyBack').classList.contains('hidden')`), false);
  metrics.study = await capture('study', 1400, 880);
  await run(`closeStudy()`);
  checks += 2;

  // Aba Mapas: criar, colocar cartões, ligar, nomear, desfazer, organizar e reabrir do disco.
  await run(`setView('maps')`);
  await run(`void newMap()`);
  await waitFor(`!$('modalBackdrop').classList.contains('hidden')`);
  await run(`$('promptInput').value='Mapa de teste'; $('modalActions').querySelector('.primary').click()`);
  await waitFor(`maps.open && maps.open.name==='Mapa de teste' && maps.list.length===1`);
  assert.equal(await run(`maps.open.folder`), folder);
  await run(`addManyToMap(state.cards)`);
  assert.equal(await run(`maps.open.data.nodes.length === state.cards.length && $('mapNodes').querySelectorAll('.katex').length > 0`), true);
  await run(`(() => { const ids = maps.open.data.nodes.map((n) => n.id); for (let i = 1; i < 6; i++) { connectMapNodes(ids[i < 4 ? 0 : 1], ids[i]); $('mapLinkLabel').value = 'ligação ' + i; $('mapLinkLabel').dispatchEvent(new Event('input')); closeLinkBox(); } arrangeMap(); })()`);
  assert.equal(await run(`maps.open.data.links.length`), 5);
  await run(`undoMap(); undoMap(); undoMap()`);
  assert.equal(await run(`maps.open.data.links.length`), 4);
  await run(`redoMap(); redoMap(); redoMap(); flushMap()`);
  assert.equal(await run(`(async () => JSON.stringify((await api.readMap(maps.open.path)).data.links.map((l) => l.label)))()`), JSON.stringify([1, 2, 3, 4, 5].map((i) => 'ligação ' + i)));
  metrics.map = await capture('map', 1400, 880);
  metrics.mapMinimum = await capture('map-minimum', 900, 560);
  win.setContentSize(1400, 880);
  await run(`void openMapNode(maps.open.data.nodes[0].id)`);
  await waitFor(`!!document.querySelector('.map-card')`);
  await run(`$('modalActions').querySelector('.primary').click()`);
  metrics.mapCard = await capture('map-card', 1400, 880);
  assert.equal(await run(`document.querySelectorAll('.map-card-links button').length`), 3);
  await run(`closeModal(null)`);
  await run(`void renameMap(maps.list[0])`);
  await waitFor(`!$('modalBackdrop').classList.contains('hidden')`);
  await run(`$('promptInput').value='Mapa renomeado'; $('modalActions').querySelector('.primary').click()`);
  await waitFor(`maps.open.name==='Mapa renomeado' && maps.list[0].name==='Mapa renomeado'`);
  assert.equal(fs.existsSync(path.join(vaultPath, folder, 'Mapa renomeado.mapa.json')), true);
  await run(`(async () => { const c = state.cards.find((x) => x.front.includes('distributiva')); await api.saveCard({ path: c.path, front: 'Frente nova' }); await reloadList(); })()`);
  assert.equal(await run(`maps.open.data.nodes.some((n) => nodeTitle(n) === 'Frente nova')`), true, 'o mapa acompanha o cartão renomeado');
  await run(`setView('cards')`);
  checks += 8;

  // Aba Grafo: pastas e cartões viram nós; clicar num cartão abre o painel e o editor.
  await run(`setView('graph')`);
  await waitFor(`graph.nodes.length > 0 && graph.nodes.some(n => n.kind === 'card')`);
  assert.equal(await run(`getComputedStyle(document.querySelector('.sidebar')).display`), 'none');
  const counts = await run(`({ folders: graph.nodes.filter(n => n.kind==='folder').length, cards: graph.nodes.filter(n => n.kind==='card').length, total: graph.cards.length })`);
  assert.equal(counts.cards, counts.total, 'todos os cartões aparecem no grafo');
  // A janela de teste fica oculta (sem requestAnimationFrame): a simulação roda aqui.
  await run(`for (let i = 0; i < 300; i++) simulate(); fitGraph(false)`);
  metrics.graph = await capture('graph', 1400, 880);
  await run(`selectGraphNode(graph.nodes.find(n => n.kind==='card' && n.path===${JSON.stringify(firstPath)}))`);
  assert.equal(await run(`$('graphInfo').classList.contains('hidden')`), false);
  metrics.graphCard = await capture('graph-card', 1400, 880);
  await run(`selectGraphNode(graph.nodes.find(n => n.kind==='folder' && n.path===${JSON.stringify(folder)}))`);
  await run(`zoomAt(700, 440, 1.8)`);
  metrics.graphFolder = await capture('graph-folder', 1400, 880);
  metrics.graphMinimum = await capture('graph-minimum', 900, 560);
  win.setContentSize(1400, 880);
  await run(`(async () => { state.config = await api.setConfig({ theme: 'light' }); applyTheme(); selectGraphNode(null); fitGraph(false); })()`);
  metrics.graphLight = await capture('graph-light', 1400, 880);
  await run(`(async () => { state.config = await api.setConfig({ theme: 'dark' }); applyTheme(); selectGraphNode(graph.byId.get('f:' + ${JSON.stringify(folder)})); })()`);
  await run(`toggleGraphFolder(graph.selected)`);
  assert.equal(await run(`graph.nodes.some(n => n.kind==='card' && n.folder===${JSON.stringify(folder)})`), false);
  await run(`toggleGraphFolder(graph.byId.get('f:' + ${JSON.stringify(folder)}))`);
  await run(`openGraphCard(graph.nodes.find(n => n.kind==='card' && n.path===${JSON.stringify(firstPath)}))`);
  await waitFor(`!graph.active && state.card && state.card.path===${JSON.stringify(firstPath)}`);
  checks += 5;

  // Os seletores de aparência e tema usam o diálogo que o usuário recebe.
  await run(`void openSettings()`);
  await waitFor(`!$('modalBackdrop').classList.contains('hidden')`);
  await run(`$('sAppearance').value='classic'; $('sTheme').value='light'; $('modalActions').querySelector('.primary').click()`);
  await waitFor(`document.documentElement.dataset.appearance==='classic'`);
  assert.equal(await run(`getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()`), '#f6f5f2');
  metrics.classic = await capture('classic', 1400, 880);
  checks++;
  await run(`void openSettings()`);
  await waitFor(`!$('modalBackdrop').classList.contains('hidden')`);
  await run(`$('sAppearance').value='mint'; $('sTheme').value='light'; $('modalActions').querySelector('.primary').click()`);
  await waitFor(`document.documentElement.dataset.appearance==='mint'`);
  metrics.light = await capture('light', 1400, 880);
  assert.equal(await run(`getComputedStyle(document.documentElement).getPropertyValue('--text').trim()`), '#233a32');
  checks++;
  await run(`(async () => { state.config=await api.setConfig({appearance:'mint',theme:'dark'}); applyTheme(); await openCard(${JSON.stringify(firstPath)}); })()`);
  await run(`void openSettings()`);
  await waitFor(`!$('modalBackdrop').classList.contains('hidden')`);
  metrics.settings = await capture('settings', 1400, 880);
  await run(`closeModal(null)`);

  await run(`(async () => { await flushSave(); await api.setConfig({vaultPath:null}); })()`);
  await win.loadFile(path.resolve(__dirname, '../src/renderer/index.html'));
  // A instância atual mantém o vault; a tela inicial é inspecionada explicitamente.
  await waitFor(`state.config !== null`);
  await run(`showWelcome()`);
  metrics.welcome = await capture('welcome', 1400, 880);
  assert.equal(errors.length, 0, errors.join('\n'));
  fs.writeFileSync(path.join(review, 'verification.json'), JSON.stringify({ checks, errors, metrics, syntheticData: true, fixture: data }, null, 2));
  console.log(JSON.stringify({ checks, errors, screenshots: Object.keys(metrics), review }));
  app.exit(0);
}

try {
  seed();
  app.on('browser-window-created', (_event, win) => {
    win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
    win.webContents.once('did-finish-load', () => verify(win).catch((error) => { console.error(error); app.exit(1); }));
  });
  require('../src/main/main');
} catch (error) { console.error(error); app.exit(1); }
