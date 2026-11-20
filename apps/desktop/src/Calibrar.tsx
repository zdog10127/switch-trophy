import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { RARITY_LABEL, type DetectionType, type GameDetail, type GameSummary } from '@trofeus/shared';
import { api, Icon, Selo, type GithubSession } from '@trofeus/ui';
import { ShareRules } from './ShareRules';
import { MenuIdentify } from './MenuIdentify';
import { VideoFrames } from './VideoFrames';

type Box = [number, number, number, number];
type Mode = 'ref' | 'region';
type TestResult = { self: number; live: number[]; fingerprint?: { self: number; live: number[] } };
/** A shared copy of an image rule (fingerprint only) counts as a sure match from here (vision.py). */
const FINGERPRINT_STRONG = 0.84;

const DETECTION_LABEL: Record<DetectionType, string> = {
  manual: 'manual',
  template: 'imagem',
  ocr: 'texto',
  counter: 'contador',
  sequence: 'sequência',
  keywords: 'palavras-chave',
};

/** Default search area: the reference plus a margin, so small HUD shifts still match. */
function padBox(b: Box, res: [number, number], pad = 80): Box {
  const x = Math.max(0, b[0] - pad);
  const y = Math.max(0, b[1] - pad);
  const x1 = Math.min(res[0], b[0] + b[2] + pad);
  const y1 = Math.min(res[1], b[1] + b[3] + pad);
  return [x, y, x1 - x, y1 - y];
}

const tone = (score: number, min: number) => (score >= min ? 'ok' : score >= 0.6 ? 'warn' : 'bad');

