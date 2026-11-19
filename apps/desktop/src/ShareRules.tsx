import { useState } from 'react';
import type { SharedRules } from '@trofeus/shared';
import { api, fetchRules, Icon, publishRules, type GithubSession } from '@trofeus/ui';

type Exported = SharedRules & { skipped: number };

/**
 * Share a game's detection rules on GitHub and import someone else's. Only rules without game art go:
 * text rules and the fingerprint of image rules. Imported rules ask for confirmation until accepted twice.
 */
export function ShareRules({
  gameId,
  gameTitle,
  github,
  onImported,
  onError,
}: {
  gameId: string;
  gameTitle: string;
  github: GithubSession | null;
  onImported: (text: string) => Promise<void>;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [source, setSource] = useState('');
  const [published, setPublished] = useState<{ url: string; count: number; skipped: number } | null>(null);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const publish = () =>
    run('publicar', async () => {
      if (!github) return;
      const file = await api<Exported>(
        `/games/${gameId}/rules/export?owner=${encodeURIComponent(github.login)}`,
      );
      if (file.rules.length === 0) {
        onError('Este jogo ainda não tem regras para compartilhar (regras de texto ou de imagem).');
        return;
      }
      const { skipped, ...rules } = file;
      const r = await publishRules(github, rules);
      setPublished({ url: r.url, count: rules.rules.length, skipped });
    });

  const download = () =>
    run('baixar', async () => {
      const file = await api<Exported>(`/games/${gameId}/rules/export`);
      const rules: SharedRules = { ...file };
      delete (rules as Partial<Exported>).skipped;
      const blob = new Blob([JSON.stringify(rules, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `trofeus-regras-${gameId}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

  const importRules = () =>
    run('importar', async () => {
      const file = await fetchRules(source, gameId, github?.token ?? null);
      const r = await api<{
        imported: string[];
        skipped: { seloId: string; reason: string }[];
        menuMarks?: number;
      }>(`/games/${gameId}/rules/import`, { method: 'POST', body: file });
      const who = file.owner ? ` de @${file.owner}` : '';
      const parts = [
        r.imported.length === 1 ? '1 regra importada' : `${r.imported.length} regras importadas`,
      ];
      if (r.skipped.length) parts.push(`${r.skipped.length} ignoradas (selos que já têm regra sua)`);
      if (r.menuMarks) parts.push('o menu do jogo, para reconhecê-lo sozinho');
      await onImported(
        `${parts.join(', ')}${who}. Elas pedem confirmação no celular até você aceitar 2 vezes cada uma.`,
      );
      setSource('');
    });

  return (
    <section className="card step" aria-labelledby="share-h">
      <h2 id="share-h">
        <span className="step-n" aria-hidden="true">
          <Icon name="upload" size={16} />
        </span>
        Compartilhar regras de {gameTitle}
      </h2>
      <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
        Vão só as regras sem imagem do jogo: as de texto e a “impressão digital” das de imagem (um resumo que
        reconhece a tela mas não vira a imagem de volta). Quem importa recebe as regras pedindo confirmação.
      </p>
      <div className="row">
        <button type="button" className="btn primary" onClick={publish} disabled={!github || !!busy}>
          <Icon name="upload" size={18} />
          {busy === 'publicar' ? 'Publicando…' : 'Publicar no meu GitHub'}
        </button>
        <button type="button" className="btn" onClick={download} disabled={!!busy}>
          <Icon name="salvar" size={18} />
          {busy === 'baixar' ? 'Gerando…' : 'Baixar arquivo'}
        </button>
        {!github && <span className="muted">Entre com o GitHub em Conta para publicar.</span>}
      </div>
      {published && (
        <p className="muted" role="status" style={{ margin: 0 }}>
          {published.count} regras publicadas
          {published.skipped
            ? ` (${published.skipped} de imagem antigas ficaram de fora: recalibre para incluir)`
            : ''}
          . Outras pessoas importam com o seu usuário do GitHub ou com o link:{' '}
          <a href={published.url} target="_blank" rel="noreferrer">
            {published.url}
          </a>
        </p>
      )}
      <label htmlFor="share-src" className="field-label">
        Importar de: usuário do GitHub, link de gist ou link “raw” de um repositório
      </label>
      <div className="row">
        <input
          id="share-src"
          className="input"
          style={{ flex: 1, minWidth: 220 }}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder="ex.: fulano ou https://gist.github.com/…"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="button" className="btn" onClick={importRules} disabled={!source.trim() || !!busy}>
          <Icon name="check" size={18} />
          {busy === 'importar' ? 'Importando…' : 'Importar regras'}
        </button>
      </div>
    </section>
  );
}
