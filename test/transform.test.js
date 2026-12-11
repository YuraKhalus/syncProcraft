import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildOffers, mergeSklad, invalidReason, applyPromo } from '../src/transform.js';
import { testCfg, item, site, state } from './helpers.js';

const run = (opts) => buildOffers({ approved: new Set(), cfg: testCfg(), prev: null, ...opts });
const offer = (res, sku) => res.offers.find((o) => o.sku === sku);
const status = (res, sku) => res.rows.find((r) => r.sku === sku)?.status;

describe('фільтр асортименту', () => {
  test('у фід потрапляють лише SKU сайту', () => {
    const res = run({ items: [item('030202', 645, 3), item('999999', 100)], site: site(['030202', 600]) });
    assert.deepEqual(res.offers.map((o) => o.sku), ['030202']);
    assert.equal(status(res, '999999'), 'candidate');
  });

  test('ціна 0 → знято з продажу, не потрапляє у фід навіть з кількістю', () => {
    const res = run({ items: [item('000404', 0, 5)], site: site(['000404', 2100]) });
    assert.equal(res.offers.length, 0);
    assert.equal(status(res, '000404'), 'withdrawn');
  });

  test('SKU сайту, якого немає в УкрСкладі: report — не чіпаємо', () => {
    const res = run({ items: [], site: site(['SB3050']) });
    assert.equal(res.offers.length, 0);
    assert.equal(status(res, 'SB3050'), 'missing_in_ukrsklad');
  });

  test('SKU сайту, якого немає в УкрСкладі: out_of_stock — немає в наявності, без ціни', () => {
    const res = run({ items: [], site: site(['SB3050']), cfg: testCfg({ missingInUkrsklad: { mode: 'out_of_stock' } }) });
    assert.deepEqual(res.offers, [{ sku: 'SB3050', qty: 0, availability: 'out_of_stock' }]);
  });

  test('регістр SKU має значення', () => {
    const res = run({ items: [item('ab123', 100)], site: site(['AB123']) });
    assert.equal(res.offers.length, 0);
  });
});

describe('залишки', () => {
  test('від\'ємний і дробовий залишок → 0 / floor', () => {
    const res = run({ items: [item('A01', 100, -1), item('B01', 100, 2.7)], site: site(['A01', 100], ['B01', 100]) });
    assert.deepEqual([offer(res, 'A01').qty, offer(res, 'A01').availability], [0, 'out_of_stock']);
    assert.deepEqual([offer(res, 'B01').qty, offer(res, 'B01').availability], [2, 'in_stock']);
  });
});

describe('передзамовлення (preorder.enabled)', () => {
  const cfgOn = testCfg({ preorder: { enabled: true } });

  test('ціна 0 → передзамовлення без ціни й кількості', () => {
    const res = run({ items: [item('000003', 0, 0)], site: site(['000003', 255]), cfg: cfgOn });
    assert.deepEqual(offer(res, '000003'), { sku: '000003', availability: 'preorder' });
    assert.equal(status(res, '000003'), 'preorder');
  });

  test('ціна є, залишок 0 → передзамовлення, ціну не синхронізуємо', () => {
    const res = run({ items: [item('000012', 1515, 0)], site: site(['000012', 1400]), cfg: cfgOn });
    assert.deepEqual(offer(res, '000012'), { sku: '000012', availability: 'preorder' });
  });

  test('ціна є, залишок є → звичайна синхронізація', () => {
    const res = run({ items: [item('030202', 645, 3)], site: site(['030202', 645]), cfg: cfgOn });
    assert.deepEqual(offer(res, '030202'), { sku: '030202', qty: 3, availability: 'in_stock', price: 645 });
  });

  test('вимкнено → ціна 0 не потрапляє у фід, залишок 0 → немає в наявності з ціною', () => {
    const res = run({ items: [item('000003', 0, 0), item('000012', 1515, 0)], site: site(['000003', 255], ['000012', 1515]) });
    assert.equal(offer(res, '000003'), undefined);
    assert.deepEqual(offer(res, '000012'), { sku: '000012', qty: 0, availability: 'out_of_stock', price: 1515 });
  });

  test('товар не на сайті не стає передзамовленням', () => {
    const res = run({ items: [item('999999', 0, 0)], site: site(), cfg: cfgOn });
    assert.equal(res.offers.length, 0);
  });

  test('стан ціни зберігається: після передзамовлення акції рахуються від останньої опублікованої ціни', () => {
    const prev = state({ A01: { base: 100, price: 100, qty: 2, promo: null } });
    const pre = run({ items: [item('A01', 100, 0)], site: site(['A01', 100]), prev, cfg: cfgOn });
    assert.deepEqual(pre.nextItems.A01, { base: 100, price: 100, qty: 0, promo: null });
    const back = run({ items: [item('A01', 90, 1)], site: site(['A01', 100]), prev: state(pre.nextItems), cfg: cfgOn });
    assert.deepEqual([offer(back, 'A01').price, offer(back, 'A01').oldPrice], [90, 100]);
  });
});

