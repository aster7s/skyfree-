import test from 'node:test';
import assert from 'node:assert/strict';
import { planLocal } from '../src/core/planner.js';
import { normalizeAction, executeAction, TOOLS, toolCatalog, buildTel, buildWhatsApp, buildMaps } from '../src/core/actions.js';
import {
  evalMath,
  convertUnit,
  normalizeUnit,
  normalizeCurrency,
  textStats,
  base64Encode,
  base64Decode,
  formatJson,
  parseDate,
  daysBetween,
  addDays,
  buildIcs,
  generatePassword,
  makeUuid,
  randomPick,
  caseChange,
  reverseText,
  romanConvert,
  passwordStrength,
  ageCalc,
  discountCalc,
  tipCalc,
  calorieCalc,
} from '../src/core/toolkit.js';

function act(text, now) {
  const p = planLocal(text, now ? { now } : undefined);
  assert.equal(p.actions.length, 1, `expected 1 action for: ${text} -> ${p.say}`);
  const n = normalizeAction(p.actions[0]);
  assert.equal(n.ok, true, `invalid action for: ${text} -> ${n.error}`);
  return n.action;
}

test('catalog: at least 30 tools across 4 categories, all with examples', () => {
  const list = toolCatalog();
  assert.ok(list.length >= 30, `got ${list.length}`);
  for (const t of list) {
    assert.ok(TOOLS[t.id]);
    assert.ok(t.example && t.desc, t.id);
    const plan = planLocal(t.example);
    assert.equal(plan.actions.length, 1, `example should plan to 1 action: ${t.id} -> ${t.example}`);
    const norm = normalizeAction(plan.actions[0]);
    assert.equal(norm.ok, true, `example action invalid: ${t.id} -> ${norm.error}`);
    assert.equal(norm.action.tool, t.id, `example maps to wrong tool: ${t.id} vs ${norm.action.tool} (${t.example})`);
  }
});

test('math evaluator: arithmetic, precedence, percent, functions; rejects junk', () => {
  assert.equal(evalMath('2+3*4').value, 14);
  assert.equal(evalMath('(2+3)*4').value, 20);
  assert.equal(evalMath('2^10').value, 1024);
  assert.equal(evalMath('-5 + 2').value, -3);
  assert.equal(evalMath('15/100*80').value, 12);
  assert.equal(evalMath('50%').value, 0.5);
  assert.equal(evalMath('sqrt(144)').value, 12);
  assert.equal(evalMath('what is 1,000 + 250?').value, 1250);
  assert.equal(evalMath('5 x 3').value, 15);
  assert.equal(evalMath('alert(1)').ok, false);
  assert.equal(evalMath('2+').ok, false);
  assert.equal(evalMath('1/0').ok, false);
  assert.equal(evalMath('').ok, false);
  assert.equal(evalMath('9'.repeat(300)).ok, false);
});

test('unit conversion: length, mass, temp, data, time; rejects mismatches', () => {
  assert.ok(Math.abs(convertUnit(10, 'km', 'miles').value - 6.213711922) < 1e-6);
  assert.equal(convertUnit(1, 'lb', 'g').value, 453.59237);
  assert.ok(Math.abs(convertUnit(100, 'c', 'f').value - 212) < 1e-9);
  assert.ok(Math.abs(convertUnit(32, 'f', 'c').value) < 1e-9);
  assert.equal(convertUnit(1, 'kb', 'b').value, 1000);
  assert.equal(convertUnit(1, 'h', 'min').value, 60);
  assert.equal(convertUnit(5, 'km', 'kg').ok, false);
  assert.equal(convertUnit(5, 'parsec', 'm').ok, false);
  assert.equal(normalizeUnit('Kilometers'), 'km');
  assert.equal(normalizeUnit('°C'), 'c');
  assert.equal(normalizeUnit('fl oz'), 'floz');
});

test('currency codes', () => {
  assert.equal(normalizeCurrency('usd'), 'usd');
  assert.equal(normalizeCurrency('Euros'), 'eur');
  assert.equal(normalizeCurrency('£'), 'gbp');
  assert.equal(normalizeCurrency('dogecoin'), null);
});

