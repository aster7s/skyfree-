import test from 'node:test';
import assert from 'node:assert/strict';
import { planLocal, parseDurationSeconds, parseWhenMinutes } from '../src/core/planner.js';
import { normalizeAction } from '../src/core/actions.js';

function first(text, now) {
  const p = planLocal(text, now ? { now } : undefined);
  assert.equal(p.actions.length, 1, `expected 1 action for: ${text}`);
  const n = normalizeAction(p.actions[0]);
  assert.equal(n.ok, true, `action invalid for: ${text} -> ${n.error}`);
  return n.action;
}

const MORNING = new Date(2026, 11, 25, 10, 0, 0).getTime();

test('parseDurationSeconds handles units', () => {
  assert.equal(parseDurationSeconds('10 minutes'), 600);
  assert.equal(parseDurationSeconds('5 min'), 300);
  assert.equal(parseDurationSeconds('2 hours'), 7200);
  assert.equal(parseDurationSeconds('45 sec'), 45);
  assert.equal(parseDurationSeconds('no time here'), null);
  assert.equal(parseDurationSeconds('0 minutes'), null);
});

test('parseWhenMinutes handles relative and clock times', () => {
  assert.equal(parseWhenMinutes('in 30 minutes', MORNING), 30);
  assert.equal(parseWhenMinutes('in 2 hours', MORNING), 120);
  assert.equal(parseWhenMinutes('at 3pm', MORNING), 300);
  assert.equal(parseWhenMinutes('at 10:00', MORNING), 1440); // already passed -> tomorrow
  assert.equal(parseWhenMinutes('at 11:30', MORNING), 90);
  assert.equal(parseWhenMinutes('at 7', MORNING), 540); // 7 pm
  assert.equal(parseWhenMinutes('soon', MORNING), null);
});

test('note command', () => {
  const a = first('note: buy milk');
  assert.equal(a.tool, 'note.create');
  assert.equal(a.args.text, 'buy milk');
  assert.equal(first('write down call the plumber').args.text, 'call the plumber');
});

test('todo command', () => {
  const a = first('add call the bank to my list');
  assert.equal(a.tool, 'todo.add');
  assert.equal(a.args.text, 'call the bank');
  assert.equal(first('todo: water the plants').args.text, 'water the plants');
});

test('timer command', () => {
  const a = first('timer 10 minutes');
  assert.equal(a.tool, 'timer.set');
  assert.equal(a.args.seconds, 600);
  const p = planLocal('timer soon');
  assert.equal(p.actions.length, 0);
  assert.match(p.say, /how long/);
});

test('reminder command', () => {
  const a = first('remind me to call mom in 30 minutes', MORNING);
  assert.equal(a.tool, 'reminder.set');
  assert.equal(a.args.text, 'call mom');
  assert.equal(a.args.inMinutes, 30);
  const b = first('remind me to stretch at 3pm', MORNING);
  assert.equal(b.args.text, 'stretch');
  assert.equal(b.args.inMinutes, 300);
  const p = planLocal('remind me to call mom', MORNING);
  assert.equal(p.actions.length, 0);
  assert.match(p.say, /when/);
});

test('copy, share, paste, search', () => {
  assert.equal(first('copy hello world').tool, 'clipboard.copy');
  assert.equal(first('copy hello world').args.text, 'hello world');
  assert.equal(first('share check this out').tool, 'share.text');
  assert.equal(first('paste').tool, 'clipboard.read');
  const s = first('search for rain tomorrow');
  assert.equal(s.tool, 'search.web');
  assert.equal(s.args.query, 'rain tomorrow');
  assert.equal(first('look up pasta recipes').args.query, 'pasta recipes');
});

test('email and sms commands', () => {
  const e = first('email bob@example.com about dinner');
  assert.equal(e.tool, 'draft.email');
  assert.equal(e.args.to, 'bob@example.com');
  assert.equal(e.args.subject, 'dinner');
  const bad = planLocal('email not-an-address about dinner');
  assert.equal(bad.actions.length, 0);

  const s = first('text +1 555 123 4567 saying I am late');
  assert.equal(s.tool, 'draft.sms');
  assert.equal(s.args.to, '+15551234567');
  assert.equal(s.args.body, 'I am late');
});

test('open adds https and rejects bad links at normalize step', () => {
  assert.equal(first('open example.com').args.url, 'https://example.com/');
  assert.equal(first('go to https://news.ycombinator.com').args.host, 'news.ycombinator.com');
  const bad = planLocal('open javascript:alert(1)');
  assert.equal(bad.actions.length, 1);
  assert.equal(normalizeAction(bad.actions[0]).ok, false);
});

test('help and fallback have no actions', () => {
  const help = planLocal('help');
  assert.equal(help.actions.length, 0);
  assert.match(help.say, /note: buy milk/);
  const fb = planLocal('what is the meaning of life?');
  assert.equal(fb.actions.length, 0);
  assert.match(fb.say, /simple commands/);
  assert.equal(planLocal('').actions.length, 0);
});
