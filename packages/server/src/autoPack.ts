import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { withPlaytimeSelos,
  buildAutoPack,
  draftPrompt,
  genericDraft,
  normalizeText,
  packSchema,
  parseDraftReply,
  type AutoPackDraft,
  type Pack,
  type ServerEvent,
} from '@trofeus/shared';
import { syncPacks } from './packs';
import { HttpError } from './service';
import type { DB } from './db';

/**
 * Automatic packs (docs/DETECCAO.md, "Pack automático"). Only the game's NAME is sent to the model:
 * no frame, no album, nothing about the user. Without a model the generic selos are used.
 */
export interface DraftProvider {
  /** e.g. "anthropic:claude-opus-5-5", "ollama:llama3.1". */
  name: string;
  draft(gameName: string): Promise<AutoPackDraft>;
  /** Any prompt in, text out (used by scripts/generate-proofs.ts). */
  ask?(prompt: string): Promise<string>;
}

/** Wraps a "send this prompt, get text back" function into a provider. */
function textProvider(name: string, ask: (prompt: string) => Promise<string>): DraftProvider {
  return { name, ask, draft: async (gameName) => parseDraftReply(await ask(draftPrompt(gameName))) };
}

type Fetch = typeof fetch;

/** Picks the model from the environment: TROFEUS_LLM forces one ("anthropic", "openai", "ollama", "off"). */
export function providerFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: Fetch = fetch,
): DraftProvider | null {
  const forced = env.TROFEUS_LLM?.toLowerCase();
  if (forced === 'off') return null;
  if (forced === 'anthropic' || (!forced && env.ANTHROPIC_API_KEY)) return anthropicProvider(env);
  if (forced === 'openai' || (!forced && env.OPENAI_API_KEY)) return openaiProvider(env, fetchImpl);
  return ollamaProvider(env, fetchImpl);
}

export function anthropicProvider(env: NodeJS.ProcessEnv = process.env): DraftProvider {
  const model = env.TROFEUS_ANTHROPIC_MODEL ?? 'claude-opus-5-5';
  return textProvider(`anthropic:${model}`, async (prompt) => {
    const client = new Anthropic(); // ANTHROPIC_API_KEY (or an `ant auth login` profile)
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      messages: [{ role: 'user', content: prompt }],
    });
    if (response.stop_reason === 'refusal') throw new Error('o modelo recusou o pedido');
    if (response.stop_reason === 'max_tokens') throw new Error('a resposta do modelo veio cortada');
    return response.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  });
}

export function openaiProvider(env: NodeJS.ProcessEnv, fetchImpl: Fetch): DraftProvider {
  const model = env.OPENAI_MODEL ?? 'gpt-4o-mini';
  return textProvider(`openai:${model}`, async (prompt) => {
    const r = await fetchImpl(`${env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY ?? ''}` },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!r.ok) throw new Error(`OpenAI respondeu ${r.status}`);
    const body = (await r.json()) as { choices?: { message?: { content?: string } }[] };
    return body.choices?.[0]?.message?.content ?? '';
  });
}

