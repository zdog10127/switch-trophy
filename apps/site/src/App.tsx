import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { profileExportSchema, type ProfileExport } from '@trofeus/shared';
import {
  fetchUser,
  findProfileGist,
  GithubError,
  loadProfileByGist,
  loadProfileByUser,
  loadSession,
  loginUrl,
  saveSession,
  Selo,
  takeTokenFromUrl,
  type GithubSession,
} from '@trofeus/ui';
import { ProfileView } from './ProfileView';

const WORKER = (import.meta.env.VITE_OAUTH_WORKER_URL as string | undefined)?.trim() || '';

type View =
  | { kind: 'loading' }
  | { kind: 'home' }
  | { kind: 'profile'; profile: ProfileExport; share: string | null; mine: boolean }
  | { kind: 'empty-mine' }
  | { kind: 'error'; message: string };

/** The site's own address (no query, no fragment). */
const siteBase = () => location.origin + location.pathname;

function shareFor(p: ProfileExport, gistId: string | null, isPublic: boolean) {
  const u = new URL(siteBase());
  if (isPublic && p.owner) u.searchParams.set('u', p.owner);
  else if (gistId) u.searchParams.set('gist', gistId);
  else return null;
  return u.toString();
}

export function App() {
  const [session, setSession] = useState<GithubSession | null>(loadSession);
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [lookup, setLookup] = useState('');

  const show = useCallback(async (s: GithubSession | null) => {
    const q = new URLSearchParams(location.search);
    const user = q.get('u');
    const gist = q.get('gist');
    try {
      if (user) {
        const p = await loadProfileByUser(user, s?.token ?? null);
        setView({ kind: 'profile', profile: p, share: shareFor(p, null, true), mine: s?.login === p.owner });
      } else if (gist) {
        const p = await loadProfileByGist(gist, s?.token ?? null);
        setView({ kind: 'profile', profile: p, share: shareFor(p, gist, false), mine: s?.login === p.owner });
      } else if (s) {
        const g = await findProfileGist(s.token);
        if (!g) return setView({ kind: 'empty-mine' });
        const p = await loadProfileByGist(g.id, s.token);
        setView({ kind: 'profile', profile: p, share: shareFor(p, g.id, g.public), mine: true });
      } else {
        setView({ kind: 'home' });
      }
    } catch (e) {
      if (e instanceof GithubError && e.status === 401 && s) {
        saveSession(null);
        setSession(null);
      }
      setView({ kind: 'error', message: (e as Error).message });
    }
  }, []);

  useEffect(() => {
    let token: string | null = null;
    try {
      token = takeTokenFromUrl();
    } catch (e) {
      setView({ kind: 'error', message: (e as Error).message });
      return;
    }
    if (token) {
      fetchUser(token)
        .then((s) => {
          saveSession(s);
          setSession(s);
          return show(s);
        })
        .catch((e: Error) => setView({ kind: 'error', message: e.message }));
    } else {
      show(session);
    }
    // run once on load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = () => {
    location.href = loginUrl(WORKER, siteBase());
  };
  const logout = () => {
    saveSession(null);
    setSession(null);
    if (!location.search) setView({ kind: 'home' });
  };
  /** Opens an exported perfil.json from disk (no GitHub needed). The file is validated like a gist. */
  const openFile = async (file: File) => {
    try {
      const parsed = profileExportSchema.safeParse(JSON.parse(await file.text()));
      if (!parsed.success) throw new Error('Esse arquivo não é um perfil do Troféus Switch.');
      setView({ kind: 'profile', profile: parsed.data, share: null, mine: false });
    } catch (e) {
      setView({
        kind: 'error',
        message: e instanceof SyntaxError ? 'O arquivo não é um JSON válido.' : (e as Error).message,
      });
    }
  };

  const goLookup = (e: FormEvent) => {
    e.preventDefault();
    const v = lookup.trim().replace(/^@/, '');
    if (v) location.search = `?u=${encodeURIComponent(v)}`;
  };

  return (
    <div className="site">
      <header className="topbar">
        <a className="brand" href={siteBase()}>
          <Selo tier="coroa" glyph="trofeu" size={32} />
          <span>Troféus Switch</span>
        </a>
        <form className="lookup" onSubmit={goLookup} role="search">
          <label htmlFor="lookup" className="sr-only">
            Ver perfil pelo usuário do GitHub
          </label>
          <input
            id="lookup"
            placeholder="Ver perfil: usuário do GitHub"
            value={lookup}
            onChange={(e) => setLookup(e.target.value)}
            autoComplete="off"
          />
        </form>
        {session ? (
          <div className="me">
            <a href={siteBase()} title="Meu perfil">
              <img src={session.avatar} alt="" width={32} height={32} />
              <span>@{session.login}</span>
            </a>
            <button type="button" className="btn ghost" onClick={logout}>
              Sair
            </button>
          </div>
        ) : (
          WORKER && (
            <button type="button" className="btn primary" onClick={login}>
              Entrar com GitHub
            </button>
          )
        )}
      </header>

      <main id="conteudo">
        {view.kind === 'loading' && <p className="center muted">Carregando…</p>}

        {view.kind === 'home' && (
          <section className="landing">
            <div className="landing-art" aria-hidden="true">
              <Selo tier="comum" glyph="ocarina" theme="noite" size={96} />
              <Selo tier="lendaria" glyph="estrela" theme="retro" size={128} />
              <Selo tier="coroa" glyph="trofeu" theme="postal" emblem="lua" size={110} />
            </div>
            <h1>Seus troféus do Switch, num perfil só seu</h1>
            <p className="lead">
              O hub do Troféus Switch cola selos enquanto você joga na live. Aqui você vê tudo o que
              conquistou, com álbuns, coroas e gráficos. Os dados ficam num Gist da sua conta do GitHub.
            </p>
            <div className="row center-row">
              {WORKER ? (
                <button type="button" className="btn primary big" onClick={login}>
                  Entrar com GitHub
                </button>
              ) : (
                <p className="muted">Login não configurado neste site (defina VITE_OAUTH_WORKER_URL).</p>
              )}
            </div>
            <p className="muted small">
              Para aparecer aqui, conecte a conta na tela <strong>Conta</strong> do hub e envie seus troféus.
            </p>
            <label className="file-open">
              <span>Ou abra um arquivo perfil.json exportado pelo hub</span>
              <input
                type="file"
                accept="application/json,.json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) openFile(f);
                  e.target.value = '';
                }}
              />
            </label>
          </section>
        )}

        {view.kind === 'empty-mine' && (
          <section className="landing">
            <h1>Ainda não há perfil publicado</h1>
            <p className="lead">
              Abra o hub do Troféus Switch, vá em <strong>Conta</strong>, entre com o GitHub e clique em{' '}
              <strong>Enviar troféus agora</strong>.
            </p>
          </section>
        )}

        {view.kind === 'error' && (
          <section className="landing">
            <h1>Não deu para abrir o perfil</h1>
            <p className="lead">{view.message}</p>
            <p>
              <a href={siteBase()}>Voltar ao início</a>
            </p>
          </section>
        )}

        {view.kind === 'profile' && <ProfileView profile={view.profile} shareUrl={view.share} />}
      </main>

      <footer className="footer">
        Projeto de fã sem afiliação com a Nintendo. Ícones de{' '}
        <a href="https://game-icons.net" target="_blank" rel="noreferrer">
          game-icons.net
        </a>{' '}
        (CC BY 3.0).
      </footer>
    </div>
  );
}
