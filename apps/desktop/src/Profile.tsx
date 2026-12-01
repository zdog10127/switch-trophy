import { useEffect, useState } from 'react';
import { POINTS, RARITY_LABEL, type GameSummary, type Profile as ProfileData } from '@trofeus/shared';
import { api, Selo } from '@trofeus/ui';
import type { DataVersion } from './App';

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function Profile({
  version,
  games,
  onOpen,
}: {
  version: DataVersion;
  games: GameSummary[];
  onOpen: (gameId: string) => void;
}) {
  const [p, setP] = useState<ProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ProfileData>('/profile').then(
      (data) => {
        setP(data);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  }, [version.n, games]);

  if (error)
    return (
      <div className="scroll page">
        <h1>Perfil</h1>
        <p className="lead">Não deu para carregar: {error}</p>
      </div>
    );
  if (!p) return <div className="scroll page" aria-busy="true" />;

  const titles = new Map(games.map((g) => [g.id, g.title]));
  const totalSelos = games.reduce((n, g) => n + g.total, 0);
  const gotSelos = games.reduce((n, g) => n + g.got, 0);
  const started = games.filter((g) => g.got > 0).sort((a, b) => b.got / b.total - a.got / a.total);

  return (
    <div className="scroll page">
      <header className="page-head">
        <p className="eyebrow">Seu progresso</p>
        <h1>Perfil</h1>
        <p className="lead">Tudo que você colou nos álbuns, guardado neste PC.</p>
      </header>

      <div className="cards">
        <div className="card">
          <h2>Nível</h2>
          <span className="big">{p.level}</span>
          <div
            className="bar neutral"
            role="progressbar"
            aria-label="Progresso para o próximo nível"
            aria-valuemin={0}
            aria-valuemax={p.levelNext}
            aria-valuenow={p.levelInto}
          >
            <div style={{ width: `${(p.levelInto / p.levelNext) * 100}%` }} />
          </div>
          <span className="muted">
            {p.levelInto} de {p.levelNext} pts para o nível {p.level + 1}
          </span>
        </div>
        <div className="card">
          <h2>Pontos</h2>
          <span className="big">{p.points}</span>
          <span className="muted">
            Comum {POINTS.comum} · Rara {POINTS.rara} · Lendária {POINTS.lendaria} · Coroa {POINTS.coroa}
          </span>
        </div>
        <div className="card">
          <h2>Selos</h2>
          <span className="big">
            {gotSelos}
            <span className="big-sub"> / {totalSelos}</span>
          </span>
          <div className="row" style={{ gap: 14 }}>
            {(['comum', 'rara', 'lendaria'] as const).map((r) => (
              <span key={r} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Selo tier={r} glyph="estrela" size={32} />
                <span>
                  <strong>{p.byRarity[r]}</strong> <span className="muted">{RARITY_LABEL[r]}</span>
                </span>
              </span>
            ))}
          </div>
        </div>
        <div className="card">
          <h2>Coroas</h2>
          <span className="big">
            {p.crowns.length}
            <span className="big-sub"> / {games.length}</span>
          </span>
          <span className="muted">Uma por álbum completo</span>
        </div>
        <div className="card">
          <h2>Tempo de jogo</h2>
          <span className="big">
            {p.playHours.toLocaleString('pt-BR')}
            <span className="big-sub"> h</span>
          </span>
          <span className="muted">Com o jogo na tela e a placa ligada</span>
        </div>
      </div>

      <section className="card">
        <h2>Selos da coleção</h2>
        <p className="muted" style={{ margin: 0 }}>
          Valem para todos os álbuns juntos: jogos jogados, horas, selos colados e coroas.
        </p>
        <ul className="global-list">
          {p.global.map((g) => {
            const pct = Math.min(100, Math.floor((g.current * 100) / g.target));
            return (
              <li key={g.id} className={g.unlockedAt ? 'is-got' : ''}>
                <span className="global-medal" aria-hidden="true">
                  <Selo
                    tier={g.unlockedAt ? 'lendaria' : 'comum'}
                    glyph="trofeu"
                    state={g.unlockedAt ? 'obtido' : 'bloqueado'}
                    size={44}
                  />
                </span>
                <span className="global-text">
                  <strong>{g.name}</strong>
                  <span className="muted">{g.description}</span>
                  {g.unlockedAt ? (
                    <span className="global-when">Conquistado em {fmtDate(g.unlockedAt)}</span>
                  ) : (
                    <span
                      className="prog"
                      role="progressbar"
                      aria-label={`${g.current} de ${g.target}`}
                      aria-valuemin={0}
                      aria-valuemax={g.target}
                      aria-valuenow={g.current}
                    >
                      <span style={{ width: `${pct}%` }} />
                    </span>
                  )}
                </span>
                <span className="global-count">
                  {g.current}/{g.target}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="cards wide">
        <section className="card">
          <h2>Últimos selos</h2>
          {p.recent.length === 0 && (
            <p className="muted">Nenhum selo ainda. Escolha um jogo e comece a colar.</p>
          )}
          <div className="list">
            {p.recent.map((r) => (
              <button
                key={`${r.gameId}-${r.seloId}-${r.at}`}
                type="button"
                className="list-item"
                onClick={() => onOpen(r.gameId)}
              >
                <Selo tier={r.rarity} glyph={r.glyph} theme={r.theme} size={48} />
                <span className="t">
                  <span className="name">{r.name}</span>
                  <span className="muted">
                    {titles.get(r.gameId)} · {fmtDate(r.at)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="card">
          <h2>Estante de coroas</h2>
          <p className="muted">
            {p.crowns.length === 0
              ? 'Uma coroa por álbum completo. Os espaços vazios esperam a sua.'
              : `${p.crowns.length} de ${games.length} coroas. Os espaços vazios esperam as próximas.`}
          </p>
          <ul className="crown-shelf">
            {[...games]
              .sort((a, b) => Number(!!b.crownAt) - Number(!!a.crownAt) || b.got / b.total - a.got / a.total)
              .map((g) => (
                <li key={g.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(g.id)}
                    aria-label={`${g.title}: ${g.crownAt ? 'coroa conquistada' : `${g.got} de ${g.total} selos`}`}
                  >
                    <Selo
                      tier="coroa"
                      glyph="trofeu"
                      theme={g.theme}
                      emblem={g.crown.emblem}
                      art={g.crownArt}
                      state={g.crownAt ? 'obtido' : 'bloqueado'}
                      size={72}
                    />
                    <span className="crown-shelf-name">{g.title}</span>
                    <span className="crown-shelf-sub">
                      {g.crownAt ? fmtDate(g.crownAt) : `${Math.round((100 * g.got) / g.total)}%`}
                    </span>
                  </button>
                </li>
              ))}
          </ul>

          <h2 style={{ marginTop: 10 }}>Álbuns em andamento</h2>
          {started.length === 0 && <p className="muted">Nenhum álbum começado.</p>}
          <div className="list">
            {started.map((g) => (
              <button key={g.id} type="button" className="list-item" onClick={() => onOpen(g.id)}>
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
                  <span className="name">{g.title}</span>
                  <div className="bar neutral thin" aria-hidden="true">
                    <div style={{ width: `${(g.got / g.total) * 100}%` }} />
                  </div>
                </span>
                <span className="muted">
                  {g.got}/{g.total}
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
