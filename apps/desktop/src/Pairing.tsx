import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '@trofeus/ui';

interface PairingInfo {
  lan: boolean;
  token: string;
  urls: string[];
}

export function Pairing() {
  const [info, setInfo] = useState<PairingInfo | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);

  useEffect(() => {
    api<PairingInfo>('/pairing').then(setInfo, (e: Error) => setError(e.message));
  }, []);

  const url = info?.urls[0];
  useEffect(() => {
    if (!url) {
      setQr(null);
      return;
    }
    QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }).then(setQr, () =>
      setQr(null),
    );
  }, [url]);

  const rotate = async () => {
    if (!confirmRotate) {
      setConfirmRotate(true);
      return;
    }
    setConfirmRotate(false);
    try {
      setInfo(await api<PairingInfo>('/pairing/rotate', { method: 'POST', body: {} }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="scroll page">
      <div>
        <h1>Celular</h1>
        <p className="lead">Use o painel no celular para colar e desfazer selos durante a live.</p>
      </div>
      {error && <p className="lead">Não deu para carregar: {error}</p>}

      {info && !info.lan && (
        <section className="card" style={{ maxWidth: 640 }}>
          <h2>Rede local desligada</h2>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            Por segurança, o servidor só aceita conexões deste PC. Para usar o celular, feche o servidor e
            abra de novo com:
          </p>
          <p style={{ margin: 0 }}>
            <code>pnpm start:lan</code>
          </p>
          <p className="muted" style={{ margin: 0 }}>
            O Windows pode pedir para liberar o Node no firewall: permita só em redes privadas. Enquanto isso,
            o painel funciona neste PC em <code>http://127.0.0.1:4777/panel/</code>.
          </p>
        </section>
      )}

      {info?.lan && (
        <div className="cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
          <section className="card" style={{ alignItems: 'center', textAlign: 'center' }}>
            <h2>Aponte a câmera do celular</h2>
            {qr ? (
              <div
                className="qr"
                role="img"
                aria-label="QR code com o link do painel"
                dangerouslySetInnerHTML={{ __html: qr }}
              />
            ) : (
              <p className="muted">Nenhum endereço de rede local encontrado. O PC está conectado ao Wi-Fi?</p>
            )}
            <p className="muted" style={{ margin: 0 }}>
              O celular precisa estar no mesmo Wi-Fi que este PC.
            </p>
          </section>
          <section className="card">
            <h2>Ou digite o link</h2>
            {info.urls.map((u) => (
              <code key={u}>{u}</code>
            ))}
            <h2 style={{ marginTop: 10 }}>Token</h2>
            <p style={{ margin: 0 }}>
              <code>{info.token}</code>
            </p>
            <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
              Quem tiver o link consegue colar selos. Se você mostrou o QR na live ou perdeu o celular, troque
              o token: celulares pareados antes precisam escanear de novo.
            </p>
            <div className="row">
              <button type="button" className={`btn${confirmRotate ? ' primary' : ''}`} onClick={rotate}>
                {confirmRotate ? 'Confirmar troca do token' : 'Trocar token'}
              </button>
              {confirmRotate && (
                <button type="button" className="btn" onClick={() => setConfirmRotate(false)}>
                  Cancelar
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
