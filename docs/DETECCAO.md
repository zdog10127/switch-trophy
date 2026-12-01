# Detecção

## Captura no hub (padrão)

O hub abre a placa direto, com `getUserMedia` (no Chrome, no Edge ou no app do hub), e manda os quadros em JPEG para o servidor local (`POST /api/frames`). O servidor guarda **só o quadro mais novo, na memória**; nada vai para o disco nem sai do PC. O detector pega esse quadro (`GET /api/frames/latest`) no mesmo ritmo de antes, e todo o resto (regras, palavras-chave, identificação do jogo, aprendizado, Calibrar) funciona igual.

- **Na tela Detector**, cartão "Placa de captura": "Procurar placas" → escolher → "Ligar a placa". A escolha fica salva (`captureDeviceId`), e o hub religa a placa sozinho ao abrir. A barra lateral mostra "Placa ligada", "Placa em uso" etc.
- **O OBS fica só com o overlay.** Quase toda placa só abre em um programa por vez no Windows: se o OBS também estiver com a fonte da placa, o hub mostra "A placa está em uso por outro programa". Tire a fonte da placa do OBS.
- **O hub precisa ficar aberto** (pode ficar minimizado). Com `MediaStreamTrackProcessor` (Chrome, Edge e o app) os quadros continuam saindo com a janela em segundo plano; em outro navegador um timer é usado, e a aba escondida manda menos quadros.
- Quadros de até 1920 px de largura, qualidade 0,82, no ritmo do detector + 1 por segundo. Um quadro com mais de 3 s conta como "sem imagem": o detector mostra **Sem imagem da placa** e nada é desbloqueado sozinho; o manual continua.
- **Imagem preta:** muitas placas abrem mas só mandam preto (o OBS ainda com a fonte da placa, sem sinal HDMI, ou um formato que a placa não entrega a um segundo programa). O hub mede o brilho dos quadros; preto por 3,5 s → tenta o próximo formato (1080p 30, padrão da placa, 720p 30, 1080p 60). Preto em todos → "Placa sem imagem", com o que conferir (OBS, Switch ligado e na base, software da placa). Ele continua mandando, e volta sozinho quando a imagem aparece.
- O **Replay Buffer** continua no OBS: com a opção ligada, o detector abre uma conexão rápida no obs-websocket só para salvá-lo (precisa do OBS configurado em "OBS (opcional)").

## Captura pelo OBS (modo antigo)

Em "OBS (opcional)" → "Modo antigo", o detector volta a pedir imagens ao OBS pelo **obs-websocket v5** (vem no OBS 28+), como antes. Serve para placas que não abrem no navegador.

```python
from obsws_python import ReqClient
cl = ReqClient(host="127.0.0.1", port=4455, password=SENHA)
img = cl.get_source_screenshot(name=FONTE, img_format="jpg", width=1280, height=720, quality=80)
# img.image_data = "data:image/jpg;base64,..." → decodificar para numpy/OpenCV
```

- Frequência padrão: 3 frames por segundo (configurável de 1 a 6).
- Resolução de análise: 1280×720. As regiões do pack são escritas em 1920×1080 e reescaladas.
- Alternativas para depois, se precisar de mais FPS: Câmera Virtual do OBS ou plugin NDI/Spout com só a fonte do jogo.

## Garantia de fonte

**Captura no hub:** o navegador dá o nome do dispositivo. Câmeras virtuais (OBS Virtual Camera, DroidCam, Snap Camera, XSplit, ManyCam, NDI…) e dispositivos sem nome são recusados (`invalid_source`), porque mostram qualquer coisa de outro programa, até um vídeo. É uma checagem mais fraca que a do OBS (um programa pode se chamar como uma placa), aceitável para uso pessoal, como o caso do PC por HDMI abaixo.

**Modo antigo pelo OBS**, antes de ler frames e a cada 30 segundos (e a cada troca de cena):

1. `GetInputList` e localizar a fonte configurada pelo nome.
2. Conferir `inputKind`. Aceitar só `dshow_input` (Windows), `av_capture_input` (macOS) ou `v4l2_input` (Linux). Recusar `ffmpeg_source`, `vlc_source`, `browser_source`, `window_capture`, `monitor_capture`, `game_capture` e qualquer outro.
3. `GetInputSettings` para guardar o identificador do dispositivo e alertar se ele mudar.
4. Se falhar: pausar a detecção, avisar o hub (`detector.status = "invalid_source"`) e não aceitar desbloqueio automático. O manual continua funcionando.

Limite conhecido: um PC ligado por HDMI na placa passa na checagem. Para uso pessoal isso é aceitável.

## Tipos de regra

| Tipo | O que faz | Campos principais |
| --- | --- | --- |
| `template` | Procura um recorte de imagem numa região (casamento robusto, ver abaixo); sem o recorte no PC, usa a impressão digital | `ref` e/ou `fingerprint`, `region`, `confidence`, `learned` |
| `ocr` | Lê texto numa região (rapidocr local) e compara com frases esperadas, tolerando erros de leitura, ou com uma expressão regular | `region`, `texts` ou `pattern`, `confidence`, `learned` |
| `counter` | Lê um número numa região e dispara ao atingir um valor | `region`, `gte` ou `eq` |
| `sequence` | Dois ou mais textos em ordem dentro de uma janela de tempo (ver "Sequências") | `steps` (regras `ocr`), `withinSec`, `group` |
| `all` | Sai sozinho quando todos os selos listados do álbum estão pegos (quem roda é o servidor; desfeito, não volta sozinho) | `selos` |
| `manual` | Sem detecção, só pelo painel | — |

Campos comuns a todas: `cooldownSec` (padrão 30), `confirm` (padrão `false`), `stableFrames` (quantos frames seguidos a condição precisa durar, padrão 2).

## Fluxo de decisão

```
frame → para cada selo ainda não pego do jogo ativo:
          regra bate por stableFrames seguidos?
            não → próximo
            sim → confiança ≥ confidence e confirm = false?
                    sim → POST /api/unlocks (com o frame como prova)
                    não → POST /api/candidates (aparece no painel)
```

- Um selo já pego nunca é reavaliado.
- O cooldown evita disparos repetidos da mesma regra.
- `counter` com `confirm: true` é o padrão para colecionáveis grandes, porque erro de OCR em número custa caro.

