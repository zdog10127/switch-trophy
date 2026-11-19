import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameIdentify } from '@trofeus/shared';
import { api, Icon } from '@trofeus/ui';

type Box = [number, number, number, number];

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : 'sem data');

/**
 * "Reconhecer o jogo": names the detector looks for on the Switch HOME menu / title screen, and marks of
 * the game's own menu taught from a captured frame. With them the active album switches by itself.
 */
export function MenuIdentify({
  gameId,
  gameTitle,
  frame,
  box,
  onSaved,
  onError,
}: {
  gameId: string;
  gameTitle: string;
  frame: { name: string; url: string } | null;
  box: Box | null;
  onSaved: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [info, setInfo] = useState<GameIdentify | null>(null);
  const [texts, setTexts] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  // the parent passes new callbacks every render; loading must not follow them
  const errorRef = useRef(onError);
  errorRef.current = onError;

  const load = useCallback(async () => {
    const v = await api<GameIdentify>(`/games/${gameId}/identify`);
    setInfo(v);
    setTexts(v.texts.join('\n'));
  }, [gameId]);

  useEffect(() => {
    load().catch((e: Error) => errorRef.current(e.message));
  }, [load]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const list = texts
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => t.length >= 4);
  const dirty = info !== null && list.join('\n') !== info.texts.join('\n');

  const saveTexts = () =>
    run('nomes', async () => {
      const v = await api<GameIdentify>(`/games/${gameId}/identify/texts`, {
        method: 'PUT',
        body: { texts: list },
      });
      setInfo(v);
      setTexts(v.texts.join('\n'));
      onSaved(`Nomes de ${gameTitle} salvos. O detector procura por eles no menu do Switch.`);
    });

  const teach = () =>
    run('ensinar', async () => {
      if (!frame || !box) return;
      const v = await api<GameIdentify>('/calibrate/save-menu', {
        method: 'POST',
        body: { gameId, frame: frame.name, box },
      });
      setInfo(v);
      onSaved(
        `Menu de ${gameTitle} aprendido. Quando ele aparecer na placa, o álbum de ${gameTitle} vira o ativo sozinho.`,
      );
    });

  const remove = (index: number) =>
    run(`remover-${index}`, async () => {
      setInfo(await api<GameIdentify>(`/games/${gameId}/identify/marks/${index}`, { method: 'DELETE' }));
    });

  return (
    <section className="card step" aria-labelledby="ident-h">
      <h2 id="ident-h">
        <span className="step-n" aria-hidden="true">
          <Icon name="alvo" size={16} />
        </span>
        Reconhecer {gameTitle} sozinho
      </h2>
      <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
        Quando o menu do jogo aparece na placa, o detector descobre qual é o jogo e continua os selos no álbum
        certo. Ele procura o nome escrito no menu do Switch (ou na tela-título) e, se você ensinar, o desenho
        do menu do próprio jogo.
      </p>

      <label htmlFor="ident-texts" className="field-label">
        Nomes que aparecem escritos (um por linha)
      </label>
      <textarea
        id="ident-texts"
        className="input"
        rows={2}
        value={texts}
        onChange={(e) => setTexts(e.target.value)}
      />
      <div className="row">
        <button type="button" className="btn" onClick={saveTexts} disabled={!dirty || !!busy}>
          <Icon name="salvar" size={18} />
          {busy === 'nomes' ? 'Salvando…' : 'Salvar nomes'}
        </button>
        {info && !info.customTexts && <span className="muted">Usando o título do pack.</span>}
      </div>

      <h3 className="sub-h">Menu do jogo</h3>
      {info && info.marks.length > 0 ? (
        <ul className="mark-list">
          {info.marks.map((m) => (
            <li key={m.index}>
              <Icon name={m.local ? 'camera' : 'upload'} size={16} />
              <span>
                Marca {m.index + 1} ·{' '}
                {m.from ? `importada (${m.from.replace('github:', '@')})` : 'feita aqui'} · {fmtDate(m.at)}
              </span>
              <button
                type="button"
                className="btn small"
                onClick={() => remove(m.index)}
                disabled={!!busy}
                aria-label={`Remover marca ${m.index + 1} do menu`}
              >
                Remover
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Nenhuma marca ainda. Capture o menu do jogo no passo 2, marque o logo ou o título com o “Recorte” no
          passo 3 e clique abaixo.
        </p>
      )}
      <div className="row">
        <button type="button" className="btn primary" onClick={teach} disabled={!frame || !box || !!busy}>
          <Icon name="camera" size={18} />
          {busy === 'ensinar' ? 'Aprendendo…' : 'Usar o recorte como menu deste jogo'}
        </button>
        {(!frame || !box) && <span className="muted">Precisa de um quadro e de um recorte marcado.</span>}
      </div>
    </section>
  );
}
