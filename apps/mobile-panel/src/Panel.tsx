import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CATEGORIES,
  CATEGORY_LABEL,
  DETECTOR_LABEL,
  POINTS,
  RARITY_LABEL,
  TONE_COLOR,
  type CandidateView,
  type DetectorStatus,
  type GameDetail,
  type Preferences,
  type GameSummary,
  type SeloView,
  type SessionView,
} from '@trofeus/shared';
import { api, ApiError, panelToken, Selo, setArtStyle, subscribe, themeVars } from '@trofeus/ui';

type Filter = 'todos' | 'faltando' | 'obtidos';
type Snack = { text: string; undo?: number } | null;

const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function Panel() {
  const [games, setGames] = useState<GameSummary[]>([]);
  const [gameId, setGameId] = useState<string | null>(null);
  const [game, setGame] = useState<GameDetail | null>(null);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('faltando');
  const [arming, setArming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [just, setJust] = useState<string | null>(null);
  const [snack, setSnack] = useState<Snack>(null);
  const [detector, setDetector] = useState<DetectorStatus | null>(null);
  const [candidates, setCandidates] = useState<CandidateView[]>([]);
  const snackTimer = useRef<ReturnType<typeof setTimeout>>();
  const armTimer = useRef<ReturnType<typeof setTimeout>>();
  const gameIdRef = useRef<string | null>(null);

  const showSnack = useCallback((s: Snack, ms = 6000) => {
    clearTimeout(snackTimer.current);
    setSnack(s);
    snackTimer.current = setTimeout(() => setSnack(null), ms);
  }, []);

  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) {
        setError('Token do painel inválido. Abra o link com ?token= mostrado no terminal do servidor.');
      } else {
        showSnack({ text: (e as Error).message || 'Algo deu errado' });
      }
    },
    [showSnack],
  );

  const loadGame = useCallback(async (id: string | null) => {
    gameIdRef.current = id;
    setGame(id ? await api<GameDetail>(`/games/${id}`) : null);
  }, []);

  const loadCandidates = useCallback(async () => {
    setCandidates(await api<CandidateView[]>('/candidates?status=pending'));
  }, []);

  const loadAll = useCallback(async () => {
    const [list, session, det] = await Promise.all([
      api<GameSummary[]>('/games'),
      api<SessionView>('/session'),
      api<DetectorStatus>('/detector/status'),
    ]);
    setDetector(det);
    await loadCandidates();
    setGames(list);
    setGameId(session.gameId);
    await loadGame(session.gameId);
    setError(null);
  }, [loadGame, loadCandidates]);

  useEffect(() => {
    loadAll().catch(fail);
    api<Preferences>('/preferences').then(
      (p) => setArtStyle(p.artStyle),
      () => undefined,
    );
    const stop = subscribe(
      (e) => {
        if (e.type === 'game.changed') {
          setGameId(e.data.gameId);
          loadGame(e.data.gameId).catch(fail);
        }
        // "Confirmar depois": a keyword unlock goes in at once; offer a quick undo for a false positive
        if (e.type === 'selo.unlocked' && e.data.review)
          showSnack(
            { text: `${e.data.selo.name} colado pelas palavras-chave. Errou?`, undo: e.data.unlockId },
            20_000,
          );
        if (e.type === 'selo.unlocked' || e.type === 'selo.reverted') {
          if (e.data.gameId === gameIdRef.current) loadGame(e.data.gameId).catch(fail);
          api<GameSummary[]>('/games').then(setGames, fail);
        }
        if (e.type === 'detector.status') setDetector(e.data);
        if (e.type === 'preferences.changed') setArtStyle(e.data.artStyle);
        if (e.type === 'candidate.created' || e.type === 'candidate.resolved') loadCandidates().catch(fail);
      },
      (on) => {
        setOnline(on);
        if (on) loadAll().catch(fail);
      },
    );
    // "Desfazer" expires after 10 minutes; refresh so the buttons follow.
    const tick = setInterval(() => {
      if (gameIdRef.current) loadGame(gameIdRef.current).catch(() => undefined);
    }, 30_000);
    return () => {
      stop();
      clearInterval(tick);
    };
  }, [loadAll, loadGame, loadCandidates, fail, showSnack]);

  const pickGame = async (id: string) => {
    try {
      await api('/session', { method: 'POST', body: { gameId: id || null } });
      setGameId(id || null);
      await loadGame(id || null);
    } catch (e) {
      fail(e);
    }
  };

  const unlock = async (s: SeloView) => {
    if (!game) return;
    if (arming !== s.id) {
      setArming(s.id);
      clearTimeout(armTimer.current);
      armTimer.current = setTimeout(() => setArming(null), 3000);
      return;
    }
    setArming(null);
    setBusy(s.id);
    try {
      const r = await api<{ id: number; crowned: boolean }>('/unlocks', {
        method: 'POST',
        body: { gameId: game.id, seloId: s.id, source: 'manual' },
      });
      setJust(s.id);
      navigator.vibrate?.(35);
      showSnack({ text: r.crowned ? `${s.name} colado. Álbum completo!` : `${s.name} colado`, undo: r.id });
      await loadGame(game.id);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const revert = async (unlockId: number, name?: string) => {
    if (!game) return;
    try {
      await api(`/unlocks/${unlockId}/revert`, { method: 'POST', body: {} });
      showSnack({ text: name ? `${name} desfeito` : 'Desfeito' });
      await loadGame(game.id);
    } catch (e) {
      fail(e);
    }
  };

  const answer = async (c: CandidateView, verdict: 'accept' | 'reject') => {
    try {
      await api(`/candidates/${c.id}/${verdict}`, { method: 'POST', body: {} });
      showSnack({ text: verdict === 'accept' ? `${c.seloName} colado` : `${c.seloName} recusado` });
      await loadCandidates();
    } catch (e) {
      fail(e);
    }
  };

  const theme = game?.theme ?? 'campo';
  const vars = themeVars(theme);

  const groups = useMemo(() => {
    if (!game) return [];
    const q = normalize(query.trim());
    const shown = game.selos.filter((s) => {
      if (filter === 'obtidos' && !s.unlock) return false;
      if (filter === 'faltando' && s.unlock) return false;
      return !q || normalize(`${s.name} ${s.description}`).includes(q);
    });
    return CATEGORIES.map((c) => {
      const inCat = game.selos.filter((s) => s.category === c);
      return {
        id: c,
        label: CATEGORY_LABEL[c],
        count: `${inCat.filter((s) => s.unlock).length}/${inCat.length}`,
        items: shown.filter((s) => s.category === c),
      };
    }).filter((g) => g.items.length > 0);
  }, [game, query, filter]);

  const got = game?.selos.filter((s) => s.unlock).length ?? 0;
  const total = game?.selos.length ?? 0;

  return (
    <div className="app" style={vars}>
      <div className="top">
        <div className="status" aria-live="polite">
          <span className="dot" style={{ background: online ? '#33D18A' : '#FF5468' }} />
          {online ? 'Conectado ao servidor' : 'Sem conexão, tentando de novo…'}
        </div>
        {error && <div className="error">{error}</div>}
        {detector && (
          <div className="status">
            <span className="dot" style={{ background: TONE_COLOR[DETECTOR_LABEL[detector.state].tone] }} />
            Detector: {DETECTOR_LABEL[detector.state].label}
            {detector.state !== 'stopped' && detector.state !== 'running' ? ` · ${detector.message}` : ''}
          </div>
        )}

        {candidates.length > 0 && (
          <section className="candidates" aria-label="Candidatos do detector">
            <h2>O detector acha que você pegou</h2>
            {candidates.map((c) => (
              <article key={c.id} className="candidate">
                <img
                  src={`/${c.framePath}?token=${encodeURIComponent(panelToken())}`}
                  alt={`Frame em que o detector viu ${c.seloName}`}
                />
                <div className="row">
                  <Selo tier={c.rarity} glyph={c.glyph} theme={c.theme} size={48} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="name">{c.seloName}</div>
                    <div className="status">
                      {RARITY_LABEL[c.rarity]} · confiança {Math.round(c.confidence * 100)}%
                    </div>
                  </div>
                </div>
                <div className="row">
                  <button type="button" className="btn primary" onClick={() => answer(c, 'accept')}>
                    Aceitar
                  </button>
                  <button type="button" className="btn" onClick={() => answer(c, 'reject')}>
                    Recusar
                  </button>
                </div>
              </article>
            ))}
          </section>
        )}

        <label className="status" htmlFor="game">
          Jogo ativo na live
        </label>
        <select
          id="game"
          className="game-select"
          value={gameId ?? ''}
          onChange={(e) => pickGame(e.target.value)}
        >
          <option value="">Escolha um jogo…</option>
          {games.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title} ({g.got}/{g.total}){g.crownAt ? ' 👑' : ''}
            </option>
          ))}
        </select>

        {game && (
          <>
            <div className="row">
              <Selo
                tier="coroa"
                glyph="trofeu"
                theme={game.theme}
                emblem={game.crown.emblem}
                art={game.crownArt ? `${game.crownArt}&token=${encodeURIComponent(panelToken())}` : null}
                state={game.crownAt ? 'obtido' : 'bloqueado'}
                size={64}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <h1>{game.title}</h1>
                <div className="status">
                  Coroa: {game.crown.name}
                  {game.crownAt ? ' · conquistada' : ''}
                </div>
              </div>
            </div>
            <div className="row">
              <div
                className="track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={got}
                aria-label="Rumo à coroa"
              >
                <div style={{ width: `${total ? (got / total) * 100 : 0}%` }} />
              </div>
              <span className="count">
                {got} de {total}
              </span>
            </div>
            <input
              className="search"
              type="search"
              placeholder="Buscar selo"
              aria-label="Buscar selo"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="filters" role="group" aria-label="Filtrar selos">
              {(
                [
                  ['faltando', `Faltando · ${total - got}`],
                  ['obtidos', `Obtidos · ${got}`],
                  ['todos', `Todos · ${total}`],
                ] as const
              ).map(([f, label]) => (
                <button
                  key={f}
                  type="button"
                  className="chip"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {game && (
        <div className="list">
          {groups.length === 0 && (
            <p className="empty">
              {query
                ? 'Nenhum selo com esse nome.'
                : filter === 'obtidos'
                  ? 'Nenhum selo colado ainda.'
                  : 'Álbum completo: todos os selos estão colados.'}
            </p>
          )}
          {groups.map((g) => (
            <section key={g.id}>
              <h2>
                {g.label} <span>{g.count}</span>
              </h2>
              {g.items.map((s) => (
                <div key={s.id} className={`item${just === s.id ? ' just' : ''}`}>
                  <Selo
                    tier={s.rarity}
                    glyph={s.glyph}
                    theme={game.theme}
                    state={s.unlock ? 'obtido' : 'bloqueado'}
                    art={s.art ? `${s.art}&token=${encodeURIComponent(panelToken())}` : null}
                    size={56}
                  />
                  <div className="text">
                    <span className="name">
                      {s.name}
                      {s.hidden ? ' (oculto)' : ''}
                    </span>
                    <span className="desc">{s.description}</span>
                    <span className="meta">
                      {RARITY_LABEL[s.rarity]} · {POINTS[s.rarity]} pts
                    </span>
                  </div>
                  {!s.unlock ? (
                    <button
                      type="button"
                      className={`btn ${arming === s.id ? 'confirm' : 'primary'}`}
                      disabled={busy === s.id}
                      onClick={() => unlock(s)}
                      aria-label={arming === s.id ? `Confirmar ${s.name}` : `Colar ${s.name}`}
                    >
                      {busy === s.id ? '…' : arming === s.id ? 'Confirmar' : 'Colar'}
                    </button>
                  ) : s.unlock.revertible ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => revert(s.unlock!.id, s.name)}
                      aria-label={`Desfazer ${s.name}`}
                    >
                      Desfazer
                    </button>
                  ) : (
                    <span className="got-label">
                      Colado em {new Date(s.unlock.unlockedAt).toLocaleDateString('pt-BR')}
                    </span>
                  )}
                </div>
              ))}
            </section>
          ))}
        </div>
      )}

      {snack && (
        <div className="snack" role="status">
          <span>{snack.text}</span>
          {snack.undo !== undefined && (
            <button type="button" onClick={() => revert(snack.undo!)}>
              Desfazer
            </button>
          )}
        </div>
      )}
    </div>
  );
}
