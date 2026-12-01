import { useCallback, useEffect, useRef, useState } from 'react';
import { APP_NAME, RARITY_LABEL, type Rarity, type ServerEvent } from '@trofeus/shared';
import { Selo } from './Selo';
import { useArtStyle } from './artStyle';
import { THEME_UI } from './medal.js';
import { playCue } from './sound';

export type SeloEvent = Extract<ServerEvent, { type: 'selo.unlocked' }>['data'];
export type CrownEvent = Extract<ServerEvent, { type: 'crown.unlocked' }>['data'];
export type CelebrationItem =
  { key: number; kind: 'selo'; data: SeloEvent } | { key: number; kind: 'crown'; data: CrownEvent };

const TOAST_MS = 3700;
const CROWN_MS = 6600;
/** The stamp lands at 26% of the 3.6 s card animation; the sound's thump is timed to it. */
const STAMP_AT_S = 0.92;
/** The crown fanfare's held chord starts here; the crown drop lands on it. */
const CROWN_HIT_S = 1.68;

/** Shows celebrations one at a time, in arrival order: a selo pop-up never covers another one. */
export function useCelebrationQueue() {
  const [current, setCurrent] = useState<CelebrationItem | null>(null);
  const queue = useRef<CelebrationItem[]>([]);
  const seq = useRef(0);
  const busy = useRef(false);

  const next = useCallback(() => {
    const item = queue.current.shift() ?? null;
    busy.current = !!item;
    setCurrent(item);
    if (item) setTimeout(next, item.kind === 'crown' ? CROWN_MS : TOAST_MS);
  }, []);

  const push = useCallback(
    (e: ServerEvent) => {
      if (e.type !== 'selo.unlocked' && e.type !== 'crown.unlocked') return;
      const kind = e.type === 'selo.unlocked' ? 'selo' : 'crown';
      queue.current.push({ key: ++seq.current, kind, data: e.data } as CelebrationItem);
      if (!busy.current) next();
    },
    [next],
  );

  return { current, push };
}

/**
 * Renders the current celebration. `scale` 1 is sized for a 1920×1080 overlay.
 * `sound` plays the rarity cue in sync with the stamp (see sound.ts).
 */
export function Celebration({
  item,
  scale = 1,
  sound = true,
}: {
  item: CelebrationItem | null;
  scale?: number;
  sound?: boolean;
}) {
  useEffect(() => {
    if (!item || !sound) return;
    if (item.kind === 'selo') playCue(item.data.selo.rarity, STAMP_AT_S - 0.02);
    else playCue('coroa');
  }, [item, sound]);

  if (!item) return null;
  return item.kind === 'selo' ? (
    <SeloToast key={item.key} e={item.data} k={scale} />
  ) : (
    <CrownShow key={item.key} e={item.data} k={scale} />
  );
}

// ---------- particles ----------

const GOLD = ['#FFD36B', '#FFF1C2', '#F0A515'];

interface Particle {
  dx: number;
  dy: number;
  size: number;
  color: string;
  delay: number;
  round: boolean;
}

/** Deterministic burst so the same rarity always looks the same (no Math.random flicker). */
function burst(count: number, radius: number, colors: string[], k: number): Particle[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 + (i % 2 ? 0.18 : -0.12);
    const dist = radius * (0.7 + ((i * 37) % 30) / 100);
    return {
      dx: Math.cos(angle) * dist * k,
      dy: Math.sin(angle) * dist * k,
      size: Math.max(6, (i % 3 === 0 ? 15 : 10) * k),
      color: colors[i % colors.length]!,
      delay: (i % 4) * 0.025,
      round: i % 3 !== 1,
    };
  });
}

const BURST: Record<Rarity, { count: number; radius: number; gold: boolean }> = {
  comum: { count: 10, radius: 105, gold: false },
  rara: { count: 16, radius: 125, gold: false },
  lendaria: { count: 26, radius: 155, gold: true },
};

