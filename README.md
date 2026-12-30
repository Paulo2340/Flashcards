# Flashcards

Programa de desktop (Windows) para criar flashcards em Markdown com fórmulas LaTeX e imagens, guardados num **vault** de arquivos `.md` e sincronizados com o Anki.

Edição atual: **Flashcards Menta 1.4.0** — fundo grafite, destaques verde-menta, três painéis, editor com frente e verso, **Mapas** mentais e a aba **Grafo**. Os temas clássico, claro, escuro e seguindo o Windows ficam em **Configurações → Aparência**.

## Estrutura do projeto

```
src/
├── main/        processo principal do Electron (janela, vault, AnkiConnect)
├── renderer/    interface
│   ├── index.html
│   ├── js/      um arquivo por assunto (pastas, cartões, editor, revisão, mapas, grafo…)
│   └── styles/  cores e medidas em tokens.css; um arquivo por área da tela
├── shared/      renderização de Markdown + KaTeX
└── preload.js   ponte segura entre main e renderer
scripts/         ícone, testes e verificações da interface
build/           ícone usado no empacotamento
```

## Como rodar

Requer [Node.js](https://nodejs.org/) 20+.

```bash
npm install
npm start        # abre o app
npm test         # testes (markdown, vault, sincronização com AnkiConnect simulado)
npm run dist     # gera instalador e versão portátil (Windows) em release/menta/
```

As preferências ficam em `%APPDATA%/Flashcards Menta/config.json`. O Windows SmartScreen pode avisar que o app não é assinado: **Mais informações › Executar assim mesmo**.

## O vault

```
Flashcards/
├── media/                   imagens (img_<hash>.png)
├── _anki.json               vínculo cartão ↔ nota do Anki (criado pelo programa)
├── Probabilidade/
│   ├── Visão geral.mapa.json   mapa mental
│   ├── Eventos e Probabilidades/
│   │   └── Defina o que é probabilidade condicional [332].md
│   └── Qual a definição de probabilidade segundo Bayes [308].md
└── Python/
```

Cada pasta é um assunto (pode ter subpastas). Cada cartão é um `.md` com o nome
`<primeira linha da frente, até 60 caracteres> [id].md`:

```markdown
---
id: 308
uid: 51d06123ec0f93c6
baralho: Probabilidade
---

## Frente

Qual a definição de probabilidade segundo Bayes

## Verso

Dado um evento $A$ e um espaço amostral $S$ ...

![](media/img_688cb15edfdcb91c.png)
```

- `id`: número sequencial; cartões novos recebem o maior id do vault + 1
- `uid`: o mesmo em todos os cartões do vault (é reaproveitado nos novos)
- `baralho`: baralho do Anki, igual à pasta (`Pasta::Subpasta`); atualizado ao mover/renomear
- `tags`: só aparece se o cartão tiver tags
- Pastas e arquivos que começam com `_` ou `.` (e a pasta `media`) não aparecem como assuntos

Alterações feitas por fora aparecem quando você volta para a janela do programa.

## Markdown e fórmulas

- `$...$` ou `\(...\)` para fórmulas na linha, `$$...$$` ou `\[...\]` em bloco (KaTeX, incluindo `\ce{}` para química)
- Também aceita delimitadores escapados `\\[...\\]` e `\\\\[...\\\\]`, com a mesma quantidade de barras na abertura e no fechamento.
- Erros de LaTeX aparecem em vermelho na pré-visualização
- Imagens: botão **Imagem**, colar (Ctrl+V) ou arrastar o arquivo para o texto; ficam em `media/` e são referenciadas como `![](media/img_xxx.png)`
- Atalhos: Ctrl+N (novo cartão), Ctrl+F (buscar), Ctrl+G (alternar para o grafo), Ctrl+B/I, Ctrl+M (fórmula), Ctrl+Shift+M (fórmula em bloco)

## Mapas mentais

A aba **Mapas** organiza os cartões em mapas mentais. Cada mapa tem um nome e fica guardado numa pasta, como um arquivo `<nome>.mapa.json`; a lista mostra os da pasta selecionada e das subpastas.

- **Novo mapa** cria um mapa na pasta selecionada. Arraste um mapa para outra pasta para movê-lo.
- **Colocar cartões:** arraste da lista para o mapa, use o **+** do cartão ou arraste uma pasta inteira. **Cartão** cria um cartão novo já no mapa.
- **Ligar:** passe o mouse num nó e puxe uma das bolinhas até outro nó. Dê um nome à ligação e escolha o sentido da seta; clique na ligação para mudar depois.
- **Clique num nó** para abrir o flashcard, ver a resposta e seguir para os cartões ligados a ele.
- **Nota** (ou duplo clique no fundo) coloca um texto livre, com Markdown e fórmulas. Cada nó pode ter uma cor.
- **Estudar** folheia os cartões seguindo as ligações. **Testar** esconde o nome das ligações para você tentar lembrar.
- **Organizar** arruma os nós sozinho.
- A busca do topo filtra a lista e apaga no mapa o que não combina.
- Atalhos: Ctrl+Z / Ctrl+Y (desfazer e refazer), Shift+arrastar (selecionar vários), Delete (tirar do mapa), L (ligar), setas (mover), Ctrl+N (novo cartão no mapa).

O mapa guarda só o `id` dos cartões: renomear, editar ou mover um cartão não desfaz o mapa, e tirar um cartão do mapa não o apaga da pasta.

## Grafo

A aba **Grafo** (no topo, ao lado de **Cartões**) mostra o vault como uma rede, no estilo da visualização em gráfico do Obsidian:

- **Pastas** são círculos grandes com anel colorido e ícone de pasta; crescem com o número de cartões. O centro (anel duplo) é o vault.
- **Cartões** são pequenos retângulos ligados à sua pasta, com um ponto verde quando já estão no Anki.
- Cada assunto de primeiro nível ganha uma cor, herdada pelas subpastas e cartões.
- Clique num nó para ver detalhes (frente/verso do cartão, ou contagens da pasta); duplo clique abre o cartão no editor ou recolhe/expande a pasta.
- Arraste nós ou o fundo, use a roda do mouse para zoom; a busca do topo destaca cartões no grafo.
- O painel à esquerda tem filtros (mostrar cartões, ligar cartões com tags em comum), tamanho dos nós e as forças do layout.

## Anki

1. No Anki: **Ferramentas › Complementos › Obter complementos**, código `2055492159` (AnkiConnect). Reinicie o Anki.
2. Deixe o Anki aberto e use o menu **Anki** do programa:
   - **Importar baralhos** — cada baralho vira pasta (`A::B` → `A/B`), com imagens e fórmulas convertidas
   - **Enviar pasta atual / vault inteiro** — cada pasta vira baralho; fórmulas vão como MathJax e imagens para a mídia do Anki

Cartões já sincronizados ficam registrados em `_anki.json` (pelo `id`); reenviar **atualiza** a nota (inclusive se mudou de pasta), não duplica. Em **Configurações** dá para definir um baralho-pai (ex.: `Estudos::…`) e o tipo de nota.

## Revisar com o Anki

Botão **Revisar** (ou menu Anki › Revisar cartões pendentes):

1. Escolha o baralho. A lista mostra, como no Anki, quantos cartões **novos**, **em aprendizado** e **para revisar** há hoje.
2. O programa busca no Anki os cartões vencidos (e os novos, até o limite diário do baralho, se marcado).
3. Responda com **De novo / Difícil / Bom / Fácil** (teclas 1–4; Espaço mostra a resposta e depois vale "Bom").
4. Cada resposta vai na hora para o Anki, que calcula a próxima revisão. O programa mostra quando ela será.

Cartões que estão no vault aparecem a partir do markdown do vault (com KaTeX e as imagens de `media/`). Cartões que só existem no Anki aparecem como o Anki os gera. Cartões em aprendizado voltam na mesma sessão quando vencem.
É preciso um AnkiConnect recente (com a ação `answerCards`). Se aparecer um aviso, atualize o complemento no Anki.

## Versão web

A pasta [`web/`](web/README.md) gera um site estático com a mesma interface, para publicar na internet (Netlify, Vercel, Cloudflare Pages). Os cartões ficam no navegador de cada pessoa, com backup em `.zip` compatível com o vault do desktop, e, opcionalmente, numa conta na nuvem (Supabase), sincronizada entre aparelhos. Veja [web/README.md](web/README.md).

## Verificações extras

- `node_modules/.bin/electron scripts/verify-ui.js` — abre a interface com cartões sintéticos e configurações isoladas.
- `node scripts/smoke-package.js` — depois de empacotar, verifica se o executável abre e renderiza fórmulas.

## Licença

[MIT](LICENSE)
