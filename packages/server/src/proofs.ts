import { seloKind } from '@trofeus/shared';

/**
 * "Receita de prova" (docs/DETECCAO.md): for each selo, a short note of what shows on screen when its goal is done.
 * A model writes the first draft in bulk (scripts/generate-proofs.ts); a person reviews it in pack.json.
 */
export interface ProofSelo {
  id: string;
  name: string;
  description: string;
  proof?: string;
  counter?: unknown;
}

/** Selos worth a recipe: not counted by the detector, not a challenge no frame can prove, and without one yet. */
export function selosNeedingProof(selos: ProofSelo[], force = false): ProofSelo[] {
  return selos.filter((s) => {
    const kind = seloKind(s);
    return kind !== 'counted' && kind !== 'challenge' && (force || !s.proof);
  });
}

export function proofPrompt(gameTitle: string, selos: ProofSelo[]): string {
  const list = selos.map((s) => `- ${s.id}: ${s.name} — ${s.description}`).join('\n');
  return [
    `Game: ${gameTitle} (Nintendo Switch).`,
    'For each achievement below, say what a player SEES ON SCREEN at the exact moment the goal is completed, so a',
    'program reading the screen can recognise it: the exact words of the on-screen message in English and, if you are',
    'sure of it, in Brazilian Portuguese; otherwise the kind of scene (result screen, cutscene, item-obtained banner).',
    'Rules: at most 160 characters each; no invented text: if you are not sure what the screen shows, use an empty',
    'string; do not describe how to reach the goal, only what appears when it is reached.',
    'Reply with JSON only: {"proofs":{"<id>":"<text>"}}',
    '',
    list,
  ].join('\n');
}

/** Pulls `{ id: text }` out of the model's reply; keeps only known ids and sensible lengths. */
export function parseProofReply(text: string, selos: ProofSelo[]): Record<string, string> {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return {};
  let data: unknown;
  try {
    data = JSON.parse(m[0]);
  } catch {
    return {};
  }
  const proofs = (data as { proofs?: Record<string, unknown> })?.proofs;
  if (!proofs || typeof proofs !== 'object') return {};
  const known = new Set(selos.map((s) => s.id));
  const out: Record<string, string> = {};
  for (const [id, v] of Object.entries(proofs)) {
    if (!known.has(id) || typeof v !== 'string') continue;
    const t = v.replace(/\s+/g, ' ').trim().slice(0, 240);
    if (t.length >= 5) out[id] = t;
  }
  return out;
}
