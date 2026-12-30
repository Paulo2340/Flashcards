---
name: Flashcards Menta
description: Aparência menta para o aplicativo de cartões Markdown, adaptada à referência visual fornecida.
source: src/renderer/styles/tokens.css
colors:
  bg: "#131c23"
  panel: "#1a242c"
  panel-2: "#283640"
  card: "#212d36"
  line: "#37444e"
  line-soft: "#29353e"
  text: "#f0f3f5"
  muted: "#a9b5bc"
  accent: "#70e7c5"
  accent-soft: "#21473f"
  accent-text: "#092d25"
  danger: "#f28f8c"
  light-bg: "#e9f1ee"
  light-panel: "#f6faf8"
  light-panel-2: "#e0ebe6"
  light-card: "#ffffff"
  light-line: "#c3d3cc"
  light-text: "#233a32"
  light-muted: "#53675e"
  light-accent: "#166e55"
  light-accent-soft: "#cfe9dd"
  light-accent-text: "#ffffff"
  light-danger: "#af3835"
typography:
  sans: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
  mono: '"Cascadia Code", "Cascadia Mono", Consolas, monospace'
  scale: [12px, 13px, 14px, 16px, 21px]
rounded:
  control: "8px"
  card: "12px"
  panel: "16px"
---

# Design System: Flashcards Menta

## Visão geral

A referência é a imagem fornecida no pedido original: grafite azulado, destaques menta, cantos suaves, ícones lineares e ondas discretas no rodapé da lateral. Ela continua sendo a autoridade estética.

O princípio que organiza as telas: **o cartão é a única coisa elevada**. Barra do topo e pastas ficam direto no fundo; lista e editor ficam num painel um tom acima; os cartões, um tom acima do painel. Nada mais ganha caixa, gradiente ou sombra sem motivo.

A aparência Clássica continua disponível em Configurações. Ela usa os mesmos componentes, com outras cores (`tokens.css`) e uma geometria mais compacta e plana (`classic.css`).

## Onde fica cada coisa

| Arquivo em `src/renderer/styles/` | Conteúdo |
| --- | --- |
| `tokens.css` | cores das duas aparências nos dois temas, tamanhos de texto, raios e medidas da janela |
| `base.css` | botões, campos, menu, diálogos, avisos |
| `markdown.css` | conteúdo renderizado dos cartões |
| `layout.css` | barra do topo, pastas, lista, boas-vindas |
| `editor.css` | editor e barra de formatação |
| `study.css` | Folhear e Revisão com o Anki |
| `maps.css` | aba Mapas: lista, área de desenho, nós e ligações |
| `graph.css` | painéis da aba Grafo |
| `classic.css` | só as diferenças de geometria da Clássica |

Cor nova entra em `tokens.css`, nas quatro combinações, e nunca direto num componente. As cores da barra do topo e sua altura também estão em `chromeColors()` (`src/main/main.js`), que pinta os botões do Windows: mude os dois juntos.

## Cores

- **Menta** (`accent`) indica ação principal, seleção, foco ou vínculo com o Anki. Não é decoração.
- `accent-soft` é o fundo do item selecionado; `accent-text`, o texto sobre a menta.
- `bg` → `panel` → `card` são os três níveis de superfície. `panel-2` é o hover.
- `line-soft` separa áreas; `line` contorna controles.
- `tint-bg` e `tint-line` são a saturação e a luminosidade das cores que a pessoa dá aos nós do mapa; o matiz vem das classes `tint-*`.
- `c-new`, `c-learn`, `c-hard` e `c-review` são os estados do Anki, usados só na revisão.
- Texto sobre fundo mantém contraste de pelo menos 4,5:1.

## Tipografia

Segoe UI na interface e no texto renderizado; monoespaçada na fonte Markdown e em código. A hierarquia vem de tamanho e peso. Rótulos em caixa normal, sem maiúsculas nem espaçamento entre letras. No estudo o cartão usa 20px.

## Layout

- Janela inicial de 1400 × 880px, mínima de 900 × 560px. A barra do topo tem 56px e divide a linha com os botões do Windows (`--window-controls` reserva o espaço).
- Colunas: pastas `clamp(220px, 19vw, 300px)`, lista `clamp(264px, 23vw, 380px)`, editor no restante.
- Até 1240px os botões do topo viram só ícone (com `aria-label` e dica). O editor se ajusta à própria largura, por container query, não à da janela.
- Até 680px de altura as ondas somem e as faces ficam mais baixas.

## Componentes

- **Botões:** `.btn` neutro, `.primary` menta, `.quiet` sem contorno, `.danger` para excluir. Uma ação principal por área.
- **Escolha única:** `.seg`, usado em Cartões/Mapas/Grafo e Editar/Dividir/Visualizar.
- **Cartão da lista:** mostra a frente; frentes longas esmaecem no fim. O ponto menta no canto indica que está no Anki. Pasta e tags aparecem embaixo, quando existem.
- **Faces do editor:** Frente e Verso são dois cartões; o contorno da face em edição fica menta.
- **Nó do mapa:** cartão tem contorno cheio, nota tem contorno tracejado. As ações aparecem ao passar o mouse, no foco ou na seleção, sempre do mesmo tamanho na tela.
- **Cartão de estudo:** tem o tamanho do conteúdo e cresce para baixo ao mostrar a resposta, para a pergunta não sair do lugar.
- **Teclas:** atalhos visíveis usam `<kbd>`.

## Regras

- Preservar a referência visual, a composição pastas/lista/editor e o foco de teclado visível.
- Botão só com ícone sempre tem `aria-label` e `title`.
- As ondas ficam atrás da árvore e não capturam cliques.
- Respeitar `prefers-reduced-motion`.
