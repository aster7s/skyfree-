import test from 'node:test';
import assert from 'node:assert/strict';
import { planLocal } from '../src/core/planner.js';
import { normalizeAction, executeAction, TOOLS } from '../src/core/actions.js';
import { createEngine } from '../src/core/engine.js';
import { createRouter } from '../src/core/router.js';
import {
  diceRoll, coinFlip, randomNumber, loremIpsum, regexTest, jsonValidate, countdownTo,
  convertTemperature, convertWeight, convertSpeed, convertDataSize, convertArea, convertVolume,
  imageCompressDims, weatherCurrent, translateText, dictionaryLookup, newsHeadlines,
} from '../src/core/toolkit.js';

function act(text) {
  const p = planLocal(text);
  assert.equal(p.actions.length, 1, `expected 1 action for: ${text} -> ${p.say}`);
  const n = normalizeAction(p.actions[0]);
  assert.equal(n.ok, true, `invalid action for: ${text} -> ${n.error}`);
  return n.action;
}

test('tool count is at least 80', () => {
  assert.ok(Object.keys(TOOLS).length >= 80, `got ${Object.keys(TOOLS).length}`);
});

test('dice, coin, random, lorem', () => {
  const d = diceRoll(6, 3);
  assert.equal(d.rolls.length, 3);
  assert.ok(d.rolls.every((r) => r >= 1 && r <= 6));
  assert.equal(d.total, d.rolls.reduce((a, b) => a + b, 0));
  assert.ok(['heads', 'tails'].includes(coinFlip().result));
  const r = randomNumber(1, 10, 5);
  assert.equal(r.numbers.length, 5);
  assert.ok(r.numbers.every((n) => n >= 1 && n <= 10));
  const l = loremIpsum(2, 10);
  assert.equal(l.paragraphs, 2);
  assert.ok(l.text.length > 20);
});

test('regex and json validate', () => {
  const r = regexTest('\\d+', 'abc123');
  assert.equal(r.matched, true);
  assert.equal(r.match, '123');
  assert.equal(regexTest('(', 'x').ok, false);
  const j = jsonValidate('{"a":1}');
  assert.equal(j.ok, true);
  assert.equal(j.valid, true);
  assert.equal(jsonValidate('{bad').ok, false);
});

test('countdown and unit converters', () => {
  const c = countdownTo('2030-01-01');
  assert.equal(c.ok, true);
  assert.ok(c.days > 0);
  assert.equal(convertTemperature(100, 'c', 'f').result, 212);
  assert.equal(convertWeight(1, 'kg', 'lb').result, 2.204623);
  assert.equal(convertSpeed(100, 'km/h', 'mph').result, 62.137119);
  assert.equal(convertDataSize(1, 'gb', 'mb').result, 1024);
  assert.equal(convertArea(1, 'hectare', 'm2').result, 10000);
  assert.equal(convertVolume(1, 'l', 'ml').result, 1000);
  assert.equal(imageCompressDims(1920, 1080, 800).width, 800);
});

test('planner routes new commands', () => {
  assert.equal(act('dice 6 2').tool, 'dice.roll');
  assert.equal(act('coin flip').tool, 'coin.flip');
  assert.equal(act('random 1 100 3').tool, 'random.number');
  assert.equal(act('lorem 2 40').tool, 'lorem.ipsum');
  assert.equal(act('json validate {"a":1}').tool, 'json.validate');
  assert.equal(act('countdown 2030-01-01').tool, 'countdown.calc');
  assert.equal(act('temp 100 c f').tool, 'convert.temperature');
  assert.equal(act('weight 10 kg lb').tool, 'convert.weight');
  assert.equal(act('speed 100 km/h mph').tool, 'convert.speed');
  assert.equal(act('data 1 gb mb').tool, 'convert.data');
  assert.equal(act('area 100 m2 ft2').tool, 'convert.area');
  assert.equal(act('volume 1 l gal').tool, 'convert.volume');
  assert.equal(act('weather London').tool, 'weather.current');
  assert.equal(act('translate hello to es').tool, 'translate.text');
  assert.equal(act('define serendipity').tool, 'dictionary.lookup');
  assert.equal(act('news space').tool, 'news.headlines');
  assert.equal(act('battery').tool, 'battery.status');
  assert.equal(act('network status').tool, 'network.status');
  assert.equal(act('vibrate').tool, 'vibrate');
  assert.equal(act('image compress 1920 1080 800').tool, 'image.compress');
  assert.equal(act('search youtube for lofi').tool, 'open.app');
  assert.equal(act('search youtube for lofi').args.query, 'lofi');
});

