# Arquitetura

## Visão geral

O hub abre a placa de captura direto (no navegador ou no app) e manda os quadros ao servidor local. O detector pega o quadro mais novo, decide se um selo foi conquistado e avisa o servidor, que grava no SQLite e avisa overlay, perfil e painel pelo WebSocket. O OBS fica só com o overlay (Browser Source) e, se quiser, com o Replay Buffer. O modo antigo, em que o detector pede prints ao OBS pelo obs-websocket, continua disponível na tela Detector.

```
Switch / Switch 2 ──HDMI──▶ Placa de captura ──USB──▶ Hub (getUserMedia, só neste PC)
                                                        │  POST /api/frames (JPEG, só o mais novo fica, na memória)
                                                        ▼
                                              Servidor local (Node + SQLite) ◀── GET /api/frames/latest ── Detector (Python)
                                                        ▲                                                       │
                                                        └──────────── POST /api/candidates  ou  /api/unlocks ◀──┘
                                                        │
                              ┌─────────────────────────┼─────────────────────────┐
                              ▼ WebSocket               ▼ WebSocket               ▼ HTTP/WebSocket
                      Overlay (Browser Source)    Perfil / álbum (hub)     Painel no celular (LAN)
                              │
                              └──▶ volta para o OBS e aparece na live
```

## Componentes

| Componente | Tecnologia | Responsabilidade |
| --- | --- | --- |
| Hub desktop | Tauri + React | Janela principal: escolhe o jogo ativo, gerencia pacotes, mostra perfil e álbum, inicia servidor e detector |
| Servidor local | Node + Fastify + ws + SQLite | API REST, WebSocket de eventos, persistência, regras de negócio (coroa, desfazer, pontos) |
| Captura no hub | `getUserMedia` (navegador ou app) | Abre a placa, manda os quadros ao servidor local e mostra a imagem na tela Detector |
| Detector | Python + OpenCV + OCR | Lê os quadros do servidor (ou do OBS no modo antigo), valida a fonte, roda as regras do pack, envia candidatos ou desbloqueios |
| Overlay | React (Browser Source) | Pop-up do selo no tema do jogo, barra "Rumo à coroa", celebração da coroa |
| Perfil e álbum | React (no hub) | Lista de álbuns, progresso, filtros, linha do tempo, prova (print) de cada selo |
| Painel no celular | React responsivo | Fila de candidatos (aceitar ou recusar), desbloqueio manual, desfazer |
| Calibrador | Python ou tela no hub | Recorta referências e marca regiões a partir de um print, sem editar JSON à mão |

## Decisões principais

- **Tudo local.** Sem contas, sem nuvem, sem custo recorrente. Ver `BACKEND.md`.
- **Detector separado do hub.** Um travamento do OpenCV não derruba overlay nem servidor. O hub reinicia o detector se ele cair.
- **Pacotes por jogo.** O motor só conhece o formato do pack (`schema/pack.schema.json`). Adicionar jogo é adicionar uma pasta.
- **Candidato antes de desbloqueio.** Regra com confiança abaixo do mínimo, ou marcada com `confirm: true`, vira candidato no painel. Só confiança alta desbloqueia direto.
- **Prova de cada selo.** Ao desbloquear, o servidor salva o frame que disparou a regra em `data/proofs/`.
- **Temas por jogo.** Cada pack escolhe um tema visual (paleta, textura, recorte, fonte). O mesmo componente de selo desenha todos. Ver `DESIGN.md`.

## Portas e endereços padrão

| Serviço | Endereço |
| --- | --- |
| Servidor local (API + WebSocket) | `http://127.0.0.1:4777` e `ws://127.0.0.1:4777/ws` |
| Overlay (Browser Source) | `http://127.0.0.1:4777/overlay` (1920×1080, fundo transparente) |
| Painel do celular | `http://<ip-da-máquina>:4777/panel` com token de pareamento exibido no hub por QR code |
| obs-websocket | `ws://127.0.0.1:4455` com senha configurada no hub |

## Segurança local

- O servidor escuta em `127.0.0.1`, e só abre a interface de rede local para o painel quando o usuário liga essa opção.
- O painel exige um token curto gerado pelo hub, mostrado em QR code, válido até ser revogado.
- A senha do obs-websocket fica no armazenamento seguro do sistema (keychain via Tauri), não em arquivo de texto.
