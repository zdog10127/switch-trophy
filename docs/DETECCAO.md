# Detecção

## Captura pelo OBS

A placa de captura fica presa ao OBS, então o detector não abre o dispositivo direto. Ele pede imagens ao OBS pelo **obs-websocket v5** (vem no OBS 28+).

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

Antes de ler frames e a cada 30 segundos (e a cada troca de cena):

1. `GetInputList` e localizar a fonte configurada pelo nome.
2. Conferir `inputKind`. Aceitar só `dshow_input` (Windows), `av_capture_input` (macOS) ou `v4l2_input` (Linux). Recusar `ffmpeg_source`, `vlc_source`, `browser_source`, `window_capture`, `monitor_capture`, `game_capture` e qualquer outro.
3. `GetInputSettings` para guardar o identificador do dispositivo e alertar se ele mudar.
4. Se falhar: pausar a detecção, avisar o hub (`detector.status = "invalid_source"`) e não aceitar desbloqueio automático. O manual continua funcionando.

Limite conhecido: um PC ligado por HDMI na placa passa na checagem. Para uso pessoal isso é aceitável.

## Tipos de regra

| Tipo | O que faz | Campos principais |
| --- | --- | --- |
| `template` | Procura um recorte de imagem numa região (OpenCV `matchTemplate`, `TM_CCOEFF_NORMED`) | `ref`, `region`, `confidence` |
| `ocr` | Lê texto numa região e compara com uma expressão regular | `region`, `pattern`, `confidence` |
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

As imagens em `refs/` são do usuário, ficam no `.gitignore` e nunca são distribuídas com o projeto.

## Estado atual dos packs

Os 11 packs vêm com regra `manual` em todos os selos. Eles já funcionam pelo painel do celular desde a Fase 1, e as regras automáticas entram com o calibrador nas Fases 3 e 4.

## Juiz opcional por IA (Fase 6)

Desligado por padrão. Quando ligado, só candidatos com confiança entre 0,6 e o mínimo do selo são enviados, um print por vez, com a pergunta "o selo X aconteceu neste frame?". A chave de API fica no keychain e o envio é registrado no histórico.
