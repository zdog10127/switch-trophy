# Precisa de backend?

**Sim, um backend local. Não, um backend na nuvem, enquanto o projeto for pessoal.**

## Por que o backend local é necessário

Sem um processo central, cada peça teria que falar com todas as outras e guardar estado por conta própria. O servidor local resolve quatro coisas que nenhuma outra peça resolve sozinha:

1. **Ponto de encontro.** Detector, overlay, perfil e painel do celular são processos e telas diferentes. O servidor recebe eventos do detector e do painel e repassa para quem está ouvindo, via WebSocket.
2. **Estado persistente.** Progresso, histórico, provas e configurações precisam sobreviver a quedas do OBS, da live e do PC. O SQLite fica com o servidor.
3. **Regras de negócio num lugar só.** Calcular pontos e nível, decidir quando a coroa é liberada, aplicar o "desfazer em até 10 minutos", evitar desbloqueio duplicado (cooldown) e validar candidatos.
4. **Servir as telas.** O OBS precisa de uma URL para o Browser Source, e o celular precisa de uma URL na rede local. O servidor entrega o overlay e o painel.

Ele roda embutido no hub (sidecar), sobe junto com o app e não exige instalação separada.

## Por que não precisa de nuvem agora

- Uso pessoal, uma máquina, uma pessoa.
- Nada de login, sincronização ou ranking entre pessoas.
- Zero custo e zero manutenção de servidor.
- Nenhum dado sai da sua máquina.

## Quando um backend na nuvem passaria a fazer sentido

| Gatilho | O que seria preciso |
| --- | --- |
| Perfil público para outras pessoas verem | API com contas, banco gerenciado (PostgreSQL), página pública por usuário |
| Usar em mais de um PC | Sincronização do SQLite local com a conta na nuvem |
| Ranking entre usuários e raridade real (% de quem pegou) | Agregação de desbloqueios de todos os usuários |
| Comunidade criando e compartilhando packs | Upload, moderação, versionamento e canal de remoção de conteúdo |
| Juiz por IA centralizado | Proxy com limite de uso, para não expor chave de API no cliente |

Se chegar nisso, a sugestão é: ASP.NET Core ou Node, PostgreSQL, armazenamento de objetos para provas, autenticação por provedor (Discord ou Google). O app local continua funcionando offline e sincroniza quando houver conexão. Antes de abrir para o público, rever os cuidados legais de `DESIGN.md` (seção "Arte e marcas").

## Atualização (2026-11-11): perfil público sem backend próprio

O gatilho "perfil público para outras pessoas verem" foi atendido **sem** backend na nuvem: o hub publica o perfil num
Gist do próprio usuário (login com GitHub) e um site estático lê esse Gist. A única peça na nuvem é um Cloudflare Worker
que troca o código de login pelo token (precisa do segredo do OAuth App) e não guarda nada. Detalhes em `docs/CONTAS.md`.
