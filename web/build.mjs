// Gera o site estático em web/dist a partir da interface do app desktop (src/renderer)
// e da camada web (web/src). Uso:
//   node build.mjs            -> build de produção em dist/
//   node build.mjs --serve    -> build + servidor local em http://localhost:5173
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const renderer = path.join(repo, 'src', 'renderer');
const dist = path.join(here, 'dist');
const nm = path.join(here, 'node_modules');
const serve = process.argv.includes('--serve');
const version = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8')).version;

// Troca um trecho do código do desktop; falha o build se o trecho sumiu,
// para ninguém publicar uma versão web com texto de desktop sem perceber.
function patch(text, file, pairs) {
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`Build web: trecho não encontrado em ${file}:\n  ${from}`);
    text = text.split(from).join(to);
  }
  return text;
}

function copy(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

// ---------- 1. Limpa ----------
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

// ---------- Configuração da nuvem (opcional) ----------
// Variáveis de ambiente (Netlify/Vercel) ou o arquivo web/.env:
//   SUPABASE_URL=https://xxxx.supabase.co
//   SUPABASE_ANON_KEY=eyJ...      (chave pública "anon"; quem protege os dados é o RLS)
//   SUPABASE_GOOGLE=1             (só se ativou o login com Google no Supabase)
function loadEnv() {
  const env = {};
  const file = path.join(here, '.env');
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return { ...env, ...process.env };
}
const env = loadEnv();
const cloud = {
  supabaseUrl: (env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
  supabaseAnonKey: (env.SUPABASE_ANON_KEY || '').trim(),
  google: /^(1|true|sim|yes)$/i.test(env.SUPABASE_GOOGLE || ''),
};
if (!cloud.supabaseUrl !== !cloud.supabaseAnonKey) throw new Error('Defina SUPABASE_URL e SUPABASE_ANON_KEY juntas (ou nenhuma das duas).');
if (cloud.supabaseUrl && !/^https:\/\/[^/]+$/.test(cloud.supabaseUrl)) throw new Error('SUPABASE_URL deve ser algo como https://xxxx.supabase.co');
fs.writeFileSync(
  path.join(dist, 'config.js'),
  `// Gerado pelo build (web/build.mjs). Sem Supabase configurado, o app usa só o navegador.\nwindow.FLASHCARDS_CONFIG = ${JSON.stringify(cloud, null, 2)};\n`
);

// ---------- 2. Bundle da camada web (vault, Anki, Markdown e KaTeX no navegador) ----------
const bundle = {
  entryPoints: [path.join(here, 'src', 'web-api.js')],
  outfile: path.join(dist, 'web-api.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  minify: !serve,
  sourcemap: true,
  legalComments: 'linked',
  nodePaths: [nm],
  alias: {
    fs: path.join(here, 'src', 'memfs.js'),
    crypto: path.join(here, 'src', 'shims', 'crypto.js'),
    path: 'path-browserify',
  },
  inject: [path.join(here, 'src', 'shims', 'globals.js')],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
};
await esbuild.build(bundle);

// ---------- 3. Interface (mesmos arquivos do desktop) ----------
copy(path.join(renderer, 'js'), path.join(dist, 'js'));
copy(path.join(renderer, 'styles'), path.join(dist, 'styles'));

const readText = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');

const patchScript = (name, pairs) => fs.writeFileSync(path.join(dist, 'js', name), patch(readText(path.join(renderer, 'js', name)), name, pairs));
const webTrash = ['para a Lixeira do Windows.', 'para a Lixeira (botão Dados, no topo).'];
patchScript('main.js', [["info.root + '\\n(clique para abrir no Explorer)'", 'info.root']]);
patchScript('folders.js', [webTrash]);
patchScript('editor.js', [webTrash]);
patchScript('maps.js', [webTrash]);
patchScript('settings.js', [
  ['Seguir o Windows', 'Seguir o sistema'],
  ['<label for="sVault">Pasta do vault</label>', '<label for="sVault">Vault</label>'],
  ['id="sChange">Trocar…</button>', 'id="sChange">Importar…</button>'],
  ['<small>Onde os cartões (.md) e as imagens (pasta media) ficam guardados.</small>',
    '<small>Os cartões ficam guardados neste navegador. Use o botão <b>Dados</b> para baixar um backup (.zip).</small>'],
]);

const csp = [
  "default-src 'self'",
  "img-src 'self' blob: data: https: http:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "script-src 'self'",
  // AnkiConnect roda no computador do usuário (http://127.0.0.1:8765 por padrão)
  "connect-src 'self' http: https:",
  "worker-src 'self'",
  "manifest-src 'self'",
].join('; ');

let html = readText(path.join(renderer, 'index.html'));
html = html.replace(/<meta http-equiv="Content-Security-Policy"[\s\S]*?>/, `<meta http-equiv="Content-Security-Policy" content="${csp}">`);
html = patch(html, 'index.html', [
  ['<meta charset="utf-8">', `<meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Crie flashcards em Markdown com fórmulas LaTeX e imagens, organize em pastas e sincronize com o Anki.">
  <meta name="theme-color" content="#131c23">
  <link rel="icon" href="icon.png">
  <link rel="apple-touch-icon" href="icon.png">
  <link rel="manifest" href="manifest.webmanifest">`],
  ['href="../../node_modules/katex/dist/katex.min.css"', 'href="katex/katex.min.css"'],
  ['<link rel="stylesheet" href="styles/classic.css">',
    '<link rel="stylesheet" href="styles/classic.css">\n  <link rel="stylesheet" href="web.css">'],
  ['Seus cartões ficam guardados como arquivos <code>.md</code> numa pasta do computador — o <strong>vault</strong>.\n        Cada subpasta é um assunto.',
    'Crie cartões em Markdown, com fórmulas LaTeX e imagens, organizados em pastas — o seu <strong>vault</strong>.\n        Eles ficam guardados <strong>neste navegador</strong>; dá para baixar um backup ou levar para o app desktop quando quiser.'],
  ['id="btnCreateDefault">Criar vault em Documentos</button>', 'id="btnCreateDefault">Começar um vault novo</button>'],
  ['id="btnChooseVault">Abrir outra pasta…</button>', 'id="btnChooseVault">Importar vault (pasta ou .zip)…</button>'],
  ['aria-label="Abrir pasta do vault" title="Abrir pasta do vault"', 'aria-label="Flashcards" title="Flashcards"'],
  ['id="btnChooseVault">Importar vault (pasta ou .zip)…</button>\n      </div>',
    'id="btnChooseVault">Importar vault (pasta ou .zip)…</button>\n      </div>\n      <button class="btn welcome-login hidden" id="btnWelcomeLogin">Já tenho conta: entrar e sincronizar</button>'],
  ['<script src="js/icons.js"></script>', '<script src="config.js"></script>\n  <script src="web-api.js"></script>\n  <script src="js/icons.js"></script>'],
  ['<script src="js/main.js"></script>', '<script src="js/main.js"></script>\n  <script src="web-extras.js"></script>'],
]);
fs.writeFileSync(path.join(dist, 'index.html'), html);

// ---------- 4. KaTeX, ícone e arquivos próprios da web ----------
copy(path.join(nm, 'katex', 'dist', 'katex.min.css'), path.join(dist, 'katex', 'katex.min.css'));
copy(path.join(nm, 'katex', 'dist', 'fonts'), path.join(dist, 'katex', 'fonts'));
copy(path.join(repo, 'build', 'icon.png'), path.join(dist, 'icon.png'));
for (const f of fs.readdirSync(path.join(here, 'public'))) copy(path.join(here, 'public', f), path.join(dist, f));
// O service worker usa a versão para trocar o cache a cada build.
const sw = path.join(dist, 'sw.js');
fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace('__BUILD__', `${version}-${Date.now().toString(36)}`));

const size = fs.statSync(path.join(dist, 'web-api.js')).size;
console.log(cloud.supabaseUrl
  ? `Nuvem: ${cloud.supabaseUrl}${cloud.google ? ' (com Google)' : ''}`
  : 'Nuvem: desligada (sem SUPABASE_URL); os cartões ficam só no navegador');
console.log(`Build web pronto em ${path.relative(repo, dist)} (web-api.js: ${(size / 1024).toFixed(0)} KB)`);

if (serve) {
  const ctx = await esbuild.context({ ...bundle, logLevel: 'info' });
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: dist, port: Number(process.env.PORT) || 5173 });
  console.log(`Abrindo em http://localhost:${port}  (Ctrl+C para parar)`);
}
