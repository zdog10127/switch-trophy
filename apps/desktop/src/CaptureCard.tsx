import { useEffect, useRef, useState } from 'react';
import type { DetectorConfig } from '@trofeus/shared';
import { api, Icon } from '@trofeus/ui';
import { applyCaptureConfig, listVideoDevices, pumpStream, stopPump, usePump } from './capture';

/**
 * "Placa de captura": the hub opens the card itself and hands the frames to the detector. OBS keeps only
 * the overlay for the live (and, optionally, the Replay Buffer).
 */
export function CaptureCard({
  config,
  onSaved,
}: {
  config: DetectorConfig | null;
  onSaved: (c: DetectorConfig) => void;
}) {
  const pump = usePump();
  const [devices, setDevices] = useState<{ id: string; label: string; virtual: boolean }[] | null>(null);
  const [picked, setPicked] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const browser = config?.frameSource !== 'obs';

  useEffect(() => {
    if (config?.captureDeviceId) setPicked((p) => p || config.captureDeviceId);
  }, [config?.captureDeviceId]);

  // live preview of the same stream the pump sends (no second open of the card)
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const s = pump.state === 'on' || pump.state === 'black' ? pumpStream() : null;
    if (v.srcObject !== s) v.srcObject = s;
    if (s) v.play().catch(() => undefined);
  }, [pump]);

  const find = async () => {
    setError(null);
    try {
      const list = await listVideoDevices();
      setDevices(list);
      if (!list.length) {
        setError(
          'Nenhuma placa apareceu. Ela está ligada no USB? Se o navegador pediu a câmera, permita (cadeado na barra de endereço).',
        );
        return;
      }
      setPicked((p) => (list.some((d) => d.id === p) ? p : (list.find((d) => !d.virtual) ?? list[0])!.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const save = async (body: Partial<DetectorConfig>) => {
    setSaving(true);
    setError(null);
    try {
      const c = await api<DetectorConfig>('/detector/config', { method: 'PUT', body });
      onSaved(c);
      applyCaptureConfig(c);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const turnOn = () => {
    const d = devices?.find((x) => x.id === picked);
    void save({
      frameSource: 'browser',
      captureDeviceId: picked,
      captureDeviceLabel: d?.label ?? config?.captureDeviceLabel ?? '',
    });
  };

  const dev = devices?.find((d) => d.id === picked);
  const label = pump.state === 'off' ? config?.captureDeviceLabel : pump.label;

  return (
    <section className="card" aria-labelledby="cap-h">
      <h2 id="cap-h">Placa de captura</h2>
      <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
        O hub abre a placa direto e manda a imagem para o detector, neste PC. O OBS fica só com o overlay da
        live. Deixe o hub aberto enquanto joga (pode ficar minimizado).
      </p>

      {!browser && (
        <p className="notice warn">
          Hoje o detector está lendo pelo OBS (modo antigo). Escolha a placa abaixo e clique em “Ligar a
          placa” para passar a ler pelo hub.
        </p>
      )}

      <div className="row">
        <button type="button" className="btn" onClick={find}>
          <Icon name="camera" size={18} />
          {devices ? 'Procurar de novo' : 'Procurar placas'}
        </button>
        {devices && devices.length > 0 && (
          <>
            <label htmlFor="cap-device" className="sr-only">
              Placa de captura
            </label>
            <select
              id="cap-device"
              className="input cap-select"
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                  {d.virtual ? ' (câmera virtual: não vale)' : ''}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      {dev?.virtual && (
        <p className="notice warn">
          Isso é uma câmera virtual, não a placa. Ela mostra qualquer coisa de outro programa, então o
          detector recusa. Escolha a placa de captura.
        </p>
      )}

      <div className="row">
        <button
          type="button"
          className="btn primary"
          onClick={turnOn}
          disabled={!picked || saving || pump.state === 'starting'}
        >
          <Icon name="play" size={18} />
          {pump.state === 'starting'
            ? 'Abrindo a placa…'
            : pump.state === 'on' || pump.state === 'black'
              ? 'Trocar / religar'
              : 'Ligar a placa'}
        </button>
        {pump.state !== 'off' && (
          <button
            type="button"
            className="btn"
            disabled={saving}
            onClick={() => {
              stopPump();
              void save({ captureDeviceId: '' });
            }}
          >
            <Icon name="stop" size={18} />
            Desligar
          </button>
        )}
      </div>

      <video
        ref={video}
        className="cap-video"
        muted
        playsInline
        hidden={pump.state !== 'on' && pump.state !== 'black'}
        aria-label="Imagem da placa que o detector está lendo"
      />

      <p className={`cap-status ${pump.state}`} role="status" aria-live="polite">
        {pump.state === 'on' &&
          `Lendo ${label} (${pump.mode}): ${pump.width}×${pump.height}, mandando ${pump.fps} quadros por segundo ao detector.`}
        {pump.state === 'starting' &&
          `Abrindo ${label}${pump.mode ? ` no formato ${pump.mode}` : ''}… (se a imagem vier preta, tento outro formato sozinho)`}
        {pump.state === 'off' &&
          (config?.captureDeviceId
            ? `Placa escolhida: ${label || 'sem nome'}. Clique em “Ligar a placa”.`
            : 'Nenhuma placa ligada. Procure, escolha e ligue.')}
        {(pump.state === 'busy' || pump.state === 'error' || pump.state === 'black') && pump.message}
      </p>
      {error && (
        <p className="notice bad" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
