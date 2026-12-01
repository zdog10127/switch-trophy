import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  CATEGORIES,
  CATEGORY_LABEL,
  POINTS,
  RARITIES,
  RARITY_LABEL,
  type GameDetail,
  type Rarity,
  type SeloView,
  type UnlockSource,
} from '@trofeus/shared';
import { api, Icon, Selo, THEME_UI, themeVars } from '@trofeus/ui';
import type { DataVersion } from './App';

type Status = 'todos' | 'faltando' | 'obtidos';
type RarityFilter = Rarity | 'todas';

/** Percent done of a running total (0–100, rounded down), or null when the selo has no counter. */
/** A small, fixed tilt per selo (from its id): an obtained stamp looks glued onto the album page by hand. */
function tilt(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `${((Math.abs(h) % 7) - 3) * 0.9}deg`;
}

function percent(s: SeloView): number | null {
  return s.target ? Math.min(100, Math.floor(((s.count ?? 0) * 100) / s.target)) : null;
}

/** Whether the detector or the AI picks this selo up by itself (as opposed to "only by the panel"). */
function isAuto(s: SeloView): boolean {
  return s.detection !== 'manual' || s.aiReads || s.target !== undefined;
}

/** In plain words, how a selo is picked up and why (what one frame can or cannot prove). */
function howText(s: SeloView): string {
  let t: string;
  if (s.detection === 'playtime')
    t = `O app conta o tempo com o jogo na tela e a placa ligada (${s.count ?? 0} de ${s.target})`;
  else if (s.target !== undefined) t = `O detector conta sozinho (${s.count ?? 0} de ${s.target})`;
  else if (s.detection === 'keywords')
    t = 'Palavras-chave na tela' + (s.aiReads ? ', e a IA também lê a tela' : '');
  else if (s.detection === 'all') t = 'Sai sozinho quando você pegar todos os selos da lista';
  else if (s.detection === 'sequence')
    t = 'Textos em ordem na tela (por exemplo, o nome da copa e depois PARABÉNS!)';
  else if (s.detection !== 'manual')
    t = 'O detector cola sozinho' + (s.aiReads ? ', e a IA também lê a tela' : '');
  else if (s.kind === 'challenge')
    t = 'Só pelo painel: uma imagem sozinha não prova isso (tempo, "sem dano"…)';
  else if (s.aiReads && s.kind === 'progress') t = 'A IA lê a tela e só cola se o total aparecer escrito';
  else if (s.aiReads) t = 'A IA lê a tela e cola quando vê o momento';
  else if ((s.aiMisses ?? 0) >= 2) t = 'Só pelo painel: a IA errou aqui duas vezes e parou de tentar';
  else t = 'Só pelo painel (a IA está desligada)';
  const waiting = (s.requires ?? []).filter((r) => !r.done);
  if (waiting.length && s.target === undefined)
    t += `. Só vale depois de: ${waiting.map((r) => r.name).join(', ')} (o painel do celular não espera)`;
  if (s.aiMisses === 1) t += '. A IA já errou aqui uma vez: agora só cola com prova escrita na tela';
  return t;
}

const SOURCE_LABEL: Record<UnlockSource, string> = {
  manual: 'Manual (painel)',
  auto: 'Automático (detector)',
  confirmed: 'Confirmado no painel',
};

const RARITY_PLURAL: Record<Rarity, string> = { comum: 'Comuns', rara: 'Raras', lendaria: 'Lendárias' };

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const isSecret = (s: SeloView) => s.hidden && !s.unlock;

/**
 * Game album: hero with progress and the crown, a toolbar to find selos, one chapter per category with
 * sticker slots (empty slots are dashed outlines until the selo is stuck in). Keeps the game's own theme.
 */
