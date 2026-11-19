import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DETECTOR_LABEL,
  TONE_COLOR,
  type CandidateView,
  type DetectorStatus,
  type GameSummary,
  type Preferences,
  type SessionView,
} from '@trofeus/shared';
import {
  api,
  Celebration,
  Icon,
  playCue,
  primeAudioOnGesture,
  Selo,
  setArtStyle,
  setSoundOptions,
  useArtStyle,
  soundOptions,
  subscribe,
  useCelebrationQueue,
  type IconName,
  fetchUser,
  loadSession,
  saveSession,
  takeTokenFromUrl,
  type GithubSession,
} from '@trofeus/ui';
import { Album } from './Album';
import { Profile } from './Profile';
import { Pairing } from './Pairing';
import { Detector } from './Detector';
import { Calibrar } from './Calibrar';
import { Conta, loadAccountConfig, syncNow } from './Conta';

export type Route =
  | { page: 'perfil' }
  | { page: 'celular' }
  | { page: 'detector' }
  | { page: 'calibrar' }
  | { page: 'conta' }
  | { page: 'album'; id: string };

function parseRoute(): Route | null {
  const [, page, id] = location.hash.split('/');
  if (page === 'perfil') return { page: 'perfil' };
  if (page === 'celular') return { page: 'celular' };
  if (page === 'detector') return { page: 'detector' };
  if (page === 'calibrar') return { page: 'calibrar' };
  if (page === 'conta') return { page: 'conta' };
  if (page === 'album' && id) return { page: 'album', id: decodeURIComponent(id) };
  return null;
}

export function routeHref(r: Route): string {
  return r.page === 'album' ? `#/album/${encodeURIComponent(r.id)}` : `#/${r.page}`;
}

/** Bumped whenever selo data may have changed, so open pages reload. */
export type DataVersion = { n: number; candidates: number; last?: { gameId: string; seloId: string } };

