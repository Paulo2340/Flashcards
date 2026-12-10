# Flashcards Menta: versão web

A mesma interface do app desktop, rodando no navegador. O build gera um **site estático** em `web/dist/`: dá para hospedar de graça na Netlify, Vercel, Cloudflare Pages ou GitHub Pages, sem servidor nem banco de dados.

## Como funciona

```
web/
├── src/
│   ├── web-api.js     window.api do navegador (faz o papel do processo principal do Electron)
│   ├── memfs.js       sistema de arquivos virtual guardado no IndexedDB
│   ├── backup.js      backup e importação (.zip ou pasta)
│   ├── sync.js        motor de sincronização com a nuvem
│   ├── remote-supabase.js / account.js   Supabase: dados, login e quando sincronizar
│   └── shims/         crypto e Buffer do Node para o navegador
├── supabase/schema.sql   banco da nuvem (cole no SQL Editor do Supabase)
├── .env.example       chaves do Supabase para o build
├── public/            arquivos só da web (botão Dados, service worker, manifest, CSS)
├── build.mjs          monta o site em dist/
├── test.mjs           testes (npm test)
├── netlify.toml       configuração da Netlify
└── vercel.json        configuração da Vercel
```

O código do desktop **não foi duplicado**. O build reaproveita:

- `src/renderer/` (HTML, CSS, `app.js`, `graph.js`): copiados para `dist/`, com alguns textos de desktop trocados ("Lixeira do Windows", "Seguir o Windows"…). Se um desses textos mudar no desktop, o build falha avisando qual.
- `src/main/vault.js`, `src/main/anki.js` e `src/shared/markdown.js`: empacotados com esbuild. O `fs` deles aponta para `memfs.js`, então o vault é exatamente o mesmo: pastas, arquivos `.md` com frontmatter, `media/`, `_anki.json`.

Toda correção feita no desktop chega à web no próximo build.

## Rodar localmente

Requer Node.js 20+.

```powershell
cd web
npm install
npm run dev      # http://localhost:5173 (recompila ao salvar)
npm test         # testes do vault no IndexedDB e do backup
npm run build    # site final em web/dist
```

## Publicar

O site precisa da pasta `src/` do repositório (fora de `web/`), então suba o **repositório inteiro** para o GitHub e aponte o serviço para a pasta `web`.

**Netlify** (mais simples): *Add new site → Import from Git* → escolha o repositório → **Base directory:** `web`. O resto vem do `netlify.toml`.

**Vercel**: *New Project* → repositório → **Root Directory:** `web`. O resto vem do `vercel.json`. Deixe ligada a opção *Include files outside of the Root Directory*.

**Cloudflare Pages**: *Create → Pages → Connect to Git* → **Root directory:** `web`, **Build command:** `npm ci && npm run build`, **Output directory:** `dist`.

Qualquer hospedagem estática serve: basta enviar o conteúdo de `web/dist/`. Use **HTTPS**: o modo offline (service worker) e o armazenamento persistente só funcionam com ele.

## Onde ficam os cartões

Sempre **no navegador de cada pessoa** (IndexedDB). Se você configurar o Supabase (veja abaixo), também numa conta na nuvem. Só com o navegador:

- Não precisa de conta, login nem banco de dados, e é de graça.
- Funciona offline depois da primeira visita, e pode ser instalado como app (ícone "Instalar" do Chrome/Edge).
- Os cartões **não passam de um computador para outro sozinhos**. E se a pessoa limpar os dados de navegação daquele site, eles se perdem.

Por isso existe o botão **Dados** no topo:

- **Baixar backup (.zip)**: o vault inteiro, na mesma estrutura do desktop. Extraído, abre no app desktop.
- **Importar vault…**: uma pasta de vault do desktop ou um `.zip` de backup.
- **Pedir armazenamento persistente**: o navegador para de apagar os dados quando falta espaço.
- **Lixeira**: cartões e pastas excluídos vão para `_lixeira/` (oculta) até você esvaziar.

Abas abertas ao mesmo tempo se atualizam entre si.

## Contas e sincronização na nuvem (Supabase)

Com o Supabase configurado, aparece o botão **Entrar** no topo e na tela inicial. A pessoa entra com um **link por e-mail**, sem senha (ou com o **Google**, se você ativar). A partir daí, os cartões dela vão para a nuvem e aparecem em qualquer aparelho em que ela entrar.

Sem o Supabase configurado, o botão não aparece e tudo funciona só no navegador, como descrito acima.

### Como funciona

