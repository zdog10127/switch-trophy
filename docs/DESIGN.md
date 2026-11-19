# Design

O protótipo em `design/prototype.html` é a referência visual. O componente `design/medal.js` desenha qualquer selo e deve ser portado para React em `packages/ui` mantendo o mesmo resultado.

## Vocabulário

- **Selo:** uma conquista. É um adesivo colado no álbum.
- **Álbum:** o conjunto de selos de um jogo, com 24 selos nos packs atuais.
- **Raridade:** comum, rara ou lendária.
- **Coroa:** a recompensa por completar o álbum, com um nome próprio por jogo.
- **Categoria:** História, Exploração, Coleção ou Desafio, usada para agrupar no álbum.

Não usar o vocabulário de metais (bronze, prata, ouro, platina).

## O selo

A forma diz a raridade antes da cor, para ser legível pequeno e sem depender só de cor.

| Raridade | Forma | Pontos |
| --- | --- | --- |
| Comum | Círculo | 15 |
| Rara | Quadrado macio levemente inclinado | 30 |
| Lendária | Flor de 10 pétalas | 90 |
| Coroa | Coroa de cinco pontas com esferas e três gemas | 180 |

Camadas de um selo conquistado, de baixo para cima: sombra deslocada → forma com recorte (borda) na cor do tema → textura do tema → anel interno ou anel entalhado → símbolo em dois tons (preenchimento translúcido + traço) → hachuras de detalhe → brilho no canto.

Estados:

- **Obtido:** colorido, com sombra e brilho.
- **Bloqueado:** esboço a lápis, sem preenchimento, contorno tracejado e símbolo com traço duplo levemente deslocado.
- **Oculto:** igual ao bloqueado, mas com "?" no lugar do símbolo.

Abaixo de 48 px o selo tira hachuras, brilho e textura, e engrossa o traço.

### API do componente

```js
medal({ tier: 'comum' | 'rara' | 'lendaria' | 'coroa',
        glyph: 'portal',            // ver lista abaixo
        theme: 'campo',             // ver temas abaixo; 'padrao' sem tema
        state: 'obtido' | 'bloqueado' | 'oculto',
        size: 96 })                 // px
// → string HTML com um <div> e um <svg> 120×120 escalado
```

### Símbolos disponíveis (originais, sem arte dos jogos)

trofeu, gancho, espada, medalhao, aranha, coracao, estrela, lua, folha, escudo, ocarina, bomba, chave, bau, arco, bota, portal, semente, panela, montanha, asa, ferradura, armas, torre, pegada, bandeira, volante, raio, picareta, gema, bateria, alvo, casa, peixe, borboleta, flor, moeda, chapeu, mapa, mala, nuvem, pena, lira, cubo.

Todos são desenhados num grid de 24×24, traço de 2 px (1,5 no tamanho grande), cantos e pontas arredondados. Símbolos novos seguem a mesma regra e precisam ser objetos genéricos.

## Estilo dos selos

No rodapé da navegação do hub há a opção **Ícones / Clássico**, que vale para hub, overlay e painel (preferência `artStyle` no servidor):