export function Album({
  id,
  version,
  live,
  onPlayLive,
  onArtChanged,
}: {
  id: string;
  version: DataVersion;
  live: boolean;
  onPlayLive: () => Promise<void>;
  onArtChanged?: () => void;
}) {
  const [game, setGame] = useState<GameDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('todos');
  const [rarity, setRarity] = useState<RarityFilter>('todas');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      setGame(await api<GameDetail>(`/games/${id}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load, version.n]);

  // a new album starts with clean filters
  useEffect(() => {
    setStatus('todos');
    setRarity('todas');
    setQuery('');
    setOpenId(null);
  }, [id]);

  // The 10-minute undo window moves on its own; keep the dialog buttons honest.
  useEffect(() => {
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  const stats = useMemo(() => {
    if (!game) return null;
    const got = game.selos.filter((s) => s.unlock);
    const byRarity = RARITIES.map((r) => ({
      r,
      got: got.filter((s) => s.rarity === r).length,
      total: game.selos.filter((s) => s.rarity === r).length,
    })).filter((x) => x.total > 0);
    const points = got.reduce((n, s) => n + POINTS[s.rarity], 0);
    const maxPoints = game.selos.reduce((n, s) => n + POINTS[s.rarity], 0);
    const recent = [...got]
      .sort((a, b) => b.unlock!.unlockedAt.localeCompare(a.unlock!.unlockedAt))
      .slice(0, 4);
    const auto = game.selos.filter(isAuto).length;
    return {
      got: got.length,
      total: game.selos.length,
      byRarity,
      points,
      maxPoints,
      recent,
      auto,
      manual: game.selos.length - auto,
    };
  }, [game]);

  const chapters = useMemo(() => {
    if (!game) return [];
    const q = norm(query.trim());
    const match = (s: SeloView) => {
      if (status === 'obtidos' && !s.unlock) return false;
      if (status === 'faltando' && s.unlock) return false;
      if (rarity !== 'todas' && s.rarity !== rarity) return false;
      if (!q) return true;
      const text = isSecret(s) ? 'selo oculto' : `${s.name} ${s.description}`;
      return norm(text).includes(q);
    };
    return CATEGORIES.map((c) => {
      const all = game.selos.filter((s) => s.category === c);
      return {
        id: c,
        label: CATEGORY_LABEL[c],
        got: all.filter((s) => s.unlock).length,
        total: all.length,
        items: all.filter(match),
      };
    }).filter((ch) => ch.total > 0);
  }, [game, status, rarity, query]);

  if (error) {
    return (
      <div className="scroll page">
        <header className="page-head">
          <p className="eyebrow">Álbum</p>
          <h1>Álbum indisponível</h1>
        </header>
        <p className="lead">{error}</p>
      </div>
    );
  }
  if (!game || !stats) return <div className="scroll page" aria-busy="true" />;

  const theme = THEME_UI[game.theme]!;
  const pct = stats.total ? Math.round((stats.got / stats.total) * 100) : 0;
  const open = game.selos.find((s) => s.id === openId) ?? null;
  const shown = chapters.reduce((n, ch) => n + ch.items.length, 0);
  const filtered = status !== 'todos' || rarity !== 'todas' || query.trim() !== '';
  let index = 0;

  const playLive = async () => {
    setStarting(true);
    try {
      await onPlayLive();
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="scroll album" style={themeVars(game.theme)}>
      {/* ---------- hero ---------- */}
      <header className="alb-hero">
        <div className="alb-hero-main">
          <p className="alb-kicker">
            <span>{game.platform}</span>
            <span aria-hidden="true">·</span>
            <span>Álbum {theme.name}</span>
          </p>
          <h1>{game.title}</h1>

          <div className="alb-meter">
            <span className="alb-pct" aria-hidden="true">
              {pct}
              <small>%</small>
            </span>
            <div className="alb-meter-body">
              <div
                className="alb-bar"
                role="progressbar"
                aria-label="Rumo à coroa"
                aria-valuemin={0}
                aria-valuemax={stats.total}
                aria-valuenow={stats.got}
                aria-valuetext={`${stats.got} de ${stats.total} selos`}
              >
                <div style={{ width: `${pct}%` }} />
              </div>
              <span className="alb-meter-text" aria-live="polite" aria-atomic="true">
                <strong>
                  {stats.got} de {stats.total} selos
                </strong>{' '}
                · {stats.points} de {stats.maxPoints} pts
              </span>
            </div>
          </div>

          <ul className="alb-stats" aria-label="Selos por raridade">
            {stats.byRarity.map((x) => (
              <li key={x.r} className={`rar-${x.r}`}>
                <span className="alb-stat-n">
                  {x.got}
                  <small>/{x.total}</small>
                </span>
                <span className="alb-stat-l">{RARITY_PLURAL[x.r]}</span>
              </li>
            ))}
            <li title="Selos que o detector ou a IA pegam sozinhos">
              <span className="alb-stat-n">{stats.auto}</span>
              <span className="alb-stat-l">Automáticos</span>
            </li>
            {stats.manual > 0 && (
              <li title="Selos que só o painel do celular pega: uma imagem não prova">
                <span className="alb-stat-n">{stats.manual}</span>
                <span className="alb-stat-l">Só manual</span>
              </li>
            )}
          </ul>

          <div className="alb-actions">
            {live ? (
              <span className="alb-live">
                <span className="alb-live-dot" aria-hidden="true" />
                Ao vivo na live
              </span>
            ) : (
              <button type="button" className="alb-btn primary" onClick={playLive} disabled={starting}>
                <Icon name="play" size={18} />
                {starting ? 'Trocando…' : 'Jogar este na live'}
              </button>
            )}
          </div>
        </div>

        <aside className={`alb-crown${game.crownAt ? ' won' : ''}`} aria-label="Coroa do álbum">
          <span className="alb-crown-medal">
            <Selo
              tier="coroa"
              glyph="trofeu"
              theme={game.theme}
              emblem={game.crown.emblem}
              art={game.crownArt}
              state={game.crownAt ? 'obtido' : 'bloqueado'}
              size={136}
            />
          </span>
          <span className="alb-crown-name">{game.crown.name}</span>
          <span className="alb-crown-sub">
            {game.crownAt
              ? `Conquistada em ${fmtDate(game.crownAt)}`
              : stats.total - stats.got === 1
                ? 'Falta 1 selo para a coroa'
                : `Faltam ${stats.total - stats.got} selos para a coroa`}
          </span>
          <ArtControls
            gameId={game.id}
            name="coroa"
            hasArt={!!game.crownArt}
            onChanged={async () => {
              await load();
              onArtChanged?.();
            }}
          />
        </aside>
      </header>

      {/* ---------- last stuck ---------- */}
      {stats.recent.length > 0 && (
        <section className="alb-recent" aria-labelledby="alb-recent-h">
          <h2 id="alb-recent-h">Colados por último</h2>
          <ul>
            {stats.recent.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => setOpenId(s.id)}>
                  <Selo
                    tier={s.rarity}
                    glyph={s.glyph}
                    theme={game.theme}
                    state="obtido"
                    art={s.art}
                    size={44}
                  />
                  <span>
                    <span className="alb-recent-name">{s.name}</span>
                    <span className="alb-recent-when">{fmtDay(s.unlock!.unlockedAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ---------- toolbar ---------- */}
      <div className="alb-toolbar">
        <div className="alb-seg" role="group" aria-label="Mostrar">
          {(
            [
              ['todos', 'Todos', stats.total],
              ['faltando', 'Faltando', stats.total - stats.got],
              ['obtidos', 'Colados', stats.got],
            ] as const
          ).map(([v, label, n]) => (
            <button key={v} type="button" aria-pressed={status === v} onClick={() => setStatus(v)}>
              {label} <span className="alb-seg-n">{n}</span>
            </button>
          ))}
        </div>
        <div className="alb-seg" role="group" aria-label="Raridade">
          <button type="button" aria-pressed={rarity === 'todas'} onClick={() => setRarity('todas')}>
            Todas
          </button>
          {stats.byRarity.map((x) => (
            <button
              key={x.r}
              type="button"
              aria-pressed={rarity === x.r}
              onClick={() => setRarity(x.r)}
              className={`rar-${x.r}`}
            >
              <span className="alb-gem" aria-hidden="true" />
              {RARITY_LABEL[x.r]}
            </button>
          ))}
        </div>
        <div className="alb-search">
          <label htmlFor="alb-q" className="sr-only">
            Buscar selo neste álbum
          </label>
          <input
            id="alb-q"
            type="search"
            placeholder="Buscar selo…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {filtered ? `${shown} selos mostrados` : ''}
      </p>

      {/* ---------- chapters ---------- */}
      {shown === 0 ? (
        <div className="alb-empty">
          <p>
            {status === 'faltando' && !query && rarity === 'todas'
              ? 'Álbum completo: todos os selos estão colados.'
              : status === 'obtidos' && !query && rarity === 'todas'
                ? 'Nenhum selo colado ainda. Jogue com o detector ligado ou cole à mão pelo painel.'
                : 'Nenhum selo combina com esses filtros.'}
          </p>
          {filtered && (
            <button
              type="button"
              className="alb-btn"
              onClick={() => {
                setStatus('todos');
                setRarity('todas');
                setQuery('');
              }}
            >
              Limpar filtros
            </button>
          )}
        </div>
      ) : (
        chapters
          .filter((ch) => ch.items.length > 0)
          .map((ch) => {
            const chPct = ch.total ? Math.round((ch.got / ch.total) * 100) : 0;
            return (
              <section key={ch.id} className="alb-chapter" aria-labelledby={`ch-${ch.id}`}>
                <header className="alb-chapter-head">
                  <h2 id={`ch-${ch.id}`}>{ch.label}</h2>
                  <span className="alb-chapter-count">
                    {ch.got}/{ch.total}
                    {ch.got === ch.total && (
                      <span className="alb-done">
                        <Icon name="check" size={14} /> completo
                      </span>
                    )}
                  </span>
                  <span className="alb-chapter-bar" aria-hidden="true">
                    <span style={{ width: `${chPct}%` }} />
                  </span>
                </header>
                <ul className="alb-grid">
                  {ch.items.map((s) => {
                    const secret = isSecret(s);
                    const just = version.last?.gameId === game.id && version.last.seloId === s.id;
                    const state = s.unlock ? 'got' : secret ? 'secret' : 'missing';
                    return (
                      <li key={s.id}>
                        <button
                          type="button"
                          className={`slot is-${state} rar-${s.rarity}${just ? ' just' : ''}`}
                          style={
                            {
                              animationDelay: `${Math.min(index++, 24) * 35}ms`,
                              '--tilt': s.unlock ? tilt(s.id) : '0deg',
                            } as CSSProperties
                          }
                          onClick={() => setOpenId(s.id)}
                          aria-label={`${secret ? 'Selo oculto' : s.name}, ${RARITY_LABEL[s.rarity]}, ${
                            s.unlock ? 'colado' : 'faltando'
                          }`}
                        >
                          {s.unlock && (
                            <span className="slot-check" aria-hidden="true">
                              <Icon name="check" size={14} />
                            </span>
                          )}
                          <span className="slot-art">
                            <Selo
                              tier={s.rarity}
                              glyph={s.glyph}
                              theme={game.theme}
                              state={s.unlock ? 'obtido' : secret ? 'oculto' : 'bloqueado'}
                              art={secret ? null : s.art}
                              size={104}
                            />
                          </span>
                          <span className="slot-name">{secret ? 'Selo oculto' : s.name}</span>
                          <span className="slot-desc">{secret ? 'Descubra jogando.' : s.description}</span>
                          {s.target !== undefined && !s.unlock && !secret && (
                            <span className="prog slot-prog" aria-hidden="true">
                              <span style={{ width: `${percent(s)}%` }} />
                            </span>
                          )}
                          {!s.unlock &&
                            !secret &&
                            s.target === undefined &&
                            s.requires?.some((r) => !r.done) && (
                              <span
                                className="slot-wait"
                                title={`Só vale depois de: ${s.requires
                                  .filter((r) => !r.done)
                                  .map((r) => r.name)
                                  .join(', ')}`}
                              >
                                <Icon name="seta" size={12} />
                                depois de {s.requires.find((r) => !r.done)!.name}
                              </span>
                            )}
                          <span className="slot-foot">
                            <span className="slot-tag">
                              <span className="alb-gem" aria-hidden="true" />
                              {RARITY_LABEL[s.rarity]} · {POINTS[s.rarity]}
                            </span>
                            {s.target !== undefined && !s.unlock && !secret && (
                              <span className="slot-count" title="Contagem automática">
                                {s.count ?? 0}/{s.target} · {percent(s)}%
                              </span>
                            )}
                            {isAuto(s) && (
                              <span className="slot-auto" title={howText(s)}>
                                <Icon name="detector" size={14} />
                                <span className="sr-only">automático</span>
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
      )}

      {open && <SeloDialog selo={open} game={game} onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  );
}

function SeloDialog({
  selo,
  game,
  onClose,
  onChanged,
}: {
  selo: SeloView;
  game: GameDetail;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const [showClip, setShowClip] = useState(false);
  const [clipFailed, setClipFailed] = useState(false);
  const secret = selo.hidden && !selo.unlock && !reveal;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    const onCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    d.addEventListener('cancel', onCancel);
    return () => d.removeEventListener('cancel', onCancel);
  }, [onClose]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChanged();
      // Close so the stamp animation is not hidden behind the dialog backdrop.
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      className={`alb-dialog rar-${selo.rarity}`}
      style={themeVars(game.theme)}
      aria-labelledby="selo-title"
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <button type="button" className="alb-dialog-x" onClick={onClose} aria-label="Fechar">
        <Icon name="fechar" size={18} />
      </button>
      <div className="alb-dialog-hero">
        <Selo
          tier={selo.rarity}
          glyph={selo.glyph}
          theme={game.theme}
          state={selo.unlock ? 'obtido' : secret ? 'oculto' : 'bloqueado'}
          art={secret ? null : selo.art}
          size={148}
        />
        <span className="slot-tag">
          <span className="alb-gem" aria-hidden="true" />
          {RARITY_LABEL[selo.rarity]} · {POINTS[selo.rarity]} pts
        </span>
        <h2 id="selo-title">{secret ? 'Selo oculto' : selo.name}</h2>
        <p>{secret ? 'Este selo é surpresa até você pegar.' : selo.description}</p>
      </div>

      <div className="alb-dialog-body">
        <dl className="alb-facts">
          <div>
            <dt>Capítulo</dt>
            <dd>{CATEGORY_LABEL[selo.category]}</dd>
          </div>
          <div>
            <dt>Estado</dt>
            <dd>{selo.unlock ? `Colado em ${fmtDate(selo.unlock.unlockedAt)}` : 'Faltando'}</dd>
          </div>
          <div>
            <dt>Como pega</dt>
            <dd>{selo.unlock ? SOURCE_LABEL[selo.unlock.source] : howText(selo)}</dd>
          </div>
          {selo.target !== undefined && !selo.unlock && (
            <div>
              <dt>Progresso</dt>
              <dd>
                <span
                  className="prog"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={selo.target}
                  aria-valuenow={selo.count ?? 0}
                  aria-label={`${selo.count ?? 0} de ${selo.target}`}
                >
                  <span style={{ width: `${percent(selo)}%` }} />
                </span>
                {selo.count ?? 0} de {selo.target} ({percent(selo)}%)
                <form
                  className="prog-set"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = Number(new FormData(e.currentTarget).get('count'));
                    act(() => api(`/counters/${game.id}/${selo.id}`, { method: 'PUT', body: { count: v } }));
                  }}
                >
                  <label htmlFor="prog-count">Já tenho</label>
                  <input
                    id="prog-count"
                    name="count"
                    type="number"
                    min={0}
                    max={selo.target - 1}
                    defaultValue={selo.count ?? 0}
                  />
                  <button type="submit" className="alb-btn" disabled={busy}>
                    Ajustar
                  </button>
                </form>
              </dd>
            </div>
          )}
        </dl>

        {selo.unlock?.proofPath ? (
          <figure className="alb-proof">
            <img src={`/${selo.unlock.proofPath}`} alt={`Frame da gameplay que desbloqueou ${selo.name}`} />
            <figcaption>Print de prova tirado pelo detector</figcaption>
          </figure>
        ) : selo.unlock ? (
          <p className="alb-note">Sem print de prova: colado à mão.</p>
        ) : null}

        {selo.unlock?.clip && (
          <div className="alb-clip">
            {showClip ? (
              clipFailed ? (
                <p className="alb-note">
                  Este clipe não abre aqui (MKV do OBS não toca no navegador).{' '}
                  <a className="alb-link" href={selo.unlock.clip} download>
                    Baixar o clipe
                  </a>{' '}
                  ou use Arquivo → Remux de gravações no OBS para virar MP4.
                </p>
              ) : (
                <video
                  className="alb-clip-video"
                  src={selo.unlock.clip}
                  controls
                  autoPlay
                  preload="metadata"
                  aria-label={`Clipe do momento em que ${selo.name} foi colado`}
                  onError={() => setClipFailed(true)}
                />
              )
            ) : (
              <button type="button" className="alb-btn" onClick={() => setShowClip(true)}>
                <Icon name="video" size={16} />
                Ver clipe
              </button>
            )}
            <span className="alb-clip-note">Replay Buffer do OBS salvo na hora do pop-up</span>
          </div>
        )}

        {!secret && (
          <div className="alb-dialog-art">
            <span>Arte deste selo</span>
            <ArtControls gameId={game.id} name={selo.id} hasArt={!!selo.art} onChanged={onChanged} />
          </div>
        )}

        {error && (
          <p className="alb-error" role="alert">
            {error}
          </p>
        )}

        <div className="alb-dialog-actions">
          {secret && (
            <button type="button" className="alb-btn" onClick={() => setReveal(true)}>
              Revelar
            </button>
          )}
          {selo.unlock?.revertible && (
            <button
              type="button"
              className="alb-btn"
              disabled={busy}
              onClick={() =>
                act(() => api(`/unlocks/${selo.unlock!.id}/revert`, { method: 'POST', body: {} }))
              }
            >
              <Icon name="desfazer" size={16} />
              Desfazer
            </button>
          )}
          {!selo.unlock ? (
            <button
              type="button"
              className="alb-btn primary"
              disabled={busy}
              autoFocus
              onClick={() =>
                act(() =>
                  api('/unlocks', {
                    method: 'POST',
                    body: { gameId: game.id, seloId: selo.id, source: 'manual' },
                  }),
                )
              }
            >
              <Icon name="check" size={16} />
              {busy ? 'Colando…' : 'Colar selo'}
            </button>
          ) : (
            <button type="button" className="alb-btn primary" onClick={onClose} autoFocus>
              Fechar
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

/**
 * Lets the user swap the built-in emblem for an image of their own. The file stays on this PC
 * (packs/<jogo>/arte/, outside git) and is never distributed with the project.
 */
function ArtControls({
  gameId,
  name,
  hasArt,
  onChanged,
}: {
  gameId: string;
  /** "coroa" or a selo id */
  name: string;
  hasArt: boolean;
  onChanged: () => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const upload = (file: File) =>
    run(async () => {
      const image = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('não deu para ler o arquivo'));
        r.readAsDataURL(file);
      });
      await api(`/games/${gameId}/art/${name}`, { method: 'PUT', body: { image } });
    });

  return (
    <div className="alb-art">
      <button type="button" className="alb-link" disabled={busy} onClick={() => input.current?.click()}>
        <Icon name="upload" size={14} />
        {hasArt ? 'Trocar arte' : 'Usar arte própria'}
      </button>
      {hasArt && (
        <button
          type="button"
          className="alb-link"
          disabled={busy}
          onClick={() => run(() => api(`/games/${gameId}/art/${name}`, { method: 'DELETE' }))}
        >
          <Icon name="desfazer" size={14} />
          {name === 'coroa' ? 'Voltar ao emblema' : 'Voltar ao desenho'}
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) upload(f);
          e.target.value = '';
        }}
      />
      {error && (
        <span role="alert" className="alb-error small">
          {error}
        </span>
      )}
    </div>
  );
}
