#!/usr/bin/env node
// Тестовий фід для з'ясування, які теги YML читає імпорт сайту.
// Використання:
//   node scripts/tag-probe.js [--config dev/config.json]            опублікувати тест
//   node scripts/tag-probe.js --revert [--config dev/config.json]   повернути як було
//   додайте --dry-run, щоб лише записати out/test-feed.xml
//
// Усі тестові товари зараз НЕ в наявності, ціни на сайті й в УкрСкладі однакові,
// тож покупці майже нічого не побачать. Після перевірки обов'язково запустіть --revert.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { publish, rawUrl } from '../src/publish/github.js';
import { contentHash, ymlDate } from '../src/feed/yml.js';

const args = process.argv.slice(2);
const revert = args.includes('--revert');
const dryRun = args.includes('--dry-run');
const ci = args.indexOf('--config');
const cfg = loadConfig(ci >= 0 ? args[ci + 1] : 'config.json');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Сценарії: що перевіряємо, як виглядає offer у тесті та при поверненні. */
const SCENARIOS = [
  {
    // A: offer id — вигаданий, артикул лише у vendorCode. Готовий до імпорту → сайт зіставляє за vendorCode.
    what: 'A: SKU лише у <vendorCode>',
    test: `<offer id="ZZTEST-A" available="true"><price>280</price><currencyId>UAH</currencyId><vendorCode>DT1800</vendorCode><stock_quantity>3</stock_quantity></offer>`,
    revert: null,
  },
  {
    // B: артикул лише в offer id, vendorCode немає. Готовий до імпорту → сайт зіставляє за offer id.
    what: 'B: SKU лише в <offer id> (000060)',
    test: `<offer id="000060" available="false"><price>300</price><currencyId>UAH</currencyId><stock_quantity>0</stock_quantity></offer>`,
    revert: null,
  },
  {
    // C: стара ціна. На сторінці 002501 має з'явитись закреслена 2500 ₴ біля 2100 ₴.
    what: 'C: <oldprice> 2500 (002501)',
    test: `<offer id="002501" available="false"><price>2100</price><oldprice>2500</oldprice><currencyId>UAH</currencyId><vendorCode>002501</vendorCode><stock_quantity>0</stock_quantity></offer>`,
    revert: `<offer id="002501" available="false"><price>2100</price><oldprice>0</oldprice><currencyId>UAH</currencyId><vendorCode>002501</vendorCode><stock_quantity>0</stock_quantity></offer>`,
  },
  {
    // D: передзамовлення. Статус 000026 має стати «Передзамовлення».
    what: 'D: <availability>preorder</availability> (000026)',
    test: `<offer id="000026" available="false"><currencyId>UAH</currencyId><vendorCode>000026</vendorCode><availability>preorder</availability></offer>`,
    revert: `<offer id="000026" available="false"><currencyId>UAH</currencyId><vendorCode>000026</vendorCode><availability>out_of_stock</availability><stock_quantity>0</stock_quantity></offer>`,
  },
];

const offers = SCENARIOS.map((s) => (revert ? s.revert : s.test)).filter(Boolean);
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<yml_catalog date="${ymlDate(new Date())}">
  <shop>
    <name>${esc(cfg.feed.shopName)}</name>
    <currencies>
      <currency id="UAH" rate="1"/>
    </currencies>
    <offers>
${offers.map((o) => `      ${o}`).join('\n')}
    </offers>
  </shop>
</yml_catalog>
`;

const out = path.join(cfg.resolve(cfg.paths.out), 'test-feed.xml');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, xml);
console.log(revert ? 'Повернення:' : 'Сценарії:');
for (const s of SCENARIOS) if (!revert || s.revert) console.log(`  ${s.what}`);
console.log(`Файл: ${out}`);

if (!dryRun) {
  const res = await publish(cfg.github, cfg.secrets.githubToken, xml, revert ? 'test: revert' : 'test: tags A-D', contentHash);
  console.log(res.changed ? `Опубліковано: ${res.commitUrl ?? ''}` : 'Без змін');
  console.log(`Фід: ${rawUrl(cfg.github)}`);
}
