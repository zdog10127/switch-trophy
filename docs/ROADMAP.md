# Roadmap

Cada fase entrega algo usável sozinho. Só avance quando todos os critérios de aceite passarem.

## Fase 0 — Base do monorepo

- pnpm workspaces com `apps/*`, `packages/*`, `detector/`.
- `packages/shared`: tipos e schema zod do pack, espelhando `schema/pack.schema.json`.
- Script `pnpm validate:packs` que valida os 11 packs.
- Lint, formatação e CI local (`pnpm check`).

**Aceite:** `pnpm install && pnpm validate:packs && pnpm check` passa sem erros.

## Fase 1 — Modo manual na live

- `packages/server`: Fastify na porta 4777, SQLite com o schema de `DADOS.md`, sincronização dos packs, rotas `games`, `session`, `unlocks`, `profile` e WebSocket.
- `packages/ui`: porta `design/medal.js` para um componente React `<Selo />` com os mesmos parâmetros.
- `apps/overlay`: pop-up do selo e barra "Rumo à coroa" no tema do jogo, celebração da coroa, fundo transparente em 1920×1080.
- `apps/mobile-panel`: lista de selos do jogo ativo com busca, botão desbloquear e desfazer.

**Aceite:**
- Adicionar `http://127.0.0.1:4777/overlay` como Browser Source no OBS e desbloquear um selo pelo celular faz o pop-up aparecer em até 1 s.
- Desfazer em até 10 minutos funciona e atualiza overlay e contagem.
- Completar os 24 selos dispara a coroa uma vez só.
- Teste visual do `<Selo />` bate com `design/prototype.html` nas três raridades, na coroa e nos três estados.

## Fase 2 — Hub e perfil

- `apps/desktop` (Tauri): escolher jogo ativo, iniciar e parar servidor, QR code de pareamento do painel.
- Perfil: pontos, nível, contagem por raridade, coroas, últimos selos.
- Álbum: igual ao protótipo, com categorias, filtros (Todos, Faltando, Obtidos), prova de cada selo e tema do jogo.

**Aceite:** a navegação do protótipo funciona no hub com dados reais do SQLite, e fechar e abrir o app mantém tudo.

> **Estado (2026-11-10):** hub, perfil, álbum e QR prontos em `/hub/` e verificados no navegador (inclusive reiniciando o servidor). Falta a casca Tauri (iniciar e parar o servidor, janela própria), que depende do Rust.

## Fase 3 — Detector v1

- Conexão com obs-websocket (host, porta, senha no keychain).
- Garantia de fonte conforme `DETECCAO.md`, com status visível no hub e no painel.
- Regras `template` e `counter`, `stableFrames`, `cooldownSec`, fila de candidatos.
- Hub inicia, monitora e reinicia o detector.

**Aceite:**
- Trocar a fonte por um arquivo de vídeo pausa a detecção e mostra "fonte inválida".
- Com uma regra `template` calibrada, o selo é detectado em até 3 s em 9 de 10 tentativas, sem falsos positivos em 30 min de gameplay sem o evento.
- Candidatos aparecem no painel com o frame e podem ser aceitos ou recusados.

> **Estado (2026-11-11):** detector, garantia de fonte, regras `template` e `counter`, fila de candidatos e supervisor prontos e testados com OBS simulado. Falta o teste com OBS e placa reais (critérios de 9/10 e 30 min sem falso positivo dependem de uma regra calibrada em gameplay de verdade).

## Fase 4 — Calibrador e primeiras regras reais

- Ferramenta de captura, recorte e região com teste ao vivo da confiança.
- Regras automáticas para os selos mais visuais de 3 jogos (sugestão: Super Mario Odyssey, Ocarina of Time e Breath of the Wild).

**Aceite:** criar uma regra nova do zero leva menos de 2 minutos, sem editar JSON à mão.

> **Estado (2026-11-11):** calibrador pronto no hub (captura pelo OBS ou print, recorte arrastando ou digitando, teste no quadro e ao vivo, salvar sem editar JSON; o detector recarrega a regra sozinho). Falta criar as regras reais dos 3 jogos sugeridos, o que exige gameplay.

## Fase 5 — Regras restantes e polimento

- Regras `ocr` (feito: frases tolerantes, modo Texto no Calibrar e aprendizado ao colar) e `sequence` (feito: textos em ordem sobre a leitura da tela inteira, com grupos). Recorte robusto (bordas, escalas, ORB) e compartilhamento de regras por impressão digital via GitHub: feitos. Identificação automática do jogo pelo menu (campo `identify`): feita.
- Regras para os 11 packs onde fizer sentido. O resto fica `manual`.
- Atalho de teclado ou Stream Deck chamando a API.
- Sons por raridade (originais ou livres de direitos).
- Automação sem configurar (feita): palavras-chave na tela inteira, pack automático para jogo novo e clipe do Replay Buffer do OBS em cada selo. Ver `DETECCAO.md`.

**Aceite:** cada pack tem pelo menos 8 selos automáticos e os demais claramente marcados como manuais.

## Fase 6 — Opcionais

- Juiz por IA para candidatos de baixa confiança (desligado por padrão).
- Exportar o perfil como página estática para compartilhar.
- Backend na nuvem só se os gatilhos de `BACKEND.md` aparecerem.
