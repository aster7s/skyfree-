import test from 'node:test';
import assert from 'node:assert/strict';
import {
  safeUrl,
  normalizeEmail,
  normalizePhone,
  buildMailto,
  buildSms,
  normalizeAction,
  executeAction,
  shorten,
} from '../src/core/actions.js';

test('safeUrl allows only https with a real host', () => {
  assert.equal(safeUrl('https://example.com/path?q=1').href, 'https://example.com/path?q=1');
  assert.equal(safeUrl('http://example.com'), null);
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('JavaScript:alert(1)'), null);
  assert.equal(safeUrl(' javascript:alert(1)'), null);
  assert.equal(safeUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(safeUrl('blob:https://example.com/x'), null);
  assert.equal(safeUrl('intent://scan/#Intent;scheme=zxing;end'), null);
  assert.equal(safeUrl('https://user:pass@example.com'), null);
  assert.equal(safeUrl('https://localhost'), null);
  assert.equal(safeUrl('not a url'), null);
  assert.equal(safeUrl('https://example.com/\nhttps://evil.com'), null);
  assert.equal(safeUrl('https://' + 'a'.repeat(3000) + '.com'), null);
  assert.equal(safeUrl(42), null);
});

test('email and phone validation', () => {
  assert.equal(normalizeEmail('bob@example.com'), 'bob@example.com');
  assert.equal(normalizeEmail('bob@example.com\r\nBcc: x@y.com'), null);
  assert.equal(normalizeEmail('a@b'), null);
  assert.equal(normalizeEmail('a..b@example.com'), null);
  assert.equal(normalizePhone('+1 (555) 123-4567'), '+15551234567');
  assert.equal(normalizePhone('55 12'), null);
  assert.equal(normalizePhone('+1;555'), null);
});

test('buildMailto encodes subject and body (no header injection)', () => {
  const href = buildMailto({ to: 'bob@example.com', subject: 'Hi\r\nBcc: evil@example.com', body: 'Body & more\nline2' });
  assert.ok(href.startsWith('mailto:bob@example.com?'));
  assert.ok(!/[\r\n]/.test(href)); // newlines never reach the header
  assert.ok(href.includes('subject=Hi+Bcc%3A+evil%40example.com'));
  assert.ok(href.includes('body=Body+%26+more%0Aline2'));
  assert.equal(buildMailto({ to: 'bad@@example.com' }), null);
});

test('buildSms encodes body and validates phone', () => {
  const href = buildSms({ to: '+1 555 123 4567', body: 'I am late & sorry' });
  assert.equal(href, 'sms:+15551234567?body=I%20am%20late%20%26%20sorry');
  assert.equal(buildSms({ to: 'abc' }), null);
});

test('normalizeAction: unknown tool rejected', () => {
  const r = normalizeAction({ tool: 'shell.exec', args: { cmd: 'rm -rf' } });
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown tool/);
});

test('normalizeAction: caps and trims fields', () => {
  const r = normalizeAction({ tool: 'note.create', args: { title: '  T  ', text: '  hello\u0007 world  ' } });
  assert.equal(r.ok, true);
  assert.equal(r.action.args.title, 'T');
  assert.equal(r.action.args.text, 'hello world');
  assert.equal(r.action.risk, 'low');
  const long = normalizeAction({ tool: 'note.create', args: { text: 'x'.repeat(9000) } });
  assert.equal(long.action.args.text.length, 5000);
  assert.equal(normalizeAction({ tool: 'note.create', args: { text: '   ' } }).ok, false);
});

test('normalizeAction: open.url rejects bad links and reports host', () => {
  const good = normalizeAction({ tool: 'open.url', args: { url: 'https://example.com/a' } });
  assert.equal(good.ok, true);
  assert.equal(good.action.risk, 'confirm');
  assert.equal(good.action.args.host, 'example.com');
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'http://example.com', 'file:///etc/passwd']) {
    assert.equal(normalizeAction({ tool: 'open.url', args: { url } }).ok, false, url);
  }
});

