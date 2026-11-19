import { useEffect, useRef, useState } from 'react';
import { Icon } from '@trofeus/ui';

/** Frames per second assumed for the "one frame" buttons (Switch clips and most VODs are 30 or 60). */
const STEP = 1 / 30;
/** Frames wider than this are scaled down before upload (the detector works at 1920×1080 or less). */
const MAX_W = 1920;

const fmtTime = (s: number) => {
  if (!Number.isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec.toFixed(2).padStart(5, '0')}`;
};

/**
 * "Calibrar com vídeo": opens a gameplay recording from this PC (a past live, a Switch clip), lets the user
 * step to the exact moment of a selo and hands that frame over as a PNG data URL. Nothing leaves the PC:
 * the video is read by the browser and only the chosen frame goes to the local server.
 */
export function VideoFrames({
  busy,
  onFrame,
  onError,
}: {
  busy: boolean;
  onFrame: (image: string, label: string) => void;
  onError: (text: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<{ url: string; name: string } | null>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // free the object URL when the video changes or the section goes away
  useEffect(() => () => (src ? URL.revokeObjectURL(src.url) : undefined), [src]);

  const open = (file: File) => {
    setTime(0);
    setDuration(0);
    setSrc({ url: URL.createObjectURL(file), name: file.name });
  };

  const seek = (delta: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = Math.min(Math.max(0, v.currentTime + delta), v.duration || 0);
  };

  const grab = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return onError('O vídeo ainda não carregou. Espere a imagem aparecer.');
    v.pause();
    const scale = Math.min(1, MAX_W / v.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return onError('Não deu para ler o quadro do vídeo.');
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    onFrame(canvas.toDataURL('image/png'), `${src?.name ?? 'vídeo'} em ${fmtTime(v.currentTime)}`);
  };

  return (
    <div className="video-frames">
      <div className="row">
        <button type="button" className="btn" onClick={() => input.current?.click()} disabled={busy}>
          <Icon name="play" size={18} />
          {src ? 'Abrir outro vídeo' : 'Abrir vídeo da gameplay'}
        </button>
        <span className="muted">MP4 ou WebM: uma live gravada, um clipe do Switch…</span>
        <input
          ref={input}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) open(f);
            e.target.value = '';
          }}
        />
      </div>

      {src && (
        <>
          <video
            ref={video}
            className="video-frames-player"
            src={src.url}
            controls
            muted
            preload="auto"
            aria-label={`Vídeo ${src.name}`}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (Number.isFinite(v.duration)) return setDuration(v.duration);
              // WebM written by a browser/recorder has no duration until the end is read: jump there once
              const done = () => {
                if (!Number.isFinite(v.duration)) return;
                v.removeEventListener('durationchange', done);
                setDuration(v.duration);
                v.currentTime = 0;
              };
              v.addEventListener('durationchange', done);
              v.currentTime = 1e101;
            }}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onSeeked={(e) => setTime(e.currentTarget.currentTime)}
            onError={() =>
              onError(
                'Este vídeo não abre aqui. Use MP4 (H.264) ou WebM; no OBS, Arquivo → Remux de gravações converte MKV em MP4.',
              )
            }
          />
          <div className="video-frames-bar">
            <span className="video-frames-time" aria-live="off">
              {fmtTime(time)} / {fmtTime(duration)}
            </span>
            <div className="segmented" role="group" aria-label="Avançar ou voltar no vídeo">
              <button type="button" className="btn" onClick={() => seek(-5)} aria-label="Voltar 5 segundos">
                −5 s
              </button>
              <button type="button" className="btn" onClick={() => seek(-1)} aria-label="Voltar 1 segundo">
                −1 s
              </button>
              <button type="button" className="btn" onClick={() => seek(-STEP)} aria-label="Voltar 1 quadro">
                −1 quadro
              </button>
              <button type="button" className="btn" onClick={() => seek(STEP)} aria-label="Avançar 1 quadro">
                +1 quadro
              </button>
              <button type="button" className="btn" onClick={() => seek(1)} aria-label="Avançar 1 segundo">
                +1 s
              </button>
              <button type="button" className="btn" onClick={() => seek(5)} aria-label="Avançar 5 segundos">
                +5 s
              </button>
            </div>
            <button type="button" className="btn primary" onClick={grab} disabled={busy}>
              <Icon name="camera" size={18} />
              Usar este quadro
            </button>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Ache o momento do selo, ajuste quadro a quadro e clique em “Usar este quadro”. O vídeo continua
            aberto para o próximo selo; ele é lido só neste PC.
          </p>
        </>
      )}
    </div>
  );
}