describe('дублікати SKU', () => {
  test('однакова ціна: залишки сумуються', () => {
    const m = mergeSklad([item('S60000', 190, 1), item('S60000', 190, 2)]);
    assert.deepEqual([m.get('S60000').base, m.get('S60000').qty, m.get('S60000').duplicate], [190, 3, true]);
  });
  test('один запис з ціною 0 не створює конфлікту', () => {
    assert.equal(mergeSklad([item('S60000', 190), item('S60000', 0)]).get('S60000').base, 190);
  });
  test('різні ціни → ціну не передаємо, попередження', () => {
    const res = run({ items: [item('S80000', 260), item('S80000', 300)], site: site(['S80000', 260]) });
    assert.equal(offer(res, 'S80000').price, undefined);
    assert.equal(res.warnings.length, 1);
  });
});

describe('G3: утримання різкої зміни ціни', () => {
  test('перший запуск: порівняння з ціною сайту', () => {
    const res = run({ items: [item('YCD7510', 30)], site: site(['YCD7510', 15]) });
    assert.equal(offer(res, 'YCD7510').price, undefined);
    assert.equal(res.holds.length, 1);
  });
  test('--approve знімає утримання', () => {
    const res = run({ items: [item('YCD7510', 30)], site: site(['YCD7510', 15]), approve: true });
    assert.equal(offer(res, 'YCD7510').price, 30);
  });
  test('утримана ціна не потрапляє в стан — наступного разу знову утримується', () => {
    const prev = state({ X01: { base: 100, price: 100, qty: 1, promo: null } });
    const res = run({ items: [item('X01', 300)], site: site(['X01', 100]), prev });
    assert.equal(res.nextItems.X01.base, 100);
  });
});

describe('акції (promoMode auto)', () => {
  const cfg = testCfg();
  const now = '2026-12-08T10:00:00.000Z';
  const prevItem = (base, promo = null) => ({ base, price: base, qty: 1, promo });
  const promo = (cur, prev, hasState = true, c = cfg.feed) => applyPromo(cur, prev, hasState, c, now);

  test('перший запуск — без акцій', () => {
    assert.deepEqual(promo({ base: 80, promoPrice: 0 }, undefined, false), { price: 80, promo: null });
  });
  test('товар уперше синхронізується — без акцій', () => {
    assert.deepEqual(promo({ base: 80, promoPrice: 0 }, undefined, true), { price: 80, promo: null });
  });
  test('зниження ≥ порогу → акція зі старою ціною', () => {
    const r = promo({ base: 90, promoPrice: 0 }, prevItem(100));
    assert.equal(r.oldPrice, 100);
    assert.equal(r.promo.source, 'drop');
  });
  test('зниження < порогу → нова ціна без акції', () => {
    const r = promo({ base: 97, promoPrice: 0 }, prevItem(100));
    assert.deepEqual(r, { price: 97, promo: null });
  });
  test('ціна без змін → акція триває', () => {
    const active = { oldPrice: 100, since: 'x', source: 'drop' };
    const r = promo({ base: 90, promoPrice: 0 }, prevItem(90, active));
    assert.deepEqual([r.price, r.oldPrice, r.promo], [90, 100, active]);
  });
  test('повторне зниження → стара ціна лишається початковою', () => {
    const active = { oldPrice: 100, since: 'x', source: 'drop' };
    const r = promo({ base: 80, promoPrice: 0 }, prevItem(90, active));
    assert.deepEqual([r.price, r.oldPrice], [80, 100]);
  });
  test('підвищення → акцію знято (oldPrice 0)', () => {
    const r = promo({ base: 95, promoPrice: 0 }, prevItem(90, { oldPrice: 100, since: 'x', source: 'drop' }));
    assert.deepEqual(r, { price: 95, oldPrice: 0, promo: null });
  });
  test('явна «Акція ціна» з УкрСкладу', () => {
    const r = promo({ base: 100, promoPrice: 85 }, prevItem(100), false);
    assert.deepEqual([r.price, r.oldPrice, r.promo.source], [85, 100, 'ukrsklad']);
  });
  test('«Акція ціна» прибрана → акцію знято', () => {
    const r = promo({ base: 100, promoPrice: 0 }, prevItem(100, { oldPrice: 100, since: 'x', source: 'ukrsklad' }));
    assert.deepEqual(r, { price: 100, oldPrice: 0, promo: null });
  });
  test('promoMode off — стара ціна ніколи не передається', () => {
    const off = testCfg({ feed: { promoMode: 'off' } }).feed;
    assert.deepEqual(promo({ base: 50, promoPrice: 40 }, prevItem(100), true, off), { price: 50, promo: null });
  });
  test('чужу акцію на сайті не чіпаємо: oldPrice не передається', () => {
    const prev = state({ A01: prevItem(100) });
    const res = run({ items: [item('A01', 100)], site: site(['A01', 100]), prev });
    assert.equal('oldPrice' in offer(res, 'A01'), false);
  });
});

