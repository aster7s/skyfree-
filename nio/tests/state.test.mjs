import test from 'node:test';
import assert from 'node:assert/strict';
import { createMachine, canTransition, STATES } from '../src/core/state.js';

test('valid transitions pass and invalid ones are refused', () => {
  const seen = [];
  const m = createMachine('idle', (to, from) => seen.push(`${from}>${to}`));
  assert.equal(m.state, 'idle');
  assert.equal(m.go('thinking'), true);
  assert.equal(m.go('acting'), true);
  assert.equal(m.go('thinking'), true);
  assert.equal(m.go('done'), true);
  assert.equal(m.go('acting'), false);
  assert.equal(m.state, 'done');
  assert.deepEqual(seen, ['idle>thinking', 'thinking>acting', 'acting>thinking', 'thinking>done']);
});

test('confirmation loop is allowed', () => {
  assert.equal(canTransition('thinking', 'awaiting_confirmation'), true);
  assert.equal(canTransition('awaiting_confirmation', 'acting'), true);
  assert.equal(canTransition('awaiting_confirmation', 'cancelled'), true);
  assert.equal(canTransition('awaiting_confirmation', 'done'), false);
  assert.equal(canTransition('listening', 'thinking'), true);
  assert.equal(canTransition('idle', 'acting'), false);
});

test('cancel from every active state', () => {
  for (const s of ['listening', 'thinking', 'awaiting_confirmation', 'acting']) {
    assert.equal(canTransition(s, 'cancelled'), true, s);
  }
});

test('unknown initial state falls back to idle', () => {
  const m = createMachine('bogus');
  assert.equal(m.state, 'idle');
  assert.ok(STATES.includes(m.state));
});
