import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { publish } from '../src/publish/github.js';
import { buildYml, contentHash } from '../src/feed/yml.js';

const gh = { owner: 'shop', repo: 'procraft-feed', path: 'feed.xml', branch: 'main' };
const feedCfg = { stockMode: 'quantity+status', shopName: 'Procraft' };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/** Підмінити fetch послідовністю відповідей; повертає журнал викликів. */
function mockFetch(responses) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) });
    const [status, body] = responses.shift();
    return new Response(JSON.stringify(body), { status });
  };
  return calls;
}

const b64 = (s) => Buffer.from(s).toString('base64');

test('файл ще не існує → створює без sha', async () => {
  const calls = mockFetch([[404, { message: 'Not Found' }], [201, { commit: { html_url: 'https://c/1' } }]]);
  const r = await publish(gh, 't', buildYml([], feedCfg), 'msg', contentHash);
  assert.deepEqual(r, { changed: true, commitUrl: 'https://c/1' });
  assert.equal(calls[1].method, 'PUT');
  assert.equal(calls[1].body.sha, undefined);
  assert.equal(calls[1].body.branch, 'main');
});

test('вміст не змінився (інша лише дата) → без коміту', async () => {
  const offers = [{ sku: '030214', price: 530, qty: 4, availability: 'in_stock' }];
  const old = buildYml(offers, feedCfg, new Date(2026, 0, 1));
  const calls = mockFetch([[200, { sha: 'abc', content: b64(old) }]]);
  const r = await publish(gh, 't', buildYml(offers, feedCfg, new Date()), 'msg', contentHash);
  assert.deepEqual(r, { changed: false });
  assert.equal(calls.length, 1);
});

test('конфлікт sha (409) → перечитує й повторює', async () => {
  const calls = mockFetch([
    [200, { sha: 'old', content: b64('<x/>') }],
    [409, { message: 'conflict' }],
    [200, { sha: 'new', content: b64('<y/>') }],
    [200, { commit: { html_url: 'https://c/2' } }],
  ]);
  const r = await publish(gh, 't', buildYml([], feedCfg), 'msg', contentHash);
  assert.equal(r.changed, true);
  assert.equal(calls[3].body.sha, 'new');
});

test('401 → помилка без повторів', async () => {
  mockFetch([[401, { message: 'Bad credentials' }]]);
  await assert.rejects(publish(gh, 'bad', buildYml([], feedCfg), 'msg', contentHash), /HTTP 401/);
});
