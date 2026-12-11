import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeChanges, publishMessage } from '../src/changes.js';
import { chatIds } from '../src/notify/telegram.js';

test('опис змін: ціни вгору/вниз, наявність, ліміт рядків', () => {
  const prev = { A: { price: 100, qty: 0 }, B: { price: 200, qty: 5 }, C: { price: 50, qty: 1 } };
  const offers = [
    { sku: 'A', price: 110, qty: 2, availability: 'in_stock' },
    { sku: 'B', price: 180, oldPrice: 200, qty: 0, availability: 'out_of_stock' },
    { sku: 'C', price: 50, qty: 1, availability: 'in_stock' },
    { sku: 'NEW', price: 1, qty: 1, availability: 'in_stock' },
  ];
  const c = describeChanges(prev, offers, new Map([['A', 'Товар А']]), 1);
  assert.deepEqual([c.priceUp, c.priceDown, c.inStock, c.outOfStock, c.more], [1, 1, 1, 1, 1]);
  assert.equal(c.lines[0], "• A Товар А: 100 → 110 грн, з'явився (2 шт.)");
  assert.match(publishMessage(c, '', false), /Ціни: ↑1 ↓1 · з'явились: 1 · закінчились: 1[\s\S]*…і ще 1/);
  assert.equal(describeChanges(undefined, offers, new Map()).lines.length, 0);
});

test('кілька отримувачів Telegram через кому', () => {
  assert.deepEqual(chatIds({ secrets: { telegramChatId: '111, -100222 ,,333' } }), ['111', '-100222', '333']);
  assert.deepEqual(chatIds({ secrets: { telegramChatId: '' } }), []);
});
