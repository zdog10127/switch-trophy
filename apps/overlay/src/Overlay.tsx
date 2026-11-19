import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameDetail, Preferences, SessionView } from '@trofeus/shared';
import {
  api,
  Celebration,
  Selo,
  setArtStyle,
  subscribe,
  THEME_UI,
  useCelebrationQueue,
  type ThemeUi,
} from '@trofeus/ui';

const params = new URLSearchParams(location.search);
const showBar = params.get('bar') !== '0';

export function Overlay() {
  const [game, setGame] = useState<GameDetail | null>(null);
  const [progress, setProgress] = useState({ got: 0, total: 0 });
  const { current, push } = useCelebrationQueue();
  const gameId = useRef<string | null>(null);

  const loadGame = useCallback(async () => {
    const s = await api<SessionView>('/session');
    gameId.current = s.gameId;
    if (!s.gameId) {
      setGame(null);
      return;
    }
    const g = await api<GameDetail>(`/games/${s.gameId}`);
    setGame(g);
    setProgress({ got: g.got, total: g.total });
  }, []);

  useEffect(() => {
    loadGame().catch(() => undefined);
    api<Preferences>('/preferences').then(
      (p) => setArtStyle(p.artStyle),
      () => undefined,
    );
    return subscribe(
      (e) => {
        if (e.type === 'game.changed') loadGame().catch(() => undefined);
        if (e.type === 'preferences.changed') setArtStyle(e.data.artStyle);
        if (e.type === 'progress.updated' || e.type === 'selo.reverted') {
          if (gameId.current === e.data.gameId) setProgress(e.data.progress);
        }
        push(e);
      },
      (online) => {
        if (online) loadGame().catch(() => undefined);
      },
    );
  }, [loadGame, push]);

  return (
    <div
      style={{ position: 'relative', width: 1920, height: 1080, fontFamily: 'Inter, system-ui, sans-serif' }}
    >
      {showBar && game && <ProgressBar game={game} progress={progress} t={THEME_UI[game.theme]!} />}
      <Celebration item={current} />
    </div>
  );
}

function ProgressBar({
  game,
  progress,
  t,
}: {
  game: GameDetail;
  progress: { got: number; total: number };
  t: ThemeUi;
}) {
  const pct = progress.total ? Math.round((progress.got / progress.total) * 100) : 0;
  const done = progress.total > 0 && progress.got === progress.total;
  return (
    <div
      style={{
        position: 'absolute',
        left: 40,
        top: 40,
        display: 'flex',
        gap: 16,
        alignItems: 'center',
        padding: '14px 22px 14px 14px',
        borderRadius: 16,
        background: t.toastBg,
        color: t.toastInk,
        boxShadow: '0 10px 28px rgba(0,0,0,.35)',
      }}
    >
      <Selo
        tier="coroa"
        glyph="trofeu"
        theme={game.theme}
        emblem={game.crown.emblem}
        art={game.crownArt}
        state={done ? 'obtido' : 'bloqueado'}
        size={64}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: t.toastSub }}>
          {done ? 'Coroa conquistada' : 'Rumo à coroa'} · {game.crown.name}
        </span>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <div style={{ width: 260, height: 12, borderRadius: 6, background: t.track, overflow: 'hidden' }}>
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                background: `linear-gradient(90deg, ${t.accent} 0%, ${t.accent} 40%, rgba(255,255,255,.7) 50%, ${t.accent} 60%, ${t.accent} 100%)`,
                backgroundSize: '200% 100%',
                animation: 'shine 2.4s linear infinite',
                transition: 'width .6s cubic-bezier(.2,.8,.2,1)',
              }}
            />
          </div>
          <span style={{ fontSize: 16, fontWeight: 700 }}>
            {progress.got} de {progress.total}
          </span>
        </div>
      </div>
    </div>
  );
}