test('text helpers: stats, base64, json, dates, ics', () => {
  const s = textStats('Hello world. This is Nio!\nSecond line.');
  assert.equal(s.words, 7);
  assert.equal(s.lines, 2);
  assert.equal(s.sentences, 3);
  assert.equal(base64Decode(base64Encode('héllo ✓')).text, 'héllo ✓');
  assert.equal(base64Encode('hello'), 'aGVsbG8=');
  assert.equal(base64Decode('not base64!').ok, false);
  assert.equal(formatJson('{"a":1}').text, '{\n  "a": 1\n}');
  assert.equal(formatJson('{bad').ok, false);
  assert.equal(parseDate('2026-12-31 15:00').getHours(), 15);
  assert.equal(parseDate('2026-02-31'), null);
  assert.equal(daysBetween('2026-12-26', '2027-01-01'), 6);
  assert.equal(daysBetween('2027-01-01', '2026-12-26'), -6);
  assert.equal(addDays('2026-12-31', 1).getFullYear(), 2027);
  const ics = buildIcs({ title: 'Dentist; check', start: '2026-12-31 15:00', minutes: 60, uid: 'x' });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.includes('DTSTART:20261231T150000Z'));
  assert.ok(ics.includes('SUMMARY:Dentist\\; check'));
  assert.ok(ics.includes('END:VEVENT'));
  assert.equal(buildIcs({ title: 'x', start: 'nope' }), null);
});

