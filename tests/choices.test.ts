import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMenuChoiceLabel, parseAgentResponse } from '../src/choices.ts';

test('parses canonical ```choices block and strips it from Markdown', () => {
  const raw = [
    '# Even Realities G2',
    '',
    'Lightweight smart glasses with a **576x288** monochrome green display.',
    '',
    '```choices',
    'question: Want to explore more?',
    '- Tell me more about optics',
    '- Compare G1 vs G2',
    '- Summarize in 3 bullets',
    '```',
  ].join('\n');

  const res = parseAgentResponse(raw, true);
  assert.equal(
    res.displayMarkdown,
    '# Even Realities G2\n\nLightweight smart glasses with a **576x288** monochrome green display.',
  );
  assert.equal(res.question, 'Want to explore more?');
  assert.deepEqual(res.choices, [
    'Tell me more about optics',
    'Compare G1 vs G2',
    'Summarize in 3 bullets',
  ]);
  assert.equal(res.streamingChoices, false);
});

test('hides in-progress ```choices fence while streaming', () => {
  const partial1 = 'Hello **world**\n\n```cho';
  const r1 = parseAgentResponse(partial1, false);
  assert.equal(r1.displayMarkdown, 'Hello **world**');
  assert.equal(r1.streamingChoices, true);
  assert.deepEqual(r1.choices, []);

  const partial2 = 'Hello **world**\n\n```choices\nquestion: Continue?\n- Yes';
  const r2 = parseAgentResponse(partial2, false);
  assert.equal(r2.displayMarkdown, 'Hello **world**');
  assert.equal(r2.streamingChoices, true);
  assert.deepEqual(r2.choices, []);

  // On finalization, even an unclosed block is gracefully parsed
  const r2Final = parseAgentResponse(partial2, true);
  assert.equal(r2Final.displayMarkdown, 'Hello **world**');
  assert.equal(r2Final.question, 'Continue?');
  assert.deepEqual(r2Final.choices, ['Yes']);
});

test('supports JSON format inside ```choices block', () => {
  const raw = 'Done.\n\n```choices\n{"question": "Next step?", "choices": ["Yes", "No", "yes"]}\n```';
  const res = parseAgentResponse(raw, true);
  assert.equal(res.displayMarkdown, 'Done.');
  assert.equal(res.question, 'Next step?');
  assert.deepEqual(res.choices, ['Yes', 'No']);
});

test('handles responses with no choices block', () => {
  const raw = 'Just plain **Markdown** with ```js\nconsole.log(1)\n```';
  const res = parseAgentResponse(raw, true);
  assert.equal(res.displayMarkdown, raw);
  assert.equal(res.question, '');
  assert.deepEqual(res.choices, []);
});

test('formatMenuChoiceLabel enforces UTF-8 byte budget', () => {
  const short = formatMenuChoiceLabel('Tell me more');
  assert.equal(short, 'Tell me more');

  const long = formatMenuChoiceLabel('This is a very long contextual choice label for glasses');
  assert.ok(new TextEncoder().encode(long).length <= 28);
  assert.ok(long.endsWith('...'));
});
