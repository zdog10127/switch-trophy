import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_FILE, PROFILE_SCHEMA_ID, type ProfileExport } from '@trofeus/shared';
import {
  GithubError,
  loadProfileByGist,
  loadProfileByUser,
  loginUrl,
  saveProfile,
  takeTokenFromUrl,
} from '../src/github';

// Minimal browser globals for the session helpers.
class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

const profile: ProfileExport = {
  schema: PROFILE_SCHEMA_ID,
  version: 1,
  exportedAt: '2026-11-11T12:00:00.000Z',
  points: 30,
  level: 0,
  games: [
    {
      id: 'smo',
      title: 'Super Mario Odyssey',
      platform: 'Switch',
      theme: 'postal',
      crown: { name: 'Volta ao Mundo', emblem: 'lua' },
      crownAt: null,
      selos: [
        {
          id: 'partida',
          name: 'Partida',
          description: 'Embarque',
          rarity: 'rara',
          category: 'historia',
          glyph: 'mala',
          hidden: false,
          unlockedAt: '2026-11-10T20:00:00.000Z',
          source: 'manual',
        },
      ],
    },
  ],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let calls: { url: string; init?: RequestInit }[];
beforeEach(() => {
  calls = [];
  vi.stubGlobal('localStorage', new MemStorage());
  vi.stubGlobal('sessionStorage', new MemStorage());
});
afterEach(() => vi.unstubAllGlobals());

function mockFetch(handler: (url: string, init?: RequestInit) => Response) {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  });
}

describe('login', () => {
  it('builds the worker URL with a random state and accepts only the matching state back', () => {
    const url = new URL(loginUrl('https://oauth.example.workers.dev', 'https://site.example/'));
    expect(url.pathname).toBe('/login');
    const state = url.searchParams.get('state')!;
    expect(state).toMatch(/^[0-9a-f]{32}$/);

    const replace = vi.fn();
    vi.stubGlobal('history', { replaceState: replace });
    vi.stubGlobal('location', {
      hash: `#gh_token=abc123&state=${state}`,
      pathname: '/hub/',
      search: '?conta',
    });
    expect(takeTokenFromUrl()).toBe('abc123');
    expect(replace).toHaveBeenCalledWith(null, '', '/hub/?conta');

    loginUrl('https://oauth.example.workers.dev', 'https://site.example/');
    vi.stubGlobal('location', { hash: '#gh_token=abc123&state=forged', pathname: '/', search: '' });
    expect(() => takeTokenFromUrl()).toThrow(GithubError);
  });

  it('keeps the base path of the login helper (Vercel /api, relative or absolute)', () => {
    expect(new URL(loginUrl('https://site.vercel.app/api', 'https://site.vercel.app/')).pathname).toBe(
      '/api/login',
    );
    expect(new URL(loginUrl('https://site.vercel.app/api/', 'https://site.vercel.app/')).pathname).toBe(
      '/api/login',
    );
    vi.stubGlobal('location', {
      href: 'https://site.vercel.app/?u=x',
      hash: '',
      pathname: '/',
      search: '?u=x',
    });
    const rel = new URL(loginUrl('/api', 'https://site.vercel.app/'));
    expect(rel.origin + rel.pathname).toBe('https://site.vercel.app/api/login');
  });
});

describe('gist storage', () => {
  const session = { token: 't0k', login: 'gabi', name: null, avatar: '' };

  it('creates the gist the first time with the chosen visibility', async () => {
    mockFetch((url, init) => {
      if (url.includes('/gists?per_page')) return json([]);
      if (url.endsWith('/gists') && init?.method === 'POST')
        return json({ id: 'abc', html_url: 'https://gist.github.com/abc', public: false, files: {} }, 201);
      return json({}, 500);
    });
    const r = await saveProfile(session, profile, { public: false });
    expect(r).toMatchObject({ id: 'abc', created: true, public: false });
    const post = calls.find((c) => c.init?.method === 'POST')!;
    const body = JSON.parse(String(post.init!.body));
    expect(body.public).toBe(false);
    expect(JSON.parse(body.files[PROFILE_FILE].content).owner).toBe('gabi');
    expect((post.init!.headers as Record<string, string>).authorization).toBe('Bearer t0k');
  });

  it('updates the existing gist instead of creating another', async () => {
    mockFetch((url, init) => {
      if (url.includes('/gists?per_page'))
        return json([{ id: 'old', html_url: 'x', public: true, files: { [PROFILE_FILE]: {} } }]);
      if (url.endsWith('/gists/old') && init?.method === 'PATCH')
        return json({ id: 'old', html_url: 'https://gist.github.com/old', public: true, files: {} });
      return json({}, 500);
    });
    const r = await saveProfile(session, profile, { public: false });
    expect(r).toMatchObject({ id: 'old', created: false, public: true });
    expect(calls.some((c) => c.init?.method === 'POST')).toBe(false);
  });

  it('reads a public profile by username and validates it', async () => {
    mockFetch((url) => {
      if (url.includes('/users/gabi/gists'))
        return json([{ id: 'abcdef0123456789abcd', files: { [PROFILE_FILE]: {} } }]);
      if (url.endsWith('/gists/abcdef0123456789abcd'))
        return json({
          id: 'abcdef0123456789abcd',
          owner: { login: 'gabi' },
          files: { [PROFILE_FILE]: { content: JSON.stringify(profile) } },
        });
      return json({}, 404);
    });
    const p = await loadProfileByUser('gabi');
    expect(p.owner).toBe('gabi');
    expect(p.games[0]!.crown.emblem).toBe('lua');
  });

  it('rejects tampered or foreign data and bad identifiers', async () => {
    const evil = { ...profile, games: [{ ...profile.games[0], theme: '<script>' }] };
    mockFetch(() =>
      json({ id: 'abcdef0123456789abcd', files: { [PROFILE_FILE]: { content: JSON.stringify(evil) } } }),
    );
    await expect(loadProfileByGist('abcdef0123456789abcd')).rejects.toThrow('formato desconhecido');
    await expect(loadProfileByGist('../../user')).rejects.toThrow('inválido');
    await expect(loadProfileByUser('a/b')).rejects.toThrow('inválido');
  });
});