export function Calibrar({
  games,
  session,
  github,
}: {
  games: GameSummary[];
  session: string | null;
  github: GithubSession | null;
}) {
  const [gameId, setGameId] = useState<string>(session ?? games[0]?.id ?? '');
  const [game, setGame] = useState<GameDetail | null>(null);
  const [seloId, setSeloId] = useState('');
  const [frame, setFrame] = useState<{ name: string; url: string } | null>(null);
  const [mode, setMode] = useState<Mode>('ref');
  const [ref, setRef] = useState<Box | null>(null);
  const [region, setRegion] = useState<Box | null>(null);
  const [regionTouched, setRegionTouched] = useState(false);
  const [confidence, setConfidence] = useState(0.88);
  const [confirm, setConfirm] = useState(false);
  const [kind, setKind] = useState<'imagem' | 'texto'>('imagem');
  const [texts, setTexts] = useState('');
  const [stable, setStable] = useState(2);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!gameId && games[0]) setGameId(session ?? games[0].id);
  }, [games, gameId, session]);

  const loadGame = useCallback(async () => {
    if (!gameId) return;
    const g = await api<GameDetail>(`/games/${gameId}`);
    setGame(g);
    setSeloId((cur) => (g.selos.some((s) => s.id === cur) ? cur : (g.selos[0]?.id ?? '')));
  }, [gameId]);

  useEffect(() => {
    loadGame().catch((e: Error) => setNotice({ ok: false, text: e.message }));
  }, [loadGame]);

  const res: [number, number] = game?.resolution ?? [1920, 1080];
  const selo = game?.selos.find((s) => s.id === seloId) ?? null;

  const resetMarks = () => {
    setRef(null);
    setRegion(null);
    setRegionTouched(false);
    setResult(null);
    setMode('ref');
  };

  const run = async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(label);
    setNotice(null);
    try {
      return await fn();
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const capture = () =>
    run('capturar', async () => {
      const f = await api<{ frame: string; url: string }>('/calibrate/capture', {
        method: 'POST',
        body: { gameId },
      });
      setFrame({ name: f.frame, url: f.url });
      resetMarks();
    });

  const sendImage = async (image: string) => {
    const f = await api<{ frame: string; url: string }>('/calibrate/upload', {
      method: 'POST',
      body: { image },
    });
    setFrame({ name: f.frame, url: f.url });
    resetMarks();
  };

  const upload = (file: File) =>
    run('carregar', async () => {
      const image = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('não deu para ler o arquivo'));
        r.readAsDataURL(file);
      });
      await sendImage(image);
    });

  const fromVideo = (image: string, label: string) =>
    run('video', async () => {
      await sendImage(image);
      setNotice({ ok: true, text: `Quadro de ${label} pronto. Marque o recorte no passo 3.` });
    });

  const test = (live: number) =>
    run(live ? 'ao vivo' : 'testar', async () => {
      if (!frame || !ref || !region) return;
      const r = await api<TestResult>('/calibrate/test', {
        method: 'POST',
        body: { gameId, frame: frame.name, ref, region, live },
      });
      setResult(r);
    });

  const save = () =>
    run('salvar', async () => {
      if (!frame || !ref || !region || !selo) return;
      await api('/calibrate/save', {
        method: 'POST',
        body: {
          gameId,
          seloId: selo.id,
          frame: frame.name,
          ref,
          region,
          confidence,
          confirm,
          stableFrames: stable,
        },
      });
      await loadGame();
      setNotice({
        ok: true,
        text: `Regra salva: “${selo.name}” agora é automático. Se o detector estiver rodando, ele já usa a regra nova.`,
      });
    });

  const setBoxFromDrag = (b: Box) => {
    if (mode === 'ref') {
      setRef(b);
      if (!regionTouched) setRegion(padBox(b, res));
    } else {
      setRegion(b);
      setRegionTouched(true);
    }
    setResult(null);
  };

  const liveMin = result?.live.length ? Math.min(...result.live) : null;
  const ready = !!frame && !!ref && !!region;

  return (
    <div className="scroll page">
      <header className="page-head">
        <p className="eyebrow">Ferramentas</p>
        <h1>Calibrar</h1>
        <p className="lead">
          Ensine o detector a reconhecer um selo: capture o momento, marque o que aparece na tela, teste e
          salve. Os recortes ficam só neste PC.
        </p>
      </header>

      <section className="card step">
        <h2>
          <span className="step-n">1</span> Jogo e selo
        </h2>
        <div className="form-grid">
          <label htmlFor="cal-game">Jogo</label>
          <select
            id="cal-game"
            className="input"
            value={gameId}
            onChange={(e) => {
              setGameId(e.target.value);
              setFrame(null);
              resetMarks();
            }}
          >
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title} ({g.automatic} automáticos)
              </option>
            ))}
          </select>
          <label htmlFor="cal-selo">Selo</label>
          <select id="cal-selo" className="input" value={seloId} onChange={(e) => setSeloId(e.target.value)}>
            {game?.selos.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} — {DETECTION_LABEL[s.detection]}
              </option>
            ))}
          </select>
        </div>
        {selo && game && (
          <div className="selo-pick">
            <Selo tier={selo.rarity} glyph={selo.glyph} theme={game.theme} size={56} />
            <div>
              <div style={{ fontWeight: 700 }}>{selo.name}</div>
              <div className="muted">
                {selo.description} · {RARITY_LABEL[selo.rarity]} · hoje: {DETECTION_LABEL[selo.detection]}
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="card step">
        <h2>
          <span className="step-n">2</span> Quadro do jogo
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          Pause o jogo no momento em que o selo acontece (a tela de “pegou”, o ícone que aparece…) e capture.
          Ou abra um vídeo de uma live gravada e escolha o quadro: dá para montar as regras de um jogo inteiro
          assistindo a gravação.
        </p>
        <div className="row">
          <button type="button" className="btn primary" onClick={capture} disabled={!!busy}>
            <Icon name="camera" size={18} />
            {busy === 'capturar' ? 'Capturando…' : 'Capturar da placa'}
          </button>
          <button type="button" className="btn" onClick={() => fileInput.current?.click()} disabled={!!busy}>
            <Icon name="upload" size={18} />
            {busy === 'carregar' ? 'Carregando…' : 'Carregar print'}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f);
              e.target.value = '';
            }}
          />
        </div>
        <VideoFrames busy={!!busy} onFrame={fromVideo} onError={(text) => setNotice({ ok: false, text })} />
      </section>

      {frame && (
        <section className="card step">
          <h2>
            <span className="step-n">3</span> Marque na imagem
          </h2>
          <div className="segmented" role="group" aria-label="O que marcar">
            <button
              type="button"
              className="btn"
              aria-pressed={mode === 'ref'}
              onClick={() => setMode('ref')}
            >
              <span className="swatch ref" /> Recorte (o que reconhecer)
            </button>
            <button
              type="button"
              className="btn"
              aria-pressed={mode === 'region'}
              onClick={() => setMode('region')}
            >
              <span className="swatch region" /> Região de busca
            </button>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Arraste sobre a imagem. O recorte deve ser algo que só aparece nesse momento e não muda (um ícone,
            uma palavra). A região de busca é preenchida sozinha com uma margem.
          </p>
          <FrameEditor
            url={frame.url}
            res={res}
            ref_={ref}
            region={region}
            mode={mode}
            onBox={setBoxFromDrag}
          />
          <div className="box-inputs">
            <BoxInput
              label="Recorte"
              value={ref}
              res={res}
              onChange={(b) => setBoxFromDrag(b)}
              onFocus={() => setMode('ref')}
            />
            <BoxInput
              label="Região"
              value={region}
              res={res}
              onChange={(b) => {
                setRegion(b);
                setRegionTouched(true);
                setResult(null);
              }}
              onFocus={() => setMode('region')}
            />
          </div>
        </section>
      )}

      {frame && (
        <section className="card step">
          <h2>
            <span className="step-n">4</span> Testar e salvar
          </h2>
          <div className="segmented" role="group" aria-label="Tipo de regra">
            <button
              type="button"
              className="btn"
              aria-pressed={kind === 'imagem'}
              onClick={() => setKind('imagem')}
            >
              <Icon name="camera" size={18} /> Imagem (recorte)
            </button>
            <button
              type="button"
              className="btn"
              aria-pressed={kind === 'texto'}
              onClick={() => setKind('texto')}
            >
              <Icon name="detector" size={18} /> Texto (mensagem na tela)
            </button>
          </div>
          {kind === 'texto' ? (
            <TextRuleForm
              gameId={gameId}
              selo={selo}
              frame={frame}
              region={ref}
              texts={texts}
              setTexts={setTexts}
              confirm={confirm}
              setConfirm={setConfirm}
              onSaved={async (name) => {
                await loadGame();
                setNotice({
                  ok: true,
                  text: `Regra de texto salva: “${name}” agora é automático. Ela não guarda imagem do jogo, então pode ser compartilhada.`,
                });
              }}
              onError={(text) => setNotice({ ok: false, text })}
            />
          ) : (
            <>
              <div className="form-grid">
                <label htmlFor="cal-conf">Confiança mínima</label>
                <div className="range-row">
                  <input
                    id="cal-conf"
                    type="range"
                    min={0.6}
                    max={0.98}
                    step={0.01}
                    value={confidence}
                    onChange={(e) => setConfidence(Number(e.target.value))}
                    style={{ flex: 1 }}
                  />
                  <strong>{Math.round(confidence * 100)}%</strong>
                </div>
                <label htmlFor="cal-stable">Quadros seguidos</label>
                <select
                  id="cal-stable"
                  className="input"
                  value={stable}
                  onChange={(e) => setStable(Number(e.target.value))}
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                      {n === 2 ? ' (padrão)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <label className="check">
                <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                Sempre pedir confirmação no painel do celular
              </label>
              <div className="row">
                <button type="button" className="btn" onClick={() => test(0)} disabled={!ready || !!busy}>
                  <Icon name="alvo" size={18} />
                  {busy === 'testar' ? 'Testando…' : 'Testar neste quadro'}
                </button>
                <button type="button" className="btn" onClick={() => test(6)} disabled={!ready || !!busy}>
                  <Icon name="ao_vivo" size={18} />
                  {busy === 'ao vivo' ? 'Lendo 6 quadros…' : 'Testar ao vivo'}
                </button>
                <button
                  type="button"
                  className="btn primary"
                  onClick={save}
                  disabled={!ready || !selo || !!busy}
                >
                  <Icon name="salvar" size={18} />
                  {busy === 'salvar' ? 'Salvando…' : 'Salvar regra'}
                </button>
              </div>

              {result && (
                <div className="results" aria-live="polite">
                  <div>
                    Neste quadro:{' '}
                    <span className={`score ${tone(result.self, confidence)}`}>
                      {Math.round(result.self * 100)}%
                    </span>
                  </div>
                  {result.live.length > 0 && (
                    <div>
                      Ao vivo:{' '}
                      {result.live.map((s, i) => (
                        <span key={i} className={`score ${tone(s, confidence)}`}>
                          {Math.round(s * 100)}%
                        </span>
                      ))}
                    </div>
                  )}
                  {result.fingerprint && (
                    <div>
                      Impressão digital (o que outras pessoas recebem):{' '}
                      {[result.fingerprint.self, ...result.fingerprint.live].map((s, i) => (
                        <span key={i} className={`score ${tone(s, FINGERPRINT_STRONG)}`}>
                          {Math.round(s * 100)}%
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="muted" style={{ margin: 0 }}>
                    {liveMin === null
                      ? 'Use “Testar ao vivo” com o evento na tela para medir a confiança real, e com o evento fora da tela para ver se nada dispara à toa.'
                      : liveMin >= confidence
                        ? 'Todos os quadros passaram do mínimo: com o evento na tela, o selo seria colado sozinho.'
                        : liveMin >= 0.6
                          ? 'Alguns quadros ficaram abaixo do mínimo: viraria candidato no painel. Ajuste o recorte ou a confiança.'
                          : 'Abaixo de 60%: o detector não reconheceria. Se o evento estava fora da tela, isso é bom (sem falso positivo).'}
                  </p>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {game && (
        <MenuIdentify
          gameId={game.id}
          gameTitle={game.title}
          frame={frame}
          box={ref}
          onSaved={(text) => setNotice({ ok: true, text })}
          onError={(text) => setNotice({ ok: false, text })}
        />
      )}

      {game && (
        <ShareRules
          gameId={game.id}
          gameTitle={game.title}
          github={github}
          onImported={async (text) => {
            await loadGame();
            setNotice({ ok: true, text });
          }}
          onError={(text) => setNotice({ ok: false, text })}
        />
      )}

      {notice && (
        <p role="status" className={`notice ${notice.ok ? 'ok' : 'bad'}`}>
          {notice.text}
        </p>
      )}
    </div>
  );
}

function FrameEditor({
  url,
  res,
  ref_,
  region,
  mode,
  onBox,
}: {
  url: string;
  res: [number, number];
  ref_: Box | null;
  region: Box | null;
  mode: Mode;
  onBox: (b: Box) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const toPack = (e: RPointerEvent) => {
    const r = wrap.current!.getBoundingClientRect();
    const x = Math.min(Math.max(0, e.clientX - r.left), r.width);
    const y = Math.min(Math.max(0, e.clientY - r.top), r.height);
    return { x: (x / r.width) * res[0], y: (y / r.height) * res[1] };
  };

  const pct = (b: Box) => ({
    left: `${(b[0] / res[0]) * 100}%`,
    top: `${(b[1] / res[1]) * 100}%`,
    width: `${(b[2] / res[0]) * 100}%`,
    height: `${(b[3] / res[1]) * 100}%`,
  });

  const live: Box | null = drag
    ? [
        Math.min(drag.x0, drag.x1),
        Math.min(drag.y0, drag.y1),
        Math.abs(drag.x1 - drag.x0),
        Math.abs(drag.y1 - drag.y0),
      ]
    : null;

  return (
    <div
      ref={wrap}
      className={`frame-editor mode-${mode}`}
      style={{ aspectRatio: `${res[0]} / ${res[1]}` }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = toPack(e);
        setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const p = toPack(e);
        setDrag({ ...drag, x1: p.x, y1: p.y });
      }}
      onPointerUp={() => {
        if (live && live[2] >= 8 && live[3] >= 8) onBox(live.map(Math.round) as Box);
        setDrag(null);
      }}
    >
      <img src={`/${url}`} alt="Quadro capturado do jogo" draggable={false} />
      {region && <div className="mark region" style={pct(region)} />}
      {ref_ && <div className="mark ref" style={pct(ref_)} />}
      {live && <div className={`mark ${mode} drawing`} style={pct(live)} />}
    </div>
  );
}

function BoxInput({
  label,
  value,
  res,
  onChange,
  onFocus,
}: {
  label: string;
  value: Box | null;
  res: [number, number];
  onChange: (b: Box) => void;
  onFocus: () => void;
}) {
  const fields = ['x', 'y', 'largura', 'altura'] as const;
  const v = value ?? [0, 0, 0, 0];
  return (
    <fieldset className="box-input" onFocus={onFocus}>
      <legend>{label}</legend>
      {fields.map((f, i) => (
        <label key={f}>
          {f}
          <input
            className="input"
            type="number"
            min={0}
            max={i % 2 === 0 ? res[0] : res[1]}
            value={value ? v[i] : ''}
            placeholder="—"
            onChange={(e) => {
              const next = [...v] as Box;
              next[i] = Math.max(0, Math.round(Number(e.target.value) || 0));
              if (next[2] > 0 && next[3] > 0) onChange(next);
            }}
          />
        </label>
      ))}
    </fieldset>
  );
}

/** Text rule: OCR reads the marked region; the expected phrases are saved (no image of the game). */
function TextRuleForm({
  gameId,
  selo,
  frame,
  region,
  texts,
  setTexts,
  confirm,
  setConfirm,
  onSaved,
  onError,
}: {
  gameId: string;
  selo: { id: string; name: string } | null;
  frame: { name: string; url: string };
  region: Box | null;
  texts: string;
  setTexts: (t: string) => void;
  confirm: boolean;
  setConfirm: (v: boolean) => void;
  onSaved: (seloName: string) => Promise<void>;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [read, setRead] = useState<{ text: string; confidence: number } | null>(null);
  const list = texts
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const readText = async () => {
    if (!region) return;
    setBusy('ler');
    try {
      const r = await api<{ text: string; confidence: number }>('/calibrate/read-text', {
        method: 'POST',
        body: { gameId, frame: frame.name, region },
      });
      setRead(r);
      if (r.text && !texts.trim()) setTexts(r.text);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!region || !selo || list.length === 0) return;
    setBusy('salvar');
    try {
      await api('/calibrate/save-text', {
        method: 'POST',
        body: { gameId, seloId: selo.id, region, texts: list, confirm, confidence: 0.75 },
      });
      await onSaved(selo.name);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
        Marque no passo 3 a área onde a mensagem aparece (use “Recorte”, com uma folga em volta). O detector
        lê o texto dessa área e compara com as frases abaixo, tolerando pequenos erros de leitura.
      </p>
      <div className="row">
        <button type="button" className="btn" onClick={readText} disabled={!region || !!busy}>
          <Icon name="alvo" size={18} />
          {busy === 'ler' ? 'Lendo…' : 'Ler texto da área'}
        </button>
        {read && (
          <span className="muted" aria-live="polite">
            Li: “{read.text || '(nada)'}” · confiança {Math.round(read.confidence * 100)}%
          </span>
        )}
      </div>
      <label htmlFor="cal-texts" className="field-label">
        Frases esperadas (uma por linha; pode pôr em português e em inglês)
      </label>
      <textarea
        id="cal-texts"
        className="input"
        rows={3}
        value={texts}
        onChange={(e) => setTexts(e.target.value)}
        placeholder={'Você obteve a Ocarina\nYou got the Ocarina'}
      />
      <label className="check">
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
        Sempre pedir confirmação no painel do celular
      </label>
      <div className="row">
        <button
          type="button"
          className="btn primary"
          onClick={save}
          disabled={!region || !selo || list.length === 0 || !!busy}
        >
          <Icon name="salvar" size={18} />
          {busy === 'salvar' ? 'Salvando…' : 'Salvar regra de texto'}
        </button>
      </div>
    </>
  );
}