## Calibrador (retirado do hub)

A tela Calibrar saiu do hub em 2026-11-21: a IA lê a tela sem regra. O que segue descreve as regras de imagem e texto que já existem nos packs (elas continuam valendo) e as rotas do servidor, que ficaram.


Ferramenta para montar as regras sem editar JSON à mão:

1. O usuário pausa no momento certo do jogo e clica em "Capturar" (usa o mesmo `GetSourceScreenshot`).
2. Arrasta um retângulo sobre a região: o calibrador salva o recorte em `packs/<id>/refs/<selo>.png` e a região no pack.
3. Testa a regra ao vivo e mostra a confiança medida, para escolher o limite.

**Com vídeo:** no passo 2, "Abrir vídeo da gameplay" abre uma gravação deste PC (uma live, um clipe do Switch) no próprio hub. Os botões andam ±5 s, ±1 s e ±1 quadro; "Usar este quadro" manda só aquele quadro (PNG, no máximo 1920 px de largura) para o servidor local, pelo mesmo caminho do "Carregar print". O vídeo fica aberto para o próximo selo, então dá para montar as regras de um jogo assistindo a gravação. Formatos: MP4 (H.264) ou WebM; MKV do OBS precisa de Remux para MP4.

As imagens em `refs/` são do usuário, ficam no `.gitignore` e nunca são distribuídas com o projeto.

## Regras de texto (compartilháveis)

Uma regra `ocr` com `texts` não guarda nenhuma imagem do jogo: só a região e as frases (ex.: `["Casa quitada", "Home paid off"]`). Por isso ela pode ir para o git e ser compartilhada, e quem baixar o pack já tem o selo automático.

- O texto lido e as frases são normalizados (sem acento, minúsculas, só letras e números) e comparados por semelhança (`TEXT_SIMILARITY` = 0,78), então "LUA 0BTIDA" ainda bate com "Lua obtida".
- A pontuação é a confiança do OCR × a semelhança. Regiões lisas (sem variação) nem passam pelo OCR, e cada região é lida uma vez por quadro.
- No Calibrar, o modo **Texto** lê a área marcada ("Ler texto da área"), deixa editar as frases (uma por linha) e salva a regra.

### Rascunhos no pack

Um pack pode trazer regras de texto prontas, escritas sem imagem do jogo, marcadas com `confirm: true` e `learned.from = "pack:rascunho"`. Elas só geram candidatos no painel e seguem a mesma regra das aprendidas: 3 recusas → voltam a manual. O Metroid Dread traz três (primeiro upgrade, bombas e gancho), lendo o nome do item em inglês na caixa central da tela. O Mario Kart World traz uma (primeira corrida), lendo o letreiro FINISH no meio da tela. O Donkey Kong Bananza traz três (primeira camada, núcleo e primeira transformação), lendo nomes em inglês no centro da tela. O Super Mario Odyssey traz cinco (primeira lua e chegada aos reinos Cascade, Sand, Mushroom e Dark Side), lendo o letreiro no centro da tela. Os reinos usam `pattern` (nome exato) em vez de `texts`, porque todos terminam em "Kingdom" e a comparação tolerante confundiria "Sand" com "Snow"; por isso essas quatro não viajam no Compartilhar regras. O Tears of the Kingdom traz quatro (Ultrahand, primeira Korok, Star Fragment e o Heart Container/voto do primeiro templo), lendo nomes de item e de poder em inglês. O Breath of the Wild traz cinco (Great Plateau, Paraglider, Spirit Orb, primeira Korok e o Heart Container/poder do campeão da primeira Besta Divina). O Ocarina of Time traz seis (primeira pedra espiritual, primeira canção, Hookshot, Fairy Bow, Bomb Bag e Iron Boots), lidas nas caixas de texto dentro da imagem 4:3. A regra da Navi saiu: o nome dela aparece em quase toda fala, e no uso real ela foi recusada 3 vezes e voltou a manual sozinha. Nome de personagem que fala o jogo todo não serve de gatilho. O Skyward Sword traz cinco (Sailcloth, Goddess Sword, primeiro Heart Container, Master Sword e a primeira área da superfície). O Super Mario 64 traz uma (primeira estrela), lendo a pergunta de salvar ("SAVE & CONTINUE") que aparece depois de cada estrela. O Link's Awakening traz quatro (primeira fala da Marin, a espada, o primeiro instrumento e o Hookshot). Bombas e arco ficaram de fora: o nome deles aparece na loja antes da compra, e "bow" ainda bate com "BowWow". O Animal Crossing fica sem rascunho: os eventos são falas que mudam de contexto, então ele depende de quadros reais ou do "Aprender colando".

## Aprender colando

Com o detector rodando e a opção "Aprender sozinho" ligada (vem desligada; tela Detector), marcar um selo manual à mão faz o detector aprender:

1. O detector guarda os últimos ~13 s de quadros (960×540, em memória).
2. O servidor põe o selo numa fila (`GET /api/detector/learn`); o detector compara os quadros dos últimos 9 s com os anteriores e procura um texto novo (≥ 4 caracteres, com letras) que apareceu só perto do momento em que o selo foi colado. Texto fixo de HUD é descartado.
3. Achou: grava no pack uma regra `ocr` com `learned`, `confirm: true` e confiança 0,7, e avisa o hub (`rule.learned`). Não achou: avisa e nada muda.
4. Da próxima vez que o texto aparecer, o selo vira candidato no painel. Após **2 aceites** a regra passa a desbloquear sozinha (`confirm: false`); após **3 recusas** ela volta a `manual`.
5. **Sem texto novo (ou sem OCR), aprende pela imagem.** O detector compara os quadros perto do momento com a mediana dos quadros de antes e pega o maior pedaço da tela que apareceu (1% a 45% da tela, com detalhe). Grava uma regra `template` com `learned.from = "imagem"`, confiança 0,88, 2 quadros seguidos e `confirm: false`: da próxima vez que **a mesma tela** aparecer, o selo sai sozinho. O recorte fica em `packs/<id>/refs/` (no `.gitignore`, só neste PC; regra 5) e a regra leva a impressão digital, que pode ser compartilhada sem o recorte.

Limite honesto: aprender só ajuda **da segunda vez** (zerar o álbum, rejogar, desfazer e refazer, ou outra pessoa usando a regra). A primeira vez de cada selo continua dependendo da IA, das palavras-chave ou do painel.

