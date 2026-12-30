// Testes da camada web: o vault do desktop rodando sobre o IndexedDB (simulado)
// e o ciclo backup .zip -> importação. Uso: npm test
import 'fake-indexeddb/auto';
import * as esbuild from 'esbuild';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fc-web-')), 'entry.mjs');

const entry = `
  export * as memfs from './src/memfs.js';
  export { Vault, parseCard } from '../src/main/vault.js';
  export * as backup from './src/backup.js';
  export { createHash } from './src/shims/crypto.js';
  export { createSync } from './src/sync.js';
`;
await esbuild.build({
  stdin: { contents: entry, resolveDir: here, loader: 'js' },
  outfile: out,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  nodePaths: [path.join(here, 'node_modules')],
  alias: {
    fs: path.join(here, 'src', 'memfs.js'),
    crypto: path.join(here, 'src', 'shims', 'crypto.js'),
    path: 'path-browserify',
  },
  inject: [path.join(here, 'src', 'shims', 'globals.js')],
  logLevel: 'error',
});
const { memfs, Vault, parseCard, backup, createHash, createSync } = await import(pathToFileURL(out).href);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok', name);
}

await memfs.init();
const v = new Vault('/vault');
await v.ensure();

await test('sha1 igual ao do Node', async () => {
  const { createHash: nodeHash } = await import('node:crypto');
  for (const s of ['', 'abc', 'x'.repeat(1000)]) {
    assert.equal(createHash('sha1').update(new TextEncoder().encode(s)).digest('hex'), nodeHash('sha1').update(s).digest('hex'));
  }
});

let bayes;
await test('cria cartões com id sequencial e uid comum', async () => {
  await v.createFolder('', 'Probabilidade');
  bayes = await v.saveCard({ folder: 'Probabilidade', front: 'Bayes?', back: '$P(A|B)$', tags: ['x'] });
  const b = await v.saveCard({ folder: 'Probabilidade', front: 'Evento?', back: 'subconjunto' });
  assert.equal(bayes.id, 1);
  assert.equal(b.id, 2);
  assert.equal(b.uid, bayes.uid);
  assert.equal(bayes.path, 'Probabilidade/Bayes [1].md');
  assert.equal(bayes.deck, 'Probabilidade');
});

await test('renomear a frente renomeia o arquivo', async () => {
  const r = await v.saveCard({ path: bayes.path, front: 'Teorema de Bayes' });
  assert.equal(r.path, 'Probabilidade/Teorema de Bayes [1].md');
  assert.equal(memfs.existsSync('/vault/' + bayes.path), false);
  bayes = r;
});

await test('renomear e mover pastas atualiza o baralho', async () => {
  await v.createFolder('Probabilidade', 'Sub');
  const c = await v.saveCard({ folder: 'Probabilidade/Sub', front: 'Q', back: 'A' });
  const renamed = await v.renameFolder('Probabilidade', 'Estatística');
  assert.equal(renamed, 'Estatística');
  const moved = await v.readCard('Estatística/Sub/' + c.path.split('/').pop());
  assert.equal(moved.deck, 'Estatística::Sub');
  const tree = await v.tree();
  assert.equal(tree.children[0].name, 'Estatística');
  assert.equal(tree.total, 3);
});

await test('busca', async () => {
  const r = await v.search('bayes');
  assert.equal(r.length, 1);
});

await test('imagens viram media/img_<hash>', async () => {
  const rel = await v.saveAsset('foto.JPEG', new Uint8Array([1, 2, 3]));
  assert.match(rel, /^media\/img_[0-9a-f]{16}\.jpg$/);
  assert.deepEqual([...memfs.readFileSync('/vault/' + rel)], [1, 2, 3]);
});

await test('dados persistem no IndexedDB (recarregando do zero)', async () => {
  await memfs.init();
  const cards = await v.listCards('', true);
  assert.equal(cards.length, 3);
});

