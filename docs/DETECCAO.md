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
| `sequence` | Duas ou mais regras em ordem dentro de uma janela de tempo | `steps`, `withinSec` |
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

## Calibrador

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

Com o detector rodando e a opção "Aprender sozinho" ligada (padrão), marcar um selo manual à mão faz o detector aprender:

1. O detector guarda os últimos ~13 s de quadros (960×540, em memória).
2. O servidor põe o selo numa fila (`GET /api/detector/learn`); o detector compara os quadros dos últimos 9 s com os anteriores e procura um texto novo (≥ 4 caracteres, com letras) que apareceu só perto do momento em que o selo foi colado. Texto fixo de HUD é descartado.
3. Achou: grava no pack uma regra `ocr` com `learned`, `confirm: true` e confiança 0,7, e avisa o hub (`rule.learned`). Não achou: avisa e nada muda.
4. Da próxima vez que o texto aparecer, o selo vira candidato no painel. Após **2 aceites** a regra passa a desbloquear sozinha (`confirm: false`); após **3 recusas** ela volta a `manual`.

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

## Palavras-chave na tela inteira

Um selo pode trazer `keywords` (palavras ou frases em PT-BR/EN que o jogo escreve em qualquer lugar da tela quando o objetivo é concluído) e `minKeywordsMatch` (quantas delas no mesmo quadro, padrão 1). Com isso o selo é automático **sem recorte e sem Calibrar**: o modo roda em paralelo às regras calibradas e o álbum mostra "Palavras-chave na tela".

- A cada 1,5 s (configurável de 0,5 a 10 s na tela Detector) o quadro inteiro, reduzido para no máximo 720p, passa pelo OCR local numa thread separada. Só os selos ainda não colados são comparados.
- Texto e palavras são normalizados (minúsculas, sem acento). Palavras de até 6 letras precisam bater como palavra inteira ("Bow" não bate com "BowWow"); frases toleram erros de leitura (semelhança ≥ 0,86).
- **Anti falso positivo** (um chefe citado num diálogo antes da luta): a palavra-chave só vale se, no mesmo quadro, aparecer um **termo de conclusão** ("defeated", "derrotado", "cleared", "concluído", "obtained", "obtido", "100%", "new record", "victory", "vitória"…, lista editável no hub), **ou** se ela aparecer em **2 leituras seguidas numa tela de transição/resultado**: texto grande (linha com ≥ 4,5 % da altura) ou tela quase vazia (≤ 3 linhas).
- Cooldown de 60 s por selo; selos já gravados no SQLite são ignorados. Um selo colado pelas palavras-chave e depois desfeito fica mudo até o detector reiniciar.
- O selo entra **já colado** (`source = auto`), com som, pop-up e prova. Com **"Confirmar depois"** ligado (padrão), o painel do celular mostra por 20 s um aviso discreto "colado pelas palavras-chave. Errou? Desfazer".
- A garantia de fonte vale igual: fonte que não é placa de captura não tem OCR nem desbloqueio.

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

Os 11 packs vêm com regra `manual` (ou rascunhos de texto) e ainda sem `keywords`; packs criados pelo gerador automático já vêm com `keywords` em todos os selos. Eles já funcionam pelo painel do celular desde a Fase 1, e as regras automáticas entram com o calibrador nas Fases 3 e 4.

## Juiz opcional por IA (Fase 6)

Desligado por padrão. Quando ligado, só candidatos com confiança entre 0,6 e o mínimo do selo são enviados, um print por vez, com a pergunta "o selo X aconteceu neste frame?". A chave de API fica no keychain e o envio é registrado no histórico.
