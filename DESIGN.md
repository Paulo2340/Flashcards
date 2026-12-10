---
name: Flashcards Menta
description: Aparência menta para o aplicativo desktop de cartões Markdown, adaptada à referência visual fornecida.
colors:
  accent: "#70e7c5"
  accent-soft: "#234d44"
  accent-text: "#092d25"
  bg: "#131c23"
  panel: "#1c262e"
  panel-2: "#25323a"
  line: "#37444e"
  text: "#f0f3f5"
  muted: "#b5bfc5"
  danger: "#f28f8c"
  code-bg: "#26343c"
  light-accent: "#166e55"
  light-accent-soft: "#d2eade"
  light-accent-text: "#ffffff"
  light-bg: "#edf3f1"
  light-panel: "#f9fcfb"
  light-panel-2: "#e6eeeb"
  light-line: "#cad8d2"
  light-text: "#233a32"
  light-muted: "#53675e"
  light-danger: "#af3835"
  light-code-bg: "#e4eeea"
typography:
  title:
    fontFamily: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "23px"
    fontWeight: 650
    lineHeight: 1.5
  body:
    fontFamily: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  card-body:
    fontFamily: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.5
  meta:
    fontFamily: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
  markdown-source:
    fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, monospace'
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.7
rounded:
  field: "6px"
  compact: "9px"
  button: "10px"
  toolbar: "11px"
  card: "12px"
  pane: "16px 16px 0 0"
  dialog: "16px"
  count: "20px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  dialog: "24px"
components:
  button-primary:
    textColor: "{colors.accent-text}"
    rounded: "{rounded.button}"
    padding: "10px 18px"
  button-primary-hover:
    backgroundColor: "{colors.accent}"
  button-secondary:
    textColor: "{colors.text}"
    rounded: "{rounded.button}"
    padding: "10px 18px"
  search:
    textColor: "{colors.text}"
    rounded: "{rounded.toolbar}"
    padding: "10px 16px 10px 49px"
    height: "44px"
  folder:
    textColor: "{colors.text}"
    rounded: "{rounded.compact}"
    padding: "6px 8px 6px 4px"
  count:
    textColor: "{colors.text}"
    rounded: "{rounded.count}"
    padding: "0 9px"
  card:
    textColor: "{colors.text}"
    rounded: "{rounded.card}"
    padding: "10px 15px 12px"
    typography: "{typography.card-body}"
  segmented:
    rounded: "{rounded.compact}"
  side:
    textColor: "{colors.text}"
    rounded: "{rounded.card}"
    padding: "0 12px"
---

# Design System: Flashcards Menta

## Overview

**Creative North Star: "A referência Menta fornecida pelo usuário"**

Este documento descreve a aparência Menta implementada no aplicativo Electron. A referência explícita é a imagem fornecida no pedido (`codex-clipboard-f3c86a95-72d3-4b19-b0aa-4af9434dcac2.png`): grafite azulado, destaques menta, painéis de cantos suaves, ícones lineares e ondas discretas no rodapé lateral. A referência é a autoridade estética; não foi criada uma identidade independente.

A interface mantém a organização do aplicativo existente: pastas à esquerda, cartões no centro e frente/verso à direita. A edição Flashcards Menta (1.3.0) tem identidade de instalação e preferências próprias. Configurações permite alternar Menta/Clássica e claro/escuro/sistema. Este sistema registra Menta; a aparência Clássica usa a folha base existente, com a estrutura compartilhada de janela.

**Key Characteristics:**

- Superfícies escuras azuladas com gradientes de baixa amplitude.
- Menta nas ações principais, seleção, foco e vínculo com o Anki.
- Três áreas de trabalho persistentes com rolagem interna.
- Ícones SVG locais, contornos finos e ondas geométricas na lateral.
- Tipografia de interface do Windows e fonte monoespaçada no conteúdo Markdown.

## Colors

A paleta escura combina grafite azulado e menta; a variante clara troca os fundos por verdes muito claros e usa um acento mais escuro.

### Primary

- **Menta:** `accent` destaca a ação de revisar, o contorno do cartão selecionado, foco, vínculos e indicadores Anki. `accent-soft` sustenta seleções e controles pequenos; `accent-text` é o texto escuro sobre a ação principal.
- **Menta clara:** os tokens `light-accent`, `light-accent-soft` e `light-accent-text` substituem esses papéis no tema claro.