- O navegador continua sendo onde o app lê e grava. A nuvem é uma cópia sincronizada, então tudo funciona offline e sincroniza quando a internet volta.
- A sincronização é automática: ao abrir o app, 1,5 s depois de cada mudança, ao voltar para a aba e a cada 30 s com a aba aberta. O botão no topo mostra *Sincronizando…*, *Sincronizado*, *Offline* ou *Erro*. Clicando nele, você vê os detalhes, pode sincronizar na hora ou sair da conta.
- Cada arquivo do vault (`.md`, `_anki.json`, imagens) vira uma linha na tabela `files`. As imagens vão para o Storage. Excluir um cartão marca a linha como excluída, e os outros aparelhos o apagam também. A lixeira local não sincroniza.
- Se o mesmo cartão for alterado em dois aparelhos antes de sincronizar, fica a versão salva por último.
- Na primeira vez que alguém entra num navegador que já tem cartões, numa conta que também tem, o app pergunta: **usar os da conta** (baixa antes um backup .zip dos daqui), **juntar** ou **usar os deste navegador**. Se só um dos lados tem cartões, ele junta sem perguntar.
- Ao sair, dá para apagar os cartões do navegador (recomendado em computador que não é seu) ou mantê-los.
- Cada pessoa só enxerga os próprios arquivos. Quem garante isso é o banco (*Row Level Security*), não o app. Por isso a chave `anon` pode ficar no site sem problema.

Código: [src/sync.js](src/sync.js) (o motor), [src/remote-supabase.js](src/remote-supabase.js) (a conversa com o Supabase), [src/account.js](src/account.js) (login e quando sincronizar). Os testes (`npm test`) cobrem o motor com uma nuvem simulada.

### Configurar (uma vez, uns 10 minutos)

1. **Crie o projeto**: em [supabase.com](https://supabase.com), crie uma conta e um *New project* (plano Free). Escolha a região mais próxima, como *South America (São Paulo)*.
2. **Crie o banco**: no projeto, abra **SQL Editor › New query**, cole todo o arquivo [supabase/schema.sql](supabase/schema.sql) e clique em **Run**. Isso cria a tabela `files`, as regras de acesso e o bucket `media` das imagens.
3. **Cadastre o endereço do site**: em **Authentication › URL Configuration**:
   - **Site URL**: o endereço publicado, por exemplo `https://seu-site.netlify.app`.
   - **Redirect URLs**: o mesmo endereço e também `http://localhost:5173`, para testar localmente.
4. **Pegue as chaves**: em **Project Settings › API** (ou no botão **Connect**), copie a *Project URL* e a chave *anon public*.
5. **Passe as chaves para o build**:
   - Localmente: copie `web/.env.example` para `web/.env` e preencha. Esse arquivo não vai para o Git.
   - Na Netlify ou na Vercel: cadastre `SUPABASE_URL` e `SUPABASE_ANON_KEY` em *Environment variables* e publique de novo.

   O build mostra `Nuvem: https://….supabase.co` quando as chaves foram lidas.
6. **(Opcional) Login com Google**: em **Authentication › Providers › Google**, siga as instruções do Supabase (é preciso criar um *OAuth client* no Google Cloud). Depois, defina `SUPABASE_GOOGLE=1` e publique de novo.

**E-mails de login**: o Supabase gratuito envia poucos e-mails por hora, o que basta para testar. Para abrir o site a mais gente, configure um SMTP próprio em **Authentication › Emails › SMTP Settings** (Resend, Brevo e outros têm plano grátis). Em **Authentication › Emails › Templates**, você pode traduzir o e-mail do link para português.

**Limites do plano grátis**: 500 MB de banco (dezenas de milhares de cartões) e 1 GB de imagens. Projetos sem uso por uma semana são pausados, e basta reativá-los no painel.

## Anki na versão web

O AnkiConnect roda no computador da pessoa (`http://127.0.0.1:8765`), e o site consegue falar com ele **se ele permitir**. No Anki: *Ferramentas › Complementos › AnkiConnect › Configuração*, acrescente o endereço do site em `webCorsOriginList`, por exemplo:

```json
"webCorsOriginList": ["http://localhost", "https://seu-site.netlify.app"]
```

Depois, reinicie o Anki. O Chrome pode pedir permissão para o site acessar a rede local; aceite. O Safari bloqueia esse acesso.

## Limitações conhecidas

- O layout foi feito para telas de computador (três painéis). No celular, ele abre, mas fica apertado.
- "Clicar no nome do vault para abrir a pasta no Explorer" não existe na web.