export function App() {
  const [games, setGames] = useState<GameSummary[]>([]);
  const [session, setSession] = useState<string | null>(null);
  const [route, setRoute] = useState<Route | null>(parseRoute);
  const [online, setOnline] = useState(false);
  const [version, setVersion] = useState<DataVersion>({ n: 0, candidates: 0 });
  const [detector, setDetector] = useState<DetectorStatus | null>(null);
  const [pending, setPending] = useState(0);
  const { current, push } = useCelebrationQueue();
  const mainRef = useRef<HTMLElement>(null);
  const [github, setGithub] = useState<GithubSession | null>(loadSession);
  const [lastSync, setLastSync] = useState<{ at: string; error?: string } | null>(null);
  const [notes, setNotes] = useState<{ id: number; ok: boolean; text: string }[]>([]);
  const noteId = useRef(0);
  const note = useCallback((ok: boolean, text: string) => {
    const id = ++noteId.current;
    setNotes((n) => [...n.slice(-2), { id, ok, text }]);
    setTimeout(() => setNotes((n) => n.filter((x) => x.id !== id)), 9000);
  }, []);
  const githubRef = useRef(github);
  githubRef.current = github;
  const syncTimer = useRef<ReturnType<typeof setTimeout>>();

  // Back from the GitHub login: the worker left the token in the fragment.
  useEffect(() => {
    const cameForAccount = location.search.includes('conta');
    let token: string | null = null;
    try {
      token = takeTokenFromUrl();
    } catch (e) {
      setLastSync({ at: new Date().toISOString(), error: (e as Error).message });
    }
    if (cameForAccount) {
      history.replaceState(null, '', location.pathname + '#/conta');
      setRoute({ page: 'conta' });
    }
    if (token) {
      fetchUser(token)
        .then((s) => {
          saveSession(s);
          setGithub(s);
        })
        .catch((e: Error) => setLastSync({ at: new Date().toISOString(), error: e.message }));
    }
  }, []);

  /** Sends the profile to the gist a little after the last change, so a burst of unlocks is one upload. */
  const scheduleSync = useCallback(() => {
    const cfg = loadAccountConfig();
    if (!githubRef.current || !cfg.autoSync) return;
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => {
      const s = githubRef.current;
      if (!s) return;
      syncNow(s, loadAccountConfig()).then(
        () => setLastSync({ at: new Date().toISOString() }),
        (e: Error) => setLastSync({ at: new Date().toISOString(), error: e.message }),
      );
    }, 15_000);
  }, []);
  const firstRoute = useRef(true);

  const routeKey = route ? routeHref(route) : '';
  // Screen readers and keyboard users land on the new page after navigating (WCAG focus on route change).
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [routeKey]);

  const loadPending = useCallback(
    () =>
      api<CandidateView[]>('/candidates?status=pending').then(
        (c) => setPending(c.length),
        () => undefined,
      ),
    [],
  );

  const load = useCallback(async () => {
    const [list, s, d] = await Promise.all([
      api<GameSummary[]>('/games'),
      api<SessionView>('/session'),
      api<DetectorStatus>('/detector/status'),
    ]);
    setGames(list);
    setSession(s.gameId);
    setDetector(d);
    loadPending();
    // First open: land on the game being played, or the profile.
    setRoute((r) => r ?? (s.gameId ? { page: 'album', id: s.gameId } : { page: 'perfil' }));
  }, [loadPending]);

  useEffect(() => primeAudioOnGesture(), []);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (route && location.hash !== routeHref(route)) history.replaceState(null, '', routeHref(route));
  }, [route]);

  useEffect(() => {
    load().catch(() => undefined);
    api<Preferences>('/preferences').then(
      (p) => setArtStyle(p.artStyle),
      () => undefined,
    );
    return subscribe(
      (e) => {
        if (e.type === 'game.changed') setSession(e.data.gameId);
        if (e.type === 'selo.unlocked' || e.type === 'selo.reverted') {
          const last =
            e.type === 'selo.unlocked' ? { gameId: e.data.gameId, seloId: e.data.selo.id } : undefined;
          setVersion((v) => ({ ...v, n: v.n + 1, last }));
          api<GameSummary[]>('/games').then(setGames, () => undefined);
        }
        if (e.type === 'selo.unlocked' || e.type === 'selo.reverted') scheduleSync();
        if (e.type === 'selo.reverted') playCue('desfazer');
        if (e.type === 'candidate.created') playCue('candidato');
        if (e.type === 'rule.learned') {
          const d = e.data;
          if (d.change === 'learned') {
            playCue('candidato');
            note(
              true,
              `Aprendi “${d.seloName}” pelo texto “${d.text ?? ''}”. Nas próximas vezes peço confirmação no painel.`,
            );
          } else if (d.change === 'failed')
            note(false, `Não consegui aprender “${d.seloName}”: ${d.reason ?? 'sem detalhes'}.`);
          else if (d.change === 'promoted')
            note(true, `“${d.seloName}” agora é automático: confirmado ${'2'} vezes.`);
          else note(false, `Desliguei a regra aprendida de “${d.seloName}”: foi recusada 3 vezes.`);
          setVersion((v) => ({ ...v, n: v.n + 1 }));
          api<GameSummary[]>('/games').then(setGames, () => undefined);
        }
        if (e.type === 'detector.status') setDetector(e.data);
        if (e.type === 'preferences.changed') setArtStyle(e.data.artStyle);
        if (e.type === 'candidate.created' || e.type === 'candidate.resolved') {
          setVersion((v) => ({ ...v, candidates: v.candidates + 1 }));
          loadPending();
        }
        push(e);
      },
      (on) => {
        setOnline(on);
        if (on) load().catch(() => undefined);
      },
    );
  }, [load, push, loadPending, scheduleSync, note]);

  const go = (r: Route) => {
    location.hash = routeHref(r);
  };

  const playLive = async (gameId: string) => {
    await api('/session', { method: 'POST', body: { gameId } });
    setSession(gameId);
  };

  return (
    <div className="shell">
      <a
        className="skip-link"
        href="#conteudo"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
      >
        Pular para o conteúdo
      </a>
      <nav className="nav" aria-label="Navegação">
        <div className="brand">
          <Selo tier="coroa" glyph="trofeu" size={36} />
          <strong>Troféus Switch</strong>
        </div>

        <NavButton current={route?.page === 'perfil'} onClick={() => go({ page: 'perfil' })}>
          <span className="icon">
            <Icon name="perfil" />
          </span>
          <span className="t">
            <span className="title">Perfil</span>
            <span className="sub">Pontos, nível e coroas</span>
          </span>
        </NavButton>
        <NavButton current={route?.page === 'celular'} onClick={() => go({ page: 'celular' })}>
          <span className="icon">
            <Icon name="celular" />
          </span>
          <span className="t">
            <span className="title">Celular</span>
            <span className="sub">Parear o painel</span>
          </span>
        </NavButton>
        <NavButton current={route?.page === 'detector'} onClick={() => go({ page: 'detector' })}>
          <span className="icon">
            <Icon name="detector" />
          </span>
          <span className="t">
            <span className="title">Detector</span>
            <span className="sub" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                className="nav-dot"
                style={{ background: detector ? TONE_COLOR[DETECTOR_LABEL[detector.state].tone] : '#9AA4B2' }}
              />
              {detector ? DETECTOR_LABEL[detector.state].label : '…'}
            </span>
          </span>
          {pending > 0 && (
            <span className="badge" aria-label={`${pending} candidatos esperando`}>
              {pending}
            </span>
          )}
        </NavButton>
        <NavItem
          icon="upload"
          title="Conta"
          sub={github ? `@${github.login}` : 'Publicar no GitHub'}
          current={route?.page === 'conta'}
          onClick={() => go({ page: 'conta' })}
        />
        <NavItem
          icon="calibrar"
          title="Calibrar"
          sub="Criar regras automáticas"
          current={route?.page === 'calibrar'}
          onClick={() => go({ page: 'calibrar' })}
        />

        <p className="nav-label">Álbuns</p>
        {games.map((g) => (
          <NavButton
            key={g.id}
            current={route?.page === 'album' && route.id === g.id}
            onClick={() => go({ page: 'album', id: g.id })}
          >
            <Selo
              tier="coroa"
              glyph="trofeu"
              theme={g.theme}
              emblem={g.crown.emblem}
              art={g.crownArt}
              state={g.crownAt ? 'obtido' : 'bloqueado'}
              size={40}
            />
            <span className="t">
              <span className="title">{g.title}</span>
              <span className="sub">
                {g.platform} · {g.got}/{g.total}
                {session === g.id && (
                  <>
                    {' '}
                    <span className="live">AO VIVO</span>
                  </>
                )}
              </span>
            </span>
          </NavButton>
        ))}

        <div className="conn">
          <ArtStyleControl />
          <SoundControl />
          <div aria-live="polite">
            <span className="dot" style={{ background: online ? '#33D18A' : '#FF5468' }} />
            {online ? 'Servidor local conectado' : 'Servidor local desconectado'}
          </div>
        </div>
      </nav>

      <main className="main" id="conteudo" tabIndex={-1} ref={mainRef}>
        {route?.page === 'perfil' && (
          <Profile version={version} games={games} onOpen={(id) => go({ page: 'album', id })} />
        )}
        {route?.page === 'celular' && <Pairing />}
        {route?.page === 'detector' && <Detector status={detector} version={version} />}
        {route?.page === 'calibrar' && <Calibrar games={games} session={session} github={github} />}
        {route?.page === 'conta' && (
          <Conta session={github} onSession={setGithub} lastSync={lastSync} onSynced={setLastSync} />
        )}
        {route?.page === 'album' && (
          <Album
            key={route.id}
            id={route.id}
            version={version}
            live={session === route.id}
            onPlayLive={() => playLive(route.id)}
            onArtChanged={() => api<GameSummary[]>('/games').then(setGames, () => undefined)}
          />
        )}
        <Celebration item={current} scale={0.72} />
        <div className="notes" aria-live="polite">
          {notes.map((n) => (
            <p key={n.id} className={`note ${n.ok ? 'ok' : 'bad'}`}>
              {n.text}
            </p>
          ))}
        </div>
      </main>
    </div>
  );
}