## Detectores de tela (sem IA, em todo jogo)

`detector/trofeus_detector/screens.py` olha cada quadro em 320×180 cinza, em menos de 1 ms:

- **Tela em branco:** quase sem variação (desvio < 7) e escura (< 22) ou clara (> 233), como loading, fade e corte de cena. Esses quadros não são lidos pelas palavras-chave nem mandados para a IA, e não entram no buffer da IA.
- **Faixa de texto:** a maior sequência de linhas com muitas bordas (Canny), com no máximo 45% da altura. No meio da tela vira `banner` (letreiro de item, lua, reino), embaixo vira `dialog` (caixa de fala). Quando uma faixa nova aparece, as palavras-chave leem na hora (sem esperar o intervalo) e a IA olha 0,3 s depois, sem esperar a próxima rodada.

## Recorte robusto

Para uma regra calibrada numa placa funcionar em outra (cor, brilho, gama, compressão e corte diferentes), o detector tenta, em ordem, e para no primeiro que passar da confiança:

1. **Cor** (`TM_CCOEFF_NORMED`): já ignora mudanças lineares de brilho e contraste.
2. **Bordas** (magnitude do gradiente): ignora tom de cor e gama.
3. **Escalas vizinhas** (0,92 a 1,08): placas que cortam ou esticam um pouco a imagem.
4. **Pontos característicos (ORB)** com ajuste de escala/deslocamento, sem rotação. A nota do ORB fica sempre abaixo da confiança da regra, então sozinho ele **só gera candidato**, nunca cola o selo.

Janelas sem variação (fundo liso) são descartadas antes da comparação, porque ali a correlação normalizada divide por quase zero e daria acertos falsos.

## Impressão digital (regras de imagem compartilháveis)

Ao salvar uma regra de imagem, o calibrador grava também `fingerprint`: `box` (onde o recorte fica), `hash` (pHash + dHash, 128 bits) e `colors` (cor média de uma grade 3×3). Isso reconhece o elemento, mas não dá para transformar de volta na imagem do jogo, então pode ir no `pack.json` e ser compartilhado (regra 5).

- No PC que calibrou, o recorte em `refs/` continua sendo usado. Onde ele não existe, o detector usa a impressão digital.
- A busca olha a posição gravada com folga de 40 px e escalas 0,94/1,00/1,06. Semelhança ≥ 0,84 conta como acerto; abaixo de 0,76 é descartada. Nos testes, o elemento na tela dá 0,86–0,98 (mesmo com brilho, gama, cor, zoom de 6 % e JPEG 35) e telas sem ele ficam em ≤ 0,70.
- O botão "Testar" do Calibrar mostra também a nota da impressão digital, que é o que outras pessoas vão receber.
- Regras antigas ganham a impressão digital na hora de exportar (`python -m trofeus_detector fingerprint-pack`).

## Compartilhar regras

No Calibrar, a seção **Compartilhar regras** de cada jogo:

- **Publicar no meu GitHub**: grava `trofeus-regras-<jogo>.json` num Gist público do usuário (escopo `gist`, o mesmo do perfil). **Baixar arquivo** gera o mesmo JSON para pôr num repositório.
- **Importar**: aceita um usuário do GitHub, um link de gist ou um link `raw.githubusercontent.com`. O arquivo é validado pelo schema (`sharedRulesSchema`) no hub e de novo no servidor.
- Só viajam regras sem arte do jogo: texto (sem `pattern`, porque uma expressão regular de terceiros poderia travar o detector) e imagem só com `fingerprint` (sem `ref`).
- A importação só preenche selos que ainda estão `manual`; nunca substitui uma regra feita no PC. As regras importadas entram com `confirm: true` e `learned.from = "github:<usuário>"`, e seguem a mesma promoção das aprendidas: 2 aceites → automática, 3 recusas → volta a manual.

## Identificar o jogo

O detector descobre sozinho qual jogo está rodando e troca o álbum ativo, sem ninguém escolher no hub. Cada pack declara como é reconhecido no campo `identify`, e o motor continua sem conhecer jogo nenhum:

- **`identify.texts`**: nomes escritos na tela. O menu HOME do Switch escreve o nome do jogo selecionado, e muitas telas-título também. O OCR local lê o quadro inteiro a cada 3 s, numa thread separada. O nome mais específico vence: "Tears of the Kingdom" aponta para um Zelda, mas "The Legend of Zelda" sozinho não aponta para nenhum. Se dois packs empatam, nada acontece. Sem esse campo, vale o `title` do pack.
- **`identify.marks`**: até 4 recortes do menu do próprio jogo, ensinados no Calibrar com a seção "Reconhecer sozinho". O recorte fica em `refs/_menu-N.png`, só neste PC; a impressão digital vai no pack e pode ser compartilhada. As marcas são conferidas a cada 1 s, com o mesmo recorte robusto das regras de imagem.

Um jogo só conta como identificado depois de aparecer em 2 checagens seguidas. O detector avisa uma vez por aparição (`POST /api/session/detected`) e o servidor troca a sessão, a não ser que a opção "Reconhecer o jogo pelo menu" esteja desligada na tela Detector. O hub mostra "Reconheci …".

Se você escolhe outro jogo à mão enquanto o menu ainda está na tela, a sua escolha vale. O menu só é aceito de novo depois de sair da tela e voltar. Sem jogo ativo, o detector continua lendo quadros só para procurar o menu: nenhum selo é avaliado.

Ao compartilhar regras, o arquivo leva os nomes e as impressões digitais das marcas, nunca o recorte. Na importação, as marcas de outra pessoa só entram se este PC ainda não tem marcas próprias.

## Sequências (textos em ordem)

Para o que nenhum texto prova sozinho. No Mario Kart, a tela do fim da copa ("PARABÉNS!") não diz qual copa foi, e o nome da copa também aparece no menu antes de correr. Juntos, em ordem, eles provam: "viu a Taça Cogumelo, depois viu PARABÉNS!".