await test('backup .zip e importação de volta', async () => {
  const zip = backup.exportZip('Meu Vault', memfs.listFiles('/vault'));
  const entries = backup.importEntriesFromZip(zip);
  assert.ok(entries.some((e) => e.path === 'Estatística/Teorema de Bayes [1].md'));
  assert.ok(entries.some((e) => e.path.startsWith('media/img_') && e.data instanceof Uint8Array));
  await memfs.replaceTree('/vault', entries);
  await memfs.init();
  const c = await v.readCard('Estatística/Teorema de Bayes [1].md');
  assert.equal(c.back, '$P(A|B)$');
  assert.deepEqual(c.tags, ['x']);
});

await test('mapas mentais: criar, salvar, renomear a pasta e voltar do backup', async () => {
  await v.createFolder('', 'Bio');
  const m = await v.createMap('Bio', 'Resumo');
  const data = { nodes: [{ id: 'a', type: 'note', text: 'oi', x: 1, y: 2 }], links: [] };
  await v.saveMap(m.path, data);
  await v.renameFolder('Bio', 'Biologia');
  const entries = backup.importEntriesFromZip(backup.exportZip('V', memfs.listFiles('/vault')));
  await memfs.replaceTree('/vault', entries);
  assert.deepEqual((await v.readMap('Biologia/Resumo.mapa.json')).data.nodes, data.nodes);
  assert.equal(await v.moveMap('Biologia/Resumo.mapa.json', 'Estatística'), 'Estatística/Resumo.mapa.json');
  await memfs.promises.unlink('/vault/Estatística/Resumo.mapa.json');
});

await test('importação ignora pastas ocultas e arquivos que não são do vault', async () => {
  const files = [
    ['V/A/c [1].md', '---\nid: 1\n---\n\n## Frente\n\nOi\n\n## Verso\n\nTchau\n'],
    ['V/.obsidian/app.json', '{}'],
    ['V/notas.pdf', 'pdf'],
    ['V/media/img.png', 'png'],
  ].map(([p, t]) => ({ webkitRelativePath: p, name: p.split('/').pop(), arrayBuffer: async () => new TextEncoder().encode(t).buffer }));
  const r = await backup.importEntriesFromFiles(files);
  assert.equal(r.name, 'V');
  assert.deepEqual(r.entries.map((e) => e.path).sort(), ['A/c [1].md', 'media/img.png']);
  assert.equal(parseCard(r.entries.find((e) => e.path.endsWith('.md')).data).front, 'Oi');
});

// ---------- Sincronização (nuvem falsa no lugar do Supabase) ----------
function fakeRemote(userId) {
  const rows = new Map();
  const blobs = new Map();
  let clock = Date.now();
  const stamp = (ms) => new Date(ms ?? ++clock).toISOString();
  return {
    userId, rows, blobs,
    async list(since) {
      return [...rows.values()].filter((r) => !since || r.updated_at >= since).sort((a, b) => a.updated_at.localeCompare(b.updated_at));
    },
    async upsert(list) { for (const r of list) rows.set(r.path, { ...r, updated_at: stamp() }); },
    async uploadBlob(hash, bytes) { blobs.set(hash, new Uint8Array(bytes)); },
    async downloadBlob(hash) {
      if (!blobs.has(hash)) throw new Error('blob ausente ' + hash);
      return blobs.get(hash);
    },
    // "outro aparelho" escrevendo direto na nuvem
    other(p, content, { deleted = false, at } = {}) {
      const h = deleted ? '' : createHash('sha1').update(new TextEncoder().encode(content)).digest('hex');
      rows.set(p, { path: p, content: deleted ? null : content, is_binary: false, hash: h, size: 0, deleted, updated_at: stamp(at) });
    },
  };
}
const skip = (p) => p === '_lixeira' || p.startsWith('_lixeira/');
const text = (rel) => memfs.readFileSync('/vault/' + rel, 'utf8');
const bayesPath = 'Estatística/Teorema de Bayes [1].md';
const remote = fakeRemote('user-a');
const s = createSync({ remote, fs: memfs, root: '/vault', skip });

