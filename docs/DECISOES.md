# Decisões

Registro curto de decisões tomadas durante a construção. Uma linha por decisão: data, o que foi decidido e por quê.

| Data | Decisão | Motivo |
| --- | --- | --- |
| 2026-11-10 | Vocabulário próprio: selo, álbum, raridade e coroa | Fugir do sistema de metais de outra plataforma e dar identidade ao projeto |
| 2026-11-10 | Backend local, sem nuvem na v1 | Uso pessoal, zero custo, dados só na máquina |
| 2026-11-10 | Arte 100% original, sem assets dos jogos no repositório | Evitar uso de material protegido; refs do calibrador ficam locais |
| 2026-11-10 | Packs começam com regras manuais | Funcionam desde a Fase 1; regras automáticas chegam com o calibrador |
| 2026-11-10 | `<Selo />` usa o mesmo código de `design/medal.js` (porta ESM gerada por `scripts/port-medal.sh`) e injeta o SVG | Garante resultado idêntico ao protótipo; um teste compara a saída com o `medal.js` original em todas as raridades, estados, temas e símbolos |
| 2026-11-10 | Coluna extra `selo.active` no SQLite | Selo removido de uma versão nova do pack mantém histórico, mas sai da contagem e da coroa |
| 2026-11-10 | Coroa: dispara na transição de incompleto para completo; desfazer um selo limpa `crown_at` e completar de novo dispara outra vez | Segue `DADOS.md`; nunca dispara duas vezes para a mesma conclusão |
| 2026-11-10 | Painel do celular: servidor só escuta em 127.0.0.1; `pnpm start:lan` abre na rede local e exige token (`?token=` no link, guardado no navegador) | QR code no hub fica para a Fase 2 |
| 2026-11-10 | Painel pede confirmação em dois toques ("Colar" → "Confirmar") | Evita colar selo sem querer no celular durante a live |
| 2026-11-10 | Pacotes TS usados direto da fonte (`tsx` no servidor, Vite nos apps), sem etapa de build | Menos configuração na v1; dá para empacotar quando o hub Tauri chegar |
| 2026-11-10 | Paridade visual testada com Vitest (comparação de SVG) em vez de Playwright na Fase 1 | O SVG é gerado pelo mesmo código; Playwright entra junto com o hub |
| 2026-11-10 | Hub da Fase 2 feito como app React em `apps/desktop`, servido em `/hub/` pelo servidor local; a casca Tauri fica pendente | Rust não está instalado nesta máquina. A casca só vai abrir essa tela e iniciar o servidor como sidecar |
| 2026-11-10 | Pop-up, coroa e fila de celebrações movidos para `packages/ui` (`<Celebration scale>`) | Overlay e hub mostram a mesma animação; o hub usa escala 0,72 |
| 2026-11-10 | `GET /api/pairing` e `POST /api/pairing/rotate` só respondem para o próprio PC (403 de fora, mesmo com token) | O token não pode ser lido nem trocado pelo celular; trocar o token derruba os celulares pareados |
| 2026-11-10 | Hub: rotas por `#/perfil`, `#/celular`, `#/album/<id>`; ao abrir sem rota vai para o jogo ao vivo | Recarregar ou reabrir mantém a tela; os dados já persistem no SQLite |
| 2026-11-10 | Selo oculto bloqueado aparece como "Selo oculto" no hub, com botão "Revelar" no detalhe | Mantém a surpresa sem impedir de colar à mão |
| 2026-11-10 | Detector (Fase 3) em `detector/` (Python 3.12, venv via `pnpm detector:setup`); o servidor Node faz o papel de supervisor (inicia, reinicia com backoff, guarda logs) enquanto o hub Tauri não existe | Mesma função que o hub teria; troca de lugar quando a casca Tauri chegar |
| 2026-11-10 | Senha do obs-websocket fica no cofre do sistema (`keyring`, Credential Manager no Windows), gravada pelo próprio detector; o banco só guarda se existe senha | Regra do ARQUITETURA.md: senha fora de arquivo de texto |
| 2026-11-10 | Logs da biblioteca `obsws_python` são descartados | Ela grava a senha e um traceback a cada tentativa de conexão |
| 2026-11-10 | Template: score abaixo de 0,6 é ruído; entre 0,6 e `confidence` vira candidato; counter é "forte" com OCR ≥ 0,8 | `DETECCAO.md` não definia o piso; 0,6 é o mesmo limite do juiz por IA |
| 2026-11-10 | Regras `ocr` e `sequence` são ignoradas com aviso no registro | Chegam na Fase 5 |
| 2026-11-11 | Sons sintetizados com Web Audio na hora (sino, "carimbo", brilhos, fanfarra), um por raridade e um para a coroa | Arte sonora 100% original, sem arquivos; a coroa cai no acorde da fanfarra |
| 2026-11-11 | Animação por raridade: comum e rara ganham partículas e brilho; lendária ganha raios, borda brilhante e partículas douradas | A raridade se sente antes de ler o texto; `prefers-reduced-motion` desliga tudo |
| 2026-11-11 | Ícones da interface desenhados no projeto, no estilo dos símbolos dos selos (24 px, traço 2) | Sem biblioteca de ícones de terceiros |
| 2026-11-11 | Calibrador: o servidor chama comandos do detector (`capture`, `test-rule`, `save-rule`) e só aceita nomes de quadro gerados por ele | A lógica de visão fica toda no Python; nenhum caminho vindo do navegador chega ao disco |
| 2026-11-11 | O detector recarrega o pack quando o `pack.json` muda | Regra salva no calibrador vale na hora, sem reiniciar |
| 2026-11-11 | Coroa de cada jogo vira um emblema genérico ligado ao jogo (`crown.emblem`): lua, estrela, espada, escudo, lira, ocarina, concha, bandeira, banana, planeta, palmeira | Dá identidade a cada álbum sem usar símbolos ou itens característicos dos jogos (regra 5) |
| 2026-11-11 | Arte própria da coroa por jogo, enviada pelo hub e guardada em `packs/<jogo>/arte/` (no `.gitignore`); só PNG, JPEG ou WebP, validados pelos bytes iniciais | O usuário pode usar a imagem que quiser na própria máquina sem que ela entre no repositório; SVG fica de fora porque pode executar script na origem do hub |
| 2026-11-11 | Arte própria também por selo (`packs/<jogo>/arte/<id>.*`), com rotas `/api/games/:id/art/:name`; o nome só pode ser `coroa` ou um selo do pack | Mesmo modelo local da coroa; nenhum caminho vem do navegador |
| 2026-11-11 | Acabamento premium nos selos e emblemas (metal, chanfro, gravado, folha, cintilações), guiado pelo estilo "skeuomórfico/tátil" da skill ui-ux-pro-max | Mais cara de colecionável sem perder a leitura em tamanho pequeno |
| 2026-11-11 | Ajustes de UI/UX: link "Pular para o conteúdo", foco no conteúdo ao trocar de tela, números tabulares, leve afundar ao clicar, escalonamento de 40 ms | Checklist da skill (acessibilidade, toque, movimento) |
| 2026-11-11 | Servidor aceita `--port` e `--data` | Permite subir uma cópia de teste sem tocar no servidor e nos dados em uso |
| 2026-11-11 | Ícones do game-icons.net (CC BY 3.0) como estilo padrão dos selos e coroas, com créditos em `CREDITS.md`; opção "Clássico" mantém os desenhos originais | Ícones prontos com cara de jogo sem usar arte da Nintendo; ícones com nome de itens dos jogos ficaram de fora |
| 2026-11-11 | Preferência `artStyle` no servidor (`/api/preferences`, só o PC altera), aplicada ao vivo no hub, overlay e painel | A live e o hub sempre mostram o mesmo estilo |
| 2026-11-11 | Pixel art (gerador + renderizador) fica no código, sem botão | Trabalho pausado a pedido; reaproveitável depois |
| 2026-11-11 | Sons refeitos em camadas (sopro, pop, sino FM em estéreo, brilho com delay, reverberação gerada, compressor e limitador), inspirados no *estilo* das conquistas de console, sem copiar os sons da PSN ou do Xbox | Sons com acabamento de plataforma, ainda 100% originais; medidos offline: picos −1,5 a −2,9 dB (sem distorção), volume cresce com a raridade e o impacto bate no carimbo (coroa em 1,72 s) |
| 2026-11-11 | Contas por login com GitHub; o perfil é um JSON (`trofeus-switch.json`) num Gist do usuário; site estático em `apps/site` lê o Gist | Pedido do usuário: contas e site sem backend próprio. A única peça na nuvem é o Worker de login (Cloudflare, grátis), porque a troca do código exige o segredo do OAuth App |
| 2026-11-11 | Regra 7 do CLAUDE.md atualizada para permitir esse login | Mudança decidida pelo usuário; continua sem banco, sem senhas próprias e sem guardar dados de terceiros |
| 2026-11-11 | Token com escopo `gist`, devolvido no fragmento da URL, `state` aleatório conferido, retorno só para endereços permitidos (checado duas vezes no Worker) | Menor permissão possível e proteção contra roubo do token por redirecionamento |
| 2026-11-11 | Todo JSON lido de Gist passa pelo schema zod (`profileExportSchema`) | Perfis de outras pessoas são dados não confiáveis |
| 2026-11-11 | Gráficos do site em SVG próprio, uma série cada (cor `#2a78d6`/`#3987e5` validada pela skill dataviz), com tooltip e tabela | Leveza e acessibilidade; sem biblioteca de gráficos |
| 2026-11-11 | Site e login na Vercel: o login virou funções em `apps/site/api` (mesmo código do Worker, que fica como alternativa); `vercel.json` instala só o site e suas dependências | O usuário vai usar a Vercel; uma plataforma só e sem Cloudflare. A instalação filtrada evita compilar o SQLite do servidor no build |
| 2026-11-18 | Regra `ocr` aceita `texts` (frases esperadas, comparação tolerante) além de `pattern`; schema JSON, zod e Python atualizados juntos | Regras de texto não carregam arte do jogo, então podem ser compartilhadas no pack sem servidor |
| 2026-11-18 | "Aprender colando": selo marcado à mão com o detector ligado vira uma regra de texto aprendida (`learned`), que começa pedindo confirmação, é promovida após 2 aceites e desligada após 3 recusas | Cria regras automáticas sem o usuário calibrar nada, sem risco de desbloqueio falso no começo |
| 2026-11-18 | O aprendizado roda num OCR separado, em outra thread, e só olha quadros em memória (nada vai para disco nem para fora do PC) | Não atrasa a detecção e mantém a regra 2 (detecção local) |
| 2026-11-18 | Casamento de recorte em cascata: cor → bordas → escalas vizinhas → ORB; janelas lisas descartadas; ORB sozinho nunca passa da confiança | Regras sobrevivem a outra placa (brilho, gama, cor, zoom, compressão) sem aumentar falsos positivos; ORB é o mais sujeito a coincidências, então só gera candidato |
| 2026-11-18 | Regra `template` ganhou `fingerprint` (pHash + dHash + cores 3×3) e `ref` passou a ser opcional (precisa de um dos dois) | Permite compartilhar regras de imagem sem distribuir arte do jogo (regra 5); o recorte local continua sendo o preferido |
| 2026-11-18 | Compartilhamento por arquivo `trofeus-regras-<jogo>.json` num Gist público ou repositório, importado pelo hub; sem servidor | Mantém a regra 7; o servidor local só monta e mescla o arquivo, a rede fica no navegador |
| 2026-11-18 | Regras importadas só entram em selos manuais, pedem confirmação e reutilizam a promoção das aprendidas (`learned.from`) | A placa e o idioma de quem importa podem ser diferentes; nada feito no PC é sobrescrito |
| 2026-11-18 | Regras de texto compartilhadas não aceitam `pattern` | Expressão regular de terceiros pode travar o Python (ReDoS) |
