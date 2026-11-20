import { useEffect, useId, useState } from 'react';
import { api, Icon } from '@trofeus/ui';

export interface AutoPackResult {
  created: boolean;
  gameId: string;
  title: string;
  source: string;
  selos: number;
  warning?: string;
}

/**
 * "Álbum novo": makes a pack for a game that has none (POST /api/packs/auto-generate). Only the name
 * leaves the PC, and only when a language model is configured; otherwise the generic selos are used.
 * When the detector saw a title it does not know, it shows up here as a suggestion.
 */
export function NewAlbum({
  suggestion,
  onDismiss,
  onCreated,
  onError,
}: {
  suggestion: string | null;
  onDismiss: () => void;
  onCreated: (r: AutoPackResult) => void;
  onError: (text: string) => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const id = useId();

  useEffect(() => {
    if (suggestion) {
      setName(suggestion);
      setOpen(true);
    }
  }, [suggestion]);

  const create = async () => {
    const gameName = name.trim();
    if (gameName.length < 3) return;
    setBusy(true);
    try {
      const r = await api<AutoPackResult>('/packs/auto-generate', { method: 'POST', body: { gameName } });
      setName('');
      setOpen(false);
      onDismiss();
      onCreated(r);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="new-album" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <Icon name="mais" size={14} />
        Álbum novo
        {suggestion && <span className="new-album-dot" aria-label="tem sugestão" />}
      </summary>
      <div className="new-album-panel">
        {suggestion && (
          <p className="new-album-hint" role="status">
            Vi “{suggestion}” na tela e não tenho álbum dele.
          </p>
        )}
        <label htmlFor={id} className="field-label">
          Nome do jogo
        </label>
        <input
          id={id}
          className="input"
          value={name}
          maxLength={120}
          placeholder="Ex.: Hollow Knight Silksong"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') create();
          }}
          autoComplete="off"
        />
        <div className="row">
          <button
            type="button"
            className="btn primary small"
            onClick={create}
            disabled={busy || name.trim().length < 3}
          >
            {busy ? 'Criando… (pode levar 1 min)' : 'Criar álbum'}
          </button>
          {suggestion && (
            <button type="button" className="btn small" onClick={onDismiss} disabled={busy}>
              Agora não
            </button>
          )}
        </div>
        <p className="muted new-album-note">
          24 selos com palavras-chave lidas na tela inteira. Só o nome do jogo vai para o modelo de linguagem
          configurado (Ollama neste PC, ou sua chave da Anthropic/OpenAI).
        </p>
      </div>
    </details>
  );
}