test('ланцюжок запусків через стан: вирівнювання → акція → триває → знято', () => {
  const s = site(['A01', 120]);
  const step = (prev, price) => {
    const res = run({ items: [item('A01', price)], site: s, prev, approve: true });
    return { o: offer(res, 'A01'), next: { ...state(res.nextItems) } };
  };
  let r = step(null, 100); // перший запуск: 120 → 100 без акції
  assert.deepEqual([r.o.price, r.o.oldPrice], [100, undefined]);
  r = step(r.next, 90); // −10 % → акція
  assert.deepEqual([r.o.price, r.o.oldPrice], [90, 100]);
  r = step(r.next, 90); // без змін → триває
  assert.deepEqual([r.o.price, r.o.oldPrice], [90, 100]);
  r = step(r.next, 85); // ще нижче → стара лишається 100
  assert.deepEqual([r.o.price, r.o.oldPrice], [85, 100]);
  r = step(r.next, 95); // підвищення → знято
  assert.deepEqual([r.o.price, r.o.oldPrice], [95, 0]);
  r = step(r.next, 95); // далі oldPrice не передається
  assert.deepEqual([r.o.price, r.o.oldPrice], [95, undefined]);
});

describe('нові товари', () => {
  const cfgOn = testCfg({ newProducts: { enabled: true } });
  test('схвалений кандидат потрапляє у фід з назвою й категорією', () => {
    const res = run({ items: [item('030401', 500, 2)], site: site(), approved: new Set(['030401']), cfg: cfgOn });
    assert.deepEqual(offer(res, '030401'), {
      sku: '030401', isNew: true, name: 'Товар 030401', category: 'Нові з УкрСкладу', price: 500, qty: 2, availability: 'in_stock',
    });
  });
  test('несхвалений кандидат не потрапляє', () => {
    const res = run({ items: [item('030401', 500)], site: site(), cfg: cfgOn });
    assert.equal(res.offers.length, 0);
  });
  test('вимкнено newProducts → схвалений не потрапляє', () => {
    const res = run({ items: [item('030401', 500)], site: site(), approved: new Set(['030401']) });
    assert.equal(res.offers.length, 0);
  });
  test('схвалений, що вже з\'явився на сайті → approvedDone', () => {
    const res = run({ items: [item('030401', 500)], site: site(['030401', 500]), approved: new Set(['030401']), cfg: cfgOn });
    assert.deepEqual(res.approvedDone, ['030401']);
  });
  test('невалідні SKU', () => {
    assert.ok(invalidReason('5', false));
    assert.ok(invalidReason('4Т', false));
    assert.ok(invalidReason('RTH-С012', false)); // кирилична С
    assert.ok(invalidReason('S60000', true));
    assert.equal(invalidReason('030401', false), '');
  });
});
