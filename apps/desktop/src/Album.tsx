import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CATEGORIES,
  CATEGORY_LABEL,
  POINTS,
  RARITY_LABEL,
  type GameDetail,
  type SeloView,
  type UnlockSource,
} from '@trofeus/shared';
import { api, Icon, Selo, THEME_UI, themeVars } from '@trofeus/ui';
import type { DataVersion } from './App';

type Filter = 'todos' | 'faltando' | 'obtidos';

const SOURCE_LABEL: Record<UnlockSource, string> = {
  manual: 'manual (painel)',
  auto: 'automático (detector)',
  confirmed: 'confirmado no painel',
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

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
  const [filter, setFilter] = useState<Filter>('todos');
  const [openId, setOpenId] = useState<string | null>(null);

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

  // The 10-minute undo window moves on its own; keep the dialog buttons honest.
  useEffect(() => {
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  const groups = useMemo(() => {
    if (!game) return [];
    const shown = game.selos.filter((s) =>
      filter === 'todos' ? true : filter === 'obtidos' ? !!s.unlock : !s.unlock,
    );
    return CATEGORIES.map((c) => {
      const inCat = game.selos.filter((s) => s.category === c);
      return {
        id: c,
        label: CATEGORY_LABEL[c],
        count: `${inCat.filter((s) => s.unlock).length}/${inCat.length}`,
        items: shown.filter((s) => s.category === c),
      };
    }).filter((g) => g.items.length > 0);
  }, [game, filter]);

  if (error) {
    return (
      <div className="scroll page">
        <h1>Álbum indisponível</h1>
        <p className="lead">{error}</p>
      </div>
    );
  }
  if (!game) return <div className="scroll page" aria-busy="true" />;

  const t = THEME_UI[game.theme]!;
  const got = game.selos.filter((s) => s.unlock).length;
  const total = game.selos.length;
  const pct = total ? Math.round((got / total) * 100) : 0;
  const open = game.selos.find((s) => s.id === openId) ?? null;
  let index = 0;

  return (
    <div className="scroll album" style={themeVars(game.theme)}>
      <header className="album-head">
        <div className="info">
          <p className="kicker">
            {game.platform} · tema {t.name}
          </p>
          <h1>{game.title}</h1>
          <div className="progress">
            <div
              className="bar"
              role="progressbar"
              aria-label="Rumo à coroa"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={got}
            >
              <div style={{ width: `${pct}%` }} />
            </div>
            <span className="count" aria-live="polite" aria-atomic="true">
              {got} de {total} selos
            </span>
          </div>
          <div className="row" style={{ paddingTop: 4 }}>
            {live ? (
              <span className="pill primary" style={{ display: 'inline-flex', alignItems: 'center' }}>
                <Icon name="ao_vivo" size={18} />
                Ao vivo na live
              </span>
            ) : (
              <button type="button" className="pill" onClick={onPlayLive}>
                <Icon name="play" size={16} />
                Jogar este na live
              </button>
            )}
          </div>
        </div>
        <div className="crown-box">
          <Selo
            tier="coroa"
            glyph="trofeu"
            theme={game.theme}
            emblem={game.crown.emblem}
            art={game.crownArt}
            state={game.crownAt ? 'obtido' : 'bloqueado'}
            size={128}
          />
          <span className="name">{game.crown.name}</span>
          <span className="sub">
            {game.crownAt ? `Coroa conquistada em ${fmtDate(game.crownAt)}` : 'Coroa: complete o álbum'}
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
        </div>
      </header>

      <div className="row" role="group" aria-label="Filtrar selos">
        {(
          [
            ['todos', `Todos · ${total}`],
            ['faltando', `Faltando · ${total - got}`],
            ['obtidos', `Obtidos · ${got}`],
          ] as const
        ).map(([f, label]) => (
          <button
            key={f}
            type="button"
            className="pill"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="sheet" key={filter}>
        {groups.length === 0 && (
          <p className="empty">
            {filter === 'obtidos'
              ? 'Nenhum selo pego ainda. Toque em Faltando e comece a colar.'
              : 'Álbum completo: todos os selos estão colados.'}
          </p>
        )}
        {groups.map((g) => (
          <section key={g.id}>
            <h2>
              {g.label} <span>{g.count}</span>
            </h2>
            <div className="grid">
              {g.items.map((s) => {
                const secret = s.hidden && !s.unlock;
                const just = version.last?.gameId === game.id && version.last.seloId === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="selo"
                    style={{ animationDelay: `${Math.min(index++, 24) * 40}ms` }}
                    onClick={() => setOpenId(s.id)}
                  >
                    <span className={`art${just ? ' just' : ''}`}>
                      <Selo
                        tier={s.rarity}
                        glyph={s.glyph}
                        theme={game.theme}
                        state={s.unlock ? 'obtido' : secret ? 'oculto' : 'bloqueado'}
                        art={secret ? null : s.art}
                        size={80}
                      />
                    </span>
                    <span className="t">
                      <span className="name">{secret ? 'Selo oculto' : s.name}</span>
                      <span className="desc">{secret ? 'Descubra jogando.' : s.description}</span>
                      <span className="meta">
                        {RARITY_LABEL[s.rarity]} · {POINTS[s.rarity]} pts
                        {s.detection !== 'manual' && ' · automático'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>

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
      className="detail"
      style={themeVars(game.theme)}
      aria-labelledby="selo-title"
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="top">
        <Selo
          tier={selo.rarity}
          glyph={selo.glyph}
          theme={game.theme}
          state={selo.unlock ? 'obtido' : secret ? 'oculto' : 'bloqueado'}
          art={secret ? null : selo.art}
          size={120}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <h2 id="selo-title">{secret ? 'Selo oculto' : selo.name}</h2>
          <p style={{ color: 'var(--sub)' }}>
            {secret ? 'Este selo é surpresa até você pegar.' : selo.description}
          </p>
        </div>
      </div>
      <div className="body">
        <dl className="facts">
          <dt>Raridade</dt>
          <dd>
            {RARITY_LABEL[selo.rarity]} · {POINTS[selo.rarity]} pts
          </dd>
          <dt>Categoria</dt>
          <dd>{CATEGORY_LABEL[selo.category]}</dd>
          <dt>Estado</dt>
          <dd>{selo.unlock ? `Colado em ${fmtDate(selo.unlock.unlockedAt)}` : 'Faltando'}</dd>
          {selo.unlock && (
            <>
              <dt>Origem</dt>
              <dd>{SOURCE_LABEL[selo.unlock.source]}</dd>
            </>
          )}
        </dl>
        {selo.unlock?.proofPath ? (
          <figure style={{ margin: 0 }}>
            <img src={`/${selo.unlock.proofPath}`} alt={`Frame da gameplay que desbloqueou ${selo.name}`} />
          </figure>
        ) : selo.unlock ? (
          <p className="muted" style={{ color: 'var(--sub)', fontSize: 13 }}>
            Sem print de prova: colado à mão.
          </p>
        ) : null}
        {!secret && (
          <div className="dialog-art">
            <span>Arte deste selo:</span>
            <ArtControls gameId={game.id} name={selo.id} hasArt={!!selo.art} onChanged={onChanged} />
          </div>
        )}
        {error && <p style={{ color: '#E5484D', fontWeight: 600 }}>{error}</p>}
        <div className="actions">
          {secret && (
            <button type="button" className="pill" onClick={() => setReveal(true)}>
              Revelar
            </button>
          )}
          {!selo.unlock && (
            <button
              type="button"
              className="pill primary"
              disabled={busy}
              onClick={() =>
                act(() =>
                  api('/unlocks', {
                    method: 'POST',
                    body: { gameId: game.id, seloId: selo.id, source: 'manual' },
                  }),
                )
              }
            >
              Colar selo
            </button>
          )}
          {selo.unlock?.revertible && (
            <button
              type="button"
              className="pill"
              disabled={busy}
              onClick={() =>
                act(() => api(`/unlocks/${selo.unlock!.id}/revert`, { method: 'POST', body: {} }))
              }
            >
              Desfazer
            </button>
          )}
          <button type="button" className="pill" onClick={onClose} autoFocus>
            Fechar
          </button>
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

  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const image = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('não deu para ler o arquivo'));
        r.readAsDataURL(file);
      });
      await api(`/games/${gameId}/art/${name}`, { method: 'PUT', body: { image } });
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/games/${gameId}/art/${name}`, { method: 'DELETE' });
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="crown-art">
      <button type="button" className="link-btn" disabled={busy} onClick={() => input.current?.click()}>
        <Icon name="upload" size={14} />
        {hasArt ? 'Trocar arte' : 'Usar arte própria'}
      </button>
      {hasArt && (
        <button type="button" className="link-btn" disabled={busy} onClick={remove}>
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
        <span role="alert" className="crown-art-error">
          {error}
        </span>
      )}
    </div>
  );
}
