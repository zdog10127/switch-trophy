import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameSummary } from '@trofeus/shared';
import { api, Icon } from '@trofeus/ui';

/**
 * "Teste da placa": can the hub read the capture card straight from the browser while OBS keeps
 * using it for the live? Most cards open in only one program on Windows, so this decides whether the
 * detector can move into the browser. Nothing is saved or sent anywhere: the video stays in this page.
 */

type Device = { id: string; label: string; virtual: boolean };
type Look = { ok: boolean; mean: number; spread: number };
type Opened =
  | { state: 'idle' }
  | { state: 'opening' }
  | { state: 'open'; width: number; height: number; fps: number | null; look: Look | null }
  | { state: 'busy'; message: string }
  | { state: 'error'; message: string };
type ObsCheck =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'done'; look: Look; url: string }
  | { state: 'error'; message: string };

const VIRTUAL = /virtual|obs|droidcam|snap camera|xsplit|manycam|ndi/i;

/** Brightness and spread of a picture: a black or frozen-flat frame means no image is arriving. */
function lookAt(source: CanvasImageSource, w: number, h: number): Look {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = Math.max(1, Math.round((160 * h) / Math.max(1, w)));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const px = ctx.getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  let sq = 0;
  const n = px.length / 4;
  for (let i = 0; i < px.length; i += 4) {
    const y = 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
    sum += y;
    sq += y * y;
  }
  const mean = sum / n;
  const spread = Math.sqrt(Math.max(0, sq / n - mean * mean));
  return { ok: mean > 12 && spread > 6, mean: Math.round(mean), spread: Math.round(spread) };
}

function describeError(e: unknown): Opened {
  const err = e as DOMException;
  if (err?.name === 'NotReadableError' || err?.name === 'TrackStartError' || err?.name === 'AbortError')
    return {
      state: 'busy',
      message:
        'O Windows não deixou o navegador abrir a placa: ela já está em uso, quase sempre pelo OBS. Essa placa só abre em um programa por vez.',
    };
  if (err?.name === 'NotAllowedError')
    return {
      state: 'error',
      message:
        'O navegador bloqueou a câmera. Clique no cadeado da barra de endereço, permita a câmera e tente de novo.',
    };
  if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError')
    return { state: 'error', message: 'Esse dispositivo sumiu. Clique em “Procurar placas” de novo.' };
  return { state: 'error', message: (err as Error)?.message || 'Não deu para abrir o dispositivo.' };
}

