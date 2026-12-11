import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeed } from '../src/guards.js';
import { testCfg, site, state } from './helpers.js';

const base = (over = {}) => ({
  siteCount: 10, prev: null, offers: [], site: site(['A01', 100]), approved: new Set(), cfg: testCfg(), approve: false, ...over,
});
const codes = (r) => r.abort.map((a) => a.slice(0, 2));

test('G1: порожній каталог сайту', () => {
  assert.deepEqual(codes(checkFeed(base({ siteCount: 0 }))), ['G1']);
});

test('G1: каталог сайту різко зменшився', () => {
  assert.deepEqual(codes(checkFeed(base({ siteCount: 4, prev: state({}) }))), ['G1']); // siteSkuCount 10
});

test('G2: товарів у фіді різко менше', () => {
  const prev = { ...state({}), offerCount: 100 };
  const offers = [{ sku: 'A01', price: 100, qty: 1, availability: 'in_stock' }];
  assert.deepEqual(codes(checkFeed(base({ prev, offers }))), ['G2']);
});

test('G4: забагато змінених цін — відміна, з --approve — дозволено', () => {
  const offers = [{ sku: 'A01', price: 120, qty: 1, availability: 'in_stock' }];
  assert.deepEqual(codes(checkFeed(base({ offers }))), ['G4']);
  assert.deepEqual(checkFeed(base({ offers, approve: true })).abort, []);
});

test('G4: порівнює з попередньою публікацією, а не з сайтом', () => {
  const prev = state({ A01: { base: 120, price: 120, qty: 1, promo: null } });
  const offers = [{ sku: 'A01', price: 120, qty: 1, availability: 'in_stock' }];
  assert.deepEqual(checkFeed(base({ prev, offers, siteCount: 10 })).abort, []);
});

test('G6: нових більше ліміту / без схвалення / чужий SKU', () => {
  const cfg = testCfg({ newProducts: { maxPerRun: 1 } });
  const n = (sku) => ({ sku, isNew: true, price: 1, qty: 1, availability: 'in_stock' });
  assert.ok(codes(checkFeed(base({ cfg, offers: [n('N01'), n('N02')], approved: new Set(['N01', 'N02']) }))).includes('G6'));
  assert.deepEqual(codes(checkFeed(base({ offers: [n('N01')] }))), ['G6']);
  assert.deepEqual(codes(checkFeed(base({ offers: [{ sku: 'ZZZ', price: 100, qty: 1, availability: 'in_stock' }] }))), ['G6']);
});

test('нормальний запуск — без відміни', () => {
  const offers = [{ sku: 'A01', price: 100, qty: 1, availability: 'in_stock' }];
  assert.deepEqual(checkFeed(base({ offers })).abort, []);
});