- Cada passo é uma regra `ocr` (`texts` ou `pattern`). A `region` do passo só aceita as linhas lidas com o centro dentro dela. `confidence: 1.0` exige o nome exato, o que separa nomes parecidos como "Taça Estrela" e "Taça Especial".
- Roda nas leituras da tela inteira que o detector já faz (sem OCR a mais), em `detector/trofeus_detector/sequences.py`.
- `withinSec` é a janela entre um passo e o próximo; `gaps` (opcional) dá uma janela para cada passo (uma corrida inteira entre "12º" e "FIM!", mas só 8 s entre "FIM!" e a posição).
- Ver o primeiro passo de novo (o nome da taça aparece na apresentação de cada pista) recomeça a janela.
- Sequências com o mesmo `group` competem: quando o primeiro passo de uma aparece, as outras do grupo perdem o progresso. No Mario Kart World a copa só aparece na tela de escolha, então vale a última copa vista no menu.
- Respeita `requires`, `confirm` e `cooldownSec`; desfeita depois de disparar, fica muda até o detector reiniciar. O desbloqueio vai com `via = "sequence"`.

Os dois Mario Kart usam isso nas 8 copas e na "Primeira Copa" (qualquer copa, por `pattern`, sem grupo: dispara junto com a copa daquele troféu). Os textos vieram de vídeos de gameplay em português, só assistidos no navegador:

| Jogo | Fim da corrida | Nome da copa | Fim da copa |
| --- | --- | --- | --- |
| Mario Kart 8 Deluxe | "FIM!" no centro | "Taça Cogumelo" (português de Portugal: Taça Carapaça, Taça Relâmpago), na apresentação de cada pista e no resumo da MKTV | "PARABÉNS!" no alto à esquerda, com a classificação e o troféu |
| Mario Kart World | "FIM!" no centro, por cerca de 1,5 s | "Copa Flor" etc., só na escolha da copa | "PARABÉNS!" no alto à esquerda |

No Mario Kart 8 Deluxe também saem por sequência o **pódio** ("FIM!" e, até 8 s depois, a posição 1º, 2º ou 3º no canto de baixo à direita) e o **200cc** (nome da copa, o número "200" no alto da tela PARABÉNS! e o PARABÉNS!). Não está confirmado que o OCR lê o número pequeno do selo de cilindrada. "Todas as Copas" usa a regra `all` com as 8 copas.

Mais selos do Mario Kart vieram de vídeos em inglês, com os textos traduzidos (português de Portugal no MK8 Deluxe, do Brasil no World) e o inglês mantido junto. Os números da tela (posição, contador de voltas, cronómetro) valem em qualquer idioma:

| Selo | Jogo | Como sai |
| --- | --- | --- |
| Primeira moeda | MK8 Deluxe | regra `counter` no contador de moedas (canto de baixo à esquerda) ≥ 1 |
| De último a primeiro | os dois | 12º (MK8 Deluxe) ou 24º (World) no canto, "FIM!" e 1º até 8 s depois |
| Contra o relógio | MK8 Deluxe | cronómetro com milésimos no alto à direita (só existe no contra-relógio) e "YOU WIN!" ao vencer o fantasma; em português ainda não visto, vão "GANHASTE", "VENCESTE" e "VITÓRIA" |
| Rei da eliminação | World | contador de voltas "6/6" (última etapa da Eliminatória; o Grand Prix mostra 3/3), "FIM!" e 1º |
| Garagem (20 veículos) | World | contador que soma cada "unlocked a new vehicle!" / "novo veículo" |
| 1000 e 10000 moedas | World | a mesma mensagem mostra o total ("You have collected 2300 coins…"), lido com `pattern` |

Ficaram de fora porque nada aparece escrito: batalha (o fim da rodada só mostra a tabela e "Next Round"), três estrelas (as estrelas são desenho), multijogador local e online (os nomes estão no menu principal o tempo todo), e os desafios ("sem bater", "turbo perfeito", drift, distâncias, fotos). As mensagens de piloto e peça novos do MK8 Deluxe ainda não foram vistas num vídeo.

**Álbuns 100% automáticos.** Nos dois Mario Kart, os selos que nada na tela prova ("sem bater", "turbo perfeito", drift, distâncias, fotos, planador, antigravidade, batalha, online, multijogador, três estrelas, peças e pilotos novos, contra-relógio do World) foram trocados por selos que a tela prova: vitória, 2º, 3º e último lugar (FIM! e a posição), Taça/Copa Perfeita (4 vitórias seguidas na mesma copa, sequência de 9 passos), 10/20/50/100/200/500 corridas (contador de FIM!), grupos de 4 copas (regra `all`), 10 moedas numa corrida (MK8 Deluxe), 5 e 10 fantasmas (contador de YOU WIN!, MK8 Deluxe), Eliminatória completa, 5/10/30 veículos e 5000 moedas (World). Nenhum selo desses álbuns é só manual; o painel continua para marcar e desfazer.

Numa sequência, ver o primeiro passo de novo só recomeça a janela enquanto ela ainda está no primeiro passo: depois disso, o progresso não volta (o nome da taça aparece em cada pista, no meio das 4 vitórias).

Não está confirmado se o "PARABÉNS!" aparece também para 2º e 3º lugar (o troféu vai para os três primeiros), por isso as copas dizem "Ganhe um troféu (1º a 3º)".

## Palavras-chave na tela inteira

Um selo pode trazer `keywords` (palavras ou frases em PT-BR/EN que o jogo escreve em qualquer lugar da tela quando o objetivo é concluído) e `minKeywordsMatch` (quantas delas no mesmo quadro, padrão 1). Com isso o selo é automático **sem recorte e sem Calibrar**: o modo roda em paralelo às regras calibradas e o álbum mostra "Palavras-chave na tela".

- A cada 1,5 s (configurável de 0,5 a 10 s na tela Detector) o quadro inteiro, reduzido para no máximo 720p, passa pelo OCR local numa thread separada. Só os selos ainda não colados são comparados.
- Texto e palavras são normalizados (minúsculas, sem acento). Palavras de até 6 letras precisam bater como palavra inteira ("Bow" não bate com "BowWow"); frases toleram erros de leitura (semelhança ≥ 0,86).
- **Anti falso positivo** (um chefe citado num diálogo antes da luta): a palavra-chave só vale se, no mesmo quadro, aparecer um **termo de conclusão** ("defeated", "derrotado", "cleared", "concluído", "obtained", "obtido", "100%", "new record", "victory", "vitória"…, lista editável no hub), **ou** se ela aparecer em **2 leituras seguidas numa tela de transição/resultado**: texto grande (linha com ≥ 4,5 % da altura) ou tela quase vazia (≤ 3 linhas).
- Cooldown de 60 s por selo; selos já gravados no SQLite são ignorados. Um selo colado pelas palavras-chave e depois desfeito fica mudo até o detector reiniciar.
- O selo entra **já colado** (`source = auto`), com som, pop-up e prova. Com **"Confirmar depois"** ligado (padrão), o painel do celular mostra por 20 s um aviso discreto "colado pelas palavras-chave. Errou? Desfazer".
- A garantia de fonte vale igual: fonte que não é placa de captura não tem OCR nem desbloqueio.


