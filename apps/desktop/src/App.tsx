import { useCallback, useEffect, useRef, useState } from 'react';
import {
  APP_NAME,
  APP_TAGLINE,
  DETECTOR_LABEL,
  TONE_COLOR,
  type CandidateView,
  type DetectorConfig,
  type DetectorStatus,
  type GameSummary,
  type Preferences,
  type SessionView,
} from '@trofeus/shared';
import {
  api,
  Celebration,
  Icon,
  Logo,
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
import { Albuns } from './Albuns';
import { Profile } from './Profile';
import { Pairing } from './Pairing';
import { Detector } from './Detector';
import { Conta, loadAccountConfig, syncNow } from './Conta';
import { NewAlbum, type AutoPackResult } from './NewAlbum';
import { applyCaptureConfig, usePump } from './capture';

export type Route =
  | { page: 'albuns' }
  | { page: 'perfil' }
  | { page: 'celular' }
  | { page: 'detector' }
  | { page: 'conta' }
  | { page: 'album'; id: string };

function parseRoute(): Route | null {
  const [, page, id] = location.hash.split('/');
  if (page === 'albuns') return { page: 'albuns' };
  if (page === 'perfil') return { page: 'perfil' };
  if (page === 'celular') return { page: 'celular' };
  if (page === 'detector') return { page: 'detector' };
  if (page === 'conta') return { page: 'conta' };
  if (page === 'album' && id) return { page: 'album', id: decodeURIComponent(id) };
  return null;
}

export function routeHref(r: Route): string {
  return r.page === 'album' ? `#/album/${encodeURIComponent(r.id)}` : `#/${r.page}`;
}

/** Bumped whenever selo data may have changed, so open pages reload. */
export type DataVersion = { n: number; candidates: number; last?: { gameId: string; seloId: string } };

const norm = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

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
  const [suggestion, setSuggestion] = useState<string | null>(null);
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
    setRoute((r) => r ?? (s.gameId ? { page: 'album', id: s.gameId } : { page: 'albuns' }));
  }, [loadPending]);

  useEffect(() => primeAudioOnGesture(), []);

  // The hub reads the capture card and feeds the detector (docs/DETECCAO.md, "Captura no hub").
  useEffect(() => {
    api<DetectorConfig>('/detector/config').then(applyCaptureConfig, () => undefined);
  }, []);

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
        if (e.type === 'game.detected') {
          playCue('candidato');
          note(
            true,
            `Reconheci ${e.data.title} pelo ${e.data.how === 'texto' ? 'nome na tela' : 'menu do jogo'}: os selos continuam nesse álbum.`,
          );
        }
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
              d.text === 'imagem da tela'
                ? `Aprendi “${d.seloName}” pela imagem da tela. Se a mesma tela aparecer de novo, o selo sai sozinho.`
                : `Aprendi “${d.seloName}” pelo texto “${d.text ?? ''}”. Nas próximas vezes peço confirmação no painel.`,
            );
          } else if (d.change === 'failed')
            note(false, `Não consegui aprender “${d.seloName}”: ${d.reason ?? 'sem detalhes'}.`);
          else if (d.change === 'promoted')
            note(true, `“${d.seloName}” agora é automático: confirmado ${'2'} vezes.`);
          else note(false, `Desliguei a regra aprendida de “${d.seloName}”: foi recusada 3 vezes.`);
          setVersion((v) => ({ ...v, n: v.n + 1 }));
          api<GameSummary[]>('/games').then(setGames, () => undefined);
        }
        if (e.type === 'pack.created') {
          playCue('candidato');
          note(
            true,
            `Álbum de ${e.data.title} criado (${e.data.source === 'genérico' ? 'selos genéricos' : e.data.source})${e.data.activated ? ' e ativo na live' : ''}.`,
          );
          api<GameSummary[]>('/games').then(setGames, () => undefined);
          setSuggestion((s) => (s && norm(s) === norm(e.data.title) ? null : s));
        }
        if (e.type === 'pack.suggested') setSuggestion(e.data.title);
        if (e.type === 'global.unlocked') {
          playCue('lendaria');
          note(true, `Selo da coleção: ${e.data.name}. ${e.data.description}.`);
          setVersion((v) => ({ ...v, n: v.n + 1 }));
        }
        if (e.type === 'selo.clip' || e.type === 'counter.updated') setVersion((v) => ({ ...v, n: v.n + 1 }));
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

  const live = games.find((g) => g.id === session) ?? null;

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
      <header className="topbar">
        <div className="topbar-in">
          <button
            type="button"
            className="brand"
            onClick={() => go({ page: 'albuns' })}
            aria-label={`${APP_NAME}, início`}
          >
            <Logo size={36} />
            <span className="word">
              <strong>{APP_NAME}</strong>
              <small>{APP_TAGLINE}</small>
            </span>
          </button>

          <nav aria-label="Navegação" className="tabs">
            <Tab
              icon="grade"
              title="Álbuns"
              current={route?.page === 'albuns' || route?.page === 'album'}
              onClick={() => go({ page: 'albuns' })}
            />
            <Tab
              icon="perfil"
              title="Perfil"
              current={route?.page === 'perfil'}
              onClick={() => go({ page: 'perfil' })}
            />
            <Tab
              icon="detector"
              title="Detector"
              current={route?.page === 'detector'}
              onClick={() => go({ page: 'detector' })}
              badge={pending}
            >
              <span
                className="nav-dot"
                aria-hidden="true"
                style={{ background: detector ? TONE_COLOR[DETECTOR_LABEL[detector.state].tone] : undefined }}
              />
            </Tab>
            <Tab
              icon="celular"
              title="Celular"
              current={route?.page === 'celular'}
              onClick={() => go({ page: 'celular' })}
            />
            <Tab
              icon="upload"
              title={github ? `@${github.login}` : 'Conta'}
              current={route?.page === 'conta'}
              onClick={() => go({ page: 'conta' })}
            />
          </nav>

          <div className="top-actions">
            <StatusPills
              game={live}
              onOpenGame={(id) => go({ page: 'album', id })}
              onOpenDetector={() => go({ page: 'detector' })}
            />
            <details className="settings">
              <summary aria-label="Preferências">
                <Icon name="som" size={18} />
                <span className="sr-only">Preferências</span>
              </summary>
              <div className="settings-panel">
                <div>
                  <h3>Estilo dos selos</h3>
                  <ArtStyleControl />
                </div>
                <div>
                  <h3>Sons das comemorações</h3>
                  <SoundControl />
                </div>
              </div>
            </details>
            <span
              className="conn-dot"
              aria-live="polite"
              title={online ? 'Servidor local conectado' : 'Servidor local desconectado'}
            >
              <span className="dot" style={{ background: online ? 'var(--c-ok)' : 'var(--c-bad)' }} />
              <span className="sr-only">{online ? 'Conectado' : 'Desconectado'}</span>
            </span>
          </div>
        </div>
      </header>

      <main className="main" id="conteudo" tabIndex={-1} ref={mainRef}>
        {route?.page === 'albuns' && (
          <Albuns
            games={games}
            session={session}
            onOpen={(id) => go({ page: 'album', id })}
            newAlbum={
              <NewAlbum
                suggestion={suggestion}
                onDismiss={() => setSuggestion(null)}
                onCreated={(r: AutoPackResult) => {
                  api<GameSummary[]>('/games').then(setGames, () => undefined);
                  if (r.warning) note(false, r.warning);
                  if (!r.created) note(true, `${r.title} já tinha álbum: abri ele.`);
                  go({ page: 'album', id: r.gameId });
                }}
                onError={(text) => note(false, text)}
              />
            }
          />
        )}
        {route?.page === 'perfil' && (
          <Profile version={version} games={games} onOpen={(id) => go({ page: 'album', id })} />
        )}
        {route?.page === 'celular' && <Pairing />}
        {route?.page === 'detector' && <Detector status={detector} version={version} />}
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

