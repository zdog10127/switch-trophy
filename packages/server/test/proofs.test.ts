import { describe, expect, it } from 'vitest';
import { parseProofReply, proofPrompt, selosNeedingProof } from '../src/proofs';

const selos = [
  { id: 'lua', name: 'Primeira Lua', description: 'Pegue sua primeira lua' },
  {
    id: 'luas',
    name: 'Cem Luas',
    description: 'Pegue 100 luas',
    counter: { target: 100, events: ['x y z'] },
  },
  { id: 'sem-dano', name: 'Sem Dano', description: 'Vença um chefe sem tomar dano' },
  { id: 'chefe', name: 'Chefe', description: 'Derrote o chefe final', proof: 'Victory screen' },
  { id: 'turista', name: 'Turista', description: 'Visite todos os reinos' },
];

describe('proof recipes', () => {
  it('asks only for the selos a frame can prove and that have no recipe yet', () => {
    expect(selosNeedingProof(selos).map((s) => s.id)).toEqual(['lua', 'turista']);
    expect(selosNeedingProof(selos, true).map((s) => s.id)).toEqual(['lua', 'chefe', 'turista']);
  });

  it('puts the game and every selo in the prompt and warns against invented text', () => {
    const p = proofPrompt('Super Mario Odyssey', selos.slice(0, 1));
    expect(p).toContain('Super Mario Odyssey');
    expect(p).toContain('- lua: Primeira Lua — Pegue sua primeira lua');
    expect(p).toMatch(/no invented text/);
  });

  it('keeps only known ids with a sensible text, tolerating fences and prose', () => {
    const reply =
      'Claro!\n```json\n{"proofs":{"lua":"You got a Power Moon!","turista":"x","nope":"ghost text here","chefe":42}}\n```';
    expect(parseProofReply(reply, selos)).toEqual({ lua: 'You got a Power Moon!' });
    expect(parseProofReply('sem json', selos)).toEqual({});
    expect(parseProofReply('{"proofs":[1]}', selos)).toEqual({});
  });
});