### Tirar as palavras-chave de uma gravação

Para não escrever palavra-chave de memória, leia uma gravação sua (do OBS, por exemplo) e veja o texto que o jogo mostra de verdade:

```
pnpm textos:video C:\caminho\gravacao.mp4 --search cup
```

Lê 1 quadro por segundo (`--every`), pula telas em branco e lista cada texto com as vezes em que apareceu e se era um letreiro (texto grande, o que as palavras-chave mais confiam). Tudo roda neste PC; nada é salvo. Bom para achar um texto que aparece **só** quando o objetivo acontece: o nome da copa, por exemplo, também aparece no menu, então sozinho ele não serve.

## IA assiste (modelo com visão olhando a placa)

É o caminho principal para pegar selos sem criar regra: vem **ligado por padrão, com o modelo local (Ollama)** (tela Detector → "IA assiste"); a nuvem é opcional. Calibrar e regras continuam existindo, mas são opcionais, e o "Aprender sozinho ao colar à mão" vem desligado. Um modelo com visão olha os quadros da placa e diz quais selos ainda não pegos acabaram de acontecer. Não precisa de regra nem de palavra-chave: o modelo recebe o nome do jogo ativo e, de cada selo, o id, o nome e a descrição. Código em `detector/trofeus_detector/ai_judge.py`.

