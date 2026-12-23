import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOffers } from '../src/transform.js';
import { checkFeed } from '../src/guards.js';
import { describeChanges, soldOnlineMessage } from '../src/changes.js';
import { freshUrl } from '../src/siteCatalog.js';
import { testCfg, item, site, state } from './helpers.js';

/** Послідовні запуски: кожен бере стан попереднього, як у справжньому житті. */
function runner(firstState, cfg = testCfg()) {
  let prev = firstState;
  return (qty, avail, { siteLive = true, price = 100 } = {}) => {
    const r = buildOffers({ items: [item('A01', price, qty)], site: site(['A01', price, avail]), prev, approved: new Set(), cfg, siteLive });
    prev = state(r.nextItems);
    return { ...r, qty: r.offers[0].qty };
  };
}
const start = (qty) => state({ A01: { base: 100, price: 100, qty, promo: null } }); // стан від v1.0.x, без нових полів

test('розкупили на сайті, в УкрСкладі не проведено → 0, доки залишок не зміниться', () => {
  const run = runner(start(1));
  assert.equal(run(1, 'in_stock').qty, 1);
  const r = run(1, 'out_of_stock');
  assert.equal(r.qty, 0);
  assert.equal(r.offers[0].availability, 'out_of_stock');
  assert.equal(r.soldOnline[0].isNew, true);
  assert.match(r.rows[0].note, /продано онлайн/);
  const again = run(1, 'out_of_stock');
  assert.equal(again.qty, 0);
  assert.equal(again.soldOnline[0].isNew, false);
  assert.equal(run(0, 'out_of_stock').soldOnline.length, 0); // провели
});

test('привезли товар: сайт ще показує «немає» до імпорту — це не продаж', () => {
  const run = runner(start(0));
  run(0, 'out_of_stock');
  for (let i = 0; i < 5; i++) assert.equal(run(5, 'out_of_stock').qty, 5);
  assert.equal(run(5, 'in_stock').qty, 5);
  assert.equal(run(5, 'in_stock').qty, 5);
  assert.equal(run(5, 'out_of_stock').qty, 0); // а це вже продаж
});

test('товар закінчився і повернувся, поки сайт відстає від фіду', () => {
  const run = runner(start(2));
  run(2, 'in_stock');
  run(0, 'in_stock'); // сайт ще не імпортував 0
  assert.equal(run(3, 'in_stock').qty, 3);
  assert.equal(run(3, 'out_of_stock').qty, 3); // імпортував старий фід із 0
});

test('після продажу онлайн привезли ще: новий залишок не блокується', () => {
  const run = runner(start(1));
  run(1, 'in_stock');
  assert.equal(run(1, 'out_of_stock').qty, 0);
  assert.equal(run(6, 'out_of_stock').qty, 6);
  assert.equal(run(6, 'out_of_stock').qty, 6);
});

test('замовлення скасовано: сайт знову показує «є» → залишок з УкрСкладу', () => {
  const run = runner(start(1));
  run(1, 'in_stock');
  run(1, 'out_of_stock');
  assert.equal(run(1, 'in_stock').qty, 1);
});

test('каталог з кешу: нових рішень немає, наявне утримання зберігається', () => {
  const run = runner(start(1));
  run(1, 'in_stock');
  assert.equal(run(1, 'out_of_stock', { siteLive: false }).qty, 1);
  assert.equal(run(1, 'out_of_stock').qty, 0);
  assert.equal(run(1, 'in_stock', { siteLive: false }).qty, 0);
});

test('одразу після оновлення з v1.0.x і з вимкненим прапорцем утримань немає', () => {
  assert.equal(runner(start(1))(1, 'out_of_stock').qty, 1);
  const run = runner(start(1), testCfg({ onlineSales: { enabled: false } }));
  run(1, 'in_stock');
  assert.equal(run(1, 'out_of_stock').qty, 1);
});

test('акція й ціна під час утримання не губляться', () => {
  const run = runner(state({ A01: { base: 120, price: 120, qty: 1, promo: null } }));
  assert.equal(run(1, 'in_stock').offers[0].oldPrice, 120);
  const o = run(1, 'out_of_stock').offers[0];
  assert.deepEqual([o.qty, o.price, o.oldPrice], [0, 100, 120]);
});

test('G7: масове зникнення товарів на сайті — відміна, з --approve дозволено', () => {
  const base = { siteCount: 10, prev: null, offers: [], site: site(['A01']), approved: new Set(), cfg: testCfg(), soldOnlineNew: 21 };
  assert.match(checkFeed({ ...base, approve: false }).abort.join(), /^G7/);
  assert.deepEqual(checkFeed({ ...base, approve: true }).abort, []);
  assert.deepEqual(checkFeed({ ...base, approve: false, soldOnlineNew: 20 }).abort, []);
});

test('повідомлення і свіжий URL', () => {
  assert.match(soldOnlineMessage([{ sku: 'A01', name: 'Диск', qty: 1, isNew: true }]), /A01 Диск: в УкрСкладі ще 1 шт\. \(нове\)/);
  const c = describeChanges({ A01: { price: 1, qty: 1 } }, [{ sku: 'A01', price: 1, qty: 0, soldOnline: true }], new Map());
  assert.match(c.lines[0], /продано онлайн/);
  assert.equal(freshUrl('https://x.test/f?orgId=1', 5), 'https://x.test/f?orgId=1&_=5');
});
