import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildYml, validateYml, contentHash } from '../src/feed/yml.js';
import { parseGoogleFeed, parseSiteCsv } from '../src/siteCatalog.js';
import { parseCsv, toCsv } from '../src/csv.js';

const feed = { stockMode: 'quantity+status', shopName: 'Procraft' };
const offers = [
  { sku: '030214', price: 530, qty: 4, availability: 'in_stock' },
  { sku: 'A&B<1>', price: 99.5, oldPrice: 120, qty: 0, availability: 'out_of_stock' },
  { sku: 'N01', isNew: true, name: 'Новий "товар"', category: 'Нові з УкрСкладу', price: 10, qty: 1, availability: 'in_stock' },
];

test('YML: валідний, нулі на початку SKU збережено, спецсимволи екрановано', () => {
  const xml = buildYml(offers, feed, new Date(2026, 11, 8, 10, 5));
  assert.deepEqual(validateYml(xml, 3), []);
  assert.match(xml, /<yml_catalog date="2026-12-08 10:05">/);
  assert.match(xml, /<offer id="030214" available="true">/);
  assert.match(xml, /id="A&amp;B&lt;1&gt;"/);
  assert.match(xml, /<price>99.50<\/price>/);
  assert.match(xml, /<oldprice>120<\/oldprice>/);
  assert.match(xml, /<category id="1">Нові з УкрСкладу<\/category>/);
  assert.match(xml, /<name>Новий &quot;товар&quot;<\/name>/);
});

test('YML: товар без ціни не має тегу price (сайт не змінює ціну)', () => {
  const xml = buildYml([{ sku: 'X01', qty: 0, availability: 'out_of_stock' }], feed);
  assert.doesNotMatch(xml, /<price>/);
});

test('YML: передзамовлення — available=false, тег availability, без кількості й ціни', () => {
  const xml = buildYml([{ sku: '000003', availability: 'preorder' }], feed);
  assert.match(xml, /<offer id="000003" available="false">/);
  assert.match(xml, /<availability>preorder<\/availability>/);
  assert.doesNotMatch(xml, /<stock_quantity>|<price>/);
  assert.deepEqual(validateYml(xml, 1), []);
});

test('Google-фід: preorder / backorder розпізнаються', () => {
  const xml = `<rss xmlns:g="http://base.google.com/ns/1.0"><channel>
    <item><g:id>A01</g:id><g:availability>preorder</g:availability></item>
    <item><g:id>A02</g:id><g:availability>backorder</g:availability></item></channel></rss>`;
  const m = parseGoogleFeed(xml);
  assert.deepEqual([m.get('A01').availability, m.get('A02').availability], ['preorder', 'backorder']);
});

test('YML: режими залишків', () => {
  const o = [{ sku: 'X01', price: 1, qty: 3, availability: 'in_stock' }];
  const q = buildYml(o, { ...feed, stockMode: 'quantity' });
  assert.match(q, /<stock_quantity>3/);
  assert.doesNotMatch(q, /available=/);
  const s = buildYml(o, { ...feed, stockMode: 'status' });
  assert.match(s, /available="true"/);
  assert.doesNotMatch(s, /stock_quantity/);
});

test('хеш не залежить від дати генерації', () => {
  const a = buildYml(offers, feed, new Date(2026, 0, 1));
  const b = buildYml(offers, feed, new Date(2026, 5, 1));
  assert.equal(contentHash(a), contentHash(b));
  assert.notEqual(contentHash(a), contentHash(buildYml(offers.slice(1), feed)));
});

test('G5: зламаний або неповний фід', () => {
  assert.ok(validateYml('<yml_catalog><shop><offers><offer id="1"><price>abc</price></offer></offers></shop></yml_catalog>', 1).length);
  assert.ok(validateYml(buildYml(offers, feed), 5).length);
});

test('Google-фід сайту', () => {
  const xml = `<?xml version="1.0"?><rss xmlns:g="http://base.google.com/ns/1.0"><channel>
    <item><g:id>002600</g:id><g:price>5160.00 UAH</g:price><g:availability>in stock</g:availability></item>
    <item><g:id>030214</g:id><g:price>525.00 UAH</g:price><g:availability>out of stock</g:availability></item>
  </channel></rss>`;
  const m = parseGoogleFeed(xml);
  assert.deepEqual(m.get('002600'), { price: 5160, availability: 'in_stock' });
  assert.deepEqual(m.get('030214'), { price: 525, availability: 'out_of_stock' });
});

test('CSV: лапки, коми, переноси рядків, BOM', () => {
  const text = '﻿sku,name,price,availability\r\n030214,"Батарея ""20В"", 2Аг\nрядок",525,out_of_stock\r\n';
  assert.deepEqual(parseCsv(text)[1], ['030214', 'Батарея "20В", 2Аг\nрядок', '525', 'out_of_stock']);
  assert.deepEqual(parseSiteCsv(text).get('030214'), { price: 525, availability: 'out_of_stock' });
  assert.deepEqual(parseCsv(toCsv(['a', 'b'], [{ a: 'x,y', b: 'q"z' }])), [['a', 'b'], ['x,y', 'q"z']]);
  assert.deepEqual(parseCsv(toCsv(['spec:"Розмір", мм'], [{ 'spec:"Розмір", мм': '5' }])), [['spec:"Розмір", мм'], ['5']]);
});

test('Google-фід: для акційного товару береться діюча ціна (sale_price)', () => {
  const xml = `<rss xmlns:g="http://base.google.com/ns/1.0"><channel>
    <item><g:id>A01</g:id><g:price>2930.00 UAH</g:price><g:sale_price>2500.00 UAH</g:sale_price></item>
    <item><g:id>A02</g:id><g:price>100.00 UAH</g:price></item></channel></rss>`;
  const m = parseGoogleFeed(xml);
  assert.deepEqual([m.get('A01').price, m.get('A02').price], [2500, 100]);
});
