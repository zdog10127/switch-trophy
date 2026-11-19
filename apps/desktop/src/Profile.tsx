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
      <div>
        <h1>Perfil</h1>
        <p className="lead">Tudo que você colou nos álbuns, guardado neste PC.</p>
      </div>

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
            <span style={{ fontSize: 20, color: '#9AA4B2' }}> / {totalSelos}</span>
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
            <span style={{ fontSize: 20, color: '#9AA4B2' }}> / {games.length}</span>
          </span>
          <span className="muted">Uma por álbum completo</span>
        </div>
      </div>

      <div className="cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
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
          <h2>Coroas conquistadas</h2>
          {p.crowns.length === 0 && <p className="muted">Complete um álbum para ganhar a primeira coroa.</p>}
          <div className="list">
            {p.crowns.map((c) => (
              <button key={c.gameId} type="button" className="list-item" onClick={() => onOpen(c.gameId)}>
                <Selo
                  tier="coroa"
                  glyph="trofeu"
                  theme={games.find((g) => g.id === c.gameId)?.theme}
                  emblem={games.find((g) => g.id === c.gameId)?.crown.emblem}
                  art={games.find((g) => g.id === c.gameId)?.crownArt}
                  size={48}
                />
                <span className="t">
                  <span className="name">{c.name}</span>
                  <span className="muted">
                    {c.title} · {fmtDate(c.at)}
                  </span>
                </span>
              </button>
            ))}
          </div>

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
                  <div className="bar neutral" style={{ height: 8 }} aria-hidden="true">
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