- **Ícones** (padrão): os símbolos dos selos e os emblemas das coroas usam ícones do [game-icons.net](https://game-icons.net) (CC BY 3.0, créditos em `CREDITS.md`), aplicados sobre o mesmo selo de adesivo, com as cores do tema do jogo e o acabamento premium.
- **Clássico**: os símbolos desenhados neste projeto (`design/medal.js`).

Existe também um renderizador de pixel art (`packages/ui/src/pixel.js`, dados de `scripts/pixel/gen_pixel.py`), mantido no código mas sem botão na interface.

Para trocar um ícone: edite o mapa em `scripts/icons/fetch-game-icons.mjs` e rode `node scripts/icons/fetch-game-icons.mjs`. Não use ícones que imitam itens com nome dos jogos (o próprio game-icons tem alguns, como "deku-tree" ou "super-mushroom").

## Emblema da coroa

A coroa de cada álbum pode ser desenhada como um emblema ligado ao jogo, com uma coroinha em cima para manter a identidade. O emblema é escolhido em `crown.emblem` no `pack.json` e desenhado por `design/medal.js` (`EMBLEMS`).

| Jogo | Emblema |
| --- | --- |
| Super Mario Odyssey | `lua` (lua crescente com brilho) |
| Super Mario 64 | `estrela` |
| Breath of the Wild | `espada` |
| Tears of the Kingdom | `escudo` (com ilha no céu) |
| Skyward Sword HD | `lira` |
| Ocarina of Time | `ocarina` |
| Link's Awakening | `concha` |
| Mario Kart World | `bandeira` (quadriculada) |
| Donkey Kong Bananza | `banana` |
| Metroid Dread | `planeta` |
| Animal Crossing: New Horizons | `palmeira` |

Regra: só objetos genéricos desenhados para o projeto. Nada de símbolos, logos ou itens característicos dos jogos (por exemplo, a Triforce ou a espada com o design da Master Sword).

### Arte própria (local)

Cada coroa **e cada selo** pode usar uma imagem sua (PNG, JPEG ou WebP, até 3 MB; SVG não é aceito porque pode conter scripts):

- **Coroa:** no cabeçalho do álbum, **Usar arte própria**.
- **Selo:** abra o selo no álbum e use **Usar arte própria** no detalhe.

Os arquivos ficam em `packs/<jogo>/arte/<coroa|id-do-selo>.*`, que está no `.gitignore`: existem só no seu PC e nunca são distribuídos com o projeto. A escolha das imagens e o uso delas na live são responsabilidade de quem as envia. Bloqueados aparecem em cinza; selos ocultos não mostram a arte antes de serem pegos. **Voltar ao emblema/desenho** apaga o arquivo.

## Acabamento premium

Selos obtidos (a partir de 48 px) ganham camadas de material: degradê metálico de 6 pontos, chanfro interno de luz e sombra, símbolo gravado (sombra fina deslocada), brilho de folha metálica e cintilações nos lendários e na coroa. Emblemas usam ouro polido em degradê. Abaixo de 48 px tudo isso some para manter a leitura.

## Temas por jogo

Cada pack escolhe um tema. O tema muda as cores das três raridades, a cor do recorte, a textura, o veludo da coroa e a página do álbum.

| Tema | Usado em | Comum | Rara | Lendária | Recorte | Textura | Página do álbum |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `campo` | Breath of the Wild | #5E8F3A | #2F7FB8 | #D9692A | #FFF6DF | pedra | papel pautado, serifada |
| `ceu` | Tears of the Kingdom | #2E9C88 | #4A6FD0 | #D18A1F | #E6FFF6 | pedra | verde-água escuro |
| `aurora` | Skyward Sword HD | #3E9A6E | #4D74D6 | #7A55D1 | #FFF8EC | estrelas | creme com brilho lilás |
| `noite` | Ocarina of Time | #4B4FBF | #2C9C9C | #B04FC9 | #ECE9FF | estrelas | índigo estrelado, serifada |
| `brinquedo` | Link's Awakening | #4FAF72 | #3D8FD1 | #E8705C | #FFFFFF | nenhuma | pastel com bolinhas |
| `postal` | Super Mario Odyssey | #1E9E96 | #3A6FE0 | #E8463F | #FFFDF5 | borda picotada | listras de envelope |
| `retro` | Super Mario 64 | #2E9E4B | #2563EB | #E5A800 | #FFFFFF | xadrez | azul com xadrez |
| `pista` | Mario Kart World | #22A866 | #1E7FE0 | #F2601A | #FFFFFF | xadrez | asfalto |
| `selva` | Donkey Kong Bananza | #6E8B2E | #B5652B | #8E3FD1 | #FFF0CF | pedra | terra com brilho roxo |
| `neon` | Metroid Dread | #139C9C | #2F5BFF | #F0501E | #8FF7FF | grade, brilho neon | preto com grade ciano |
| `aconchego` | Animal Crossing: New Horizons | #62B556 | #4E9FDB | #E67FAE | #FFFBEF | bolinhas | verde claro com bolinhas |

Os valores completos (fundo, tinta, destaque, painel, cartão do pop-up) estão em `THEME_UI` dentro de `design/prototype.html`.

## Animações

Todas respeitam `prefers-reduced-motion` (desligadas).

| Momento | Duração | Sequência |
| --- | --- | --- |
| Selo conquistado (overlay e álbum) | 3,6 s | cartão sobe girando → esboço some → selo carimba (escala 1,9 → 0,88 → 1,05 → 1) com anel de tinta na cor de destaque → nome em itálico com sublinhado desenhado → descrição e raridade aparecem → cartão desce |
| Selo no álbum logo após pegar | 0,6 s | pulinho com leve rotação |
| Coroa (álbum completo) | 5,5 s | fundo escurece → raios giram → confete nas cores do tema → coroa cai e quica → "Álbum completo", nome da coroa e jogo |
| Barra de progresso | 0,6 s | largura avança com brilho na cor de destaque |
| Lista do álbum | 0,5 s por item, 70 ms entre itens | entrada de baixo para cima ao trocar de filtro |

## Arte e marcas

- O projeto usa só arte original: os selos, símbolos, temas e coroas deste pacote.
- Nomes de jogos aparecem como texto, só para identificar o álbum.
- Não incluir no repositório logos, sprites, ícones, capas, fontes ou trilhas dos jogos.
- Imagens de referência do calibrador são do usuário, ficam locais e no `.gitignore`.
- Se um dia o projeto virar público: sem fins lucrativos, aviso de que é um projeto de fãs sem afiliação com a Nintendo, canal de remoção de conteúdo e revisão com um advogado de propriedade intelectual antes do lançamento.
