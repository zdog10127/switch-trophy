# Conta com GitHub e site do perfil (Vercel)

Os troféus são publicados num **Gist da sua conta do GitHub** (um arquivo `trofeus-switch.json`) e vistos num
**site** com álbuns, coroas e gráficos, hospedado na **Vercel**. Não há banco de dados: o JSON no Gist é a fonte do perfil.

```
Hub (seu PC) ──login──▶ seu-site.vercel.app/api ──▶ GitHub
   │                       └─ só troca o código do login pelo token
   └──── envia trofeus-switch.json ──▶ Gist da sua conta ◀── lê ── seu-site.vercel.app
```

## Por que existe a pasta `apps/site/api`

O login do GitHub termina com um código que precisa ser trocado por um token usando o **segredo** do app. Um site
estático não pode guardar segredo (qualquer um leria). As duas funções em `apps/site/api` (`login` e `callback`) fazem
só essa troca, rodando na própria Vercel, e não guardam nada. Ler e gravar o Gist é feito direto pelo navegador.

O token tem permissão **gist** apenas: lê e grava os gists da conta, nada além disso.

## Passo a passo (uma vez)

### 1. Crie o projeto na Vercel

1. Suba o repositório para o GitHub (privado ou público).
2. Na Vercel: **Add New → Project** → importe o repositório.
3. Em **Root Directory**, escolha `apps/site`. O resto vem do `apps/site/vercel.json` (Vite, `pnpm build`, pasta `dist`).
4. Faça o primeiro deploy (o login ainda não vai funcionar) e anote o endereço de produção, por exemplo
   `https://trofeus-switch.vercel.app`.

### 2. Crie um OAuth App no GitHub

GitHub → Settings → Developer settings → **OAuth Apps** → New OAuth App:

- **Application name:** Constellate (um app OAuth já criado com o nome antigo continua funcionando; o nome só aparece na tela de login do GitHub)
- **Homepage URL:** `https://trofeus-switch.vercel.app`
- **Authorization callback URL:** `https://trofeus-switch.vercel.app/api/callback`

Anote o **Client ID** e gere um **Client secret**.

### 3. Configure as variáveis na Vercel

No projeto: **Settings → Environment Variables** (ambiente *Production*):

| Nome | Valor |
| --- | --- |
| `GITHUB_CLIENT_ID` | o Client ID |
| `GITHUB_CLIENT_SECRET` | o Client secret (marque como *Sensitive*) |
| `ALLOWED_RETURNS` | `https://trofeus-switch.vercel.app/,http://127.0.0.1:4777/hub/` |
| `VITE_OAUTH_WORKER_URL` | `/api` |

`ALLOWED_RETURNS` lista para onde o token pode voltar: o site e o hub no seu PC. Use o endereço de **produção**; os
endereços de *preview* da Vercel mudam a cada deploy e por isso não entram na lista (o login só funciona em produção).

Depois de salvar, faça **Redeploy** para as variáveis valerem.

### 4. Conecte o hub

No hub, abra **Conta**:

1. Em **Endereços**: Login = `https://trofeus-switch.vercel.app/api` e Site = `https://trofeus-switch.vercel.app/`.
   Clique em Salvar.
2. Clique em **Entrar com GitHub** e autorize.
3. Escolha **Público** ou **Secreto** e clique em **Enviar troféus agora**.

Com **Enviar sozinho** ligado, o hub atualiza o Gist uns 15 segundos depois de cada conquista (enquanto estiver aberto).

### Domínio próprio (opcional)

Se ligar um domínio na Vercel, troque o endereço nos três lugares: callback do OAuth App, `ALLOWED_RETURNS` e os
endereços na tela Conta do hub.

## Público ou secreto

- **Público:** o Gist aparece no seu perfil do GitHub e o site acha pelo usuário: `site/?u=SEU-USUARIO`.
- **Secreto:** só quem tiver o link: `site/?gist=ID`. O GitHub não deixa mudar a visibilidade depois; para trocar, use
  **Apagar perfil publicado** e envie de novo.

## O que vai no JSON

Jogos, selos (nome, descrição, raridade, categoria, símbolo, data de conquista e origem: manual, automático ou
confirmado), coroas, pontos e nível. **Não vão:** prints de prova, tokens, senhas, dados do OBS, artes próprias locais.

## Sem GitHub

Na tela **Conta**, **Baixar perfil.json** gera o mesmo arquivo. Na página inicial do site, **abra um arquivo** mostra o
perfil sem login.

## Alternativa: login no Cloudflare

O mesmo código também roda como Cloudflare Worker (`workers/github-oauth`), caso um dia o site saia da Vercel. Nesse
caso: callback do OAuth App em `https://SEU-WORKER.workers.dev/callback`, `npx wrangler secret put GITHUB_CLIENT_SECRET`,
`npx wrangler deploy`, e use o endereço do Worker no campo Login do hub e em `VITE_OAUTH_WORKER_URL`.

## Segurança

- O login só devolve o token para endereços em `ALLOWED_RETURNS`, e confere isso na ida e na volta.
- Um código aleatório (`state`) é conferido na volta, contra pedidos forjados.
- O token volta no fragmento (`#`) do endereço, que não é enviado a servidores, e é apagado da barra de endereço.
- O site valida todo JSON lido de um Gist (inclusive de outras pessoas) antes de mostrar.
- O site envia cabeçalhos de segurança (sem referrer, sem ser embutido em iframes), definidos no `vercel.json`.
- Para revogar o acesso a qualquer momento: GitHub → Settings → Applications → Authorized OAuth Apps.
