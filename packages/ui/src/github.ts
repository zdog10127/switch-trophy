/**
 * GitHub login + profile storage in a Gist, straight from the browser (api.github.com allows CORS).
 * The only server piece is the OAuth worker (workers/github-oauth), which swaps the login code for a
 * token because that step needs the app's client secret.
 *
 * Token scope is "gist": it can read and write the user's gists, nothing else.
 */
import {
  PROFILE_FILE,
  RULES_FILE_PREFIX,
  profileExportSchema,
  rulesFileName,
  sharedRulesSchema,
  type ProfileExport,
  type SharedRules,
} from '@trofeus/shared';

const API = 'https://api.github.com';
const SESSION_KEY = 'trofeus.github';
const STATE_KEY = 'trofeus.github.state';
const GIST_DESCRIPTION = 'Troféus Switch — perfil de conquistas';

export interface GithubSession {
  token: string;
  login: string;
  name: string | null;
  avatar: string;
}

export class GithubError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------- session ----------

export function loadSession(): GithubSession | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as GithubSession | null;
    return s && typeof s.token === 'string' && typeof s.login === 'string' ? s : null;
  } catch {
    return null;
  }
}

export function saveSession(s: GithubSession | null): void {
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable: session lasts for this page only */
  }
}

/** Where to send the user to log in. `returnTo` must be allow-listed in the login helper (ALLOWED_RETURNS). */
export function loginUrl(workerUrl: string, returnTo: string): string {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  try {
    sessionStorage.setItem(STATE_KEY, state);
  } catch {
    /* ignore */
  }
  // workerUrl may be absolute ("https://x.workers.dev", "https://site.vercel.app/api") or relative ("/api").
  const u = new URL(workerUrl, typeof location !== 'undefined' ? location.href : undefined);
  u.pathname = `${u.pathname.replace(/\/+$/, '')}/login`;
  u.search = '';
  u.hash = '';
  u.searchParams.set('return', returnTo);
  u.searchParams.set('state', state);
  return u.toString();
}

/**
 * Reads `#gh_token=…&state=…` (or `#gh_error=…`) left by the worker, checks the state against the one
 * we generated, and removes it from the address bar. Returns the token, null if absent.
 * Pass a `returnTo` without a fragment to loginUrl(): the worker replaces it with these parameters.
 */
export function takeTokenFromUrl(): string | null {
  if (typeof location === 'undefined' || !location.hash.includes('gh_')) return null;
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const token = params.get('gh_token');
  const error = params.get('gh_error');
  const state = params.get('state');
  // The worker owns the whole fragment on the way back: clear it so the token leaves the address bar.
  history.replaceState(null, '', location.pathname + location.search);
  let expected: string | null = null;
  try {
    expected = sessionStorage.getItem(STATE_KEY);
    sessionStorage.removeItem(STATE_KEY);
  } catch {
    /* ignore */
  }
  if (error) throw new GithubError(401, `O GitHub recusou o login: ${error}`);
  if (!token) return null;
  if (!expected || state !== expected)
    throw new GithubError(400, 'Login inválido (código de segurança não confere). Tente de novo.');
  return token;
}

// ---------- API ----------

