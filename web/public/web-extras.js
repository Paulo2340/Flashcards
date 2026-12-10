/* global api, modal, closeModal, confirmBox, toast, attempt, esc, showApp, closeEditor, flushSave, refreshTree, reloadList, state, store, uiIcon, $ */
// Recursos que só existem na versão web: botão "Dados" (backup, importação, lixeira),
// sincronização entre abas e o service worker para funcionar offline.
'use strict';

(function webExtras() {
  const LAST_BACKUP = 'flashcards-web:lastBackup';

  function fmtBytes(n) {
    if (n === null || n === undefined) return '—';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB';
  }
  function fmtDate(t) {
    return t ? new Date(t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca';
  }

  async function downloadBackup() {
    await flushSave();
    const name = await attempt(() => api.web.downloadBackup());
    if (name) toast('Backup baixado: ' + name);
  }

  async function importVault() {
    await flushSave();
    const r = await attempt(() => api.chooseVault());
    if (!r) return;
    closeEditor();
    state.folder = '';
    store.set('folder', '');
    await showApp();
    toast('Vault importado: ' + r);
  }

  async function openData() {
    const info = await attempt(() => api.web.storageInfo());
    if (!info) return;
    const last = Number(localStorage.getItem(LAST_BACKUP)) || 0;
    const wrap = document.createElement('div');
    wrap.className = 'web-data';
    wrap.innerHTML = `
      <p>${api.account.status.user
        ? `Seus cartões ficam guardados neste navegador e são sincronizados com a sua conta (<b>${esc(api.account.status.user.email)}</b>).`
        : 'Seus cartões ficam guardados <b>neste navegador</b>, neste computador.' + (api.account.enabled ? ' Entre na sua conta para sincronizar com outros aparelhos.' : ' Eles não vão para nenhum servidor.')}</p>
      <dl class="web-stats">
        <div><dt>Cartões</dt><dd>${info.cards}</dd></div>
        <div><dt>Imagens</dt><dd>${info.images}</dd></div>
        <div><dt>Espaço usado</dt><dd>${fmtBytes(info.usage)}</dd></div>
        <div><dt>Último backup</dt><dd>${esc(fmtDate(last))}</dd></div>
      </dl>
      <p class="muted">${info.persisted
        ? 'O navegador marcou estes dados como <b>persistentes</b>: ele não os apaga sozinho para liberar espaço.'
        : 'O navegador ainda pode apagar estes dados se faltar espaço, ou se você limpar os dados de navegação. <button class="linkish" id="wPersist">Pedir para guardar de forma persistente</button>'}</p>
      <div class="web-actions">
        <button class="btn primary" id="wBackup"><span data-icon="file"></span>Baixar backup (.zip)</button>
        <button class="btn" id="wImport">Importar vault…</button>
        <button class="btn danger" id="wTrash" ${info.trash ? '' : 'disabled'}>Esvaziar lixeira (${info.trash})</button>
      </div>
      <p class="muted small">O .zip tem a mesma estrutura do vault do app desktop: dá para abrir a pasta extraída lá, e importar de volta aqui.</p>`;
    if (typeof uiIcon === 'function') {
      for (const el of wrap.querySelectorAll('[data-icon]')) el.innerHTML = uiIcon(el.dataset.icon); // eslint-disable-line no-undef
    }
    const close = () => window.closeModal && window.closeModal(null);
    wrap.querySelector('#wBackup').onclick = () => { close(); downloadBackup(); };
    wrap.querySelector('#wImport').onclick = () => { close(); importVault(); };
    wrap.querySelector('#wTrash').onclick = async () => {
      close();
      const ok = await confirmBox('Esvaziar lixeira', `Os <b>${info.trash}</b> cartão(ões) excluídos serão apagados de vez. Isso não pode ser desfeito.`, 'Apagar de vez', true);
      if (ok && (await attempt(() => api.web.emptyTrash())) !== undefined) toast('Lixeira esvaziada');
    };
    const persistBtn = wrap.querySelector('#wPersist');
    if (persistBtn) {
      persistBtn.onclick = async () => {
        const ok = await api.web.requestPersist();
        toast(ok ? 'Dados marcados como persistentes' : 'O navegador não permitiu agora. Baixe backups de vez em quando.', !ok);
        close();
      };
    }
    modal({ title: 'Dados e backup', body: wrap, actions: [{ label: 'Fechar', value: true, primary: true }] });
  }

  // Botão "Dados" ao lado de Configurações
  const settings = $('btnSettings');
  const btn = document.createElement('button');
  btn.className = 'btn';
  btn.id = 'btnData';
  btn.title = 'Backup, importação e lixeira';
  btn.innerHTML = '<span data-icon="file"></span><span class="web-label">Dados</span>';
  btn.setAttribute('aria-label', 'Dados e backup');
  if (typeof uiIcon === 'function') btn.querySelector('[data-icon]').innerHTML = uiIcon('file'); // eslint-disable-line no-undef
  settings.parentNode.insertBefore(btn, settings);
  btn.onclick = openData;

  // ---------- Conta ----------
  const acct = api.account;
  const accBtn = document.createElement('button');
  accBtn.className = 'btn sync-btn';
  accBtn.id = 'btnAccount';
  settings.parentNode.insertBefore(accBtn, btn);

  const SYNC_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16m0 4v-4h-4"/></svg>';
  const CLOUD_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18Z"/></svg>';
  const LABEL = { syncing: 'Sincronizando…', ok: 'Sincronizado', offline: 'Offline', error: 'Erro ao sincronizar' };

  function renderAccount(st) {
    accBtn.classList.toggle('hidden', !st.enabled);
    if (!st.user) {
      accBtn.dataset.state = 'off';
      accBtn.innerHTML = CLOUD_ICON + '<span class="web-label">Entrar</span>';
      accBtn.setAttribute('aria-label', 'Entrar');
      accBtn.title = 'Entrar para sincronizar os cartões entre aparelhos';
      return;
    }
    accBtn.dataset.state = st.state;
    const pending = st.pending && st.state !== 'syncing' ? ` (${st.pending})` : '';
    accBtn.innerHTML = (st.state === 'syncing' ? SYNC_ICON : CLOUD_ICON) + `<span class="web-label">${LABEL[st.state] || 'Conta'}${pending}</span>`;
    accBtn.setAttribute('aria-label', (LABEL[st.state] || 'Conta') + pending);
    accBtn.title = `${st.user.email}` + (st.error ? `\n${st.error}` : '') + (st.lastSync ? `\nÚltima sincronização: ${fmtDate(st.lastSync)}` : '');
  }

  async function openLogin() {
    const wrap = document.createElement('div');
    wrap.className = 'web-login';
    wrap.innerHTML = `
      <p>Com uma conta, seus cartões ficam salvos na nuvem e aparecem em qualquer aparelho em que você entrar.
        Continuam funcionando sem internet; a sincronização acontece quando a conexão volta.</p>
      ${acct.status.google ? '<button class="btn wide" id="lGoogle">Entrar com o Google</button><div class="or"><span>ou</span></div>' : ''}
      <div class="field">
        <label for="lEmail">E-mail</label>
        <input id="lEmail" type="email" autocomplete="email" placeholder="voce@exemplo.com">
        <small>Enviamos um link de acesso. Não precisa de senha.</small>
      </div>
      <p class="muted login-sent hidden" id="lSent"></p>`;
    const g = wrap.querySelector('#lGoogle');
    if (g) g.onclick = () => attempt(() => acct.signInGoogle());
    const send = async () => {
      const email = wrap.querySelector('#lEmail').value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Digite um e-mail válido', true); return false; }
      const ok = await attempt(() => acct.signInEmail(email));
      if (ok === undefined) return false;
      const sent = wrap.querySelector('#lSent');
      sent.innerHTML = `Pronto! Abra o e-mail enviado para <b>${esc(email)}</b> e clique no link. Ele traz você de volta para cá, já conectado.`;
      sent.classList.remove('hidden');
      return true;
    };
    wrap.querySelector('#lEmail').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
    modal({
      title: 'Entrar',
      body: wrap,
      onOpen: () => wrap.querySelector('#lEmail').focus(),
      actions: [
        { label: 'Fechar', value: null },
        { label: 'Enviar link', primary: true, keepOpen: true, value: async () => { await send(); return false; } },
      ],
    });
  }

  async function openAccount() {
    const st = acct.status;
    const pending = await acct.pendingCount().catch(() => 0);
    const wrap = document.createElement('div');
    wrap.className = 'web-data';
    wrap.innerHTML = `
      <p>Conectado como <b>${esc(st.user.email)}</b>.</p>
      <dl class="web-stats three">
        <div><dt>Situação</dt><dd>${esc(LABEL[st.state] || '—')}</dd></div>
        <div><dt>Última sincronização</dt><dd>${esc(fmtDate(st.lastSync))}</dd></div>
        <div><dt>Para enviar</dt><dd>${pending}</dd></div>
      </dl>
      ${st.error ? `<p class="web-error">${esc(st.error)}</p>` : ''}
      <p class="muted">A sincronização é automática: ao abrir o app, alguns segundos depois de cada mudança e quando você volta para a aba.</p>`;
    const res = await modal({
      title: 'Sua conta',
      body: wrap,
      actions: [
        { label: 'Sair', value: 'logout', danger: true },
        { label: 'Fechar', value: null },
        { label: 'Sincronizar agora', value: 'sync', primary: true },
      ],
    });
    if (res === 'sync') {
      await flushSave();
      const r = await acct.syncNow();
      if (r) toast(r.pulled || r.pushed ? `Sincronizado: ${r.pulled} recebido(s), ${r.pushed} enviado(s)` : 'Tudo em dia');
      else if (acct.status.error) toast(acct.status.error, true);
    }
    if (res === 'logout') {
      const wipe = await modal({
        title: 'Sair da conta',
        body: `<p>Os cartões continuam salvos na sua conta. Quer apagá-los <b>deste navegador</b>?</p>
          <p class="muted">Apague se este computador não é seu. Se for, pode mantê-los aqui.</p>`,
        actions: [
          { label: 'Cancelar', value: null },
          { label: 'Manter neste navegador', value: 'keep' },
          { label: 'Apagar deste navegador', value: 'wipe', primary: true },
        ],
      });
      if (!wipe) return;
      await flushSave();
      await attempt(() => acct.signOut({ wipe: wipe === 'wipe' }));
      if (wipe === 'wipe') location.reload();
      else toast('Você saiu da conta');
    }
  }

  accBtn.onclick = () => (acct.status.user ? openAccount() : openLogin());
  const welcomeLogin = $('btnWelcomeLogin');
  if (welcomeLogin) {
    welcomeLogin.classList.toggle('hidden', !acct.enabled);
    welcomeLogin.onclick = openLogin;
  }
  let shownFor = null;
  acct.onStatus(async (st) => {
    renderAccount(st);
    // Entrou pela tela inicial (ou voltou do link do e-mail): abre o app
    if (st.user && shownFor !== st.user.id && !$('welcome').classList.contains('hidden')) {
      shownFor = st.user.id;
      closeModal(null);
      await showApp();
    }
  });
  renderAccount(acct.status);

  // Salva na hora quando a aba some (fechar, trocar de app no celular…)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.dirty) flushSave();
  });

  // Outra aba mudou o vault: atualiza a árvore e a lista
  api.web.onChange(async ({ remote }) => {
    if (!remote || $('app').classList.contains('hidden')) return;
    await refreshTree().catch(() => {});
    if (!state.dirty) await reloadList().catch(() => {});
  });

  // Funciona offline depois da primeira visita
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