export function PlacaTeste({ games, session }: { games: GameSummary[]; session: string | null }) {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [picked, setPicked] = useState('');
  const [opened, setOpened] = useState<Opened>({ state: 'idle' });
  const [obs, setObs] = useState<ObsCheck>({ state: 'idle' });
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const timers = useRef<number[]>([]);
  const supported = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  const stop = useCallback(() => {
    timers.current.forEach((t) => clearInterval(t));
    timers.current = [];
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);

  useEffect(() => stop, [stop]);

  const list = async () => {
    setListError(null);
    try {
      // device names only show after the camera permission was granted once
      const probe = await navigator.mediaDevices.getUserMedia({ video: true }).catch(() => null);
      probe?.getTracks().forEach((t) => t.stop());
      const all = await navigator.mediaDevices.enumerateDevices();
      const vids = all
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({
          id: d.deviceId,
          label: d.label || `Dispositivo ${i + 1}`,
          virtual: VIRTUAL.test(d.label),
        }));
      setDevices(vids);
      const real = vids.find((d) => !d.virtual) ?? vids[0];
      if (real && !picked) setPicked(real.id);
      if (!vids.length) setListError('Nenhuma placa ou câmera encontrada. A placa está ligada no USB?');
      // without the camera permission the browser hides names and ids: nothing can be opened
      else if (vids.every((d) => !d.id))
        setListError(
          'O navegador não deu permissão para a câmera, então não mostra as placas. Clique no cadeado da barra de endereço, permita a câmera e procure de novo. (O navegador dentro do app Claude bloqueia câmeras: use o Chrome ou o Edge.)',
        );
    } catch (e) {
      setListError((e as Error).message);
    }
  };

  const open = async () => {
    stop();
    setObs({ state: 'idle' });
    setOpened({ state: 'opening' });
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: { exact: picked },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 60 },
        },
      });
      stream.current = s;
      const v = video.current!;
      v.srcObject = s;
      await v.play().catch(() => undefined);
      const st = s.getVideoTracks()[0]!.getSettings();
      setOpened({ state: 'open', width: st.width ?? 0, height: st.height ?? 0, fps: null, look: null });

      // frames actually delivered per second (not the advertised rate)
      let frames = 0;
      const count = () => {
        frames++;
        if (stream.current) v.requestVideoFrameCallback?.(count);
      };
      v.requestVideoFrameCallback?.(count);
      timers.current.push(
        window.setInterval(() => {
          const fps = frames / 2;
          frames = 0;
          setOpened((o) => (o.state === 'open' ? { ...o, fps: Math.round(fps) } : o));
        }, 2000),
        window.setInterval(() => {
          if (!v.videoWidth) return;
          const look = lookAt(v, v.videoWidth, v.videoHeight);
          setOpened((o) => (o.state === 'open' ? { ...o, look } : o));
        }, 700),
      );
    } catch (e) {
      setOpened(describeError(e));
    }
  };

  const checkObs = async () => {
    const gameId = session ?? games[0]?.id;
    if (!gameId) return setObs({ state: 'error', message: 'Nenhum pack carregado.' });
    setObs({ state: 'checking' });
    try {
      const f = await api<{ frame: string; url: string }>('/calibrate/capture', {
        method: 'POST',
        body: { gameId },
      });
      const img = new Image();
      img.src = `/${f.url}?t=${Date.now()}`;
      await img.decode();
      setObs({ state: 'done', look: lookAt(img, img.naturalWidth, img.naturalHeight), url: img.src });
    } catch (e) {
      setObs({ state: 'error', message: (e as Error).message });
    }
  };

  const dev = devices?.find((d) => d.id === picked);
  const browserOk = opened.state === 'open' && opened.look?.ok === true;
  const verdict = (() => {
    if (opened.state === 'busy')
      return {
        tone: 'bad',
        text: 'Não dá: a placa só abre em um programa por vez. O detector continua lendo pelo OBS, que é o caminho certo para essa placa.',
      };
    if (!browserOk) return null;
    if (dev?.virtual)
      return {
        tone: 'warn',
        text: 'Abriu, mas isso é uma câmera virtual, não a placa. Ela mostra qualquer coisa do OBS (até um vídeo), então não serve para validar a placa (regra 1).',
      };
    if (obs.state === 'done' && obs.look.ok)
      return {
        tone: 'ok',
        text: 'Funciona: o navegador lê a placa e o OBS continua com imagem. Dá para levar o detector para o hub.',
      };
    if (obs.state === 'done' && !obs.look.ok)
      return {
        tone: 'bad',
        text: 'O navegador abriu a placa, mas o OBS ficou sem imagem: os dois não conseguem usar a placa juntos.',
      };
    return {
      tone: 'warn',
      text: 'O navegador recebe a imagem. Falta conferir o OBS: clique em “Conferir o OBS” ou olhe se a live continua com imagem.',
    };
  })();

  const report = [
    `Dispositivo: ${dev?.label ?? '—'}${dev?.virtual ? ' (virtual)' : ''}`,
    `Navegador: ${
      opened.state === 'open'
        ? `abriu ${opened.width}×${opened.height}, ${opened.fps ?? '?'} qps, imagem ${opened.look?.ok ? 'ok' : 'preta/parada'}`
        : opened.state === 'busy'
          ? 'placa em uso (NotReadableError)'
          : opened.state === 'error'
            ? `erro: ${opened.message}`
            : 'não testado'
    }`,
    `OBS: ${
      obs.state === 'done'
        ? obs.look.ok
          ? 'com imagem'
          : 'sem imagem'
        : obs.state === 'error'
          ? `erro: ${obs.message}`
          : 'não conferido'
    }`,
  ].join('\n');

  return (
    <div className="scroll page">
      <header className="page-head">
        <p className="eyebrow">Ferramentas</p>
        <h1>Teste da placa no navegador</h1>
        <p className="lead">
          Descobre se o hub consegue ler a placa de captura direto, sem pedir prints ao OBS, enquanto o OBS
          continua usando a placa na live. Nada é gravado nem enviado: o vídeo fica só nesta página.
        </p>
      </header>

      {!supported && (
        <p className="notice bad" role="alert">
          Este navegador não dá acesso a câmeras nesta página. Abra o hub em http://127.0.0.1:4777/hub/ no
          Chrome ou no Edge.
        </p>
      )}

      <section className="card step" aria-labelledby="pt-1">
        <h2 id="pt-1">
          <span className="step-n">1</span>
          Deixe o OBS aberto e mostrando a placa
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          O teste só vale com o OBS ligado e a fonte da placa na cena, do jeito que fica na live.
        </p>
      </section>

      <section className="card step" aria-labelledby="pt-2">
        <h2 id="pt-2">
          <span className="step-n">2</span>
          Escolha a placa
        </h2>
        <div className="row">
          <button type="button" className="btn" onClick={list} disabled={!supported}>
            <Icon name="camera" size={18} />
            {devices ? 'Procurar de novo' : 'Procurar placas'}
          </button>
          {devices && devices.length > 0 && (
            <>
              <label htmlFor="pt-device" className="sr-only">
                Dispositivo de vídeo
              </label>
              <select
                id="pt-device"
                className="input pt-select"
                value={picked}
                onChange={(e) => {
                  stop();
                  setOpened({ state: 'idle' });
                  setObs({ state: 'idle' });
                  setPicked(e.target.value);
                }}
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                    {d.virtual ? ' (câmera virtual)' : ''}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
        {listError && (
          <p className="notice bad" role="alert">
            {listError}
          </p>
        )}
        {dev?.virtual && (
          <p className="notice warn">
            Esse parece ser uma câmera virtual. Para o teste valer, escolha a placa de captura em si.
          </p>
        )}
      </section>

      <section className="card step" aria-labelledby="pt-3">
        <h2 id="pt-3">
          <span className="step-n">3</span>
          Abrir a placa aqui
        </h2>
        <div className="row">
          <button
            type="button"
            className="btn primary"
            onClick={open}
            disabled={!picked || opened.state === 'opening'}
          >
            <Icon name="play" size={18} />
            {opened.state === 'opening'
              ? 'Abrindo…'
              : opened.state === 'open'
                ? 'Abrir de novo'
                : 'Abrir a placa'}
          </button>
          {opened.state === 'open' && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                stop();
                setOpened({ state: 'idle' });
              }}
            >
              <Icon name="stop" size={18} />
              Fechar
            </button>
          )}
        </div>
        <video
          ref={video}
          className="pt-video"
          muted
          playsInline
          hidden={opened.state !== 'open'}
          aria-label="Imagem da placa lida pelo navegador"
        />
        {opened.state === 'open' && (
          <dl className="pt-facts" aria-live="polite">
            <div>
              <dt>Resolução</dt>
              <dd>
                {opened.width}×{opened.height}
              </dd>
            </div>
            <div>
              <dt>Quadros por segundo</dt>
              <dd>{opened.fps ?? 'medindo…'}</dd>
            </div>
            <div>
              <dt>Imagem</dt>
              <dd>{opened.look ? (opened.look.ok ? 'chegando' : 'preta ou parada') : 'olhando…'}</dd>
            </div>
          </dl>
        )}
        {(opened.state === 'busy' || opened.state === 'error') && (
          <p className={`notice ${opened.state === 'busy' ? 'bad' : 'bad'}`} role="alert">
            {opened.message}
          </p>
        )}
      </section>

      <section className="card step" aria-labelledby="pt-4">
        <h2 id="pt-4">
          <span className="step-n">4</span>
          Conferir o OBS com a placa aberta aqui
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          Pede um quadro ao OBS (pelo detector) enquanto o navegador está com a placa. Se o OBS ficar preto,
          os dois não conseguem dividir a placa. Também vale olhar a janela do OBS.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={checkObs}
            disabled={opened.state !== 'open' || obs.state === 'checking'}
          >
            <Icon name="detector" size={18} />
            {obs.state === 'checking' ? 'Pedindo ao OBS…' : 'Conferir o OBS'}
          </button>
          {opened.state !== 'open' && <span className="muted">Abra a placa no passo 3 primeiro.</span>}
        </div>
        {obs.state === 'done' && (
          <figure className="pt-obs">
            <img src={obs.url} alt="Quadro que o OBS devolveu durante o teste" />
            <figcaption>
              OBS {obs.look.ok ? 'continua com imagem' : 'ficou sem imagem (preto ou parado)'}
            </figcaption>
          </figure>
        )}
        {obs.state === 'error' && (
          <p className="notice warn" role="alert">
            Não deu para pedir o quadro ao OBS: {obs.message}. Confira na própria janela do OBS se a imagem
            continua.
          </p>
        )}
      </section>

      {verdict && (
        <section className={`card pt-verdict ${verdict.tone}`} role="status" aria-live="polite">
          <h2>Resultado</h2>
          <p style={{ margin: 0 }}>{verdict.text}</p>
          <pre className="pt-report">{report}</pre>
          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={() => navigator.clipboard?.writeText(report).catch(() => undefined)}
            >
              Copiar resultado
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