function Burst({ particles, at, duration }: { particles: Particle[]; at: number; duration: number }) {
  return (
    <div aria-hidden="true" style={{ position: 'absolute', left: '50%', top: '50%', width: 0, height: 0 }}>
      {particles.map((p, i) => (
        <span
          key={i}
          style={
            {
              position: 'absolute',
              left: -p.size / 2,
              top: -p.size / 2,
              width: p.size,
              height: p.size,
              borderRadius: p.round ? '50%' : 2,
              background: p.color,
              boxShadow: `0 0 ${p.size}px ${p.color}`,
              '--dx': `${p.dx}px`,
              '--dy': `${p.dy}px`,
              opacity: 0,
              animation: `burst ${duration}s cubic-bezier(.15,.7,.3,1) ${at + p.delay}s both`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

// ---------- selo pop-up ----------

/** Red-ink postmark with the day and the app's name, slammed on the stamp right after it lands ("Selo postal"). */
function Postmark({ size }: { size: number }) {
  const now = new Date();
  const month = now.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '').toUpperCase();
  const day = `${String(now.getDate()).padStart(2, '0')} ${month}`;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <g fill="none" stroke="#b3261e" strokeWidth="3" strokeLinecap="round" opacity=".85">
        <circle cx="50" cy="50" r="40" />
        <circle cx="50" cy="50" r="31" strokeWidth="1.6" />
        <path d="M-6 30c10-6 18 6 28 0M-6 44c10-6 18 6 28 0M-6 58c10-6 18 6 28 0" />
      </g>
      <text x="50" y="47" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="800" fontSize="13" fill="#b3261e" opacity=".85">
        {day}
      </text>
      <text x="50" y="62" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="700" fontSize="10" letterSpacing="1" fill="#b3261e" opacity=".85">
        {now.getFullYear()}
      </text>
      <path id="pm-arc" d="M22 50a28 28 0 0 1 56 0" fill="none" />
      <text fontFamily="Inter, system-ui, sans-serif" fontWeight="800" fontSize="8.5" letterSpacing="2" fill="#b3261e" opacity=".85">
        <textPath href="#pm-arc" startOffset="50%" textAnchor="middle">
          {APP_NAME.toUpperCase()}
        </textPath>
      </text>
    </svg>
  );
}

function SeloToast({ e, k }: { e: SeloEvent; k: number }) {
  const style = useArtStyle();
  const postal = style === 'postal';
  const star = style === 'estrela';
  const t = THEME_UI[e.theme]!;
  // Constellate: a night-sky card in every theme, so the star shines; other styles keep the game's own colours
  const sk = star
    ? { bg: 'linear-gradient(135deg, #18205a 0%, #0b1026 70%)', ink: '#eef1f8', sub: '#aab4d8', accent: '#ffd36e', pill: '#ffd36e', pillInk: '#1a1405', font: "'Space Grotesk', Inter, sans-serif" }
    : { bg: t.toastBg, ink: t.toastInk, sub: t.toastSub, accent: t.accent, pill: t.toastAccent, pillInk: t.toastBg, font: t.font };
  const s = e.selo;
  const m = Math.round(134 * k);
  const cfg = BURST[s.rarity];
  const colors = star
    ? ['#ffd36e', '#FFFFFF', '#9fd8ff', '#fff3c4']
    : cfg.gold
      ? [t.accent, ...GOLD, '#FFFFFF']
      : [t.accent, '#FFFFFF', t.toastAccent];
  const particles = burst(cfg.count, cfg.radius, colors, k);
  const legendary = s.rarity === 'lendaria';

  return (
    <div
      role="status"
      style={{
        position: 'absolute',
        right: 48 * k,
        bottom: 48 * k,
        width: 600 * k,
        maxWidth: 'calc(100% - 32px)',
        padding: `${26 * k}px ${30 * k}px`,
        boxSizing: 'border-box',
        display: 'flex',
        gap: 26 * k,
        alignItems: 'center',
        background: sk.bg,
        color: sk.ink,
        borderRadius: 14,
        border: star ? '1px solid #3b4580' : undefined,
        boxShadow: legendary
          ? `0 18px 40px rgba(0,0,0,.45), 0 0 0 3px ${sk.accent}, 0 0 38px ${sk.accent}88`
          : star
            ? '0 18px 40px rgba(0,0,0,.5), 0 0 36px rgba(127,151,255,.25)'
            : '0 18px 40px rgba(0,0,0,.45)',
        fontFamily: 'Inter, system-ui, sans-serif',
        zIndex: 50,
        animation: 'cardin 3.6s cubic-bezier(.2,.9,.3,1.1) both',
      }}
    >
      {/* Shine that sweeps across the card right after the stamp lands. */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: 14,
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            width: '40%',
            background: 'linear-gradient(100deg, transparent, rgba(255,255,255,.55), transparent)',
            animation: 'sweep 3.6s ease-out both',
          }}
        />
      </div>

      <div style={{ position: 'relative', width: m, height: m, flexShrink: 0 }}>
        {legendary && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: -48 * k,
              borderRadius: '50%',
              background: `repeating-conic-gradient(${sk.accent}55 0deg 9deg, transparent 9deg 22deg)`,
              maskImage: 'radial-gradient(circle, #000 35%, transparent 70%)',
              WebkitMaskImage: 'radial-gradient(circle, #000 35%, transparent 70%)',
              animation: 'raysin 3.6s ease-out both, spin 9s linear infinite',
            }}
          />
        )}
        <div style={{ position: 'absolute', inset: 0, animation: 'sketchout 3.6s ease-out both' }}>
          <Selo tier={s.rarity} glyph={s.glyph} theme={e.theme} state="bloqueado" size={m} art={s.art} />
        </div>
        {!postal && !star && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: -16 * k,
              borderRadius: '50%',
              border: `${Math.max(4, 7 * k)}px solid ${t.accent}`,
              animation: 'ink 3.6s ease-out both',
            }}
          />
        )}
        {star && (
          <>
            {/* the star ignites: a flash, then a streak of light across it */}
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: -30 * k,
                borderRadius: '50%',
                background: 'radial-gradient(circle, rgba(255,251,233,.95) 0%, rgba(255,211,110,.5) 30%, transparent 65%)',
                animation: 'flare 3.6s ease-out both',
              }}
            />
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: -70 * k,
                right: -70 * k,
                top: '43%',
                height: 3 * k,
                background: 'linear-gradient(90deg, transparent, #fff6d6, transparent)',
                animation: 'streak 3.6s ease-out both',
              }}
            />
          </>
        )}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            animation: star
              ? 'ignite 3.6s cubic-bezier(.2,1.3,.4,1) both'
              : 'stampin 3.6s cubic-bezier(.3,1.4,.5,1) both',
          }}
        >
          {/* the red postmark below replaces the stamp's own small one */}
          <Selo tier={s.rarity} glyph={s.glyph} theme={e.theme} size={m} art={s.art} postmark={false} />
        </div>
        {postal && (
          <div
            style={{
              position: 'absolute',
              right: -22 * k,
              bottom: -18 * k,
              lineHeight: 0,
              animation: 'postmark 3.6s cubic-bezier(.3,1.5,.5,1) both',
            }}
          >
            <Postmark size={Math.round(m * 0.66)} />
          </div>
        )}
        <Burst particles={particles} at={STAMP_AT_S} duration={0.9} />
      </div>

      <div
        style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 5 * k, minWidth: 0 }}
      >
        <p
          style={{
            margin: 0,
            fontSize: 13 * k,
            fontWeight: 700,
            letterSpacing: '.08em',
            textTransform: 'uppercase',
            color: legendary ? (star ? sk.accent : t.toastAccent) : sk.sub,
            animation: 'fade 3.6s ease-out both',
          }}
        >
          {star
            ? legendary
              ? 'Estrela lendária acesa!'
              : 'Estrela acesa'
            : legendary
              ? 'Selo lendário!'
              : 'Selo conquistado'}
        </p>
        <p
          style={{
            margin: 0,
            fontFamily: sk.font,
            fontStyle: star ? 'normal' : 'italic',
            fontSize: 36 * k,
            fontWeight: 600,
            lineHeight: 1.1,
          }}
        >
          {s.name}
        </p>
        <svg
          width={240 * k}
          height={12 * k}
          viewBox="0 0 220 12"
          aria-hidden="true"
          style={{ display: 'block' }}
        >
          <path
            d="M2 8c40-6 90-6 130-2s70 2 86-3"
            fill="none"
            stroke={sk.accent}
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="260"
            style={{ animation: 'write 3.6s ease-out both' }}
          />
        </svg>
        <p style={{ margin: 0, fontSize: 17 * k, animation: 'fade 3.6s ease-out .15s both' }}>
          {s.description}
        </p>
        <div
          style={{
            display: 'flex',
            gap: 8 * k,
            alignItems: 'center',
            flexWrap: 'wrap',
            animation: 'fade 3.6s ease-out .3s both',
          }}
        >
          <span
            style={{
              padding: `${2 * k}px ${9 * k}px`,
              borderRadius: 999,
              background: sk.pill,
              color: sk.pillInk,
              fontSize: 13 * k,
              fontWeight: 700,
            }}
          >
            {RARITY_LABEL[s.rarity]}
          </span>
          <span style={{ fontSize: 14 * k, fontWeight: 700, color: star ? sk.accent : t.toastAccent }}>
            +{e.points} pts · {e.progress.got} de {e.progress.total}
          </span>
        </div>
      </div>
    </div>
  );
}