- **Quando olha:** só se a tela mudou desde o último quadro enviado (miniatura 64×36), no máximo uma vez por intervalo (padrão 8 s, de 3 a 120 s) e no máximo 600 chamadas por hora. Falha de rede ou do modelo aumenta a espera (2×, 4×… até 5 min); erro de chave ou modelo inexistente desliga a IA até reiniciar o detector. Quadros de até 1280 px de largura, JPEG.
- **Modelos:** `anthropic` (nuvem; chave em `ANTHROPIC_API_KEY` no ambiente do hub; padrão `claude-haiku-5-5`) ou `ollama` (neste PC, `OLLAMA_HOST`, padrão `http://localhost:11434`; padrão `qwen3-vl:4b`, escolhido por medição: ver "Avaliar a IA"). Só na nuvem o quadro sai do PC; o log do detector avisa. O nome do modelo pode ser trocado na tela.
- **Decisão:** o modelo responde JSON com os selos e a confiança de cada um. Confiança ≥ 0,75 cola o selo sozinho (`via = ai`, com som, pop-up, prova e o "Desfazer" do "Confirmar depois"); abaixo disso é ignorado: a IA nunca manda candidato para o painel. Cooldown de 120 s por selo; selo desfeito fica mudo até o detector reiniciar. O pedido manda ignorar objetivo só citado, em menu, loja ou diálogo.
- **Texto primeiro, imagem depois:** a leitura da tela inteira (OCR local, a cada ~1,5 s) alimenta a IA. Quando aparece uma linha de texto nova (que não estava na tela nos últimos 20 s), só o **texto** vai ao modelo, sem imagem: é mais rápido e exato. A IA só vale se citar, palavra por palavra, uma das linhas lidas. A olhada com imagem continua, mais espaçada, para o que não tem palavras na tela (cena, chefe caindo).
- **Resposta forçada:** na olhada de texto o Ollama recebe um esquema JSON em que o selo só pode ser um dos nomes da lista (nome nunca sai errado). Na olhada com imagem não se usa esquema: com modelos de visão o Ollama trava nessa combinação (medido aqui com o qwen2.5vl).
- **Olhar nos momentos que importam:** além do intervalo, a olhada com imagem é antecipada por dois sinais: um **corte de cena** (a tela muda muito de um quadro para o outro, como numa tela de resultado ou cutscene; espera 0,8 s para a tela nova assentar) e um **letreiro novo** (linha de texto grande que acabou de aparecer). No máximo uma olhada assim a cada 3 s, dentro do limite por hora. O detector guarda os últimos 3 s de quadros e manda o **mais nítido** (letreiro e caixa de texto aumentam as bordas; fade e borrão diminuem), não o quadro do instante em que o OCR terminou.
- **Nuvem confirma (opcional):** com "Conferir na nuvem antes de colar" ligado e `ANTHROPIC_API_KEY` definida, cada selo que o modelo local achar passa antes por uma segunda opinião do Claude (revisor rígido, responde `completed` verdadeiro ou falso). Se recusar, o selo não é concedido (log: `nuvem recusou …`); se a nuvem falhar ou responder algo confuso, vale a leitura local. Só nesses momentos, que são poucos por sessão, um quadro sai do PC. Desligado por padrão.
- **Receita de prova (`proof`):** cada selo pode trazer, no `pack.json`, um texto curto com o que aparece na tela quando o objetivo é concluído ("Mensagem 'You got a Power Moon!' com a lua girando"). Ele vai para o pedido da IA, ao lado da descrição, como `(on screen: …)`. `pnpm selos:receitas <pasta ou id do pack> [--dry-run] [--force]` pede um primeiro rascunho a um modelo (o mesmo escolhido para os packs automáticos: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` ou Ollama); só o título do jogo e os nomes e descrições dos selos vão no pedido. Pula selos com contador e desafios, e os que já têm receita (sem `--force`). **Leia o resultado:** o modelo pode errar o que o jogo escreve; um modelo local pequeno (3B) devolve poucas receitas, prefira o Claude. Já vêm com receita à mão 5 selos do Odyssey e 4 do Link's Awakening.
- **Aprender com o "Desfazer":** o banco guarda `unlock.via` (rule, keywords, ai, counter). Quando você desfaz um selo que a **IA** colou, isso vira uma lição (tabela `ai_feedback`, que sobrevive a reiniciar). Desfeito **1 vez**, o selo passa a exigir prova escrita na tela (citação conferida, confiança ≥ 0,9, como um selo de total). Desfeito **2 vezes**, a IA para de ler esse selo (fica só pelo painel). O detector busca as lições a cada ~10 s (`GET /api/detector/ai-feedback?gameId=`). Desfazer um selo manual ou de regra não conta.
- **Como o álbum mostra isso:** cada selo diz, na ficha ("Como pega") e no ícone de automático, como é pego: contador, regra ou palavras-chave, "a IA lê a tela e cola quando vê o momento", "a IA só cola se o total aparecer escrito" ou "só pelo painel: uma imagem não prova isso". O topo do álbum separa **Automáticos** de **Só manual**. As regras que dizem o que uma imagem prova (`seloKind`) existem em TypeScript e em Python; o arquivo `schema/selo-kinds.golden.json` mantém as duas iguais (`pnpm selos:tipos` o refaz depois de mudar as regras).
- **Como ler o log:** cada olhada aparece como `IA olhou em 2.4 s: nada a premiar` ou com o selo, a confiança e o texto citado. Também aparecem `IA ignorada em …` (sem prova na tela) e `IA citou um selo que não existe`. Se o log não mostrar nenhuma linha "IA olhou", a IA não está olhando (tela parada, modelo fora do ar ou erro, que também aparece no log).
- **Como o modelo cita o selo:** pelo nome (casado de forma aproximada com o nome do selo), não pelo id: modelos pequenos (o 3b) erram ids longos e números.
- **O que uma imagem consegue provar** (`selo_kind` em `ai_judge.py`, pelo texto do nome e da descrição do selo):
  - **Evento** (um momento: "derrote o chefe", "pegue sua primeira lua"): a IA cola com confiança ≥ 0,75.
  - **Progresso** (total: "todas as moedas", "100 luas", "visite todos os reinos"): o pedido marca o selo com `[PROGRESSO]` e exige uma citação (`quote`) do texto ou número que aparece na tela, como "50/50". A citação é conferida pelo OCR local no mesmo quadro, **tem de mostrar o total** (o número da meta, uma fração cheia como "50/50", "100%" ou uma palavra de conclusão: "Você obteve um coração!" só diz que veio mais um, não que são 20), a confiança precisa ser ≥ 0,9 e o mesmo selo tem de aparecer em **duas olhadas seguidas**. Sem isso, ele é ignorado (o log diz o motivo).
  - **Desafio** (condição sobre o tempo ou algo que não aconteceu: "sem dano", "em menos de 1 hora"): nenhuma imagem prova isso, então a IA nem recebe esses selos; ficam para o painel do celular.
  - Escreva as descrições dos selos de forma literal ("moedas roxas (regionais)", "100 Power Moons"): é o que o modelo lê. O modelo também é instruído a não confundir item parecido (moeda comum não é moeda regional) nem contador de HUD com conclusão.
- **Limites:** uma imagem não conhece totais
- Roda em paralelo às regras e às palavras-chave; quem acertar primeiro cola o selo.

## Avaliar a IA (medir antes de ajustar)

Dois comandos rodam a IA **fora do jogo**, num relógio que acompanha o vídeo (`detector/trofeus_detector/evaluate.py` e `bench.py`): leitura de tela por OCR, olhada de texto e olhada com imagem, como no detector. O resultado é, por modelo, **precisão** (dos selos que ele deu, quantos estavam certos), **recall** (dos que aconteceram, quantos ele deu), **atraso** e **segundos por chamada**. Cada modelo roda em sequência sobre os mesmos quadros; o Ollama só mantém um na memória, então não rode outra coisa com ele ao mesmo tempo (isso embaralha os tempos).

- **Numa gravação sua:** `pnpm ia:avaliar --video gravacao.mp4 --truth verdade.json --pack <id do jogo> --models qwen2.5vl:3b,qwen2.5vl:7b --details`. A verdade é um JSON com o momento em que cada objetivo foi concluído: `{"game":"la","tolerance":12,"events":[{"t":"1:23.5","selo":"gancho"}]}` (`t` em segundos ou `m:ss`; só os selos listados devem sair, qualquer outro é erro). Uma saída vale se vier de 2 s antes até `tolerance` s depois do evento. Formatos de vídeo: os que o OpenCV abre (MP4, e MKV do OBS costuma abrir também).
- **Sem gravação (sintético):** `pnpm ia:bench --game all --models a,b`. Gera quadros de jogo desenhados (cenário que se move, HUD, letreiros de item e de reino em inglês e português, em tamanhos e fontes diferentes) com eventos conhecidos e **negativos difíceis**: diálogo que cita o item, loja, menu, rótulo de mapa, contador. Sem arte de jogo. Serve para comparar modelos e prompts; as fontes de verdade de um jogo real são mais difíceis, então não o trate como nota final.
- Opções úteis: `--provider anthropic` (usa o Claude; custa), `--interval 8`, `--keywords` (inclui as palavras-chave do pack), `--no-ocr` (só a olhada com imagem), `--fps 3`. O resultado completo vai para `data/avaliacoes/*.json` (fora do git).
- **Medição (bench sintético, GPU livre, 9 eventos de Link's Awakening e Odyssey):** `qwen3-vl:4b` pegou 9 de 9 sem nenhum erro (100% de precisão e de recall), em ~15 s por chamada; `qwen2.5vl:7b` pegou 7 de 9 com 2 erros (~6,5 s); `qwen2.5vl:3b` pegou 5 de 9 com 2 erros (~4 s). Depois das correções de "frase repetida" e "citação do pedido" (abaixo), o Link's Awakening foi remedido: 3b e 7b passaram a **4 de 4 sem erros**; o Odyssey não foi remedido (o 3b continua perdendo os letreiros de reino lá). O `qwen3-vl:4b` precisa de um limite de resposta maior porque "pensa" antes de responder (800 tokens contra 160 dos outros; com 160 ele marcou 0 de 9). Os tempos só valem com a GPU livre: com outro programa usando a placa, as olhadas com imagem foram de 4 s para 53 s.
- O bench achou erros que viraram correções: o mesmo letreiro valendo para dois selos (na mesma resposta, e em olhadas seguidas: uma frase que completou um selo não vale para outro por 30 s), a citação copiada da descrição ou da receita do selo ("Obtenha as bombas"; um trecho do `proof` só vale se estiver mesmo na tela) e o modelo devolvendo a linha inteira do pedido ("Partida: Chegue ao Sand Kingdom…") no lugar do nome, que fazia perder o selo.
- Modelos que não estão instalados são pulados com o aviso do `ollama pull` que falta.

## Tempo de jogo (todo álbum)

O app mede o tempo de cada jogo sozinho: enquanto o detector está lendo a placa (estado "running") e há um jogo ativo, cada relatório de status do detector (a cada ~10 s) soma o tempo desde o anterior, no máximo 30 s (uma pausa não conta). Um relatório depois de 10 minutos sem nenhum conta como **sessão nova**. Nada sai do PC; não usa IA nem regra. Fica na tabela `playtime` do SQLite.

- **Todo álbum** ganha 5 selos de tempo (no capítulo Desafio), inclusive os criados automaticamente: Primeira Partida (1 sessão), Uma Hora, Frequente (10 sessões), Dez Horas e Vinte e Cinco Horas. Eles entram na hora de carregar o pack (`withPlaytimeSelos`), sem mexer no `pack.json`; um pack que tenha selos com `playtime: { hours }` ou `{ sessions }` usa os seus no lugar destes.
- O selo mostra o progresso como os de contador ("3/10 · 30%"). Desfazer um selo de tempo o deixa desligado para sempre (tabela `muted_selo`), porque o tempo continuaria subindo e o colaria de novo.
- Ideia do TrophyNX (que lê as estatísticas de jogo do console desbloqueado); aqui o tempo vem da placa.

## Selos da coleção (Perfil)

Selos que valem para todos os álbuns juntos (`GLOBAL_SELOS` em `packages/shared/src/playtime.ts`): jogar 3, 5 e 10 jogos (10 minutos ou um selo em cada), somar 10, 50, 100 e 500 horas, colar 10, 50, 100 e 250 selos, e completar 1 e 3 álbuns. São conferidos a cada desbloqueio e a cada relatório do detector, gravados em `global_unlock` (nunca são tirados) e anunciados no hub (evento `global.unlocked`). O Perfil mostra cada um com barra de progresso e o total de horas jogadas.

## Selos da história (lugares, masmorras, copas, insígnias)

Cada álbum ganhou selos que acompanham a história, um por lugar ou etapa, com o nome que o jogo escreve na tela como palavra-chave e receita (`proof`), e a ordem em `requires`. São 147 a mais nos 16 álbuns:

- **Mario Odyssey:** os reinos (Cap, Lake, Wooded, Cloud, Lost, Metro, Snow, Seaside, Luncheon, Ruined, Bowser's, Moon), além dos que já existiam (Cascade, Sand, Mushroom, Dark Side). **Mario 64:** os 15 cursos. **Mario Kart 8 Deluxe e World:** as 8 copas (1º lugar).
- **Zelda:** Breath of the Wild (vilas e as 4 Bestas Divinas, Castelo de Hyrule), Tears of the Kingdom (Lookout Landing, os 5 templos, Castelo), Ocarina of Time (as masmorras, Campo de Hyrule, Kakariko), Link's Awakening (as 8 masmorras), Skyward Sword (templos, regiões, Sky Keep).
- **Metroid Dread:** as áreas de ZDR. **Donkey Kong Bananza:** as camadas. **Luigi's Mansion 3:** os andares temáticos. **Kirby:** os mundos e Forgo Dreams. **Hyrule Warriors:** os campos de batalha. **Pokémon Sword/Shield:** as 8 insígnias e as cidades. **Animal Crossing:** Resident Services, Blathers, Able Sisters e o show do K.K.
- Nomes em inglês (e em português onde o jogo tem tradução que eu conheço). **Conferir:** os nomes das camadas do Donkey Kong Bananza, dos andares do Luigi's Mansion 3 e dos campos do Hyrule Warriors são os que tenho menos certeza; onde não tinha certeza da ordem, o selo só depende do primeiro da história.

## Ordem da história (`requires`)

Um selo pode trazer `requires: ["outro-selo", …]` (ids do mesmo pack, de 1 a 6). Enquanto algum deles não estiver pego, o detector não concede este: a IA nem o vê no pedido, as palavras-chave e as regras do Calibrar o ignoram, e o servidor recusa um desbloqueio automático dele (HTTP 412, "só vale depois de: …"). Exemplo: no Odyssey, a primeira lua só vale depois do primeiro reino; no Link's Awakening, a espada vem antes dos instrumentos, e estes antes do fim.

- **O painel do celular nunca espera:** marcar à mão, ou aceitar um candidato, vale sempre (regra 3 do `CLAUDE.md`). Se um selo da cabeça da fila não for detectado, o resto fica parado até você marcá-lo à mão.
- **Selos com contador não esperam:** um total conta desde o começo; por isso o campo não vale neles (a validação não os impede, o detector os ignora).
- O pack é validado: o id tem de existir, não pode apontar para si nem formar ciclo. O álbum mostra "depois: X" no selo e, na ficha, "só vale depois de: …".
- Já vêm com ordem os 16 álbuns (119 dependências), seguindo o caminho natural da história de cada jogo. São palpites meus pelo que conheço dos jogos: se uma ordem estiver errada para você, apague ou ajuste o `requires` no `pack.json`.

## Contadores (selos de total)

Um selo pode trazer `counter: { target, events, gapSec }`. Cada vez que um dos `events` (frase que o jogo escreve ao pegar o item, em inglês ou português) aparece na leitura da tela inteira, o total sobe 1, no máximo uma vez por `gapSec` (padrão 6 s: um letreiro que fica na tela conta uma vez). Ao chegar em `target`, o servidor cola o selo sozinho (`source = auto`, com o "Desfazer" do "Confirmar depois"; desfazer zera a contagem).

- **Porcentagem e ajuste:** o selo mostra a contagem com a porcentagem ("37/100 · 37%") e uma barra, no cartão e na ficha. Como o detector só conta a partir de quando foi ligado, na ficha há "Já tenho" para dizer quantos você já tinha (0 até a meta menos 1; para completar, cole o selo): `PUT /api/counters/:jogo/:selo {count}`, só neste PC.
- O total fica no SQLite do servidor (tabela `counter`), então sobrevive a reiniciar o hub. `POST /api/counters/:jogo/:selo/add` (só neste PC). O álbum mostra "37/100" no selo e na ficha dele.
- A IA não julga selos com contador: quem decide é a contagem, não uma imagem.
- Já vêm com contador: luas do Odyssey (100, 500 e 999), Korok Seeds do Breath of the Wild (100 e 900) e do Tears of the Kingdom (1000), Gold Skulltulas do Ocarina of Time (100) e conchas secretas do Link's Awakening (20 e 50). As frases vieram do conhecimento dos jogos e não foram conferidas jogando; uma Multi Moon do Odyssey vale 3 luas no jogo e aqui conta 1.
- Limites: uma frase que o jogo mostra sem ter pegado o item, ou que o OCR leia errado, muda a contagem; o selo pode ser desfeito pelo painel, e a contagem não corrige sozinha para baixo.

## Pack automático

Quando aparece um jogo sem `packs/<id>/pack.json`, o servidor pode montar o pack sozinho (`POST /api/packs/auto-generate { gameName }`), validado contra o schema:

- 24 selos na mesma mistura dos packs feitos à mão (10 comuns, 9 raras, 5 lendárias). O modelo pode responder "épico": ele conta como rara, porque o projeto tem três raridades (regra 6 do CLAUDE.md).
- Símbolos só do catálogo de `design/medal.js` (palavras de fora, como "sword", viram o símbolo mais próximo ou `trofeu`), tema e emblema da coroa da lista do schema, `keywords` em todos os selos, regra `manual` (o automático é pelas palavras-chave) e `autoGenerated: true`.
- O pack é gravado em `packs/<id>/`, entra na hora no servidor (sem reiniciar), vira o jogo ativo e o hub recebe `pack.created`. O detector pega pelo mesmo caminho de sempre: a sessão mudou e ele lê o pack do disco.
- **Quem escreve os selos:** um modelo de linguagem, escolhido pelo ambiente: `TROFEUS_LLM` (`anthropic`, `openai`, `ollama` ou `off`); sem ele, `ANTHROPIC_API_KEY` → Anthropic (`TROFEUS_ANTHROPIC_MODEL`, padrão `claude-opus-5-5`), `OPENAI_API_KEY` → OpenAI (`OPENAI_MODEL`), senão Ollama neste PC (`OLLAMA_HOST`, padrão `http://localhost:11434`; `OLLAMA_MODEL`, padrão `llama3.1`). **Só o nome do jogo** vai no pedido: nenhum quadro, álbum ou dado do usuário (regra 2). IGDB ficou de fora porque exige conta de desenvolvedor na Twitch.
- Sem modelo (ou se ele falhar), quem pediu à mão recebe os **selos genéricos** (textos universais como "level up", "boss defeated", "créditos"), com um aviso.
- **Pelo detector:** o identificador já lê a tela inteira a cada 3 s. Se nenhum pack bate e há uma linha com cara de título (texto alto, 2+ palavras, ≥ 8 letras, tela com no máximo 8 linhas, fora das palavras de menu como "Press", "Settings", "News"), igual por 3 leituras seguidas (~9 s), ele avisa `POST /api/packs/unknown` uma vez por título. Com **"Criar o álbum sozinho"** ligado e um modelo respondendo, o pack é criado e ativado; o modelo diz se o nome é mesmo um jogo (`isGame: false` → ignorado). Senão o hub mostra "Vi “…” na tela" com o botão **Criar álbum**. Daqui os selos genéricos nunca são usados (texto qualquer da tela não pode virar álbum sozinho), e no máximo um pack automático a cada 10 minutos.
- No hub, **Álbum novo** (fim da lista de álbuns) cria um pack digitando o nome.

## Clipe do selo (Replay Buffer)

Com **"Salvar o Replay Buffer"** ligado na tela Detector (desligado por padrão), todo selo colado (automático, confirmado ou manual) pede ao OBS para salvar o Replay Buffer:

1. O servidor põe o desbloqueio numa fila (`GET /api/detector/replay`, expira em 60 s; um desfazer antes disso tira da fila).
2. O detector espera ~4 s depois do desbloqueio (o pop-up está na saída do OBS, então entra no clipe), confere `GetReplayBufferStatus`, manda `SaveReplayBuffer` e lê o arquivo em `GetLastReplayBufferReplay`, numa conexão própria do obs-websocket (fora da thread que tira os prints).
3. O caminho vai para `unlock.clip_path` no SQLite (`POST /api/detector/replay/:unlockId`) e o hub recebe `selo.clip`.
4. No álbum, o selo ganha **Ver clipe**: o vídeo toca no próprio hub (`/clips/:unlockId`, com Range para avançar). MKV não toca no navegador: o hub oferece baixar ou fazer Remux para MP4 no OBS.

Se o Replay Buffer estiver desligado no OBS, o detector registra o motivo no log e o selo fica sem clipe.

## Estado atual dos packs

Os 16 packs (11 originais + Luigi's Mansion 3, Mario Kart 8 Deluxe, Kirby and the Forgotten Land, Hyrule Warriors e Pokémon Sword/Shield, estes cinco só com selos manuais, sem rascunhos nem palavras-chave: a IA os pega) vêm com regra `manual` (ou rascunhos de texto). Os selos cujo texto de conclusão aparece na tela (item obtido, nome de reino, letreiro, canção, voto de sábio…) também trazem `keywords` (38 no total, em inglês e, onde o nome em PT-BR é conhecido, em português), então ficam automáticos sem Calibrar; os que não mostram texto (contagens, "sem dano", tempos, coletar tudo) seguem manuais. As palavras vieram do conhecimento dos jogos e ainda não foram conferidas em gameplay real: se um selo disparar errado ou não disparar, ajuste as `keywords` no `pack.json`. Packs criados pelo gerador automático já vêm com `keywords` em todos os selos. Eles já funcionam pelo painel do celular desde a Fase 1, e as regras automáticas entram com o calibrador nas Fases 3 e 4.

## Juiz opcional por IA (Fase 6)

Desligado por padrão. Quando ligado, só candidatos com confiança entre 0,6 e o mínimo do selo são enviados, um print por vez, com a pergunta "o selo X aconteceu neste frame?". A chave de API fica no keychain e o envio é registrado no histórico.
