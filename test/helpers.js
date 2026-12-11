import { DEFAULTS, deepMerge } from '../src/config.js';

/** Конфіг для тестів: значення за замовчуванням + перекриття. */
export function testCfg(over = {}) {
  return deepMerge(DEFAULTS, over);
}

/** Товар УкрСкладу. */
export const item = (sku, price, qty = 1, extra = {}) => ({ sku, name: `Товар ${sku}`, price, promoPrice: 0, qty, ...extra });

/** Каталог сайту з пар [sku, price, availability]. */
export const site = (...rows) =>
  new Map(rows.map(([sku, price = 100, availability = 'in_stock']) => [sku, { price, availability }]));

/** Попередній стан з {sku: {base, price, qty, promo}}. */
export const state = (items) => ({ publishedAt: '2026-12-01T00:00:00Z', hash: 'x', offerCount: Object.keys(items).length, siteSkuCount: 10, items });
