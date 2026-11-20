import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  DETECTOR_LABEL,
  RARITY_LABEL,
  TONE_COLOR,
  type CandidateView,
  type DetectorConfig,
  type DetectorStatus,
} from '@trofeus/shared';
import { api, Selo } from '@trofeus/ui';
import type { DataVersion } from './App';
import { CaptureCard } from './CaptureCard';

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR');

export function Detector({ status, version }: { status: DetectorStatus | null; version: DataVersion }) {
  const [config, setConfig] = useState<DetectorConfig | null>(null);
  const [form, setForm] = useState({
    frameSource: 'browser' as 'browser' | 'obs',
    obsHost: '',
    obsPort: '4455',
    source: '',
    fps: '3',
    autostart: false,
    learn: true,
    autoGame: true,
    autoPack: true,
    keywords: true,
    keywordInterval: '1.5',
    completionTerms: '',
    aiJudge: false,
    aiProvider: 'anthropic' as 'anthropic' | 'ollama',
    aiModel: '',
    aiInterval: '8',
    aiConfirm: false,
    confirmLater: true,
    autoSaveReplay: false,
  });
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<CandidateView[]>([]);

  const loadConfig = useCallback(async () => {
    const c = await api<DetectorConfig>('/detector/config');
    setConfig(c);
    setForm({
      frameSource: c.frameSource,
      obsHost: c.obsHost,
      obsPort: String(c.obsPort),
      source: c.source,
      fps: String(c.fps),
      autostart: c.autostart,
      learn: c.learn,
      autoGame: c.autoGame,
      autoPack: c.autoPack,
      keywords: c.keywords,
      keywordInterval: String(c.keywordInterval),
      completionTerms: c.completionTerms.join(', '),
      aiJudge: c.aiJudge,
      aiProvider: c.aiProvider,
      aiModel: c.aiModel,
      aiInterval: String(c.aiInterval),
      aiConfirm: c.aiConfirm,
      confirmLater: c.confirmLater,
      autoSaveReplay: c.autoSaveReplay,
    });
  }, []);

  const loadCandidates = useCallback(async () => {
    setCandidates(await api<CandidateView[]>('/candidates?status=pending'));
  }, []);

  useEffect(() => {
    loadConfig().catch((e: Error) => setNotice({ ok: false, text: e.message }));
  }, [loadConfig]);

  useEffect(() => {
    loadCandidates().catch(() => undefined);
  }, [loadCandidates, version.n, version.candidates]);

  useEffect(() => {
    const pull = () => api<string[]>('/detector/logs').then(setLogs, () => undefined);
    pull();
    const t = setInterval(pull, 2000);
    return () => clearInterval(t);
  }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const body: Record<string, unknown> = {
        frameSource: form.frameSource,
        obsHost: form.obsHost.trim(),
        obsPort: Number(form.obsPort),
        source: form.source.trim(),
        fps: Number(form.fps),
        autostart: form.autostart,
        learn: form.learn,
        autoGame: form.autoGame,
        autoPack: form.autoPack,
        keywords: form.keywords,
        keywordInterval: Number(form.keywordInterval),
        completionTerms: form.completionTerms
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length >= 2),
        aiJudge: form.aiJudge,
        aiProvider: form.aiProvider,
        aiModel: form.aiModel.trim(),
        aiInterval: Number(form.aiInterval),
        aiConfirm: form.aiConfirm,
        confirmLater: form.confirmLater,
        autoSaveReplay: form.autoSaveReplay,
      };
      if (password) body.password = password;
      else if (clearPassword) body.password = null;
      const c = await api<DetectorConfig>('/detector/config', { method: 'PUT', body });
      setConfig(c);
      setPassword('');
      setClearPassword(false);
      setNotice({ ok: true, text: 'Configuração salva. Se o detector estava rodando, ele foi reiniciado.' });
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const toggle = async () => {
    setBusy(true);
    try {
      const running = status && !['stopped', 'not_installed'].includes(status.state);
      await api(`/detector/${running ? 'stop' : 'start'}`, { method: 'POST', body: {} });
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const answer = async (c: CandidateView, verdict: 'accept' | 'reject') => {
    try {
      await api(`/candidates/${c.id}/${verdict}`, { method: 'POST', body: {} });
      await loadCandidates();
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    }
  };

  const st = status ? DETECTOR_LABEL[status.state] : null;
  const active = status && !['stopped', 'not_installed'].includes(status.state);

  return (
    <div className="scroll page">
      <header className="page-head">
        <p className="eyebrow">Ferramentas</p>
        <h1>Detector</h1>
        <p className="lead">
          Lê a placa de captura aberta pelo hub e cola os selos sozinho. O OBS fica só com o overlay da live.
          Nenhum quadro sai deste PC.
        </p>
      </header>

      <div className="cards wide">
        <section className="card" aria-live="polite">
          <h2>Estado</h2>
          <div className="row" style={{ gap: 10 }}>
            <span className="dot-lg" style={{ background: st ? TONE_COLOR[st.tone] : 'var(--c-muted)' }} />
            <span className="big md">{st?.label ?? '…'}</span>
          </div>
          <p style={{ margin: 0, lineHeight: 1.5 }}>{status?.message}</p>
          <dl className="facts-dark">
            <dt>Tipo da fonte</dt>
            <dd>
              {status?.sourceKind === 'browser_device'
                ? 'placa aberta pelo hub'
                : (status?.sourceKind ?? '—')}
            </dd>
            <dt>Dispositivo</dt>
            <dd>{status?.device ?? '—'}</dd>
            <dt>Frames por segundo</dt>
            <dd>{status?.fps ?? '—'}</dd>
            <dt>Reinícios</dt>
            <dd>{status?.restarts ?? 0}</dd>
          </dl>
          <div className="row">
            <button
              type="button"
              className={`btn${active ? '' : ' primary'}`}
              onClick={toggle}
              disabled={busy}
            >
              {active ? 'Parar detector' : 'Iniciar detector'}
            </button>
          </div>
          {status?.state === 'not_installed' && (
            <p className="muted" style={{ margin: 0 }}>
              Rode <code>pnpm detector:setup</code> uma vez para instalar o Python do detector.
            </p>
          )}
        </section>

        <CaptureCard
          config={config}
          onSaved={(c) => {
            setConfig(c);
            setForm((f) => ({ ...f, frameSource: c.frameSource }));
          }}
        />
      </div>

      <div className="cards wide">
        <form className="card" onSubmit={save}>
          <h2>Configurações</h2>
          <div className="form-grid">
            <label htmlFor="det-fps">Quadros por segundo</label>
            <select
              id="det-fps"
              className="input"
              value={form.fps}
              onChange={(e) => setForm({ ...form, fps: e.target.value })}
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n}
                  {n === 3 ? ' (padrão)' : ''}
                </option>
              ))}
            </select>
          </div>
          <details className="obs-more" open={form.frameSource === 'obs' || undefined}>
            <summary>OBS (opcional)</summary>
            <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
              Só precisa disto para salvar o Replay Buffer a cada selo, ou para voltar ao modo antigo, em que
              o detector pede a imagem ao OBS. No OBS: Ferramentas → Configurações do WebSocket → ative o
              servidor.
            </p>
            <label className="check">
              <input
                type="checkbox"
                checked={form.frameSource === 'obs'}
                onChange={(e) => setForm({ ...form, frameSource: e.target.checked ? 'obs' : 'browser' })}
              />
              Modo antigo: ler a placa pelo OBS em vez do hub
            </label>
            <div className="form-grid">
              <label htmlFor="obs-host">Endereço</label>
              <input
                id="obs-host"
                className="input"
                value={form.obsHost}
                onChange={(e) => setForm({ ...form, obsHost: e.target.value })}
                required={form.frameSource === 'obs'}
              />
              <label htmlFor="obs-port">Porta</label>
              <input
                id="obs-port"
                className="input"
                type="number"
                min={1}
                max={65535}
                value={form.obsPort}
                onChange={(e) => setForm({ ...form, obsPort: e.target.value })}
                required={form.frameSource === 'obs'}
              />
              <label htmlFor="obs-pass">Senha</label>
              <div>
                <input
                  id="obs-pass"
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={config?.hasPassword ? 'Guardada no cofre do sistema' : 'Sem senha'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                {config?.hasPassword && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={clearPassword}
                      onChange={(e) => setClearPassword(e.target.checked)}
                      disabled={!!password}
                    />
                    Remover a senha guardada
                  </label>
                )}
              </div>
              {form.frameSource === 'obs' && (
                <>
                  <label htmlFor="obs-source">Fonte da placa no OBS</label>
                  <input
                    id="obs-source"
                    className="input"
                    placeholder="ex.: Placa de captura"
                    value={form.source}
                    onChange={(e) => setForm({ ...form, source: e.target.value })}
                  />
                </>
              )}
            </div>
          </details>
          <label className="check">
            <input
              type="checkbox"
              checked={form.autostart}
              onChange={(e) => setForm({ ...form, autostart: e.target.checked })}
            />
            Iniciar o detector junto com o servidor
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={form.learn}
              onChange={(e) => setForm({ ...form, learn: e.target.checked })}
            />
            Aprender sozinho quando eu colar um selo à mão (cria uma regra de texto)
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={form.autoGame}
              onChange={(e) => setForm({ ...form, autoGame: e.target.checked })}
            />
            Reconhecer o jogo pelo menu e trocar o álbum ativo sozinho
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={form.autoPack}
              onChange={(e) => setForm({ ...form, autoPack: e.target.checked })}
            />
            Criar o álbum sozinho quando aparecer um jogo sem álbum (precisa de um modelo de linguagem)
          </label>

          <fieldset className="fieldset">
            <legend>Palavras-chave na tela inteira</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={form.keywords}
                onChange={(e) => setForm({ ...form, keywords: e.target.checked })}
              />
              Procurar as palavras-chave dos selos na tela toda, sem calibrar
            </label>
            <div className="field">
              <label htmlFor="det-kw-interval">Ler a tela a cada</label>
              <select
                id="det-kw-interval"
                className="input"
                value={form.keywordInterval}
                disabled={!form.keywords}
                onChange={(e) => setForm({ ...form, keywordInterval: e.target.value })}
              >
                {['1', '1.5', '2', '3', '5'].map((n) => (
                  <option key={n} value={n}>
                    {n.replace('.', ',')} s{n === '1.5' ? ' (padrão)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="det-kw-terms">Termos de conclusão (separados por vírgula)</label>
              <textarea
                id="det-kw-terms"
                className="input"
                rows={2}
                value={form.completionTerms}
                disabled={!form.keywords}
                aria-describedby="det-kw-terms-help"
                onChange={(e) => setForm({ ...form, completionTerms: e.target.value })}
              />
              <p id="det-kw-terms-help" className="muted" style={{ margin: 0 }}>
                A palavra-chave só vale junto de um destes termos, ou num letreiro grande por 2 leituras
                seguidas. Assim um chefe citado num diálogo não cola o selo.
              </p>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={form.confirmLater}
                disabled={!form.keywords && !form.aiJudge}
                onChange={(e) => setForm({ ...form, confirmLater: e.target.checked })}
              />
              Confirmar depois: o selo entra colado e o celular mostra um “Desfazer” rápido
            </label>
          </fieldset>

          <fieldset className="fieldset">
            <legend>IA assiste</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={form.aiJudge}
                onChange={(e) => setForm({ ...form, aiJudge: e.target.checked })}
              />
              Um modelo com visão olha a placa e cola os selos que aparecerem concluídos, mesmo sem regra
            </label>
            <div className="field">
              <label htmlFor="det-ai-provider">Modelo</label>
              <select
                id="det-ai-provider"
                className="input"
                value={form.aiProvider}
                disabled={!form.aiJudge}
                aria-describedby="det-ai-help"
                onChange={(e) => setForm({ ...form, aiProvider: e.target.value as 'anthropic' | 'ollama' })}
              >
                <option value="anthropic">Claude, na nuvem (os quadros saem deste PC)</option>
                <option value="ollama">Local, com Ollama (nada sai deste PC)</option>
              </select>
              <p id="det-ai-help" className="muted" style={{ margin: 0 }}>
                Nuvem: defina ANTHROPIC_API_KEY no ambiente do hub; a chamada tem custo. Local: instale o
                Ollama e um modelo com visão (por exemplo qwen3-vl:4b). Só vai quadro quando a tela muda, no
                máximo 600 por hora, e só pela placa de captura.
              </p>
            </div>
            <div className="field">
              <label htmlFor="det-ai-model">Nome do modelo (vazio = padrão do modelo escolhido)</label>
              <input
                id="det-ai-model"
                className="input"
                value={form.aiModel}
                disabled={!form.aiJudge}
                placeholder={form.aiProvider === 'ollama' ? 'qwen3-vl:4b' : 'claude-haiku-5-5'}
                onChange={(e) => setForm({ ...form, aiModel: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="det-ai-interval">No mínimo, esperar entre duas olhadas</label>
              <select
                id="det-ai-interval"
                className="input"
                value={form.aiInterval}
                disabled={!form.aiJudge}
                onChange={(e) => setForm({ ...form, aiInterval: e.target.value })}
              >
                {['3', '5', '8', '15', '30', '60'].map((n) => (
                  <option key={n} value={n}>
                    {n} s{n === '8' ? ' (padrão)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={form.aiConfirm}
                disabled={!form.aiJudge}
                onChange={(e) => setForm({ ...form, aiConfirm: e.target.checked })}
              />
              Conferir na nuvem antes de colar: o Claude dá uma segunda opinião (só quando o modelo local achar um
              selo; o quadro daquele momento sai do PC; precisa de ANTHROPIC_API_KEY)
            </label>
          </fieldset>

          <label className="check">
            <input
              type="checkbox"
              checked={form.autoSaveReplay}
              onChange={(e) => setForm({ ...form, autoSaveReplay: e.target.checked })}
            />
            Salvar o Replay Buffer do OBS a cada selo e guardar o clipe no álbum (ligue o Replay Buffer no
            OBS)
          </label>
          <div className="row">
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
          {notice && (
            <p role="status" className={`notice ${notice.ok ? 'ok' : 'bad'}`}>
              {notice.text}
            </p>
          )}
        </form>
      </div>

      <section className="card">
        <h2>Candidatos esperando resposta</h2>
        <p className="muted" style={{ margin: 0 }}>
          Quando a confiança fica abaixo do mínimo, ou a regra pede confirmação, o selo espera aqui e no
          painel do celular.
        </p>
        {candidates.length === 0 && <p className="muted">Nenhum candidato agora.</p>}
        <div className="candidates">
          {candidates.map((c) => (
            <article key={c.id} className="candidate">
              <img src={`/${c.framePath}`} alt={`Frame em que o detector viu ${c.seloName}`} />
              <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                <Selo tier={c.rarity} glyph={c.glyph} theme={c.theme} state="bloqueado" size={44} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{c.seloName}</div>
                  <div className="muted">
                    {RARITY_LABEL[c.rarity]} · confiança {Math.round(c.confidence * 100)}% ·{' '}
                    {fmtTime(c.seenAt)}
                  </div>
                </div>
              </div>
              <div className="row">
                <button type="button" className="btn primary" onClick={() => answer(c, 'accept')}>
                  Aceitar
                </button>
                <button type="button" className="btn" onClick={() => answer(c, 'reject')}>
                  Recusar
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>Registro</h2>
        <pre className="logs" aria-label="Registro do detector">
          {logs.length ? logs.slice(-120).join('\n') : 'Sem mensagens ainda.'}
        </pre>
      </section>
    </div>
  );
}
