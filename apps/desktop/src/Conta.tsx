import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { ProfileExport } from '@trofeus/shared';
import {
  api,
  deleteProfile,
  findProfileGist,
  Icon,
  loadSession,
  loginUrl,
  saveProfile,
  saveSession,
  type GithubSession,
} from '@trofeus/ui';

/** Hub-side account settings, kept in this browser (local machine only). */
export interface AccountConfig {
  workerUrl: string;
  siteUrl: string;
  autoSync: boolean;
  publicGist: boolean;
}

const CONFIG_KEY = 'trofeus.account';
const DEFAULTS: AccountConfig = { workerUrl: '', siteUrl: '', autoSync: true, publicGist: true };

export function loadAccountConfig(): AccountConfig {
  try {
    return {
      ...DEFAULTS,
      ...(JSON.parse(localStorage.getItem(CONFIG_KEY) ?? '{}') as Partial<AccountConfig>),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function saveAccountConfig(c: AccountConfig) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
  } catch {
    /* ignore */
  }
}

/** The hub's own address, without any fragment, for the login round trip. */
export const HUB_RETURN = () => `${location.origin}${location.pathname}?conta`;

export function publicProfileUrl(
  cfg: AccountConfig,
  login: string,
  gistId: string | null,
  isPublic: boolean,
) {
  if (!cfg.siteUrl) return null;
  const u = new URL(cfg.siteUrl);
  if (isPublic) u.searchParams.set('u', login);
  else if (gistId) u.searchParams.set('gist', gistId);
  else return null;
  return u.toString();
}

/** Uploads the current profile to the user's gist. Shared by the page and the auto-sync. */
export async function syncNow(session: GithubSession, cfg: AccountConfig) {
  const profile = await api<ProfileExport>('/export');
  return saveProfile(session, profile, { public: cfg.publicGist });
}

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function Conta({
  session,
  onSession,
  lastSync,
  onSynced,
}: {
  session: GithubSession | null;
  onSession: (s: GithubSession | null) => void;
  lastSync: { at: string; error?: string } | null;
  onSynced: (r: { at: string; error?: string }) => void;
}) {
  const [cfg, setCfg] = useState<AccountConfig>(loadAccountConfig);
  const [form, setForm] = useState({ workerUrl: cfg.workerUrl, siteUrl: cfg.siteUrl });
  const [gist, setGist] = useState<{ id: string; url: string; public: boolean; updated: string } | null>(
    null,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const update = (next: Partial<AccountConfig>) => {
    const c = { ...cfg, ...next };
    setCfg(c);
    saveAccountConfig(c);
  };

  const refreshGist = useCallback(async () => {
    if (!session) return setGist(null);
    try {
      const g = await findProfileGist(session.token);
      setGist(g ? { id: g.id, url: g.html_url, public: g.public, updated: g.updated_at } : null);
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
    }
  }, [session]);

  useEffect(() => {
    refreshGist();
  }, [refreshGist, lastSync?.at]);

  const saveConfig = (e: FormEvent) => {
    e.preventDefault();
    try {
      const w = form.workerUrl.trim() ? new URL(form.workerUrl.trim()).toString() : '';
      const s = form.siteUrl.trim() ? new URL(form.siteUrl.trim()).toString() : '';
      update({ workerUrl: w, siteUrl: s });
      setNotice({ ok: true, text: 'Endereços salvos.' });
    } catch {
      setNotice({ ok: false, text: 'Endereço inválido: use o endereço completo, começando com https://' });
    }
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const send = () =>
    run('enviar', async () => {
      if (!session) return;
      try {
        const r = await syncNow(session, cfg);
        onSynced({ at: new Date().toISOString() });
        setNotice({ ok: true, text: r.created ? 'Perfil criado no seu GitHub.' : 'Perfil atualizado.' });
      } catch (e) {
        onSynced({ at: new Date().toISOString(), error: (e as Error).message });
        throw e;
      }
    });

  const remove = () =>
    run('apagar', async () => {
      if (!session) return;
      if (!confirmDelete) {
        setConfirmDelete(true);
        return;
      }
      setConfirmDelete(false);
      const ok = await deleteProfile(session);
      setGist(null);
      setNotice({ ok: true, text: ok ? 'Perfil apagado do GitHub.' : 'Não havia perfil publicado.' });
    });

  const download = () =>
    run('baixar', async () => {
      const profile = await api<ProfileExport>('/export');
      const blob = new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'perfil.json';
      a.click();
      URL.revokeObjectURL(a.href);
    });

  const logout = () => {
    saveSession(null);
    onSession(null);
    setGist(null);
  };

  const shareUrl = session
    ? publicProfileUrl(cfg, session.login, gist?.id ?? null, gist?.public ?? cfg.publicGist)
    : null;
  const configured = !!cfg.workerUrl;

  return (
    <div className="scroll page">
      <div>
        <h1>Conta</h1>
        <p className="lead">
          Entre com o GitHub para publicar seus troféus. Eles ficam num Gist da sua conta, em JSON, e o site
          mostra o perfil com álbuns e gráficos. Os prints de prova não saem deste PC.
        </p>
      </div>

      <div className="cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <section className="card">
          <h2>GitHub</h2>
          {!session ? (
            <>
              <p style={{ margin: 0, lineHeight: 1.5 }}>
                {configured
                  ? 'Você vai para o GitHub autorizar o acesso aos seus gists e volta para cá.'
                  : 'Primeiro preencha o endereço do login em Endereços, mais abaixo (veja o guia docs/CONTAS.md).'}
              </p>
              <div className="row">
                <button
                  type="button"
                  className="btn primary"
                  disabled={!configured}
                  onClick={() => {
                    location.href = loginUrl(cfg.workerUrl, HUB_RETURN());
                  }}
                >
                  <Icon name="perfil" size={18} />
                  Entrar com GitHub
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="row" style={{ gap: 12, flexWrap: 'nowrap' }}>
                <img src={session.avatar} alt="" width={48} height={48} style={{ borderRadius: '50%' }} />
                <div>
                  <div style={{ fontWeight: 700 }}>{session.name ?? session.login}</div>
                  <div className="muted">@{session.login}</div>
                </div>
              </div>
              <div className="row">
                <button type="button" className="btn primary" onClick={send} disabled={!!busy}>
                  <Icon name="upload" size={18} />
                  {busy === 'enviar' ? 'Enviando…' : 'Enviar troféus agora'}
                </button>
                <button type="button" className="btn" onClick={logout}>
                  Sair
                </button>
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={cfg.autoSync}
                  onChange={(e) => update({ autoSync: e.target.checked })}
                />
                Enviar sozinho depois de cada conquista (com o hub aberto)
              </label>
              <p className="muted" style={{ margin: 0 }} aria-live="polite">
                {lastSync
                  ? lastSync.error
                    ? `Último envio falhou (${fmt(lastSync.at)}): ${lastSync.error}`
                    : `Último envio: ${fmt(lastSync.at)}`
                  : 'Nenhum envio nesta sessão.'}
              </p>
            </>
          )}
        </section>

        <section className="card">
          <h2>Perfil publicado</h2>
          {session && gist ? (
            <>
              <dl className="facts-dark">
                <dt>Visibilidade</dt>
                <dd>{gist.public ? 'Público (aparece no seu GitHub)' : 'Secreto (só com o link)'}</dd>
                <dt>Atualizado</dt>
                <dd>{fmt(gist.updated)}</dd>
                <dt>Arquivo</dt>
                <dd>
                  <a href={gist.url} target="_blank" rel="noreferrer" style={{ color: '#8db4ff' }}>
                    ver o JSON no GitHub
                  </a>
                </dd>
              </dl>
              {shareUrl ? (
                <div className="row">
                  <code style={{ flex: 1, minWidth: 0 }}>{shareUrl}</code>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      navigator.clipboard
                        ?.writeText(shareUrl)
                        .then(() => setNotice({ ok: true, text: 'Link copiado.' }))
                    }
                  >
                    Copiar link
                  </button>
                </div>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  Preencha o endereço do site para ter o link do perfil.
                </p>
              )}
              <div className="row">
                <button
                  type="button"
                  className={`btn${confirmDelete ? ' danger' : ''}`}
                  onClick={remove}
                  disabled={!!busy}
                >
                  {confirmDelete ? 'Confirmar: apagar do GitHub' : 'Apagar perfil publicado'}
                </button>
                {confirmDelete && (
                  <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
                    Cancelar
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <p style={{ margin: 0, lineHeight: 1.5 }}>
                {session
                  ? 'Ainda não há perfil publicado. Escolha a visibilidade e envie.'
                  : 'Entre com o GitHub para publicar.'}
              </p>
              <fieldset className="radio-row" disabled={!session}>
                <legend className="muted">Visibilidade do primeiro envio</legend>
                <label className="check">
                  <input
                    type="radio"
                    name="vis"
                    checked={cfg.publicGist}
                    onChange={() => update({ publicGist: true })}
                  />
                  Público: qualquer um acha pelo seu usuário do GitHub
                </label>
                <label className="check">
                  <input
                    type="radio"
                    name="vis"
                    checked={!cfg.publicGist}
                    onChange={() => update({ publicGist: false })}
                  />
                  Secreto: só quem tiver o link
                </label>
              </fieldset>
              <p className="muted" style={{ margin: 0 }}>
                O GitHub não deixa mudar isso depois (dá para apagar e enviar de novo).
              </p>
            </>
          )}
        </section>
      </div>

      <section className="card" style={{ maxWidth: 760 }}>
        <h2>Arquivo do perfil</h2>
        <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
          O mesmo JSON que vai para o Gist. Dá para abrir no site sem GitHub (botão “abra um arquivo” na
          página inicial) ou guardar como cópia.
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={download} disabled={!!busy}>
            <Icon name="salvar" size={18} />
            Baixar perfil.json
          </button>
        </div>
      </section>

      <form className="card" onSubmit={saveConfig} style={{ maxWidth: 760 }}>
        <h2>Endereços</h2>
        <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
          O site (pasta <code>apps/site</code>) e o login (pasta <code>apps/site/api</code>) ficam juntos na
          Vercel. No login, use o endereço do site com <code>/api</code> no fim. O passo a passo está em{' '}
          <code>docs/CONTAS.md</code>.
        </p>
        <div className="form-grid">
          <label htmlFor="acc-worker">Login</label>
          <input
            id="acc-worker"
            className="input"
            placeholder="https://SEU-SITE.vercel.app/api"
            value={form.workerUrl}
            onChange={(e) => setForm({ ...form, workerUrl: e.target.value })}
          />
          <label htmlFor="acc-site">Site do perfil</label>
          <input
            id="acc-site"
            className="input"
            placeholder="https://SEU-SITE.vercel.app/"
            value={form.siteUrl}
            onChange={(e) => setForm({ ...form, siteUrl: e.target.value })}
          />
        </div>
        <div className="row">
          <button type="submit" className="btn primary">
            Salvar
          </button>
        </div>
      </form>

      {notice && (
        <p role="status" className={`notice ${notice.ok ? 'ok' : 'bad'}`}>
          {notice.text}
        </p>
      )}
    </div>
  );
}

export { loadSession };
