import test from 'node:test';
import assert from 'node:assert/strict';
import { createProtocolParser, parseResponse, MAX_ACTIONS } from '../src/core/protocol.js';

test('plain text lines become say text', () => {
  const r = parseResponse('Hello there.\nSecond line.\n');
  assert.equal(r.say, 'Hello there.\nSecond line.');
  assert.deepEqual(r.actions, []);
  assert.deepEqual(r.issues, []);
});

test('ACTION lines become queued actions, not text', () => {
  const r = parseResponse(
    'Saving it now.\nACTION {"tool":"note.create","args":{"text":"Buy milk"}}\nDone.'
  );
  assert.equal(r.say, 'Saving it now.\nDone.');
  assert.equal(r.actions.length, 1);
  assert.deepEqual(r.actions[0], { tool: 'note.create', args: { text: 'Buy milk' } });
});

test('streaming chunks split mid-line still parse correctly', () => {
  const p = createProtocolParser();
  let out = [];
  out = out.concat(p.push('First li'));
  out = out.concat(p.push('ne\nACTION {"tool":"timer.set",'));
  out = out.concat(p.push('"args":{"seconds":60}}\nLast line'));
  const fin = p.finish();
  assert.deepEqual(out, ['First line']);
  assert.equal(fin.say, 'First line\nLast line');
  assert.deepEqual(fin.actions, [{ tool: 'timer.set', args: { seconds: 60 } }]);
});

test('bad JSON in an action is ignored and reported', () => {
  const r = parseResponse('Hi\nACTION {not json}\n');
  assert.equal(r.say, 'Hi');
  assert.equal(r.actions.length, 0);
  assert.match(r.issues[0], /bad JSON/);
});

test('action without a tool name is ignored', () => {
  const r = parseResponse('ACTION {"args":{"text":"x"}}\n');
  assert.equal(r.actions.length, 0);
  assert.match(r.issues[0], /tool name/);
});

test('more than MAX_ACTIONS is capped', () => {
  const line = 'ACTION {"tool":"note.create","args":{"text":"x"}}';
  const r = parseResponse([line, line, line, line, line].join('\n'));
  assert.equal(r.actions.length, MAX_ACTIONS);
  assert.ok(r.issues.some((i) => i.includes('too many actions')));
});

test('over-long action line is rejected', () => {
  const big = 'ACTION {"tool":"note.create","args":{"text":"' + 'a'.repeat(5000) + '"}}';
  const r = parseResponse(big + '\n');
  assert.equal(r.actions.length, 0);
  assert.ok(r.issues.some((i) => i.includes('too long')));
});

test('ACTION inside a sentence is plain text, not an action', () => {
  const r = parseResponse('Please ACTION {"tool":"note.create","args":{"text":"x"}} now');
  assert.equal(r.actions.length, 0);
  assert.match(r.say, /Please ACTION/);
});

test('action args that are not an object become empty args', () => {
  const r = parseResponse('ACTION {"tool":"clipboard.read","args":[1,2]}\n');
  assert.deepEqual(r.actions[0], { tool: 'clipboard.read', args: {} });
});
