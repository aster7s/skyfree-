import test from 'node:test';
import assert from 'node:assert/strict';
import * as vault from '../src/core/vault.js';

test('empty state has all lists and default settings', () => {
  const s = vault.createEmptyState();
  assert.deepEqual(s.notes, []);
  assert.deepEqual(s.todos, []);
  assert.deepEqual(s.timers, []);
  assert.deepEqual(s.sessions, []);
  assert.equal(s.settings.localOnly, false);
  assert.deepEqual(s.settings.order, ['groq', 'gemini', 'openrouter', 'home']);
  assert.equal(s.settings.theme, 'ink');
  assert.equal(s.settings.mind, false);
  assert.equal(s.settings.mindModel, 'max');
  assert.equal(s.settings.homeUrl, '');
});

test('ensureState survives garbage input', () => {
  const s = vault.ensureState(null);
  assert.equal(s.notes.length, 0);
  const dirty = vault.ensureState({
    notes: [{ text: '  hi\u0007 ', at: 'x' }, null, 'nope'],
    todos: [{ text: 't', done: 1 }],
    timers: [{ label: 'T', dueAt: 123, kind: 'weird' }],
    settings: { order: ['openrouter', 'bogus', 'openrouter'], localOnly: 1, models: { groq: '  m1 ', evil: 'x' } },
  });
  assert.equal(dirty.notes.length, 3);
  assert.equal(dirty.notes[0].text, 'hi');
  assert.equal(dirty.todos[0].text, 't');
  assert.equal(dirty.todos[0].done, true);
  assert.equal(dirty.timers[0].kind, 'timer');
  assert.equal(dirty.settings.localOnly, true);
  assert.deepEqual(dirty.settings.order, ['openrouter', 'groq', 'gemini', 'home']);
  assert.deepEqual(dirty.settings.models, { groq: 'm1' });
  const odd = vault.ensureState({ settings: { theme: 'neon', mind: 1, mindModel: 'tiny', homeUrl: '  http://localhost:11434/v1  ', order: ['home'] } });
  assert.equal(odd.settings.theme, 'ink');
  assert.equal(odd.settings.mind, true);
  assert.equal(odd.settings.mindModel, 'max');
  assert.equal(vault.ensureState({ settings: { mindModel: 'pro' } }).settings.mindModel, 'pro');
  assert.equal(vault.ensureState({ settings: { mindModel: 'lite' } }).settings.mindModel, 'lite');
  assert.equal(odd.settings.homeUrl, 'http://localhost:11434/v1');
  assert.deepEqual(odd.settings.order, ['home', 'groq', 'gemini', 'openrouter']);
});

test('notes and todos are added, trimmed and capped', () => {
  const s = vault.createEmptyState();
  const note = vault.addNote(s, { title: ' T ', text: ' body ' }, 100);
  assert.equal(note.title, 'T');
  assert.equal(note.text, 'body');
  assert.equal(note.at, 100);
  assert.equal(vault.addNote(s, { text: '   ' }), null);
  for (let i = 0; i < vault.LIMITS.notes + 5; i++) vault.addNote(s, { text: 'n' + i }, i);
  assert.equal(s.notes.length, vault.LIMITS.notes);

  const todo = vault.addTodo(s, { text: ' task ' }, 5);
  assert.equal(todo.done, false);
  assert.equal(vault.toggleTodo(s, todo.id), true);
  assert.equal(todo.done, true);
  assert.equal(vault.toggleTodo(s, 'missing'), false);
  assert.equal(vault.removeById(s, 'todos', todo.id), true);
  assert.equal(vault.removeById(s, 'todos', todo.id), false);
});

test('timers clamp to 1 second..7 days and fire once', () => {
  const s = vault.createEmptyState();
  const now = 10_000_000;
  const t = vault.addTimer(s, { kind: 'timer', label: 'Tea', dueAt: now + 5000 }, now);
  assert.equal(t.dueAt, now + 5000);
  const far = vault.addTimer(s, { dueAt: now + 365 * 24 * 3600 * 1000 }, now);
  assert.equal(far.dueAt, now + 7 * 24 * 3600 * 1000);
  const past = vault.addTimer(s, { dueAt: now - 5000 }, now);
  assert.equal(past.dueAt, now + 1000);

  assert.deepEqual(vault.dueTimers(s, now), []);
  const early = vault.dueTimers(s, now + 2000);
  assert.equal(early.length, 1);
  assert.equal(early[0].label, 'Timer');
  const fired = vault.dueTimers(s, now + 5000);
  assert.equal(fired.length, 1);
  assert.equal(fired[0].label, 'Tea');
  assert.deepEqual(vault.dueTimers(s, now + 5000), []);
  assert.equal(s.timers.find((x) => x.id === t.id).fired, true);
});

