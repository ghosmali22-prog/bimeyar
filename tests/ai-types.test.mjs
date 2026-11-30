import assert from 'node:assert/strict';
import { normalize } from '../js/ai.js';
import { aiTypeOf, PTYPES, NMTYPES } from '../js/sections.js';
import { loadBackend } from './fake-drive.mjs';

const { B } = loadBackend('claudeNormalize, aiSuggestions, aiSchema, AI_PROMPT, AI_PROMPT_CLAUDE');
for (const ptype of [...PTYPES, '', 'bad', null, 1]) {
  for (const nmtype of [...NMTYPES, '', 'bad', null]) {
    for (const cslot of ['id', 'cert', '', 'nm', 'bad', null]) {
      const input = { ptype, nmtype, cslot, fields: {} };
      const expected = { ptype: PTYPES.includes(ptype) ? ptype : '', nmtype: ptype === 'nonmotor' && NMTYPES.includes(nmtype) ? nmtype : '', cslot: ['id', 'cert'].includes(cslot) ? cslot : '' };
      for (const result of [B.claudeNormalize(input), B.aiSuggestions(input), normalize(input)]) {
        assert.deepEqual({ ptype: result.ptype, nmtype: result.nmtype, cslot: result.cslot }, expected);
      }
      assert.deepEqual(aiTypeOf(input), { ptype: expected.ptype, nmtype: expected.nmtype });
    }
  }
}
assert.deepEqual(aiTypeOf(null), { ptype: '', nmtype: '' });
for (const key of ['ptype', 'nmtype', 'cslot']) {
  assert.ok(B.aiSchema().required.includes(key));
  assert.ok(B.aiSchema().properties[key].enum.includes(''));
  assert.ok(B.AI_PROMPT.includes(key) && B.AI_PROMPT_CLAUDE.includes(key));
}
console.log('ai-types: all whitelist combinations passed');
