/* global api, $, esc, store, state, modal, closeModal, toast, attempt, applyTheme, showApp, closeEditor, flushSave */
// Janela de configurações.
'use strict';

async function openSettings() {
  const c = state.config;
  let models = [];
  try { models = (await api.ankiStatus()).models; } catch (_) { /* Anki fechado */ }
  const info = await api.vaultInfo();
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <section class="form-section">
      <div class="field">
        <label for="sVault">Pasta do vault</label>
        <div class="field-row"><input id="sVault" readonly><button class="btn" id="sChange">Trocar…</button></div>
        <small>Onde os cartões (.md) e as imagens (pasta media) ficam guardados.</small>
      </div>
      <div class="field-pair">
        <div class="field">
          <label for="sAppearance">Aparência</label>
          <select id="sAppearance"><option value="mint">Menta</option><option value="classic">Clássica</option></select>
        </div>
        <div class="field">
          <label for="sTheme">Tema</label>
          <select id="sTheme"><option value="system">Seguir o Windows</option><option value="light">Claro</option><option value="dark">Escuro</option></select>
        </div>
      </div>
    </section>
    <section class="form-section">
      <h3>Anki</h3>
      <div class="field-pair">
        <div class="field">
          <label for="sRoot">Baralho-pai (opcional)</label>
          <input id="sRoot" placeholder="ex.: Faculdade">
          <small><code>Física/Mecânica</code> vira <code>Faculdade::Física::Mecânica</code>.</small>
        </div>
        <div class="field">
          <label for="sDefault">Baralho dos cartões sem pasta</label>
          <input id="sDefault">
          <small>Para os cartões na raiz do vault.</small>
        </div>
      </div>
      <div class="field">
        <label for="sModel">Tipo de nota para cartões novos</label>
        ${models.length
          ? `<select id="sModel"><option value="">Automático (Básico)</option>${models.map((m) => `<option>${esc(m)}</option>`).join('')}</select>`
          : '<input id="sModel" placeholder="Automático (abra o Anki para listar)">'}
        <small>Os dois primeiros campos do tipo de nota recebem Frente e Verso.</small>
      </div>
      <div class="field">
        <label for="sUrl">Endereço do AnkiConnect</label>
        <input id="sUrl">
      </div>
    </section>`;
  wrap.querySelector('#sVault').value = info.root;
  wrap.querySelector('#sTheme').value = c.theme || 'system';
  wrap.querySelector('#sAppearance').value = c.appearance || 'mint';
  wrap.querySelector('#sRoot').value = c.rootDeck || '';
  wrap.querySelector('#sDefault').value = c.defaultDeck || 'Flashcards';
  wrap.querySelector('#sModel').value = c.ankiModel || '';
  wrap.querySelector('#sUrl').value = c.ankiUrl || 'http://127.0.0.1:8765';
  wrap.querySelector('#sChange').onclick = async () => {
    await flushSave();
    const r = await attempt(() => api.chooseVault());
    if (r) {
      closeModal(null);
      closeEditor();
      state.folder = '';
      store.set('folder', '');
      await showApp();
      toast('Vault aberto: ' + r);
    }
  };
  const res = await modal({
    title: 'Configurações',
    body: wrap,
    actions: [
      { label: 'Cancelar', value: null },
      {
        label: 'Salvar', primary: true,
        value: () => ({
          theme: wrap.querySelector('#sTheme').value,
          appearance: wrap.querySelector('#sAppearance').value,
          rootDeck: wrap.querySelector('#sRoot').value.trim(),
          defaultDeck: wrap.querySelector('#sDefault').value.trim() || 'Flashcards',
          ankiModel: wrap.querySelector('#sModel').value.trim(),
          ankiUrl: wrap.querySelector('#sUrl').value.trim() || 'http://127.0.0.1:8765',
        }),
      },
    ],
  });
  if (!res) return;
  state.config = await api.setConfig(res);
  applyTheme();
  toast('Configurações salvas');
}
