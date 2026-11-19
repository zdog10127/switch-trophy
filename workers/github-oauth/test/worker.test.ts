import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JS worker module
import worker, { isAllowedReturn } from '../src/index.js';
// @ts-expect-error plain JS module
import { GET as vercelLogin } from '../../../apps/site/api/login.js';
// @ts-expect-error plain JS module
import { GET as vercelCallback } from '../../../apps/site/api/callback.js';

const env = {
  GITHUB_CLIENT_ID: 'cid',
  GITHUB_CLIENT_SECRET: 'shh',
  ALLOWED_RETURNS: 'https://gabi.github.io/trofeus-switch/,http://127.0.0.1:4777/hub/',
};
const STATE = '0123456789abcdef0123456789abcdef';

const call = (path: string) => worker.fetch(new Request(`https://oauth.example.workers.dev${path}`), env);

afterEach(() => vi.unstubAllGlobals());

describe('return allow-list', () => {
  it('accepts only listed URLs, https or local http, without fragments or credentials', () => {
    expect(isAllowedReturn('https://gabi.github.io/trofeus-switch/', env.ALLOWED_RETURNS)).toBe(true);
    expect(isAllowedReturn('https://gabi.github.io/trofeus-switch/?u=x', env.ALLOWED_RETURNS)).toBe(true);
    expect(isAllowedReturn('http://127.0.0.1:4777/hub/?conta', env.ALLOWED_RETURNS)).toBe(true);
    expect(isAllowedReturn('https://evil.example/trofeus-switch/', env.ALLOWED_RETURNS)).toBe(false);
    expect(isAllowedReturn('https://gabi.github.io/outro/', env.ALLOWED_RETURNS)).toBe(false);
    expect(isAllowedReturn('https://gabi.github.io/trofeus-switch/#x', env.ALLOWED_RETURNS)).toBe(false);
    expect(isAllowedReturn('https://a:b@gabi.github.io/trofeus-switch/', env.ALLOWED_RETURNS)).toBe(false);
    expect(isAllowedReturn('javascript:alert(1)', env.ALLOWED_RETURNS)).toBe(false);
  });
});

describe('login flow', () => {
  it('/login redirects to GitHub with the gist scope and a packed state', async () => {
    const r = await call(
      `/login?return=${encodeURIComponent('https://gabi.github.io/trofeus-switch/')}&state=${STATE}`,
    );
    expect(r.status).toBe(302);
    const loc = new URL(r.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(loc.searchParams.get('scope')).toBe('gist');
    expect(loc.searchParams.get('client_id')).toBe('cid');
    expect(loc.searchParams.get('redirect_uri')).toBe('https://oauth.example.workers.dev/callback');
  });

  it('/login refuses unknown return URLs and bad states', async () => {
    expect(
      (await call(`/login?return=${encodeURIComponent('https://evil.example/')}&state=${STATE}`)).status,
    ).toBe(400);
    expect(
      (await call(`/login?return=${encodeURIComponent('https://gabi.github.io/trofeus-switch/')}&state=x`))
        .status,
    ).toBe(400);
  });

  it('/callback swaps the code with the secret and returns the token in the fragment', async () => {
    const login = await call(
      `/login?return=${encodeURIComponent('http://127.0.0.1:4777/hub/?conta')}&state=${STATE}`,
    );
    const packed = new URL(login.headers.get('location')!).searchParams.get('state')!;
    const seen: { body?: string } = {};
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      seen.body = String(init.body);
      return new Response(JSON.stringify({ access_token: 'gho_abc' }), { status: 200 });
    });
    const r = await call(`/callback?code=xyz&state=${encodeURIComponent(packed)}`);
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(
      `http://127.0.0.1:4777/hub/?conta#gh_token=gho_abc&state=${STATE}`,
    );
    expect(JSON.parse(seen.body!)).toMatchObject({ client_id: 'cid', client_secret: 'shh', code: 'xyz' });
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('/callback refuses a state forged to send the token elsewhere', async () => {
    const forged = btoa(JSON.stringify({ s: STATE, r: 'https://evil.example/' }));
    expect((await call(`/callback?code=xyz&state=${forged}`)).status).toBe(400);
  });

  it('/callback reports GitHub errors back to the app', async () => {
    const login = await call(
      `/login?return=${encodeURIComponent('https://gabi.github.io/trofeus-switch/')}&state=${STATE}`,
    );
    const packed = new URL(login.headers.get('location')!).searchParams.get('state')!;
    const r = await call(`/callback?error=access_denied&state=${encodeURIComponent(packed)}`);
    expect(r.headers.get('location')).toContain('#gh_error=access_denied');
  });
});

describe('Vercel functions (/api)', () => {
  it('use the same code with the /api base and read process.env', async () => {
    const old = { ...process.env };
    Object.assign(process.env, env, {
      ALLOWED_RETURNS: 'https://trofeus.vercel.app/,http://127.0.0.1:4777/hub/',
    });
    try {
      const r = await vercelLogin(
        new Request(
          `https://trofeus.vercel.app/api/login?return=${encodeURIComponent('https://trofeus.vercel.app/')}&state=${STATE}`,
        ),
      );
      expect(r.status).toBe(302);
      const loc = new URL(r.headers.get('location')!);
      expect(loc.searchParams.get('redirect_uri')).toBe('https://trofeus.vercel.app/api/callback');
      const packed = loc.searchParams.get('state')!;
      vi.stubGlobal(
        'fetch',
        async () => new Response(JSON.stringify({ access_token: 'gho_v' }), { status: 200 }),
      );
      const cb = await vercelCallback(
        new Request(`https://trofeus.vercel.app/api/callback?code=c&state=${encodeURIComponent(packed)}`),
      );
      expect(cb.headers.get('location')).toBe(`https://trofeus.vercel.app/#gh_token=gho_v&state=${STATE}`);
    } finally {
      process.env = old;
    }
  });

  it('refuse to run without the secret configured', async () => {
    const r = await worker.fetch(new Request('https://x.dev/login'), { ALLOWED_RETURNS: '' });
    expect(r.status).toBe(500);
  });
});
