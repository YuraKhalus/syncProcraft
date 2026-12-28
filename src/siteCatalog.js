// Перелік товарів сайту (SKU + поточна ціна/наявність): Google-фід → кеш → CSV-експорт.
import fs from 'node:fs';
import { XMLParser } from 'fast-xml-parser';
import { parseCsvObjects } from './csv.js';
import { fetchWithRetry } from './http.js';

/** @typedef {'in_stock'|'out_of_stock'|'preorder'|'backorder'} Availability */
/**
 * @typedef {object} SiteProduct
 * @property {number|null} price
 * @property {Availability|null} availability
 */

/** "in stock" / "in_stock" / "preorder" → in_stock / preorder … */
export function normAvailability(v) {
  const s = String(v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ['in_stock', 'out_of_stock', 'preorder', 'backorder'].includes(s) ? s : null;
}
/** @typedef {{products: Map<string, SiteProduct>, source: string, fetchedAt: string}} SiteCatalog */

function num(v) {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Google Shopping RSS (g:id, g:price "5160.00 UAH", g:availability "in stock"). */
export function parseGoogleFeed(xml) {
  const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true });
  const doc = parser.parse(xml);
  let items = doc?.rss?.channel?.item ?? [];
  if (!Array.isArray(items)) items = [items];
  /** @type {Map<string, SiteProduct>} */
  const products = new Map();
  for (const it of items) {
    const sku = String(it['g:id'] ?? '').trim();
    if (!sku) continue;
    // Для акційного товару g:price — закреслена ціна, а діюча — у g:sale_price
    products.set(sku, { price: num(it['g:sale_price']) ?? num(it['g:price']), availability: normAvailability(it['g:availability']) });
  }
  return products;
}

/** CSV-експорт з адмінки (колонки sku, price, availability). */
export function parseSiteCsv(text) {
  const products = new Map();
  for (const r of parseCsvObjects(text)) {
    const sku = String(r.sku ?? '').trim();
    if (!sku) continue;
    products.set(sku, { price: num(r.price), availability: normAvailability(r.availability) });
  }
  return products;
}

/** Сайт кешує фід на годину; унікальний параметр дає свіжу наявність (потрібно для захисту онлайн-продажів). */
export function freshUrl(url, now = Date.now()) {
  const u = new URL(url);
  u.searchParams.set('_', String(now));
  return u.href;
}

function toJson(cat) {
  return { source: cat.source, fetchedAt: cat.fetchedAt, products: Object.fromEntries(cat.products) };
}

function fromJson(j) {
  return { source: j.source, fetchedAt: j.fetchedAt, products: new Map(Object.entries(j.products)) };
}

/**
 * Отримати каталог сайту. Порядок: URL Google-фіду → кеш (не старший за cacheMaxAgeDays) → CSV.
 * Успішне завантаження з URL оновлює кеш.
 * @param {object} cfg
 * @param {(level: string, msg: string) => void} log
 * @returns {Promise<SiteCatalog>}
 */
export async function loadSiteCatalog(cfg, log) {
  const src = cfg.site.skuSource;
  const cachePath = cfg.resolve(`${cfg.paths.state}/site-catalog.json`);

  if (src.url) {
    try {
      const res = await fetchWithRetry(freshUrl(src.url), { headers: { 'User-Agent': 'procraft-sync' }, timeoutMs: 60_000 }, { retries: 2 });
      const products = parseGoogleFeed(await res.text());
      if (products.size === 0) throw new Error('фід сайту не містить жодного товару');
      const cat = { products, source: 'url', fetchedAt: new Date().toISOString() };
      fs.mkdirSync(cfg.resolve(cfg.paths.state), { recursive: true });
      fs.writeFileSync(cachePath, JSON.stringify(toJson(cat)));
      return cat;
    } catch (e) {
      log('warn', `Не вдалося завантажити фід сайту (${e.message}), пробую кеш`);
    }
    if (fs.existsSync(cachePath)) {
      const cat = fromJson(JSON.parse(fs.readFileSync(cachePath, 'utf8')));
      const ageDays = (Date.now() - Date.parse(cat.fetchedAt)) / 86_400_000;
      if (ageDays <= src.cacheMaxAgeDays) return { ...cat, source: 'cache' };
      log('warn', `Кеш каталогу сайту застарий (${ageDays.toFixed(1)} дн.)`);
    }
  }

  if (src.fallbackCsv) {
    const p = cfg.resolve(src.fallbackCsv);
    if (fs.existsSync(p)) {
      const products = parseSiteCsv(fs.readFileSync(p, 'utf8'));
      return { products, source: 'csv', fetchedAt: fs.statSync(p).mtime.toISOString() };
    }
  }
  throw new Error('Немає жодного доступного джерела переліку товарів сайту');
}
