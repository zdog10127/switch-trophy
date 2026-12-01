import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { GameDetail, GameSummary, SeloView } from '@trofeus/shared';
import { api, Icon, Selo, THEME_UI } from '@trofeus/ui';

type Filter = 'todos' | 'andamento' | 'completos' | 'novos';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'andamento', label: 'Em andamento' },
  { id: 'completos', label: 'Completos' },
  { id: 'novos', label: 'Não iniciados' },
];

const norm = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Cover colours come from the game's own theme, so every album has its identity. */
export function coverStyle(theme: string): CSSProperties {
  const t = (THEME_UI as Record<string, { accent: string; bg: string }>)[theme] ?? { accent: '#6c47ff', bg: '#2a1f66' };
  return {
    background: `radial-gradient(120% 90% at 85% 0%, rgba(255,255,255,.35), transparent 55%), linear-gradient(150deg, ${t.accent}, color-mix(in srgb, ${t.accent} 40%, ${t.bg}))`,
  };
}

export function Ring({ value, size = 44 }: { value: number; size?: number }) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value));
  return (
    <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        className="ring-bar"
        strokeDasharray={`${c * pct} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="50%" dy="0.35em" textAnchor="middle" className="ring-text">
        {Math.round(pct * 100)}%
      </text>
    </svg>
  );
}

/** Home of the hub: every album as a cover card, with search, filters and the game being played on top. */
export function Albuns({
  games,
  session,
  onOpen,
  newAlbum,
}: {
  games: GameSummary[];
  session: string | null;
  onOpen: (id: string) => void;
  newAlbum: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('todos');
  const crowns = games.filter((g) => g.crownAt).length;
  const live = games.find((g) => g.id === session) ?? null;
  // the last stamps glued in the game being played, shown on its card
  const [recent, setRecent] = useState<SeloView[]>([]);
  useEffect(() => {
    if (!live) {
      setRecent([]);
      return;
    }
    let off = false;
    api<GameDetail>(`/games/${live.id}`)
      .then((g) => {
        if (off) return;
        const got = g.selos.filter((s) => s.unlock && !s.hidden);
        got.sort((a, b) => b.unlock!.unlockedAt.localeCompare(a.unlock!.unlockedAt));
        setRecent(got.slice(0, 5));
      })
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [live?.id, live?.got]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const q = norm(query.trim());
    return games
      .filter((g) => (q ? norm(g.title).includes(q) : true))
      .filter((g) =>
        filter === 'todos'
          ? true
          : filter === 'completos'
            ? !!g.crownAt
            : filter === 'novos'
              ? g.got === 0
              : g.got > 0 && !g.crownAt,
      )
      .sort((a, b) => Number(b.id === session) - Number(a.id === session));
  }, [games, query, filter, session]);

  return (
    <div className="page library">
      {live && (
        <section className="hero-live" style={coverStyle(live.theme)} aria-label="Jogando agora">
          <div className="hero-copy">
            <span className="chip-live">
              <span className="pulse" aria-hidden="true" />
              Jogando agora
            </span>
            <h1>{live.title}</h1>
            <p>
              {live.got} de {live.total} selos
              {live.crownAt ? ' · coroa conquistada' : ` · faltam ${live.total - live.got}`}
            </p>
            <span
              className="hero-meter"
              role="progressbar"
              aria-label="Progresso do álbum"
              aria-valuemin={0}
              aria-valuemax={live.total}
              aria-valuenow={live.got}
            >
              <span style={{ width: `${live.total ? (100 * live.got) / live.total : 0}%` }} />
            </span>
            {recent.length > 0 && (
              <ul className="hero-recent" aria-label="Colados por último">
                {recent.map((s) => (
                  <li key={s.id} title={s.name}>
                    <Selo tier={s.rarity} glyph={s.glyph} theme={live.theme} art={s.art} size={52} />
                    <span className="sr-only">{s.name}</span>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="btn hero-btn" onClick={() => onOpen(live.id)}>
              Abrir álbum
              <Icon name="seta" size={16} />
            </button>
          </div>
          <div className="hero-art" aria-hidden="true">
            <Selo
              tier="coroa"
              glyph="trofeu"
              theme={live.theme}
              emblem={live.crown.emblem}
              art={live.crownArt}
              state="obtido"
              postmark={!!live.crownAt}
              size={168}
            />
          </div>
        </section>
      )}

      <header className="lib-head">
        <div>
          <h2>Seus álbuns</h2>
          <p className="muted">
            {crowns} de {games.length} coroas · {games.reduce((n, g) => n + g.got, 0)} selos no total
          </p>
        </div>
        <div className="search">
          <Icon name="busca" size={18} />
          <label htmlFor="lib-search" className="sr-only">
            Buscar álbum
          </label>
          <input
            id="lib-search"
            type="search"
            placeholder="Buscar jogo…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
          />
        </div>
      </header>

      <div className="chips" role="group" aria-label="Filtrar álbuns">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className="chip"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      <ul className="game-grid">
        {shown.map((g) => (
          <li key={g.id}>
            <button
              type="button"
              className="game-card"
              onClick={() => onOpen(g.id)}
              aria-label={`${g.title}: ${g.got} de ${g.total} selos${g.crownAt ? ', coroa conquistada' : ''}`}
            >
              <span className="cover" style={coverStyle(g.theme)} aria-hidden="true">
                <Selo
                  tier="coroa"
                  glyph="trofeu"
                  theme={g.theme}
                  emblem={g.crown.emblem}
                  art={g.crownArt}
                  state="obtido"
                  postmark={!!g.crownAt}
                  size={104}
                />
                {session === g.id && <span className="badge-live">AO VIVO</span>}
                {g.crownAt && (
                  <span className="badge-crown">
                    <Icon name="coroa" size={14} /> Coroa
                  </span>
                )}
              </span>
              <span className="game-body">
                <span className="game-text">
                  <span className="game-title">{g.title}</span>
                  <span className="game-sub">
                    {g.got}/{g.total} selos · {g.crown.name}
                  </span>
                </span>
                <Ring value={g.total ? g.got / g.total : 0} />
              </span>
            </button>
          </li>
        ))}
        <li className="game-new">{newAlbum}</li>
      </ul>
      {shown.length === 0 && <p className="muted">Nenhum álbum encontrado.</p>}
    </div>
  );
}
