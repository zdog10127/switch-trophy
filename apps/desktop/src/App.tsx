import { useCallback, useEffect, useRef, useState } from 'react';
import {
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
import { NewAlbum, type AutoPackResult } from './NewAlbum';
import { applyCaptureConfig, usePump } from './capture';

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
  const [filter, setFilter] = useState('');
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
    setRoute((r) => r ?? (s.gameId ? { page: 'album', id: s.gameId } : { page: 'perfil' }));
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
        if (e.type === 'selo.clip') setVersion((v) => ({ ...v, n: v.n + 1 }));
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

  const shownGames = filter.trim() ? games.filter((g) => norm(g.title).includes(norm(filter.trim()))) : games;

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
      <aside className="nav">
        <div className="brand">
          <Selo tier="coroa" glyph="trofeu" size={38} />
          <span className="word">
            <strong>Troféus</strong>
            <small>Switch</small>
          </span>
        </div>

        <NowPlaying
          game={games.find((g) => g.id === session) ?? null}
          detector={detector}
          pending={pending}
          onOpenGame={(id) => go({ page: 'album', id })}
          onOpenDetector={() => go({ page: 'detector' })}
        />

        <nav aria-label="Navegação" className="stack" style={{ gap: 2 }}>
          <NavItem
            icon="perfil"
            title="Perfil"
            sub="Pontos, nível e coroas"
            current={route?.page === 'perfil'}
            onClick={() => go({ page: 'perfil' })}
          />

          <p className="nav-label">Ferramentas</p>
          <NavButton current={route?.page === 'detector'} onClick={() => go({ page: 'detector' })}>
            <span className="icon" aria-hidden="true">
              <Icon name="detector" />
            </span>
            <span className="t">
              <span className="title">Detector</span>
              <span className="sub">
                <span
                  className="nav-dot"
                  style={{
                    background: detector ? TONE_COLOR[DETECTOR_LABEL[detector.state].tone] : undefined,
                  }}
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
            icon="calibrar"
            title="Calibrar"
            sub="Regras e menu dos jogos"
            current={route?.page === 'calibrar'}
            onClick={() => go({ page: 'calibrar' })}
          />
          <NavItem
            icon="celular"
            title="Celular"
            sub="Parear o painel da live"
            current={route?.page === 'celular'}
            onClick={() => go({ page: 'celular' })}
          />
          <NavItem
            icon="upload"
            title="Conta"
            sub={github ? `@${github.login}` : 'Publicar no GitHub'}
            current={route?.page === 'conta'}
            onClick={() => go({ page: 'conta' })}
          />

          <p className="nav-label">
            <span>Álbuns</span>
            <span aria-label={`${games.filter((g) => g.crownAt).length} de ${games.length} coroas`}>
              {games.filter((g) => g.crownAt).length}/{games.length}
            </span>
          </p>
          {games.length > 6 && (
            <div className="album-filter">
              <label htmlFor="album-filter" className="sr-only">
                Filtrar álbuns
              </label>
              <input
                id="album-filter"
                className="input"
                type="search"
                placeholder="Filtrar álbuns…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                autoComplete="off"
              />
            </div>
          )}
          {shownGames.map((g) => (
            <NavButton
              key={g.id}
              className="album-item"
              current={route?.page === 'album' && route.id === g.id}
              onClick={() => go({ page: 'album', id: g.id })}
            >
              <span className="crown" aria-hidden="true">
                <Selo
                  tier="coroa"
                  glyph="trofeu"
                  theme={g.theme}
                  emblem={g.crown.emblem}
                  art={g.crownArt}
                  state={g.crownAt ? 'obtido' : 'bloqueado'}
                  size={34}
                />
              </span>
              <span className="t">
                <span className="title">{g.title}</span>
                <span className="sub">
                  {g.got}/{g.total}
                  {session === g.id && <span className="live">AO VIVO</span>}
                </span>
                <span className="mini-bar" aria-hidden="true">
                  <div style={{ width: `${g.total ? (g.got / g.total) * 100 : 0}%` }} />
                </span>
              </span>
            </NavButton>
          ))}
          {shownGames.length === 0 && (
            <p className="muted" style={{ padding: '4px 10px' }}>
              Nenhum álbum com esse nome.
            </p>
          )}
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
        </nav>

        <div className="conn">
          <div className="conn-line">
            <details className="settings">
              <summary>
                <Icon name="som" size={14} />
                Preferências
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
              aria-live="polite"
              title={online ? 'Servidor local conectado' : 'Servidor local desconectado'}
            >
              <span className="dot" style={{ background: online ? 'var(--c-ok)' : 'var(--c-bad)' }} />
              {online ? 'Conectado' : 'Desconectado'}
            </span>
          </div>
        </div>
      </aside>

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
  className,
}: {
  current: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`nav-item${className ? ` ${className}` : ''}`}
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
    >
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
      <span className="icon" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <span className="t">
        <span className="title">{title}</span>
        <span className="sub">{sub}</span>
      </span>
    </NavButton>
  );
}