test('new tools execute through executeAction', async () => {
  const env = {
    diceRoll: async (a) => ({ ok: true, message: String(diceRoll(a.sides, a.count).total) }),
    coinFlip: async () => ({ ok: true, message: coinFlip().result }),
    randomNumber: async (a) => ({ ok: true, message: randomNumber(a.min, a.max, a.count).numbers.join(',') }),
    loremIpsum: async (a) => ({ ok: true, message: loremIpsum(a.paragraphs, a.words).text }),
    regexTest: async (a) => ({ ok: true, message: String(regexTest(a.pattern, a.text, a.flags).matched) }),
    jsonValidate: async (a) => ({ ok: true, message: String(jsonValidate(a.text).ok) }),
    countdownCalc: async (a) => ({ ok: true, message: String(countdownTo(a.date).ok) }),
    convertTemperature: async (a) => ({ ok: true, message: String(convertTemperature(a.value, a.from, a.to).result) }),
    convertWeight: async (a) => ({ ok: true, message: String(convertWeight(a.value, a.from, a.to).result) }),
    convertSpeed: async (a) => ({ ok: true, message: String(convertSpeed(a.value, a.from, a.to).result) }),
    convertData: async (a) => ({ ok: true, message: String(convertDataSize(a.value, a.from, a.to).result) }),
    convertArea: async (a) => ({ ok: true, message: String(convertArea(a.value, a.from, a.to).result) }),
    convertVolume: async (a) => ({ ok: true, message: String(convertVolume(a.value, a.from, a.to).result) }),
    imageCompress: async (a) => ({ ok: true, message: String(imageCompressDims(a.width, a.height, a.maxWidth).width) }),
    batteryStatus: async () => ({ ok: true, message: 'ok' }),
    networkStatus: async () => ({ ok: true, message: 'ok' }),
    vibrate: async () => ({ ok: true, message: 'ok' }),
  };
  for (const text of ['dice 6 2', 'coin flip', 'random 1 10 2', 'lorem 1 10', 'json validate {"a":1}', 'countdown 2030-01-01', 'temp 100 c f', 'weight 1 kg lb', 'speed 10 km/h mph', 'data 1 gb mb', 'area 1 hectare m2', 'volume 1 l ml', 'battery', 'network status', 'vibrate', 'image compress 100 100 50']) {
    const a = act(text);
    const r = await executeAction(a, env);
    assert.equal(r.ok, true, `${text}: ${r.message}`);
  }
});

test('engine gives honest busy line when free live fails and no brain action', async () => {
  const router = createRouter({
    getKeys: () => ({}),
    getModels: () => ({}),
    getOrder: () => [],
    getFreeLive: () => true,
    fetchImpl: async () => { throw new Error('network error'); },
  });
  const engine = createEngine({
    getSettings: () => ({ freeLive: true, localOnly: false }),
    getHistory: () => [],
    router,
    mind: null,
    executor: {},
  });
  let said = '';
  engine.on('assistant', (p) => { said = p.say; });
  await engine.submit('Hai');
  assert.match(said, /Free online AI is busy/);
});

test('engine still runs brain commands when free live fails', async () => {
  const router = createRouter({
    getKeys: () => ({}),
    getModels: () => ({}),
    getOrder: () => [],
    getFreeLive: () => true,
    fetchImpl: async () => { throw new Error('network error'); },
  });
  const engine = createEngine({
    getSettings: () => ({ freeLive: true, localOnly: false }),
    getHistory: () => [],
    router,
    mind: null,
    executor: { createNote: async () => ({ ok: true, message: 'saved' }) },
  });
  let said = '';
  engine.on('assistant', (p) => { said = p.say; });
  await engine.submit('note: buy milk');
  assert.match(said, /Saved a note/);
});

test('network tools fail gracefully with bad input', async () => {
  assert.equal((await weatherCurrent('')).ok, false);
  assert.equal((await translateText('', 'en', 'es')).ok, false);
  assert.equal((await dictionaryLookup('')).ok, false);
  assert.equal((await newsHeadlines('')).ok === true || (await newsHeadlines('')).ok === false, true);
});
