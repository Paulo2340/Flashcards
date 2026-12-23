/* global api, $, esc, state, modal, setModalActions, confirmBox, toast, folderLabel, flushSave, refreshTree, reloadList, openCard */
// Importar, enviar e testar a conexão com o Anki.
'use strict';

let progressOff = null;
function progressBody(text) {
  return `<p id="progText">${esc(text)}</p><div class="progress"><div id="progBar"></div></div><p class="muted" id="progLabel"></p>`;
}
function listenProgress() {
  if (progressOff) progressOff();
  progressOff = api.onAnkiProgress((p) => {
    const bar = $('progBar');
    if (!bar) return;
    bar.style.width = Math.round((p.done / Math.max(1, p.total)) * 100) + '%';
    $('progLabel').textContent = `${p.done}/${p.total} — ${p.label || ''}`;
  });
}
function showReport(title, lines, errors) {
  const errs = errors && errors.length
    ? `<p><b>${errors.length} aviso(s):</b></p><ul>${errors.slice(0, 200).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`
    : '';
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = `<div class="report"><p>${lines.join('<br>')}</p>${errs}</div>`;
  setModalActions([{ label: 'Fechar', value: true, primary: true }]);
}

async function ankiStatus() {
  try {
    const s = await api.ankiStatus();
    toast(`Conectado ao Anki (AnkiConnect v${s.version}, ${s.models.length} tipos de nota).`);
  } catch (e) {
    ankiHelp(e.message);
  }
}

// Só mostra "Anki não encontrado" quando realmente não há conexão;
// os demais erros aparecem com a mensagem que o Anki devolveu.
function ankiHelp(msg) {
  if (!/conectar ao Anki/i.test(msg)) {
    modal({
      title: 'O Anki respondeu com um erro',
      body: `<p>${esc(msg)}</p><p class="muted">O Anki está conectado; o erro aconteceu ao executar o pedido.</p>`,
      actions: [{ label: 'Fechar', value: true, primary: true }],
    });
    return;
  }
  modal({
    title: 'Anki não encontrado',
    body: `<p>${esc(msg)}</p>
      <ol class="muted">
        <li>Abra o Anki.</li>
        <li>Menu <b>Ferramentas › Complementos › Obter complementos…</b></li>
        <li>Digite o código <code>2055492159</code> (AnkiConnect) e reinicie o Anki.</li>
        <li>Deixe o Anki aberto enquanto importa ou envia cartões.</li>
      </ol>`,
    actions: [{ label: 'Fechar', value: true, primary: true }],
  });
}

async function ankiImport() {
  let decks;
  try { decks = await api.ankiDecks(); } catch (e) { return ankiHelp(e.message); }
  const wrap = document.createElement('div');
  const root = (state.config.rootDeck || '').trim();
  wrap.innerHTML = `<p class="muted">Cada baralho vira uma pasta (subbaralhos <code>A::B</code> viram subpastas${root ? `; o prefixo <code>${esc(root)}::</code> é removido` : ''}).
    Cartões já importados antes são atualizados, não duplicados.</p>
    <div class="deck-tools"><button class="btn small" id="selAll">Marcar todos</button><button class="btn small" id="selNone">Desmarcar</button></div>
    <div class="deck-list deck-import">${decks.map((d) => {
      const depth = d.name.split('::').length - 1;
      return `<label style="--depth:${depth}"><input type="checkbox" value="${esc(d.name)}"> ${esc(d.name.split('::').pop())}<span class="n">${d.total ?? ''}</span></label>`;
    }).join('')}</div>`;
  wrap.querySelector('#selAll').onclick = () => wrap.querySelectorAll('input').forEach((i) => { i.checked = true; });
  wrap.querySelector('#selNone').onclick = () => wrap.querySelectorAll('input').forEach((i) => { i.checked = false; });
  // marcar um baralho marca os subbaralhos
  wrap.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => {
    wrap.querySelectorAll('input').forEach((o) => { if (o.value.startsWith(inp.value + '::')) o.checked = inp.checked; });
  }));

  const chosen = await modal({
    title: 'Importar do Anki',
    body: wrap,
    actions: [
      { label: 'Cancelar', value: null },
      { label: 'Importar', primary: true, value: () => [...wrap.querySelectorAll('input:checked')].map((i) => i.value) },
    ],
  });
  if (!chosen || !chosen.length) return;
  // envia só os "topos" (o Anki já inclui subbaralhos na busca)
  const tops = chosen.filter((d) => !chosen.some((o) => d.startsWith(o + '::')));

  await flushSave();
  listenProgress();
  const p = modal({ title: 'Importando do Anki…', body: progressBody('Lendo notas do Anki…'), actions: [] });
  try {
    const r = await api.ankiImport(tops);
    showReport('Importação concluída', [
      `<b>${r.created}</b> cartão(ões) novos, <b>${r.updated}</b> atualizados`,
      `${r.folders} pasta(s), ${r.images} imagem(ns) baixadas`,
    ], r.errors);
  } catch (e) {
    showReport('Erro na importação', [esc(e.message)]);
  }
  await p;
  await refreshTree();
  await reloadList();
  if (state.card) {
    const p2 = state.card.path; state.card = null; await openCard(p2);
  }
}

async function ankiExport(all) {
  const folder = all ? '' : state.folder;
  const root = (state.config.rootDeck || '').trim();
  const example = folder ? (root ? root + '::' : '') + folder.split('/').join('::') : (root || state.config.defaultDeck || 'Flashcards');
  const ok = await confirmBox(
    'Enviar para o Anki',
    `Serão enviados todos os cartões de <b>${esc(all ? 'todo o vault' : folderLabel(folder))}</b> (incluindo subpastas).<br><br>
     As pastas viram baralhos — por exemplo <code>${esc(example)}</code>. Cartões já enviados antes são <b>atualizados</b> no Anki (inclusive se mudaram de pasta).
     As fórmulas vão como MathJax e as imagens são copiadas para a mídia do Anki.`,
    'Enviar'
  );
  if (!ok) return;
  await flushSave();
  listenProgress();
  const p = modal({ title: 'Enviando para o Anki…', body: progressBody('Preparando cartões…'), actions: [] });
  try {
    const r = await api.ankiExport(folder);
    showReport('Envio concluído', [
      `<b>${r.added}</b> cartão(ões) novos, <b>${r.updated}</b> atualizados, ${r.skipped} ignorados`,
      `${r.decks} baralho(s), ${r.images} imagem(ns) enviadas`,
    ], r.errors);
  } catch (e) {
    showReport('Erro no envio', [esc(e.message)]);
  }
  await p;
  await reloadList();
}