function Tab({
  icon,
  title,
  current,
  onClick,
  badge,
  children,
}: {
  icon: IconName;
  title: string;
  current: boolean;
  onClick: () => void;
  badge?: number;
  children?: React.ReactNode;
}) {
  return (
    <button type="button" className="tab" aria-current={current ? 'page' : undefined} onClick={onClick}>
      <Icon name={icon} size={18} />
      <span className="tab-label">{title}</span>
      {children}
      {!!badge && badge > 0 && (
        <span className="badge" aria-label={`${badge} candidatos esperando`}>
          {badge}
        </span>
      )}
    </button>
  );
}

/** The game being played and the capture card state, always in sight at the top. */
function StatusPills({
  game,
  onOpenGame,
  onOpenDetector,
}: {
  game: GameSummary | null;
  onOpenGame: (id: string) => void;
  onOpenDetector: () => void;
}) {
  const pump = usePump();
  const cardTone =
    pump.state === 'on'
      ? 'ok'
      : pump.state === 'black'
        ? 'warn'
        : pump.state === 'busy' || pump.state === 'error'
          ? 'bad'
          : 'idle';
  const cardLabel =
    pump.state === 'on'
      ? 'Placa ligada'
      : pump.state === 'starting'
        ? 'Abrindo placa…'
        : pump.state === 'black'
          ? 'Placa sem imagem'
          : pump.state === 'busy'
            ? 'Placa em uso'
            : pump.state === 'error'
              ? 'Placa com erro'
              : 'Placa desligada';
  return (
    <div className="pills">
      {game && (
        <button
          type="button"
          className="pill pill-game"
          onClick={() => onOpenGame(game.id)}
          title={`Abrir o álbum de ${game.title}`}
        >
          <span className="pulse" aria-hidden="true" />
          <span className="pill-title">{game.title}</span>
          <span className="pill-sub">
            {game.got}/{game.total}
          </span>
        </button>
      )}

      <button
        type="button"
        className="pill"
        onClick={onOpenDetector}
        title={
          pump.state === 'busy' || pump.state === 'error' || pump.state === 'black' ? pump.message : undefined
        }
      >
        <span className="nav-dot" style={{ background: TONE_COLOR[cardTone] }} />
        {cardLabel}
      </button>
    </div>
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

/** Postage stamp (default), sticker with icons (game-icons.net, CC BY 3.0) or the original symbols. Applies to hub, overlay and panel. */
function ArtStyleControl() {
  const style = useArtStyle();
  const choose = (artStyle: 'estrela' | 'postal' | 'icones' | 'vetor') => {
    setArtStyle(artStyle);
    api('/preferences', { method: 'PUT', body: { artStyle } }).catch(() => undefined);
  };
  return (
    <div className="art-style" role="group" aria-label="Estilo dos selos">
      {(
        [
          ['estrela', 'Estrela'],
          ['postal', 'Selo postal'],
          ['icones', 'Adesivo'],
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