### Neutral

- **Grafite azulado:** `bg`, `panel` e `panel-2` organizam fundo, superfícies e estados de interação. Gradientes específicos de painéis constam dos exemplos do sidecar.
- **Contorno frio:** `line` separa áreas e delimita cartões, controles e campos.
- **Texto claro e cinza frio:** `text` e `muted` distinguem conteúdo de metadados, caminhos e estados de salvamento.
- **Código:** `code-bg` separa blocos e trechos de código Markdown.
- Os tokens `light-bg`, `light-panel`, `light-panel-2`, `light-line`, `light-text`, `light-muted` e `light-code-bg` cumprem os mesmos papéis na variante clara.

O token `danger` e seu equivalente claro marcam exclusão, erros e falhas de renderização. A revisão usa cores semânticas próprias para novos, aprendizado e dificuldade; esses indicadores não criam novos acentos de marca.

**The Menta de Estado Rule.** A menta indica ação, seleção ou estado funcional, como nos botões principais, foco, seleção de cartão e indicador Anki.

## Typography

**Body Font:** Segoe UI Variable Text, Segoe UI, system-ui, sans-serif.

**Label/Mono Font:** Cascadia Code, Cascadia Mono, Consolas, monospace, nos campos de fonte Markdown e trechos de código.

O texto acompanha a linguagem visual do Windows. A hierarquia vem de tamanho e peso; não há família editorial adicional. Fórmulas renderizadas usam os recursos locais do KaTeX.

### Hierarchy

- **Title:** nome do aplicativo/vault; usa o papel `title` e reduz para (20px) em larguras de até (1200px).
- **Body:** base da interface no papel `body`; a navegação usa (16px) e cai para (14px) no modo compacto.
- **Card body:** o papel `card-body` serve à prévia na lista e cai para (14px) até (1200px). A prévia completa no modo Visualizar usa (17px).
- **Label:** títulos Frente/Verso e rótulos de campos; títulos de seção herdados podem estar em caixa alta, com espaçamento entre letras normal na aparência Menta.
- **Meta:** informação Anki e identificação de cartões; contagens e caminho usam (13px), salvamento usa (11px).
- **Markdown source:** o papel `markdown-source` serve aos campos de edição; cai para (14px) até (1000px). Placeholders desses campos voltam à fonte de interface em (20px/1.5).
- **Diálogos:** títulos em (21px), peso negrito herdado do elemento de título.

**The Fonte por Conteúdo Rule.** A fonte de interface serve aos controles e ao texto renderizado; a monoespaçada serve à fonte Markdown e ao código.

## Layout

A janela inicial mede (1400 × 880px) e aceita no mínimo (900 × 560px). O cabeçalho ocupa (98px); as três colunas usam `clamp(230px, 20.5vw, 344px)`, `clamp(300px, 24.5vw, 412px)` e o espaço restante. Pastas, lista e editor encostam entre si, com cantos superiores arredondados e divisórias finas. O cabeçalho integra a região de arraste da janela; controles e busca são interativos.

As árvores e listas rolam internamente. O editor empilha Frente e Verso, com espaço entre eles de (20px), reduzido em condições compactas. Editar mostra somente fonte, Dividir mostra fonte e prévia lado a lado dentro de cada face, e Visualizar mostra somente prévia. A barra de formatação permite quebra de linha; até (1200px), o cabeçalho do editor também quebra. O corpo da janela não usa rolagem global.

Os pontos de ajuste de largura são (1450px), (1200px) e (1000px); a folha compartilhada também contém um ajuste em (1100px). Na cascata Menta, os pisos reais das colunas continuam (230px) e (300px), pois as tentativas de reduzir as variáveis nas media queries usam um seletor menos específico. Esses pisos descrevem o comportamento atual, não uma regra para reproduzir essa diferença de especificidade. Não há empilhamento das três colunas em uma coluna móvel.

Em altura de até (680px), o cabeçalho cai para (84px), as faces têm altura mínima de (145px), suas áreas internas têm mínimo de (95px) e o espaço entre faces cai para (12px). Conteúdo longo continua acessível pela rolagem dos painéis.

## Elevation & Depth

A profundidade vem sobretudo dos gradientes discretos e contornos. O cartão selecionado usa borda menta e remove a sombra; a superfície de estudo também não usa sombra. Menus, modais e notificações usam a sombra compartilhada, com versão específica para claro.

