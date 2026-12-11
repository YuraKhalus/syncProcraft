// Генерація YML-фіду для «Імпорт за посиланням» сайту.
// Мапінг тегів перевірено тестовими імпортами 11.12.2026 (scripts/tag-probe.js):
//   ✔ артикул: <vendorCode>, а якщо його немає — <offer id>;  ✔ <price>;  ✔ <stock_quantity>;
//   ✔ <oldprice> (закреслена ціна);  ✔ рядок без <name> лише оновлює наявний товар, новий не створює;
//   ✘ <availability>preorder — ігнорується: на сайті ввімкнено «Облік залишків», наявність = залишок.
//   ? <oldprice>0 знімає акцію — перевіряється поверненням тесту; категорія для нових товарів — не перевірено.
import crypto from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';

export const MAPPING = {
  offerIdIsSku: true, // <offer id="SKU">
  vendorCode: 'vendorCode', // дублюємо SKU у <vendorCode>; null — не писати
  price: 'price',
  oldPrice: 'oldprice',
  availableAttr: 'available', // <offer available="true|false"> (true лише для in_stock)
  availabilityTag: 'availability', // сайт зараз ігнорує (облік залишків увімкнено); лишаємо на випадок, якщо розробники додадуть підтримку
  quantity: 'stock_quantity',
  name: 'name',
  categoryId: 'categoryId',
  currency: 'UAH',
};

const xmlEsc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const money = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

function pad(n) {
  return String(n).padStart(2, '0');
}

/** Дата у форматі YML: "YYYY-MM-DD HH:MM" (локальний час ПК магазину). */
export function ymlDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * @param {import('../transform.js').Offer[]} offers
 * @param {object} feedCfg {stockMode, shopName}
 * @param {Date} [now]
 */
export function buildYml(offers, feedCfg, now = new Date()) {
  const m = MAPPING;
  const withQty = feedCfg.stockMode !== 'status';
  const withStatus = feedCfg.stockMode !== 'quantity';
  const categories = [...new Set(offers.filter((o) => o.isNew && o.category).map((o) => o.category))];
  const catId = new Map(categories.map((c, i) => [c, i + 1]));

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<yml_catalog date="${ymlDate(now)}">`,
    '  <shop>',
    `    <name>${xmlEsc(feedCfg.shopName)}</name>`,
    '    <currencies>',
    `      <currency id="${m.currency}" rate="1"/>`,
    '    </currencies>',
  ];
  if (categories.length) {
    lines.push('    <categories>');
    for (const c of categories) lines.push(`      <category id="${catId.get(c)}">${xmlEsc(c)}</category>`);
    lines.push('    </categories>');
  }
  lines.push('    <offers>');
  for (const o of offers) {
    const attrs = [`id="${xmlEsc(o.sku)}"`];
    if (withStatus) attrs.push(`${m.availableAttr}="${o.availability === 'in_stock' ? 'true' : 'false'}"`);
    lines.push(`      <offer ${attrs.join(' ')}>`);
    if (o.isNew && o.name) lines.push(`        <${m.name}>${xmlEsc(o.name)}</${m.name}>`);
    if (o.price !== undefined) {
      lines.push(`        <${m.price}>${money(o.price)}</${m.price}>`);
      lines.push(`        <currencyId>${m.currency}</currencyId>`);
    }
    if (o.oldPrice !== undefined) lines.push(`        <${m.oldPrice}>${money(o.oldPrice)}</${m.oldPrice}>`);
    if (o.isNew && o.category) lines.push(`        <${m.categoryId}>${catId.get(o.category)}</${m.categoryId}>`);
    if (m.vendorCode) lines.push(`        <${m.vendorCode}>${xmlEsc(o.sku)}</${m.vendorCode}>`);
    if (withStatus && m.availabilityTag) lines.push(`        <${m.availabilityTag}>${o.availability}</${m.availabilityTag}>`);
    // передзамовлення: кількість не передаємо, щоб облік залишків сайту не перетворив її на «немає в наявності»
    if (withQty && o.qty !== undefined) lines.push(`        <${m.quantity}>${o.qty}</${m.quantity}>`);
    lines.push('      </offer>');
  }
  lines.push('    </offers>', '  </shop>', '</yml_catalog>', '');
  return lines.join('\n');
}

/** Хеш вмісту без дати генерації — щоб не публікувати однаковий фід повторно. */
export function contentHash(xml) {
  const stable = xml.replace(/<yml_catalog date="[^"]*">/, '<yml_catalog>');
  return crypto.createHash('sha256').update(stable).digest('hex');
}

/**
 * G5: фід розбирається як XML, кількість пропозицій збігається, у кожної є SKU, ціни — числа.
 * @returns {string[]} помилки
 */
export function validateYml(xml, expectedCount) {
  const errors = [];
  let doc;
  try {
    doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false }).parse(xml);
  } catch (e) {
    return [`XML не розбирається: ${e.message}`];
  }
  let offers = doc?.yml_catalog?.shop?.offers?.offer ?? [];
  if (!Array.isArray(offers)) offers = [offers];
  if (offers.length !== expectedCount) errors.push(`у фіді ${offers.length} пропозицій, очікувалось ${expectedCount}`);
  offers.forEach((o, i) => {
    if (!String(o['@id'] ?? '').trim()) errors.push(`пропозиція #${i + 1} без SKU`);
    const av = MAPPING.availabilityTag && o[MAPPING.availabilityTag];
    if (av !== undefined && av !== false && !['in_stock', 'out_of_stock', 'preorder', 'backorder'].includes(String(av))) {
      errors.push(`${o['@id']}: невідома наявність «${av}»`);
    }
    for (const tag of [MAPPING.price, MAPPING.oldPrice]) {
      if (o[tag] !== undefined && !/^\d+(\.\d{1,2})?$/.test(String(o[tag]))) {
        errors.push(`${o['@id']}: ${tag} не число (${o[tag]})`);
      }
    }
  });
  return errors;
}
