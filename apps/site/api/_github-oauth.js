/**
 * Troféus Switch — GitHub login helper. Shared by the Vercel functions (apps/site/api/login.js and
 * callback.js, base "/api") and the optional Cloudflare Worker (workers/github-oauth, base "").
 * Files starting with "_" in /api are not exposed as routes by Vercel.
 *
 * The site and the hub are static and store everything in the user's own Gist, straight from the
 * browser. The one step a browser cannot do is swapping GitHub's login `code` for a token, because
 * that needs the OAuth app's client secret. This worker does only that, and keeps nothing.
 *
 *   GET <base>/login?return=<allowed url>&state=<random>  → redirects to GitHub's consent page
 *   GET <base>/callback?code=…&state=…                    → swaps the code, redirects to
 *                                                           <return>#gh_token=…&state=…
 *
 * Environment:
 *   GITHUB_CLIENT_ID      OAuth app client id (plain variable)
 *   GITHUB_CLIENT_SECRET  OAuth app client secret (a secret env var, never in a file)
 *   ALLOWED_RETURNS       comma-separated list of URLs the token may be sent back to, e.g.
 *                         "https://you.github.io/trofeus/,http://127.0.0.1:4777/hub/"
 */

const SCOPE = 'gist';

const headers = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

function text(body, status) {
  return new Response(body, { status, headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } });
}

function redirect(url) {
  return new Response(null, { status: 302, headers: { ...headers, location: url } });
}

/** A return URL is accepted only if it starts with one of the allow-listed URLs and has no fragment. */
export function isAllowedReturn(value, allowed) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)))
    return false;
  return String(allowed || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((prefix) => {
      try {
        const p = new URL(prefix);
        return u.origin === p.origin && u.pathname.startsWith(p.pathname);
      } catch {
        return false;
      }
    });
}

const b64url = {
  encode: (s) =>
    btoa(unescape(encodeURIComponent(s)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, ''),
  decode: (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))),
};

/**
 * Handles a login request. `base` is the path prefix the routes live under ("" or "/api").
 */
export async function handleOAuth(request, env, base = '') {
  const url = new URL(request.url);
  const callbackUrl = `${url.origin}${base}/callback`;
  if (request.method !== 'GET') return text('método não permitido', 405);
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET)
    return text('login não configurado no servidor', 500);

  if (url.pathname === `${base}/login`) {
    const ret = url.searchParams.get('return') || '';
    const state = url.searchParams.get('state') || '';
    if (!isAllowedReturn(ret, env.ALLOWED_RETURNS)) return text('endereço de retorno não permitido', 400);
    if (!/^[0-9a-f]{16,64}$/.test(state)) return text('state inválido', 400);
    const gh = new URL('https://github.com/login/oauth/authorize');
    gh.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
    gh.searchParams.set('scope', SCOPE);
    gh.searchParams.set('redirect_uri', callbackUrl);
    gh.searchParams.set('allow_signup', 'true');
    gh.searchParams.set('state', b64url.encode(JSON.stringify({ s: state, r: ret })));
    return redirect(gh.toString());
  }

  if (url.pathname === `${base}/callback`) {
    let packed;
    try {
      packed = JSON.parse(b64url.decode(url.searchParams.get('state') || ''));
    } catch {
      return text('state inválido', 400);
    }
    // Checked again here: the state travels through GitHub and the browser.
    if (
      !packed ||
      !isAllowedReturn(packed.r, env.ALLOWED_RETURNS) ||
      !/^[0-9a-f]{16,64}$/.test(packed.s || '')
    )
      return text('endereço de retorno não permitido', 400);
    const back = (params) => redirect(`${packed.r}#${new URLSearchParams({ ...params, state: packed.s })}`);

    const err = url.searchParams.get('error');
    if (err) return back({ gh_error: err });
    const code = url.searchParams.get('code');
    if (!code) return back({ gh_error: 'sem código' });

    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': 'trofeus-switch-oauth',
      },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: callbackUrl,
      }),
    });
    const data = res.ok ? await res.json() : {};
    if (!data.access_token) return back({ gh_error: data.error || 'troca do código falhou' });
    return back({ gh_token: data.access_token });
  }

  return text(
    'Troféus Switch — login com GitHub',
    url.pathname === `${base}/` || url.pathname === base ? 200 : 404,
  );
}