// ---------- crown ----------

const CONFETTI = Array.from({ length: 40 }, (_, i) => {
  const round = i % 3 === 0;
  return {
    left: `${(i * 37) % 100}%`,
    w: round ? 12 : 9,
    h: round ? 12 : 18,
    r: round ? '50%' : '2px',
    color: i % 6,
    dur: `${(3 + (i % 5) * 0.45).toFixed(2)}s`,
    delay: `${(CROWN_HIT_S + ((i * 0.27) % 2.2)).toFixed(2)}s`,
  };
});

function CrownShow({ e, k }: { e: CrownEvent; k: number }) {
  const star = useArtStyle() === 'estrela';
  const t = THEME_UI[e.theme]!;
  const colors = [t.accent, '#FFFFFF', '#FFD36B', '#3FA9FF', '#33D18A', '#FF5468'];
  const rays = 1300 * k;
  const particles = burst(30, 230, [t.accent, ...GOLD, '#FFFFFF'], k);
  const dropDelay = CROWN_HIT_S - 0.2; // the drop keyframe lands at 14% of 1.4 s
  return (
    <div
      role="status"
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 24 * k,
        background: 'rgba(6, 8, 12, 0.86)',
        color: '#FFFFFF',
        overflow: 'hidden',
        fontFamily: 'Inter, system-ui, sans-serif',
        textAlign: 'center',
        zIndex: 60,
        animation: 'overlay 6.5s ease-out both',
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: '50%',
          top: '42%',
          width: rays,
          height: rays,
          margin: `${-rays / 2}px 0 0 ${-rays / 2}px`,
          borderRadius: '50%',
          background: `repeating-conic-gradient(${t.raysColor} 0deg 10deg, rgba(0,0,0,0) 10deg 20deg)`,
          animation: `raysin 1.2s ease-out ${dropDelay}s both, spin 26s linear infinite`,
        }}
      />
      <div aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        {CONFETTI.map((p, i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              top: 0,
              left: p.left,
              width: p.w * k,
              height: p.h * k,
              borderRadius: p.r,
              background: colors[p.color],
              opacity: 0,
              animation: `fall ${p.dur} linear ${p.delay} infinite`,
            }}
          />
        ))}
      </div>
      <p
        style={{
          position: 'relative',
          margin: 0,
          fontSize: 18 * k,
          fontWeight: 600,
          letterSpacing: '.3em',
          textTransform: 'uppercase',
          color: '#C9D1DA',
          animation: 'fadein .6s ease-out .1s both',
        }}
      >
        {e.title}
      </p>
      <div
        style={{
          position: 'relative',
          animation: `drop 1.4s cubic-bezier(.25,.9,.35,1.1) ${dropDelay}s both`,
        }}
      >
        <Burst particles={particles} at={CROWN_HIT_S} duration={1.2} />
        <div style={{ animation: `crownglow 2.4s ease-in-out ${CROWN_HIT_S}s infinite` }}>
          <Selo
            tier="coroa"
            glyph="trofeu"
            theme={e.theme}
            emblem={e.crown.emblem}
            art={e.crownArt}
            size={Math.round(300 * k)}
          />
        </div>
      </div>
      <p
        style={{
          position: 'relative',
          margin: 0,
          fontSize: 22 * k,
          fontWeight: 700,
          color: '#FFD36B',
          animation: `fadein .5s ease-out ${CROWN_HIT_S + 0.2}s both`,
        }}
      >
        {star ? 'Constelação completa' : 'Álbum completo'}
      </p>
      <p
        style={{
          position: 'relative',
          margin: 0,
          fontFamily: t.font,
          fontSize: 76 * k,
          fontWeight: 700,
          lineHeight: 1,
          animation: `titlein .7s cubic-bezier(.2,1.4,.4,1) ${CROWN_HIT_S + 0.35}s both`,
        }}
      >
        {e.crown.name}
      </p>
      <p
        style={{
          position: 'relative',
          margin: 0,
          fontSize: 24 * k,
          color: '#FFD36B',
          fontWeight: 700,
          animation: `fadein .5s ease-out ${CROWN_HIT_S + 0.7}s both`,
        }}
      >
        +{e.points} pts
      </p>
    </div>
  );
}
