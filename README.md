# Constellate

_(antes chamado Troféus Switch e Selado)_

Sistema pessoal de conquistas para jogos do Nintendo Switch e Switch 2. Ele assiste a gameplay pela placa de captura dentro do OBS, cola **selos** num **álbum** por jogo e entrega uma **coroa** quando o álbum fica completo. Tudo aparece na live como overlay e num perfil local.

Este pacote é o handoff para o Claude Code construir o projeto.

## Rodando (Fases 0 a 4 prontas; casca Tauri pendente)

Precisa de Node 20+ e pnpm 9.

```bash
pnpm install
pnpm dev          # compila hub, overlay e painel e sobe o servidor em http://127.0.0.1:4777
```

- **Hub (perfil, álbuns, pareamento do celular):** `http://127.0.0.1:4777/hub/`

- **OBS:** adicione uma fonte *Navegador* com `http://127.0.0.1:4777/overlay/`, 1920×1080. O fundo é transparente. Use `?bar=0` para esconder a barra "Rumo à coroa".
- **Sons:** o pop-up toca um som próprio por raridade, no estilo dos sons de conquista de console (um sopro que sobe, um "pop" e um sino cristalino com brilho e reverberação), gerado na hora e original, sem arquivos de áudio. No hub, **Testar** no rodapé deixa ouvir cada um. No OBS, marque *Controlar áudio pelo OBS* na fonte do overlay para o som ir para a live. `?som=0` desliga e `?volume=0.5` ajusta. No hub, o controle fica no rodapé da navegação.
- **Painel neste PC:** `http://127.0.0.1:4777/panel/`
- **Painel no celular:** rode `pnpm build:apps` uma vez e depois `pnpm start:lan`. Abra a tela **Celular** no hub e escaneie o QR code (ou use o link com token mostrado no terminal). O Windows pode pedir para liberar o Node no firewall: permita só em redes privadas.
- **Detector:** rode `pnpm detector:setup` uma vez (cria o Python do detector). No hub, abra **Detector**, informe a senha do obs-websocket e o nome da fonte da placa, e clique em Iniciar. Só fontes do tipo *Dispositivo de captura de vídeo* são aceitas.
- **Arte própria dos jogos:** o repositório não traz ícones nem capas dos jogos (regra 5). Para pôr as suas, junte as imagens numa pasta (`luigis-mansion-3.png`, `mario-kart-8-deluxe.png`, e `jogo__id-do-selo.png` para um selo) e rode `pnpm art:importar <pasta>` (`--dry-run` só mostra o que faria). Elas ficam em `packs/<jogo>/arte/`, no `.gitignore`, só neste PC.
- **Regras automáticas:** no hub, abra **Calibrar**, escolha o selo, capture o momento pelo OBS (ou carregue um print), arraste sobre o que deve ser reconhecido, teste e salve. Os recortes ficam em `packs/<jogo>/refs/` (fora do git). No modo **Texto**, a regra guarda só a frase da tela (sem imagem) e pode ser compartilhada.
- **Aprender colando:** com o detector rodando, cole o selo à mão logo que a mensagem aparecer na tela; o detector cria uma regra de texto sozinho, que pede confirmação no celular até você aceitar 2 vezes.
- **Reconhece o jogo sozinho:** quando o menu do Switch ou a tela-título aparece na placa, o detector lê o nome do jogo e troca o álbum ativo. No Calibrar dá para ensinar também o desenho do menu de cada jogo.
- **Compartilhar regras:** no Calibrar, publique as regras de um jogo no seu GitHub (Gist) ou importe as de outra pessoa pelo usuário ou link. Vão só regras de texto e a "impressão digital" das de imagem, nunca prints do jogo.
- **Ícones:** os selos usam ícones do [game-icons.net](https://game-icons.net) (CC BY 3.0, ver `CREDITS.md`). No rodapé do hub dá para trocar para os desenhos **Clássico**.
- **Coroa de cada jogo:** cada álbum tem um emblema genérico (lua, espada, ocarina…). Para usar uma imagem sua, abra o álbum no hub e clique em **Usar arte própria**: o arquivo fica em `packs/<jogo>/arte/` (fora do git) e nunca é distribuído.
- **Perfil público:** a tela **Conta** do hub publica seus troféus num Gist do seu GitHub (login com GitHub) e o site em `apps/site` (publicado na Vercel, com o login em `apps/site/api`) mostra o perfil com álbuns e gráficos. Passo a passo em `docs/CONTAS.md`.
- **Dados:** ficam em `data/trofeus.db` (fora do git).
- **Verificar tudo:** `pnpm check` (packs, tipos, lint, formatação e testes) e `pnpm detector:test` (testes do Python).

## Como usar este pacote com o Claude Code

1. Crie um repositório vazio e copie esta pasta para a raiz dele.
2. Abra o Claude Code na raiz. Ele lê o `CLAUDE.md` automaticamente.
3. Peça: "Leia o CLAUDE.md e os docs e comece pela Fase 1 do `docs/ROADMAP.md`".
4. Siga fase por fase. Cada fase tem critérios de aceite que o Claude Code deve verificar antes de seguir.

## O que tem aqui

| Caminho | O que é |
| --- | --- |
| `CLAUDE.md` | Instruções permanentes para o Claude Code: stack, regras e limites |
| `docs/ARQUITETURA.md` | Visão geral, componentes, fluxo e decisões |
| `docs/BACKEND.md` | Por que precisa de backend local e quando um backend na nuvem faria sentido |
| `docs/DETECCAO.md` | Como o detector lê a placa pelo OBS e como as regras funcionam |
| `docs/DADOS.md` | Banco SQLite, API REST e eventos WebSocket |
| `docs/DESIGN.md` | Sistema de selos, raridades, temas por jogo e animações |
| `docs/ROADMAP.md` | Fases, tarefas e critérios de aceite |
| `schema/pack.schema.json` | JSON Schema do pacote de jogo |
| `packs/*/pack.json` | Os 11 álbuns prontos (24 selos cada, regras de detecção a calibrar) |
| `design/medal.js` | Componente de selo em JavaScript puro, gera o SVG de qualquer selo |
| `design/prototype.html` | Protótipo interativo dos 11 álbuns (abra no navegador) |

## Resposta curta: precisa de backend?

Sim, um **backend local**, rodando na sua máquina junto com o OBS. Ele é o centro que liga detector, overlay, perfil e painel do celular, e guarda o progresso. **Não precisa de backend na nuvem** enquanto o projeto for pessoal. Detalhes em `docs/BACKEND.md`.

## Protótipo online

O mesmo protótipo está publicado aqui: https://claude.ai/artifact/NakZGrjKvUnMDLgt2AFvZa