/** The game being played, the detector state and the candidates waiting, always in sight. */
function NowPlaying({
  game,
  detector,
  pending,
  onOpenGame,
  onOpenDetector,
}: {
  game: GameSummary | null;
  detector: DetectorStatus | null;
  pending: number;
  onOpenGame: (id: string) => void;
  onOpenDetector: () => void;
}) {
  const st = detector ? DETECTOR_LABEL[detector.state] : null;
  const pump = usePump();
  const cardTone =
    pump.state === 'on'
      ? 'ok'
      : pump.state === 'black'
        ? 'warn'
        : pump.state === 'busy' || pump.state === 'error'
          ? 'bad'
          : 'idle';
  return (
    <section className="now" aria-label="Jogando agora">
      <p className="now-label">Jogando agora</p>
      {game ? (
        <button type="button" className="now-game" onClick={() => onOpenGame(game.id)}>
          <Selo
            tier="coroa"
            glyph="trofeu"
            theme={game.theme}
            emblem={game.crown.emblem}
            art={game.crownArt}
            state={game.crownAt ? 'obtido' : 'bloqueado'}
            size={44}
          />
          <span className="t">
            <span className="title">{game.title}</span>
            <span className="sub">
              {game.got} de {game.total} selos
            </span>
            <span className="mini-bar" aria-hidden="true">
              <div style={{ width: `${game.total ? (game.got / game.total) * 100 : 0}%` }} />
            </span>
          </span>
        </button>
      ) : (
        <p className="now-empty">
          Nenhum jogo ativo. Abra o jogo no Switch: o detector reconhece o menu e escolhe o álbum sozinho.
        </p>
      )}
      <div className="now-status">
        <button type="button" className="status-pill" onClick={onOpenDetector}>
          <span className="nav-dot" style={{ background: st ? TONE_COLOR[st.tone] : undefined }} />
          {st ? st.label : 'Detector…'}
        </button>
        <button
          type="button"
          className="status-pill"
          onClick={onOpenDetector}
          title={
            pump.state === 'busy' || pump.state === 'error' || pump.state === 'black'
              ? pump.message
              : undefined
          }
        >
          <span className="nav-dot" style={{ background: TONE_COLOR[cardTone] }} />
          {pump.state === 'on'
            ? 'Placa ligada'
            : pump.state === 'starting'
              ? 'Abrindo placa…'
              : pump.state === 'black'
                ? 'Placa sem imagem'
                : pump.state === 'busy'
                  ? 'Placa em uso'
                  : pump.state === 'error'
                    ? 'Placa com erro'
                    : 'Placa desligada'}
        </button>
        {pending > 0 && (
          <button type="button" className="status-pill" onClick={onOpenDetector}>
            {pending === 1 ? '1 candidato' : `${pending} candidatos`}
          </button>
        )}
      </div>
    </section>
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
