# CLAUDE.md — Constellate (antes Troféus Switch)

Leia isto antes de qualquer tarefa. Os detalhes estão em `docs/`.

## O produto em uma frase

Constellate: app local que lê a gameplay do Switch direto da placa de captura (aberta pelo hub), acende estrelas próprias em tempo real (os "selos" no código), mostra o pop-up na live pelo overlay do OBS e guarda tudo no céu de cada jogo (o álbum), com a constelação (a coroa) para quem completa o céu.

## Stack

- **Monorepo** com pnpm workspaces.
- **Hub desktop:** Tauri 2 + React 18 + TypeScript + Vite. Se empacotar o Python ficar difícil no Tauri, trocar para Electron é aceitável: registre a decisão em `docs/DECISOES.md`.
- **Servidor local:** Node 20 + Fastify + `@fastify/websocket` + `better-sqlite3`, embutido no hub (sidecar).
- **Captura:** o hub abre a placa com `getUserMedia` e manda os quadros (JPEG) ao servidor local; o OBS só recebe o overlay (e, se quiser, salva o Replay Buffer). Ler pelo OBS (`obsws-python`) continua como modo antigo.
- **Detector:** Python 3.11 + OpenCV + `rapidocr-onnxruntime` (ou Tesseract), processo separado iniciado pelo hub, lendo os quadros do servidor local.
- **Overlay, perfil e painel do celular:** React + Vite, servidos pelo servidor local.
- **Validação:** `zod` no TypeScript (espelhando `schema/pack.schema.json`) e `jsonschema` no Python.
- **Testes:** Vitest no TS, pytest no Python, Playwright para overlay e perfil.

## Estrutura alvo

```
apps/desktop        Tauri + React: hub, perfil, álbum do jogo, configurações
apps/overlay        Browser Source do OBS: pop-up do selo, barra, coroa
apps/mobile-panel   painel responsivo: candidatos, desbloqueio manual, desfazer
apps/site           site do perfil público na Vercel (lê o Gist do usuário); api/ = login com GitHub
packages/server     Fastify + ws + SQLite
packages/shared     tipos, schema zod do pack, eventos, constantes de raridade
packages/ui         componente de selo (portar design/medal.js para React), temas
detector/           Python: quadros do hub (ou do OBS no modo antigo), regras, cliente HTTP
workers/github-oauth  alternativa em Cloudflare Worker para o login (mesmo código de apps/site/api)
packs/              um diretório por jogo (já existem 11)
```

## Regras que não mudam

1. **Só placa de captura.** O detector só aceita quadros de um dispositivo de captura de verdade: a placa aberta pelo hub (câmeras virtuais, como a do OBS, são recusadas pelo nome) ou, no modo antigo pelo OBS, fontes `dshow_input`, `av_capture_input` ou `v4l2_input`. Qualquer outra coisa pausa a detecção. Ver `docs/DETECCAO.md`.
2. **Detecção local.** Nada de mandar frames para serviços externos por padrão. Um "juiz" por IA é opcional, desligado por padrão e só para candidatos de baixa confiança.
3. **Manual sempre existe.** Todo selo pode ser marcado ou desfeito pelo painel do celular.
4. **Motor genérico.** O motor não conhece nenhum jogo. Tudo que é específico vive em `packs/<id>/`.
5. **Arte original, sem assets dos jogos.** O repositório não inclui logos, sprites, ícones, capas ou qualquer arte da Nintendo ou dos jogos. Os selos usam os símbolos de `design/medal.js`. As imagens de referência para template matching (`packs/<id>/refs/`) são geradas pelo próprio usuário com o calibrador, ficam no `.gitignore` e nunca são distribuídas.
6. **Vocabulário próprio.** Na interface: **estrela** (cada conquista), **céu** (o álbum de um jogo), raridade (comum, rara, lendária) e **constelação** (a coroa, ao completar o céu). No código os nomes antigos continuam (`selo`, `album`, `crown`). Não usar "troféu de platina/ouro/prata/bronze".
7. **Sem servidor próprio na nuvem.** A única conta é o login com GitHub para publicar o perfil num Gist do usuário (ver `docs/CONTAS.md`). A única peça na nuvem é o login (funções da Vercel em `apps/site/api`, ou o Worker opcional em `workers/github-oauth`, mesmo código), que só troca o código pelo token e não guarda nada. Nada de banco de dados, senhas próprias ou dados de outras pessoas guardados pelo projeto.

## Como trabalhar

- Siga `docs/ROADMAP.md` fase por fase. Não pule critérios de aceite.
- Antes de cada fase, escreva um plano curto. Depois dela, rode os testes e atualize `docs/DECISOES.md` com o que mudou.
- Mudou o formato do pack? Atualize `schema/pack.schema.json`, o schema zod e os 16 packs juntos.
- Idioma da interface: português do Brasil. Código, nomes de variáveis e commits em inglês.
- Acessibilidade: botões reais, foco visível, contraste 4.5:1, `prefers-reduced-motion` desliga as animações.