/** Ollama on this PC (http://localhost:11434 by default): nothing leaves the machine. */
export function ollamaProvider(env: NodeJS.ProcessEnv, fetchImpl: Fetch): DraftProvider {
  const host = (env.OLLAMA_HOST ?? 'http://localhost:11434').replace(/\/$/, '');
  const model = env.OLLAMA_MODEL ?? 'llama3.1';
  return textProvider(`ollama:${model}`, async (prompt) => {
    let r: Response;
    try {
      r = await fetchImpl(`${host}/api/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, prompt, format: 'json', stream: false }),
        signal: AbortSignal.timeout(180_000),
      });
    } catch {
      throw new NoModelError(`Ollama não respondeu em ${host}`);
    }
    if (!r.ok) throw new Error(`Ollama respondeu ${r.status} (o modelo ${model} está instalado?)`);
    const body = (await r.json()) as { response?: string };
    return body.response ?? '';
  });
}

/** No model is reachable: the generic selos stand in, without an error for the user. */
export class NoModelError extends Error {}

export interface AutoPackOptions {
  db: DB;
  packsDir: string;
  packs: Map<string, Pack>;
  dirs: Map<string, string>;
  emit: (event: ServerEvent) => void;
  provider: DraftProvider | null;
  setSession: (gameId: string) => void;
  /** Setting "Criar o álbum sozinho" (detector config autoPack). */
  autoEnabled: () => boolean;
  now?: () => Date;
}

/** At most one pack made by itself (from what the detector saw) in this window. */
const AUTO_EVERY_MS = 10 * 60_000;

export function createAutoPack(o: AutoPackOptions) {
  const now = o.now ?? (() => new Date());
  const seen = new Map<string, number>(); // normalised title → when the detector last reported it
  const ignored = new Set<string>(); // titles the model said are not games
  let lastAuto = 0;
  let running: Promise<unknown> | null = null;

  /** An installed pack already covering this name (title or identify texts). */
  function existing(name: string): Pack | undefined {
    const n = normalizeText(name);
    return [...o.packs.values()].find((p) =>
      [p.title, ...(p.identify?.texts ?? [])].some((t) => normalizeText(t) === n),
    );
  }

  async function draftFor(name: string): Promise<{ draft: AutoPackDraft; source: string; warning?: string }> {
    if (!o.provider) return { draft: genericDraft(name), source: 'genérico' };
    try {
      return { draft: await o.provider.draft(name), source: o.provider.name };
    } catch (e) {
      const why = (e as Error).message;
      return {
        draft: genericDraft(name),
        source: 'genérico',
        warning:
          e instanceof NoModelError
            ? `${why}: usei os selos genéricos.`
            : `O modelo falhou (${why}): usei os selos genéricos.`,
      };
    }
  }

  async function generate(gameName: string, activate = true, allowGeneric = true) {
    const name = gameName.replace(/\s+/g, ' ').trim();
    if (normalizeText(name).length < 3) throw new HttpError(400, 'nome do jogo curto demais');
    const have = existing(name);
    if (have) {
      if (activate) o.setSession(have.id);
      return {
        created: false,
        gameId: have.id,
        title: have.title,
        source: 'existente',
        selos: have.selos.length,
      };
    }
    const { draft, source, warning } = await draftFor(name);
    if (!allowGeneric && source === 'genérico')
      throw new HttpError(503, warning ?? 'nenhum modelo respondeu');
    if (draft.isGame === false) {
      ignored.add(normalizeText(name));
      throw new HttpError(422, `"${name}" não parece ser um jogo`);
    }
    // the model may correct the title ("zelda totk" → official name): check again before writing
    const again = existing(draft.title);
    if (again) {
      if (activate) o.setSession(again.id);
      return {
        created: false,
        gameId: again.id,
        title: again.title,
        source: 'existente',
        selos: again.selos.length,
      };
    }
    const taken = new Set([...o.packs.keys(), ...o.dirs.values()]);
    const file = buildAutoPack({ ...draft, title: draft.title || name }, { existingIds: taken, source });
    let dir = file.id;
    for (let n = 2; existsSync(join(o.packsDir, dir)); n++) dir = `${file.id}-${n}`;
    mkdirSync(join(o.packsDir, dir), { recursive: true });
    writeFileSync(join(o.packsDir, dir, 'pack.json'), JSON.stringify(file, null, 2) + '\n', 'utf8');

    // live in this server right away: every module shares these maps, the detector reads the file
    const pack = withPlaytimeSelos(packSchema.parse(file));
    o.packs.set(pack.id, pack);
    o.dirs.set(pack.id, dir);
    syncPacks(o.db, new Map([[pack.id, pack]]));
    if (activate) o.setSession(pack.id);
    o.emit({
      type: 'pack.created',
      data: { gameId: pack.id, title: pack.title, source, activated: activate },
    });
    return { created: true, gameId: pack.id, title: pack.title, source, selos: pack.selos.length, warning };
  }

  return {
    /** POST /api/packs/auto-generate: one at a time (a model call can take a minute). */
    async generate(gameName: string, activate = true, allowGeneric = true) {
      if (running) throw new HttpError(409, 'já estou criando um álbum, espere terminar');
      const p = generate(gameName, activate, allowGeneric);
      running = p;
      try {
        return await p;
      } finally {
        running = null;
      }
    },

    /**
     * The detector saw a title on the HOME menu that no pack knows. With "Criar o álbum sozinho" on and a
     * model available, the pack is made and activated; otherwise the hub is told and offers a button.
     * The generic set never runs from here: random text on screen must not become an album by itself.
     */
    async unknownTitle(title: string) {
      const n = normalizeText(title);
      if (n.length < 6 || ignored.has(n) || existing(title)) return { action: 'ignored' as const };
      const t = now().getTime();
      const last = seen.get(n);
      seen.set(n, t);
      if (last !== undefined && t - last < AUTO_EVERY_MS) return { action: 'ignored' as const };
      const canAuto = o.autoEnabled() && o.provider !== null && !running && t - lastAuto >= AUTO_EVERY_MS;
      if (!canAuto) {
        const reason = o.provider ? 'criação automática desligada ou recente' : 'nenhum modelo configurado';
        o.emit({ type: 'pack.suggested', data: { title, reason } });
        return { action: 'suggested' as const, reason };
      }
      lastAuto = t;
      try {
        const r = await this.generate(title, true, false);
        return { action: 'generated' as const, ...r };
      } catch (e) {
        if (e instanceof HttpError && e.status === 422) return { action: 'ignored' as const };
        const reason = (e as Error).message;
        o.emit({ type: 'pack.suggested', data: { title, reason } });
        return { action: 'suggested' as const, reason };
      }
    },
  };
}

export type AutoPack = ReturnType<typeof createAutoPack>;