test('normalizeAction: model may not call clipboard.read', () => {
  assert.equal(normalizeAction({ tool: 'clipboard.read', args: {} }, { fromAI: true }).ok, false);
  assert.equal(normalizeAction({ tool: 'clipboard.read', args: {} }).ok, true);
});

test('normalizeAction: timer and reminder ranges', () => {
  assert.equal(normalizeAction({ tool: 'timer.set', args: { seconds: 0 } }).ok, false);
  assert.equal(normalizeAction({ tool: 'timer.set', args: { seconds: 999999 } }).ok, false);
  assert.equal(normalizeAction({ tool: 'timer.set', args: { seconds: 90.4 } }).action.args.seconds, 90);
  assert.equal(normalizeAction({ tool: 'reminder.set', args: { text: 'x', inMinutes: 0 } }).ok, false);
  assert.equal(normalizeAction({ tool: 'reminder.set', args: { text: 'x', inMinutes: 20000 } }).ok, false);
  assert.equal(normalizeAction({ tool: 'reminder.set', args: { text: 'x', inMinutes: '15' } }).action.args.inMinutes, 15);
});

test('confirm-risk tools are marked confirm', () => {
  for (const [tool, args] of [
    ['open.url', { url: 'https://example.com' }],
    ['draft.email', { to: 'bob@example.com' }],
    ['draft.sms', { to: '+15551234567' }],
    ['share.text', { text: 'hi' }],
    ['clipboard.copy', { text: 'hi' }],
  ]) {
    const r = normalizeAction({ tool, args });
    assert.equal(r.ok, true, tool);
    assert.equal(r.action.risk, 'confirm', tool);
  }
  for (const [tool, args] of [
    ['note.create', { text: 'hi' }],
    ['todo.add', { text: 'hi' }],
    ['timer.set', { seconds: 5 }],
    ['search.web', { query: 'x' }],
  ]) {
    assert.equal(normalizeAction({ tool, args }).action.risk, 'low', tool);
  }
});

test('executeAction routes and never throws', async () => {
  const calls = [];
  const env = {
    createNote: async (a) => (calls.push(['note', a]), { ok: true, message: 'saved' }),
    openUrl: async (u) => (calls.push(['open', u]), { ok: true, message: 'opened' }),
    openMailto: async (u) => (calls.push(['mailto', u]), { ok: true, message: 'draft' }),
    openSms: async (u) => (calls.push(['sms', u]), { ok: true, message: 'draft' }),
    share: async () => {
      throw new Error('user cancelled');
    },
  };
  const note = normalizeAction({ tool: 'note.create', args: { text: 'x' } }).action;
  assert.deepEqual(await executeAction(note, env), { ok: true, message: 'saved' });

  const url = normalizeAction({ tool: 'open.url', args: { url: 'https://example.com' } }).action;
  await executeAction(url, env);
  assert.equal(calls[1][1], 'https://example.com/');

  const mail = normalizeAction({ tool: 'draft.email', args: { to: 'a@b.com', subject: 's' } }).action;
  await executeAction(mail, env);
  assert.match(calls[2][1], /^mailto:a@b\.com\?subject=s$/);

  const sms = normalizeAction({ tool: 'draft.sms', args: { to: '+15551234567', body: 'hi' } }).action;
  await executeAction(sms, env);
  assert.equal(calls[3][1], 'sms:+15551234567?body=hi');

  const share = normalizeAction({ tool: 'share.text', args: { text: 'x' } }).action;
  const res = await executeAction(share, { ...env, share: async () => { throw new Error('boom'); } });
  assert.equal(res.ok, false);
  assert.match(res.message, /Action failed/);
});

test('shorten clips long text', () => {
  assert.equal(shorten('abcdefghij', 5), 'abcd…');
  assert.equal(shorten('  a   b  '), 'a b');
});