async function gh<T>(
  path: string,
  token: string | null,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };
  if (token) headers.authorization = `Bearer ${token}`;
  if (init?.body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: init?.method ?? 'GET',
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new GithubError(0, 'Sem conexão com o GitHub.');
  }
  if (!res.ok) {
    const msg =
      res.status === 401
        ? 'Sessão do GitHub expirou. Entre de novo.'
        : res.status === 403 || res.status === 429
          ? 'Limite de uso da API do GitHub atingido. Tente daqui a pouco.'
          : res.status === 404
            ? 'Não encontrado no GitHub.'
            : `GitHub respondeu ${res.status}.`;
    throw new GithubError(res.status, msg);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

interface GistFile {
  filename: string;
  content?: string;
  truncated?: boolean;
  raw_url?: string;
}
interface Gist {
  id: string;
  html_url: string;
  public: boolean;
  updated_at: string;
  owner?: { login: string };
  files: Record<string, GistFile>;
}

export async function fetchUser(token: string): Promise<GithubSession> {
  const u = await gh<{ login: string; name: string | null; avatar_url: string }>('/user', token);
  return { token, login: u.login, name: u.name, avatar: u.avatar_url };
}

/** The user's profile gist (the one holding trofeus-switch.json), if any. */
export async function findProfileGist(token: string): Promise<Gist | null> {
  for (let page = 1; page <= 5; page++) {
    const list = await gh<Gist[]>(`/gists?per_page=100&page=${page}`, token);
    const hit = list.find((g) => PROFILE_FILE in g.files);
    if (hit) return hit;
    if (list.length < 100) break;
  }
  return null;
}

/**
 * Creates or updates the profile gist. Visibility is chosen only when the gist is first created
 * (GitHub does not allow changing it later): public gists appear on the user's GitHub profile and can be
 * found by username; secret ones only by link.
 */
export async function saveProfile(
  session: GithubSession,
  profile: ProfileExport,
  opts: { public: boolean },
): Promise<{ id: string; url: string; public: boolean; created: boolean }> {
  const body = profileExportSchema.parse({ ...profile, owner: session.login });
  const files = { [PROFILE_FILE]: { content: JSON.stringify(body, null, 2) } };
  const existing = await findProfileGist(session.token);
  if (existing) {
    const g = await gh<Gist>(`/gists/${existing.id}`, session.token, { method: 'PATCH', body: { files } });
    return { id: g.id, url: g.html_url, public: g.public, created: false };
  }
  const g = await gh<Gist>('/gists', session.token, {
    method: 'POST',
    body: { description: GIST_DESCRIPTION, public: opts.public, files },
  });
  return { id: g.id, url: g.html_url, public: g.public, created: true };
}

/** Removes the profile gist (the "delete my data" button). */
export async function deleteProfile(session: GithubSession): Promise<boolean> {
  const g = await findProfileGist(session.token);
  if (!g) return false;
  await gh<void>(`/gists/${g.id}`, session.token, { method: 'DELETE' });
  return true;
}

async function readProfile(g: Gist): Promise<ProfileExport> {
  const file = g.files[PROFILE_FILE];
  if (!file) throw new GithubError(404, 'Esse gist não tem um perfil do Troféus Switch.');
  let text = file.content;
  if (!text || file.truncated) {
    if (!file.raw_url || !/^https:\/\/gist\.githubusercontent\.com\//.test(file.raw_url))
      throw new GithubError(422, 'Perfil grande demais para ler.');
    text = await (await fetch(file.raw_url)).text();
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new GithubError(422, 'O arquivo do perfil não é um JSON válido.');
  }
  const parsed = profileExportSchema.safeParse(json);
  if (!parsed.success) throw new GithubError(422, 'O arquivo do perfil está num formato desconhecido.');
  return { ...parsed.data, owner: g.owner?.login ?? parsed.data.owner };
}

/** Loads a profile by gist id (works for secret gists too, with the link). */
export async function loadProfileByGist(id: string, token: string | null = null): Promise<ProfileExport> {
  if (!/^[0-9a-f]{20,40}$/i.test(id)) throw new GithubError(400, 'Link de perfil inválido.');
  return readProfile(await gh<Gist>(`/gists/${id}`, token));
}

/** Loads a user's public profile by GitHub username. */
export async function loadProfileByUser(login: string, token: string | null = null): Promise<ProfileExport> {
  if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(login)) throw new GithubError(400, 'Nome de usuário inválido.');
  for (let page = 1; page <= 3; page++) {
    const list = await gh<Gist[]>(
      `/users/${encodeURIComponent(login)}/gists?per_page=100&page=${page}`,
      token,
    );
    const hit = list.find((g) => PROFILE_FILE in g.files);
    if (hit) return readProfile(await gh<Gist>(`/gists/${hit.id}`, token));
    if (list.length < 100) break;
  }
  throw new GithubError(404, `${login} ainda não publicou um perfil (ou o perfil é secreto).`);
}

// ---------- shared detection rules ----------

const RULES_DESCRIPTION = 'Troféus Switch — regras de detecção (sem imagens dos jogos)';
const isRulesGist = (g: Gist) => Object.keys(g.files).some((f) => f.startsWith(RULES_FILE_PREFIX));

/**
 * Publishes the rules of one game as `trofeus-regras-<jogo>.json`. They go to the gist that already
 * holds rules, else a new public gist (so others can find them by username).
 */
export async function publishRules(
  session: GithubSession,
  rules: SharedRules,
): Promise<{ url: string; id: string; public: boolean }> {
  const body = sharedRulesSchema.parse({ ...rules, owner: session.login });
  const files = { [rulesFileName(body.gameId)]: { content: JSON.stringify(body, null, 2) } };
  let existing: Gist | null = null;
  for (let page = 1; page <= 5 && !existing; page++) {
    const list = await gh<Gist[]>(`/gists?per_page=100&page=${page}`, session.token);
    existing = list.find(isRulesGist) ?? null;
    if (list.length < 100) break;
  }
  const g = existing
    ? await gh<Gist>(`/gists/${existing.id}`, session.token, { method: 'PATCH', body: { files } })
    : await gh<Gist>('/gists', session.token, {
        method: 'POST',
        body: { description: RULES_DESCRIPTION, public: true, files },
      });
  return { url: g.html_url, id: g.id, public: g.public };
}

function parseRules(text: string, gameId: string, owner?: string): SharedRules {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new GithubError(422, 'O arquivo de regras não é um JSON válido.');
  }
  const parsed = sharedRulesSchema.safeParse(json);
  if (!parsed.success) throw new GithubError(422, 'O arquivo não é um arquivo de regras do Troféus Switch.');
  if (parsed.data.gameId !== gameId)
    throw new GithubError(422, `Essas regras são de outro jogo (${parsed.data.gameId}).`);
  return { ...parsed.data, owner: owner ?? parsed.data.owner };
}