test('random tools: password, uuid, pick', () => {
  const pw = generatePassword({ length: 24, symbols: true });
  assert.equal(pw.length, 24);
  assert.match(pw, /[a-z]/);
  assert.match(pw, /[A-Z]/);
  assert.match(pw, /[0-9]/);
  assert.match(pw, /[!@#$%^&*\-_=+?]/);
  assert.equal(generatePassword({ length: 200 }).length, 128);
  assert.equal(generatePassword({ length: 2 }).length, 8);
  assert.match(makeUuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(['a', 'b', 'c'].includes(randomPick(['a', 'b', 'c'])));
  assert.equal(randomPick([]), null);
});

test('Nio Brain: new commands map to the right tools', () => {
  assert.equal(act('what is 15% of 80').tool, 'calc.eval');
  assert.equal(act('12 * 8').tool, 'calc.eval');
  assert.equal(act('convert 10 km to miles').tool, 'convert.unit');
  assert.equal(act('10 km in miles').args.to, 'mi');
  assert.equal(act('convert 100 f to c').tool, 'convert.unit');
  assert.equal(act('20 usd to eur').tool, 'fx.convert');
  assert.equal(act('20 usd to eur').args.from, 'usd');
  assert.equal(act('20 usd to eur').args.to, 'eur');
  assert.equal(act('days until 2027-01-01').tool, 'date.calc');
  assert.equal(act('days between 2026-12-01 and 2026-12-26').args.op, 'between');
  assert.equal(act('password 20').tool, 'password.generate');
  assert.equal(act('password 20').args.length, 20);
  assert.equal(act('generate a password').args.length, 20);
  assert.equal(act('sha256 of hello').tool, 'hash.text');
  assert.equal(act('sha256 of hello').args.algo, 'sha256');
  assert.equal(act('sha512 of hello').args.algo, 'sha512');
  assert.equal(act('hash hello').args.algo, 'sha256');
  assert.equal(act('base64 encode hello').args.mode, 'encode');
  assert.equal(act('decode aGVsbG8=').args.mode, 'decode');
  assert.equal(act('new uuid').tool, 'uuid.generate');
  assert.equal(act('flip a coin').tool, 'random.pick');
  assert.equal(act('flip a coin').args.options.length, 2);
  assert.equal(act('roll a dice').args.options.length, 6);
  assert.equal(act('roll a d20').args.options.length, 20);
  assert.deepEqual(act('pick one: tea, coffee, water').args.options, ['tea', 'coffee', 'water']);
  assert.equal(act('qr https://example.com').tool, 'qr.create');
  assert.equal(act('say good morning').tool, 'speak.text');
  assert.equal(act('word count: one two three').tool, 'text.stats');
  assert.equal(act('word count: one two three').args.text, 'one two three');
  assert.equal(act('format json {"a":1}').tool, 'json.format');
  assert.equal(act('wikipedia Mercury').tool, 'wiki.lookup');
  assert.equal(act('who is Ada Lovelace').tool, 'wiki.lookup');
  assert.equal(act('find in my notes milk').tool, 'note.search');
  assert.equal(act('call +1 555 123 4567').tool, 'call.dial');
  assert.equal(act('maps coffee near me').tool, 'maps.search');
  assert.equal(act('whatsapp +1 555 123 4567 I am late').tool, 'whatsapp.message');
  const ev = act('event: Dentist on 2026-12-31 at 3pm for 45 minutes');
  assert.equal(ev.tool, 'calendar.event');
  assert.equal(ev.args.start, '2026-12-31 15:00');
  assert.equal(ev.args.minutes, 45);
});

test('Nio Brain: date in N days and event validation', () => {
  const now = new Date(2026, 11, 26, 10, 0, 0).getTime();
  const a = act('what date is in 10 days', now);
  assert.equal(a.tool, 'date.calc');
  assert.equal(a.args.op, 'add');
  assert.equal(a.args.date, '2026-12-26');
  assert.equal(a.args.days, 10);
  const p = planLocal('event: Dentist sometime');
  assert.equal(p.actions.length, 0);
  assert.match(p.say, /event:/);
  assert.equal(normalizeAction({ tool: 'calendar.event', args: { title: 'x', start: '2026-12-31', minutes: 5 } }).ok, true);
  assert.equal(normalizeAction({ tool: 'calendar.event', args: { title: 'x', start: 'bad', minutes: 5 } }).ok, false);
  assert.equal(normalizeAction({ tool: 'calendar.event', args: { title: '', start: '2026-12-31', minutes: 5 } }).ok, false);
});

test('link builders: tel, whatsapp, maps', () => {
  assert.equal(buildTel({ to: '+1 (555) 123-4567' }), 'tel:+15551234567');
  assert.equal(buildTel({ to: 'abc' }), null);
  assert.equal(buildWhatsApp({ to: '+1 555 123 4567', text: 'hi there' }), 'https://wa.me/15551234567?text=hi%20there');
  assert.equal(buildWhatsApp({ to: 'x' }), null);
  assert.equal(buildMaps('coffee & tea'), 'https://www.openstreetmap.org/search?query=coffee%20%26%20tea');
  assert.equal(buildMaps('  '), null);
});

test('new tools: normalization limits and confirm risk', () => {
  assert.equal(normalizeAction({ tool: 'password.generate', args: { length: 4 } }).ok, false);
  assert.equal(normalizeAction({ tool: 'password.generate', args: { length: 500 } }).ok, false);
  assert.equal(normalizeAction({ tool: 'base64', args: { mode: 'encode', text: '' } }).ok, false);
  assert.equal(normalizeAction({ tool: 'random.pick', args: { options: [] } }).ok, false);
  assert.equal(normalizeAction({ tool: 'random.pick', args: { options: 'a, b' } }).action.args.options.length, 2);
  assert.equal(normalizeAction({ tool: 'fx.convert', args: { amount: 5, from: 'usd', to: 'usd' } }).ok, false);
  assert.equal(normalizeAction({ tool: 'wiki.lookup', args: { query: '' } }).ok, false);
  assert.equal(normalizeAction({ tool: 'convert.unit', args: { value: 1, from: 'km', to: 'kg' } }).ok, false);
  for (const [tool, args] of [
    ['call.dial', { to: '+15551234567' }],
    ['maps.search', { query: 'x' }],
    ['whatsapp.message', { to: '+15551234567', text: 'hi' }],
    ['calendar.event', { title: 'x', start: '2026-12-31 10:00', minutes: 30 }],
  ]) {
    assert.equal(normalizeAction({ tool, args }).action.risk, 'confirm', tool);
  }
  for (const [tool, args] of [
    ['calc.eval', { expression: '1+1' }],
    ['convert.unit', { value: 1, from: 'km', to: 'm' }],
    ['qr.create', { text: 'hi' }],
    ['uuid.generate', {}],
  ]) {
    assert.equal(normalizeAction({ tool, args }).action.risk, 'low', tool);
  }
});

test('executeAction routes the new tools to the adapter', async () => {
  const calls = [];
  const ok = (name) => async (a) => {
    calls.push([name, a]);
    return { ok: true, message: name };
  };
  const env = {
    searchNotes: ok('searchNotes'),
    dial: ok('dial'),
    openMaps: ok('openMaps'),
    openWhatsapp: ok('openWhatsapp'),
    addEvent: ok('addEvent'),
    calc: ok('calc'),
    convert: ok('convert'),
    fxConvert: ok('fxConvert'),
    wikiLookup: ok('wikiLookup'),
    dateCalc: ok('dateCalc'),
    textStats: ok('textStats'),
    formatJson: ok('formatJson'),
    showQr: ok('showQr'),
    speak: ok('speak'),
    makePassword: ok('makePassword'),
    hashText: ok('hashText'),
    encodeBase64: ok('encodeBase64'),
    makeUuid: ok('makeUuid'),
    pickRandom: ok('pickRandom'),
  };
  const run = async (raw) => {
    const n = normalizeAction(raw);
    assert.equal(n.ok, true, n.error);
    return executeAction(n.action, env);
  };
  await run({ tool: 'note.search', args: { query: 'x' } });
  await run({ tool: 'call.dial', args: { to: '+15551234567' } });
  await run({ tool: 'maps.search', args: { query: 'x' } });
  await run({ tool: 'whatsapp.message', args: { to: '+15551234567', text: 'hi' } });
  await run({ tool: 'calendar.event', args: { title: 'x', start: '2026-12-31 10:00', minutes: 30 } });
  await run({ tool: 'calc.eval', args: { expression: '1+1' } });
  await run({ tool: 'convert.unit', args: { value: 1, from: 'km', to: 'm' } });
  await run({ tool: 'fx.convert', args: { amount: 1, from: 'usd', to: 'eur' } });
  await run({ tool: 'wiki.lookup', args: { query: 'x' } });
  await run({ tool: 'date.calc', args: { op: 'until', date: '2027-01-01' } });
  await run({ tool: 'text.stats', args: { text: 'a b' } });
  await run({ tool: 'json.format', args: { text: '{}' } });
  await run({ tool: 'qr.create', args: { text: 'x' } });
  await run({ tool: 'speak.text', args: { text: 'x' } });
  await run({ tool: 'password.generate', args: { length: 12 } });
  await run({ tool: 'hash.text', args: { text: 'x', algo: 'sha256' } });
  await run({ tool: 'base64', args: { mode: 'encode', text: 'x' } });
  await run({ tool: 'uuid.generate', args: {} });
  await run({ tool: 'random.pick', args: { options: ['a', 'b'] } });
  assert.deepEqual(calls.map((c) => c[0]), [
    'searchNotes', 'dial', 'openMaps', 'openWhatsapp', 'addEvent', 'calc', 'convert', 'fxConvert', 'wikiLookup',
    'dateCalc', 'textStats', 'formatJson', 'showQr', 'speak', 'makePassword', 'hashText', 'encodeBase64', 'makeUuid', 'pickRandom',
  ]);
  assert.equal(calls[1][1], 'tel:+15551234567');
  const bad = await executeAction(normalizeAction({ tool: 'calc.eval', args: { expression: '1+1' } }).action, {});
  assert.equal(bad.ok, false);
  assert.match(bad.message, /Action failed/);
});

test('extreme tools: case, reverse, roman, strength, age, discount, tip, calories', () => {
  assert.equal(caseChange('hello world', 'upper').text, 'HELLO WORLD');
  assert.equal(caseChange('Hello World', 'snake').text, 'hello_world');
  assert.equal(caseChange('Hello World', 'kebab').text, 'hello-world');
  assert.equal(caseChange('Hello World', 'slug').text, 'hello-world');
  assert.equal(caseChange('hello world', 'camel').text, 'helloWorld');
  assert.equal(caseChange('hello world', 'reverse').text, 'dlrow olleh');
  assert.equal(caseChange('', 'upper').ok, false);
  assert.equal(reverseText('abcdef').text, 'fedcba');
  assert.equal(reverseText('ab cd').text, 'dc ba');
  assert.equal(romanConvert(2026).roman, 'MMXXVI');
  assert.equal(romanConvert('MMXXVI').number, 2026);
  assert.equal(romanConvert(0).ok, false);
  assert.equal(romanConvert('IIII').ok, false);
  assert.equal(passwordStrength('abc').label, 'Weak');
  assert.equal(passwordStrength('A1b2C3d4!e5F6g7').label, 'Strong');
  assert.equal(passwordStrength('').ok, false);
  const age = ageCalc('1990-05-12', new Date(2026, 11, 26).getTime());
  assert.equal(age.age, 36);
  assert.equal(age.daysToBirthday > 0, true);
  assert.equal(ageCalc('nope').ok, false);
  assert.equal(discountCalc(100, 20).final, 80);
  assert.equal(discountCalc(100, 20).saved, 20);
  assert.equal(discountCalc(100, 200).ok, false);
  assert.equal(tipCalc(50, 15, 2).tip, 7.5);
  assert.equal(tipCalc(50, 15, 2).perPerson, 28.75);
  const cal = calorieCalc({ sex: 'm', age: 30, heightCm: 175, weightKg: 70, activity: 1.2 });
  assert.equal(cal.bmr, 1649);
  assert.equal(cal.ok, true);
  assert.equal(calorieCalc({ sex: 'm', age: 0, heightCm: 175, weightKg: 70 }).ok, false);
});

test('extreme tools: planner commands map to new tools', () => {
  assert.equal(act('upper case hello').tool, 'text.case');
  assert.equal(act('upper case hello').args.mode, 'upper');
  assert.equal(act('reverse abc').tool, 'text.reverse');
  assert.equal(act('roman 2026').tool, 'roman.convert');
  assert.equal(act('password strength abc').tool, 'password.strength');
  assert.equal(act('age 1990-05-12').tool, 'age.calc');
  assert.equal(act('discount 100 20').tool, 'discount.calc');
  assert.equal(act('tip 50 15 2').tool, 'tip.calc');
  assert.equal(act('calories m 30 175 70 1.55').tool, 'calorie.calc');
  assert.equal(act('device info').tool, 'device.info');
  assert.equal(act('web search skyfree app').tool, 'web.search');
});