function NavButton({
  current,
  onClick,
  children,
}: {
  current: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button type="button" className="nav-item" aria-current={current ? 'page' : undefined} onClick={onClick}>
      {children}
    </button>
  );
}

function NavItem({
  icon,
  title,
  sub,
  current,
  onClick,
}: {
  icon: IconName;
  title: string;
  sub: string;
  current: boolean;
  onClick: () => void;
}) {
  return (
    <NavButton current={current} onClick={onClick}>
      <span className="icon">
        <Icon name={icon} />
      </span>
      <span className="t">
        <span className="title">{title}</span>
        <span className="sub">{sub}</span>
      </span>
    </NavButton>
  );
}

/** Sound on/off and volume for the celebrations shown in the hub (the overlay has its own ?som= / ?volume=). */
function SoundControl() {
  const [opts, setOpts] = useState(soundOptions);
  const update = (next: Partial<ReturnType<typeof soundOptions>>) => setOpts(setSoundOptions(next));
  return (
    <div className="sound">
      <button
        type="button"
        className="icon-btn"
        aria-pressed={opts.enabled}
        aria-label={opts.enabled ? 'Desligar sons' : 'Ligar sons'}
        title={opts.enabled ? 'Desligar sons' : 'Ligar sons'}
        onClick={() => update({ enabled: !opts.enabled })}
      >
        <Icon name={opts.enabled ? 'som' : 'mudo'} />
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={opts.volume}
        disabled={!opts.enabled}
        aria-label="Volume dos sons"
        onChange={(e) => update({ volume: Number(e.target.value) })}
      />
      <details className="sound-test">
        <summary aria-disabled={!opts.enabled}>Testar</summary>
        <div className="sound-test-menu" role="group" aria-label="Ouvir os sons">
          {(
            [
              ['comum', 'Comum'],
              ['rara', 'Rara'],
              ['lendaria', 'Lendária'],
              ['coroa', 'Coroa'],
              ['candidato', 'Candidato'],
              ['desfazer', 'Desfazer'],
            ] as const
          ).map(([cue, label]) => (
            <button key={cue} type="button" disabled={!opts.enabled} onClick={() => playCue(cue)}>
              <Icon name="play" size={12} />
              {label}
            </button>
          ))}
        </div>
      </details>
    </div>
  );
}

/** Icons (game-icons.net, CC BY 3.0) or the original hand-drawn symbols. Applies to hub, overlay and panel. */
function ArtStyleControl() {
  const style = useArtStyle();
  const choose = (artStyle: 'icones' | 'vetor') => {
    setArtStyle(artStyle);
    api('/preferences', { method: 'PUT', body: { artStyle } }).catch(() => undefined);
  };
  return (
    <div className="art-style" role="group" aria-label="Estilo dos selos">
      {(
        [
          ['icones', 'Ícones'],
          ['vetor', 'Clássico'],
        ] as const
      ).map(([value, label]) => (
        <button key={value} type="button" aria-pressed={style === value} onClick={() => choose(value)}>
          {label}
        </button>
      ))}
    </div>
  );
}