### Shadow Vocabulary

- **Sobreposição escura:** `0 14px 38px #0005`, em menus, modais e notificações.
- **Sobreposição clara:** `0 14px 38px #213f2920`, nos mesmos elementos em tema claro.
- **Fundo de modal:** véu `rgba(10, 12, 15, .45)` sobre a interface.

Botões transitam fundo e contorno em (120ms ease-out). A preferência de movimento reduzido remove essa transição. O progresso de importação tem transição de largura herdada de (.15s).

## Shapes

Os painéis principais arredondam somente os cantos superiores; cartões, faces e menus usam o raio `card`. Botões usam `button`, segmentos e controles compactos usam `compact`, e diálogos usam `dialog`. Campos comuns de diálogo mantêm `field`; a busca usa `toolbar`. Contagens são cápsulas, com altura de linha de (22px), e a marca do cabeçalho é circular.

Contornos geralmente têm (1px); a seleção do cartão aumenta para (2px), compensando o preenchimento interno para manter o conteúdo alinhado. Ícones SVG usam traços arredondados; o tamanho comum é (19px), com variações contextuais entre (14px) e (25px). As ondas são um SVG local atrás da árvore, ocupando os últimos (220px) da lateral, sem capturar interação.

## Components

### Buttons

Os botões têm texto de peso (600), contorno fino e espaço para ícones. O primário escuro usa gradiente de menta e texto escuro; no hover fica com o acento sólido. O secundário usa gradiente entre superfícies e, no hover, `panel-2`. Botões pequenos reduzem preenchimento; ações de topo têm altura de (48px). O foco de teclado usa contorno de (2px) no acento, deslocado (1px). Controles desabilitados ficam com opacidade de (.45).

### Chips

O elemento correspondente é a contagem de pastas: cápsula com fundo translúcido, texto claro, números tabulares e peso (600). Na pasta ativa o fundo recebe um tom menta translúcido. A contagem cede espaço às ações quando a linha recebe hover; não é um filtro independente.

### Cards / Containers

Cartões da lista têm raio `card`, gradiente escuro, margem inferior de (10px), altura mínima de (78px) e limite visual de (140px). O hover clareia a superfície e o contorno; a seleção tem borda menta de (2px) e fundo esverdeado. O conteúdo da prévia pode ser cortado na lista; o editor mostra o cartão completo. As faces usam o mesmo raio, rótulo separado por linha e corpo flexível.

### Inputs / Fields

A busca tem altura de (44px), ícone à esquerda e campo escuro com contorno. O campo de tags é mais compacto, tem ícone próprio e placeholder descritivo. Inputs e textareas usam cursor no acento e placeholders com opacidade de (.86). Os campos de diálogo usam fundo `bg` e borda `line`. Textareas são transparentes dentro das faces e herdam o contorno de foco da folha base.

### Navigation

A árvore combina abertura de subpastas, ícone de pasta, nome truncado e contagem. Linhas têm altura mínima de (37px), raio `compact` e preenchimento vertical de (6px). A seleção usa gradiente verde; no claro usa `accent-soft`. O hover mostra ações da pasta. O foco das linhas e dos cartões usa contorno interno de (2px), com deslocamento de (-2px). O recuo das subpastas é (21px), reduzido para (15px) até (1000px).

### Editor segments

Editar, Dividir e Visualizar formam um grupo contornado, de cantos suaves, com ícones e divisórias internas. O modo ativo recebe gradiente verde e peso (600); no compacto os rótulos ficam menores. A seleção muda o conteúdo da face, preservando a composição Frente/Verso.

## Do's and Don'ts

### Do:

- **Do** usar os papéis de superfície, texto e acento correspondentes ao tema escolhido.
- **Do** manter a navegação por pastas, lista de cartões e faces do editor reconhecíveis na composição desktop.
- **Do** preservar SVGs locais e o foco de teclado visível nos controles e linhas interativas.
- **Do** manter a fonte Markdown monoespaçada e o texto de interface na família Segoe UI.

### Don't:

- **Don't** substituir a referência visual fornecida por uma identidade inventada.
- **Don't** transformar as ondas laterais discretas em uma camada que bloqueia a árvore.
- **Don't** tratar os valores ineficazes de largura compacta como medidas efetivas da interface.