await test('sync: primeira vez com a nuvem vazia envia tudo, inclusive imagens', async () => {
  await memfs.promises.writeFile('/vault/_lixeira/velho.md', 'x');
  const info = await s.firstSyncInfo();
  assert.equal(info.remoteCards, 0);
  assert.ok(info.localCards >= 3);
  await s.startWith('merge', info);
  const r = await s.sync();
  assert.equal(r.pushed, memfs.listFiles('/vault').filter((f) => !skip(f.path)).length);
  assert.ok(!remote.rows.has('_lixeira/velho.md'), 'lixeira não sobe');
  const img = [...remote.rows.values()].find((x) => x.is_binary);
  assert.ok(img && remote.blobs.has(img.hash));
  assert.equal(await s.pendingCount(), 0);
  assert.equal(await s.firstSyncInfo(), null);
});

await test('sync: editar aqui envia só o arquivo alterado', async () => {
  await v.saveCard({ path: bayesPath, back: 'novo verso' });
  assert.equal(await s.pendingCount(), 1);
  const r = await s.sync();
  assert.equal(r.pushed, 1);
  assert.match(remote.rows.get(bayesPath).content, /novo verso/);
});

await test('sync: mudança de outro aparelho chega aqui', async () => {
  remote.other(bayesPath, text(bayesPath).replace('novo verso', 'verso do celular'));
  remote.other('Nova/Do celular [9].md', '---\nid: 9\n---\n\n## Frente\n\nOi\n\n## Verso\n\nTchau\n');
  const r = await s.sync();
  assert.equal(r.pulled, 2);
  assert.match(text(bayesPath), /verso do celular/);
  assert.equal((await v.readCard('Nova/Do celular [9].md')).front, 'Oi');
  assert.equal(r.pushed, 0, 'o que veio da nuvem não volta para ela');
});

await test('sync: excluir em outro aparelho apaga aqui', async () => {
  remote.other('Nova/Do celular [9].md', '', { deleted: true });
  await s.sync();
  assert.equal(memfs.existsSync('/vault/Nova/Do celular [9].md'), false);
});

await test('sync: excluir aqui (lixeira) marca como excluído na nuvem', async () => {
  const c = await v.saveCard({ folder: 'Estatística', front: 'Apagar', back: '.' });
  await s.sync();
  assert.equal(remote.rows.get(c.path).deleted, false);
  await memfs.promises.rename('/vault/' + c.path, '/vault/_lixeira/x/' + c.path);
  await s.sync();
  assert.equal(remote.rows.get(c.path).deleted, true);
});

await test('sync: conflito fica com a versão salva por último', async () => {
  await v.saveCard({ path: bayesPath, back: 'editado aqui' });
  remote.other(bayesPath, text(bayesPath).replace('editado aqui', 'editado lá depois'), { at: Date.now() + 60000 });
  await s.sync();
  assert.match(text(bayesPath), /editado lá depois/);
  assert.equal(await s.pendingCount(), 0);
});

await test('sync: entrar numa conta que já tem cartões e "usar os da conta"', async () => {
  const other = fakeRemote('user-b');
  other.other('Química/Átomo [1].md', '---\nid: 1\n---\n\n## Frente\n\nÁtomo\n\n## Verso\n\n.\n');
  const s2 = createSync({ remote: other, fs: memfs, root: '/vault', skip });
  const info = await s2.firstSyncInfo();
  assert.ok(info.remoteCards > 0 && info.localCards > 0);
  await s2.startWith('remote', info);
  await s2.sync();
  const paths = memfs.listFiles('/vault').map((f) => f.path).filter((p) => !skip(p));
  assert.deepEqual(paths, ['Química/Átomo [1].md']);
  assert.ok(memfs.existsSync('/vault/_lixeira/velho.md'), 'a lixeira local é mantida');
});

await test('sync: "usar os deste navegador" substitui a nuvem', async () => {
  const other = fakeRemote('user-c');
  other.other('Velho/Some [5].md', 'some');
  const s3 = createSync({ remote: other, fs: memfs, root: '/vault', skip });
  await s3.startWith('local', await s3.firstSyncInfo());
  await s3.sync();
  assert.equal(other.rows.get('Velho/Some [5].md').deleted, true);
  assert.equal(other.rows.get('Química/Átomo [1].md').deleted, false);
});

console.log(`\n${passed} testes passaram`);
process.exit(0); // o BroadcastChannel do memfs mantém o Node aberto
