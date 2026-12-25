import test from 'node:test';
import assert from 'node:assert/strict';
import type { KnowledgeRecheckBrief } from '@shared/types';
import { knowledgeRecheckPrompt } from './knowledgeRecheckPrompt';

const brief = { generatedAt: '2026-12-26T00:00:00Z', notes: [{}], answers: [], text: 'BRIEF' } as unknown as KnowledgeRecheckBrief;
const where = { dir: '/ws/notes', scope: 'alpha', officeRoot: '/ws/office' };

test('the re-check prompt names this office: its folder, its knowledge folder and its scope', () => {
  const prompt = knowledgeRecheckPrompt(brief, '/ws', where)!;
  assert.match(prompt, /under the alpha scope of the policy \(\/ws\/notes\/knowledge-librarian-policy\.yaml/);
  assert.match(prompt, /\/ws\/office\/workflows\/knowledge-librarian\.md/);
  assert.doesNotMatch(prompt, /Games Labs|\/ws\/knowledge-base|\/ws\/ai-dev-office/);
});

test('nothing to re-check gives no prompt', () => {
  assert.equal(knowledgeRecheckPrompt({ ...brief, notes: [] } as unknown as KnowledgeRecheckBrief, '/ws', where), null);
});