async function readRulesFile(
  file: GistFile | undefined,
  gameId: string,
  owner?: string,
): Promise<SharedRules> {
  if (!file) throw new GithubError(404, 'Não há regras desse jogo aí.');
  let text = file.content;
  if (!text || file.truncated) {
    if (!file.raw_url || !/^https:\/\/gist\.githubusercontent\.com\//.test(file.raw_url))
      throw new GithubError(422, 'Arquivo de regras grande demais.');
    text = await (await fetch(file.raw_url)).text();
  }
  return parseRules(text, gameId, owner);
}

/**
 * Finds someone's rules for a game. Accepts a GitHub username, a gist link or id, or a link to the raw
 * file in a GitHub repository (raw.githubusercontent.com). Everything read is validated by the schema.
 */
export async function fetchRules(
  input: string,
  gameId: string,
  token: string | null = null,
): Promise<SharedRules> {
  const v = input.trim();
  const raw = /^https:\/\/(raw|gist)\.githubusercontent\.com\/[\w./%-]+$/.exec(v);
  if (raw) {
    let res: Response;
    try {
      res = await fetch(v);
    } catch {
      throw new GithubError(0, 'Sem conexão com o GitHub.');
    }
    if (!res.ok) throw new GithubError(res.status, 'Arquivo não encontrado no GitHub.');
    return parseRules(await res.text(), gameId);
  }
  const gist = /^(?:https:\/\/gist\.github\.com\/(?:[\w-]+\/)?)?([0-9a-f]{20,40})\/?$/i.exec(v);
  if (gist) {
    const g = await gh<Gist>(`/gists/${gist[1]}`, token);
    return readRulesFile(g.files[rulesFileName(gameId)], gameId, g.owner?.login);
  }
  const login = v
    .replace(/^@/, '')
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/\/$/, '');
  if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(login))
    throw new GithubError(400, 'Use um nome de usuário do GitHub, um link de gist ou um link raw.');
  const name = rulesFileName(gameId);
  for (let page = 1; page <= 3; page++) {
    const list = await gh<Gist[]>(
      `/users/${encodeURIComponent(login)}/gists?per_page=100&page=${page}`,
      token,
    );
    const hit = list.find((g) => name in g.files);
    if (hit) {
      const g = await gh<Gist>(`/gists/${hit.id}`, token);
      return readRulesFile(g.files[name], gameId, g.owner?.login ?? login);
    }
    if (list.length < 100) break;
  }
  throw new GithubError(404, `${login} ainda não publicou regras desse jogo.`);
}
