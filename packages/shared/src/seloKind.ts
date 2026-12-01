/**
 * What a single frame can prove about a selo, from the words of its name and description. The detector
 * (detector/trofeus_detector/ai_judge.py, selo_kind) has the same rules in Python; the two are kept equal by a golden
 * file (schema/selo-kinds.golden.json) that both test suites check.
 *
 * - counted: has a `counter` (the detector counts its events) or `playtime` (the app measures time played).
 * - challenge: a condition over time or a missing event ("sem dano", "em menos de 1 hora"): no image proves it.
 * - progress: a running total ("todas as moedas", "100 luas"): needs the total written on screen.
 * - event: a single moment ("derrote o chefe").
 */
export type SeloKind = 'event' | 'progress' | 'challenge' | 'counted';

const CHALLENGE_RE = /\bsem\b|menos de|em menos|sozinh[oa]|nenhum|\bnunca\b/i;
const PROGRESS_RE =
  /\btod[oa]s?\b|\bcada\b|\binteir[oa]s?\b|\bsomad[oa]s?\b|\bseguid[oa]s?\b|\bdiferentes\b|\bcomplet[oa]s?\b|\d{2,}|\b(dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|vinte|trinta|quarenta|cinquenta|cem)\b/i;

export function seloKind(s: { name: string; description: string; counter?: unknown; playtime?: unknown }): SeloKind {
  if (s.counter || s.playtime) return 'counted';
  const text = `${s.name}. ${s.description}`;
  if (CHALLENGE_RE.test(text)) return 'challenge';
  if (PROGRESS_RE.test(text)) return 'progress';
  return 'event';
}
