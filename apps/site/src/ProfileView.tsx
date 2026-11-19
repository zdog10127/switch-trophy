import { useState } from 'react';
import {
  CATEGORY_LABEL,
  POINTS,
  RARITY_LABEL,
  levelFor,
  type ExportGame,
  type ProfileExport,
} from '@trofeus/shared';
import { Selo, themeVars } from '@trofeus/ui';
import { MonthlyChart, PointsChart, ProgressChart } from './charts';

const nf = new Intl.NumberFormat('pt-BR');
const fmt = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });

export function ProfileView({ profile, shareUrl }: { profile: ProfileExport; shareUrl: string | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const all = profile.games.flatMap((g) => g.selos);
  const got = all.filter((s) => s.unlockedAt);
  const byRarity = { comum: 0, rara: 0, lendaria: 0 };
  for (const s of got) byRarity[s.rarity]++;
  const crowns = profile.games.filter((g) => g.crownAt);
  const lv = levelFor(profile.points);
  const name = profile.displayName || profile.owner || 'Perfil';
  const started = profile.games.filter((g) => g.selos.some((s) => s.unlockedAt));
  const games = [...started, ...profile.games.filter((g) => !started.includes(g))];
  const openGame = profile.games.find((g) => g.id === open) ?? null;

  const openAlbum = (id: string) => {
    setOpen(id);
    requestAnimationFrame(() =>
      document.getElementById('album')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  };

  return (
    <div className="profile">
      <header className="hero">
        {profile.owner && (
          <img
            className="avatar"
            src={`https://github.com/${encodeURIComponent(profile.owner)}.png?size=160`}
            alt=""
            width={88}
            height={88}
          />
        )}
        <div className="hero-text">
          <p className="kicker">Perfil de conquistas</p>
          <h1>{name}</h1>
          <p className="muted">
            Nível {lv.level} · atualizado em {fmt(profile.exportedAt)}
          </p>
          <div
            className="level-bar"
            role="progressbar"
            aria-label="Progresso para o próximo nível"
            aria-valuemin={0}
            aria-valuemax={lv.next}
            aria-valuenow={lv.into}
          >
            <div style={{ width: `${(lv.into / lv.next) * 100}%` }} />
          </div>
        </div>
        {shareUrl && (
          <button
            type="button"
            className="btn"
            onClick={() => navigator.clipboard?.writeText(shareUrl).then(() => setCopied(true))}
          >
            {copied ? 'Link copiado' : 'Copiar link do perfil'}
          </button>
        )}
      </header>

      <section className="kpis" aria-label="Resumo">
        <div className="kpi hero-number">
          <span className="kpi-label">Pontos</span>
          <span className="kpi-value">{nf.format(profile.points)}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Selos</span>
          <span className="kpi-value">
            {got.length}
            <small> / {all.length}</small>
          </span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Coroas</span>
          <span className="kpi-value">
            {crowns.length}
            <small> / {profile.games.length}</small>
          </span>
        </div>
        {(['comum', 'rara', 'lendaria'] as const).map((r) => (
          <div className="kpi with-icon" key={r}>
            <Selo tier={r} glyph="estrela" size={40} />
            <span>
              <span className="kpi-label">{RARITY_LABEL[r]}</span>
              <span className="kpi-value small">{byRarity[r]}</span>
            </span>
          </div>
        ))}
      </section>

      <section className="charts">
        <MonthlyChart profile={profile} />
        <PointsChart profile={profile} />
        <ProgressChart profile={profile} onOpen={openAlbum} />
      </section>

      {crowns.length > 0 && (
        <section className="crowns">
          <h2>Coroas</h2>
          <div className="crown-list">
            {crowns.map((g) => (
              <button key={g.id} type="button" className="crown-item" onClick={() => openAlbum(g.id)}>
                <Selo tier="coroa" glyph="trofeu" theme={g.theme} emblem={g.crown.emblem} size={88} />
                <strong>{g.crown.name}</strong>
                <span className="muted">{g.title}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="games">
        <h2>Álbuns</h2>
        <div className="game-grid">
          {games.map((g) => {
            const n = g.selos.filter((s) => s.unlockedAt).length;
            return (
              <button
                key={g.id}
                type="button"
                className={`game-card${open === g.id ? ' active' : ''}`}
                style={themeVars(g.theme)}
                aria-expanded={open === g.id}
                onClick={() => (open === g.id ? setOpen(null) : openAlbum(g.id))}
              >
                <Selo
                  tier="coroa"
                  glyph="trofeu"
                  theme={g.theme}
                  emblem={g.crown.emblem}
                  state={g.crownAt ? 'obtido' : 'bloqueado'}
                  size={64}
                />
                <span className="gc-text">
                  <strong>{g.title}</strong>
                  <span className="gc-bar">
                    <span style={{ width: `${(n / Math.max(1, g.selos.length)) * 100}%` }} />
                  </span>
                  <span className="gc-count">
                    {n} de {g.selos.length}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {openGame && <Album game={openGame} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Album({ game, onClose }: { game: ExportGame; onClose: () => void }) {
  const cats = ['historia', 'exploracao', 'colecao', 'desafio'] as const;
  return (
    <section id="album" className="album" style={themeVars(game.theme)} aria-label={`Álbum de ${game.title}`}>
      <header>
        <div>
          <h2>{game.title}</h2>
          <p>
            Coroa: {game.crown.name}
            {game.crownAt ? ` · conquistada em ${fmt(game.crownAt)}` : ''}
          </p>
        </div>
        <button type="button" className="btn ghost" onClick={onClose}>
          Fechar álbum
        </button>
      </header>
      {cats.map((c) => {
        const items = game.selos.filter((s) => s.category === c);
        if (!items.length) return null;
        return (
          <div key={c} className="album-cat">
            <h3>
              {CATEGORY_LABEL[c]}{' '}
              <span>
                {items.filter((s) => s.unlockedAt).length}/{items.length}
              </span>
            </h3>
            <div className="album-grid">
              {items.map((s) => {
                const secret = s.hidden && !s.unlockedAt;
                return (
                  <div key={s.id} className={`album-selo${s.unlockedAt ? '' : ' locked'}`}>
                    <Selo
                      tier={s.rarity}
                      glyph={s.glyph}
                      theme={game.theme}
                      state={s.unlockedAt ? 'obtido' : secret ? 'oculto' : 'bloqueado'}
                      size={72}
                    />
                    <span>
                      <strong>{secret ? 'Selo oculto' : s.name}</strong>
                      <small>{secret ? 'Descubra jogando' : s.description}</small>
                      <em>
                        {RARITY_LABEL[s.rarity]} · {POINTS[s.rarity]} pts
                        {s.unlockedAt ? ` · ${fmt(s.unlockedAt)}` : ''}
                      </em>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}
