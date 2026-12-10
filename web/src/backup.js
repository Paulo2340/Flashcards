// Backup e importação do vault: .zip (fflate) ou pasta escolhida no computador.
// O .zip tem a mesma estrutura do vault do app desktop, então serve para os dois.
import { zipSync, unzipSync, strToU8 } from 'fflate';

const KEEP_EXT = /\.(md|json|png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const TEXT_EXT = /\.(md|json)$/i;

function keep(rel) {
  const parts = rel.split('/');
  // pastas/arquivos ocultos (.obsidian, .git, __MACOSX…) ficam de fora
  if (parts.some((p) => !p || p.startsWith('.') || p === '__MACOSX' || p === 'node_modules')) return false;
  return KEEP_EXT.test(rel);
}
function decodeIfText(rel, bytes) {
  return TEXT_EXT.test(rel) ? new TextDecoder().decode(bytes) : bytes;
}

/** @param {{path: string, data: string|Uint8Array, mtime: number}[]} list */
export function exportZip(rootName, list) {
  const tree = {};
  for (const f of list) {
    const data = typeof f.data === 'string' ? strToU8(f.data) : f.data;
    tree[`${rootName}/${f.path}`] = [data, { mtime: new Date(f.mtime || Date.now()) }];
  }
  return zipSync(tree, { level: 6 });
}

export function importEntriesFromZip(bytes) {
  const raw = unzipSync(bytes);
  let names = Object.keys(raw).filter((n) => !n.endsWith('/'));
  // Se tudo está dentro de uma pasta só (Vault/...), ela vira a raiz.
  const first = names.length ? names[0].split('/')[0] : '';
  const prefix = first && names.every((n) => n.startsWith(first + '/')) ? first + '/' : '';
  names = names.map((n) => n.slice(prefix.length)).filter(keep);
  return names.map((rel) => ({ path: rel, data: decodeIfText(rel, raw[prefix + rel]) }));
}

/** Arquivos de um <input webkitdirectory>: webkitRelativePath = "Vault/Assunto/x.md" */
export async function importEntriesFromFiles(fileList) {
  const name = (fileList[0].webkitRelativePath || '').split('/')[0] || 'Flashcards';
  const entries = [];
  for (const f of fileList) {
    const rel = (f.webkitRelativePath || f.name).split('/').slice(1).join('/');
    if (!rel || !keep(rel)) continue;
    entries.push({ path: rel, data: decodeIfText(rel, new Uint8Array(await f.arrayBuffer())) });
  }
  return { name, entries };
}