test('sessions are capped and sanitized', () => {
  const s = vault.createEmptyState();
  for (let i = 0; i < vault.LIMITS.sessions + 10; i++) {
    vault.addSession(s, { title: 's' + i, at: i, items: [{ role: 'user', text: 'hi ' + i }, { role: 'weird', text: 'x' }] });
  }
  assert.equal(s.sessions.length, vault.LIMITS.sessions);
  assert.equal(s.sessions[0].title, 's' + (vault.LIMITS.sessions + 9));
  assert.equal(s.sessions[0].items[1].role, 'notice');
  assert.equal(vault.addSession(s, null), null);
  assert.equal(vault.addSession(s, { items: [] }), null);
});

test('export has data but no settings or keys, import validates', () => {
  const s = vault.createEmptyState();
  s.settings.localOnly = true;
  s.settings.models = { groq: 'model-x' };
  vault.addNote(s, { title: 'T', text: 'hello' }, 42);
  vault.addTodo(s, { text: 'task' }, 43);
  vault.addTimer(s, { kind: 'reminder', label: 'stretch', dueAt: Date.now() + 60000 });
  vault.addSession(s, { title: 'hi', at: 1, items: [{ role: 'user', text: 'yo' }] });

  const json = vault.exportState(s);
  assert.equal(JSON.parse(json).app, 'Skyfree');
  assert.ok(!json.includes('localOnly'));
  assert.ok(!json.includes('homeUrl'));
  assert.ok(!json.includes('model-x'));
  assert.ok(!json.includes('apiKey'));
  const parsed = JSON.parse(json);
  assert.equal(parsed.notes[0].text, 'hello');
  assert.equal(parsed.todos[0].text, 'task');
  assert.equal(parsed.sessions[0].items[0].text, 'yo');

  const good = vault.importState(json);
  assert.equal(good.ok, true);
  assert.equal(good.data.notes.length, 1);
  assert.equal(good.data.todos.length, 1);
  assert.equal(good.data.timers.length, 1);
  assert.equal(good.data.sessions.length, 1);

  assert.equal(vault.importState('not json').ok, false);
  assert.equal(vault.importState('{}').ok, false);
  assert.equal(vault.importState('[]').ok, false);
  assert.equal(vault.importState(JSON.stringify({ notes: 'x' })).ok, false);
  assert.equal(vault.importState('x'.repeat(vault.LIMITS.exportChars + 1)).ok, false);
  assert.equal(vault.importState(null).ok, false);
});

test('import strips dangerous fields and caps sizes', () => {
  const crafted = JSON.stringify({
    notes: [{ id: 'a', title: 't', text: '<img src=x onerror=alert(1)>', at: 1, extra: 'drop' }],
    todos: [],
    timers: [],
    sessions: [{ id: 's', at: 1, title: 'x', items: [{ role: 'user', text: 'y' }] }],
    settings: { localOnly: true },
  });
  const res = vault.importState(crafted);
  assert.equal(res.ok, true);
  assert.deepEqual(Object.keys(res.data.notes[0]).sort(), ['at', 'id', 'text', 'title']);
  assert.equal(res.data.settings, undefined);
});

test('history keeps every session even after sign-in (no account filtering)', () => {
  const s = vault.createEmptyState();
  // A chat saved before signing in has no account tag.
  vault.addSession(s, { title: 'before sign-in', at: 1, items: [{ role: 'user', text: 'hi' }] });
  // A chat saved while signed in is tagged with the account.
  vault.addSession(s, { title: 'after sign-in', at: 2, items: [{ role: 'user', text: 'yo' }], account: 'groq:abc' });
  assert.equal(s.sessions.length, 2);
  // All sessions remain in the full list, newest first.
  assert.equal(s.sessions[0].title, 'after sign-in');
  assert.equal(s.sessions[1].title, 'before sign-in');
  // The old filtered view would have hidden the pre-sign-in chat; the full list does not.
  assert.ok(s.sessions.some((x) => x.title === 'before sign-in'));
});

test('extreme: pin, rename, export and delete a session', async () => {
  const v = await import('../src/core/vault.js');
  const st = v.createEmptyState();
  v.addSession(st, { id: 's1', at: 1000, title: 'First', items: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }] });
  assert.equal(v.pinSession(st, 's1', true), true);
  assert.equal(st.sessions[0].pinned, true);
  assert.equal(v.renameSession(st, 's1', 'Renamed'), true);
  assert.equal(st.sessions[0].title, 'Renamed');
  const text = v.exportSession(st.sessions[0]);
  assert.match(text, /You: hi/);
  assert.match(text, /Nio: hello/);
  assert.equal(v.deleteSession(st, 's1'), true);
  assert.equal(st.sessions.length, 0);
});
