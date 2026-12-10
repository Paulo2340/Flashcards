// Abre a edição empacotada com configurações de teste e verifica o renderer via CDP local.
// Uso: node scripts/smoke-package.js
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const assert = require('assert/strict');

async function main() {
  const root = path.resolve(__dirname, '..');
  const review = path.join(root, '.impeccable', 'review');
  const verification = JSON.parse(fs.readFileSync(path.join(review, 'verification.json'), 'utf8'));
  const config = JSON.parse(fs.readFileSync(path.join(verification.fixture, 'config.json'), 'utf8'));
  const data = path.join(root, '.impeccable', 'qa', 'package-' + Date.now());
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ ...config, vaultPath: path.join(verification.fixture, 'Vault de demonstração'), appearance: 'mint', theme: 'dark', editorMode: 'edit' }));
  const exe = process.argv[2] ? path.resolve(root, process.argv[2]) : path.join(root, 'release', 'menta', 'win-unpacked', 'Flashcards Menta.exe');
  const child = spawn(exe, ['--remote-debugging-port=39471', '--remote-debugging-address=127.0.0.1'], {
    cwd: root, env: { ...process.env, FLASHCARDS_USERDATA: data, FLASHCARDS_UI_VERIFY: '1' }, windowsHide: true, stdio: 'ignore',
  });
  let socket;
  try {
    let pages;
    for (let i = 0; i < 300; i++) {
      try { pages = await (await fetch('http://127.0.0.1:39471/json')).json(); if (pages.some(p => p.type === 'page')) break; } catch (_) { /* inicializando */ }
      await new Promise(r => setTimeout(r, 100));
    }
    const page = pages && pages.find(p => p.type === 'page');
    assert(page, 'janela do programa empacotado disponível');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let nextId = 0;
    const pending = new Map();
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    const call = (method, params) => new Promise(resolve => { const id = ++nextId; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => {
      const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert(!result.result.exceptionDetails, JSON.stringify(result.result.exceptionDetails));
      return result.result.result.value;
    };
    for (let i = 0; i < 100; i++) {
      if (await evaluate('typeof state !== "undefined" && !!state.tree')) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const result = await evaluate(`(async () => {
      await selectFolder('Matemática Profunda/Fundamentos Aritméticos e Algébricos');
      await openCard(state.cards.find(c=>c.ankiId && c.front.includes('$')).path);
      setMode('split');
      return { title:document.title, theme:document.documentElement.dataset.theme, appearance:document.documentElement.dataset.appearance,
        cards:state.cards.length, katex:!!$('frontPreview').querySelector('.katex'),
        styled:getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
        icon:!!document.querySelector('.brand-mark svg'),
        vault:(await api.vaultInfo()).root };
    })()`);
    assert.equal(result.title, 'Flashcards Menta');
    assert.equal(result.appearance, 'mint');
    assert.equal(result.theme, 'dark');
    assert.equal(result.styled, '#70e7c5');
    assert.equal(result.katex, true);
    assert.equal(result.icon, true);
    assert(result.cards > 0);
    const bracketMath = await evaluate('(' + function () {
      const formula = String.raw`\begin{aligned}a &= \frac{1}{2} \\ b &= \sqrt{x}\end{aligned}`;
      const checks = [];
      for (const count of [1, 2, 4]) {
        const slashes = '\\'.repeat(count);
        const open = slashes + '[';
        const close = slashes + ']';
        for (const input of [open + formula + close, open + '\n' + formula + '\n' + close, 'Antes ' + open + formula + close + ' depois.']) {
          $('frontPreview').innerHTML = api.renderMarkdown(input, '');
          checks.push({ slashes: count, display: $('frontPreview').querySelectorAll('.katex-display').length,
            errors: $('frontPreview').querySelectorAll('.katex-error, .math-error').length });
        }
        const html = api.renderAnkiHtml('<div>' + open + formula + close + '</div>');
        const review = document.createElement('div');
        review.innerHTML = html;
        checks.push({ slashes: count, display: review.querySelectorAll('.katex-display').length,
          errors: review.querySelectorAll('.katex-error, .math-error').length });
      }
      return checks;
    }.toString() + ')()');
    assert.equal(bracketMath.length, 12);
    assert(bracketMath.every(c => c.display === 1 && c.errors === 0), JSON.stringify(bracketMath));
    result.bracketMath = bracketMath;
    fs.writeFileSync(path.join(review, process.argv[2] ? 'portable-smoke.json' : 'package-smoke.json'), JSON.stringify({ executable:exe, ...result }, null, 2));
    console.log(JSON.stringify({ packagedApp: 'ok', executable:exe, ...result }));
    await call('Browser.close', {});
  } finally {
    if (socket) socket.close();
    if (child.exitCode === null) child.kill();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
