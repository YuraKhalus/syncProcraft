// Завантаження config.json (без секретів) + .env (секрети) з валідацією та значеннями за замовчуванням.
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

export const DEFAULTS = {
  firebird: {
    host: '127.0.0.1',
    port: 3053,
    database: 'C:\\ProgramData\\UkrSklad7S\\db\\Sklad.tcb',
    user: 'SYSDBA',
    warehouseId: 1,
  },
  site: {
    skuSource: {
      url: '', // публічний Google-фід сайту; порожньо → лише fallbackCsv
      fallbackCsv: 'site-export/products.csv',
      cacheMaxAgeDays: 7,
    },
  },
  feed: {
    stockMode: 'quantity+status', // quantity+status | quantity | status
    promoMode: 'auto', // auto | off
    promo: { minDropPct: 5 },
    shopName: 'Procraft',
  },
  newProducts: {
    enabled: false,
    approvedFile: 'config/new-products.txt',
    category: 'Нові з УкрСкладу',
    maxPerRun: 30,
  },
  missingInUkrsklad: { mode: 'report' }, // report | out_of_stock
  // «Передзамовлення» для товарів, що є і в УкрСкладі, і на сайті, коли ціна 0 або залишок 0.
  // Ціну таким товарам не синхронізуємо.
  preorder: { enabled: false },
  // Захист від повторного продажу: товар розкупили на сайті, а в УкрСкладі продаж ще не проведено.
  onlineSales: { enabled: true, maxPerRun: 20 },
  guards: {
    minSiteSkuRatio: 0.5,
    minOffersRatio: 0.8,
    maxItemPriceChange: 0.5,
    maxChangedShare: 0.3,
  },
  github: { owner: '', repo: '', path: 'feed.xml', branch: 'main' },
  telegram: { enabled: false, dailySummary: true, notifyOnPublish: true },
  paths: { state: 'state', out: 'out', logs: 'logs' },
};

const ENUMS = {
  'feed.stockMode': ['quantity+status', 'quantity', 'status'],
  'feed.promoMode': ['auto', 'off'],
  'missingInUkrsklad.mode': ['report', 'out_of_stock'],
};

function isObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

/** Глибоке злиття: значення з `over` перекривають `base`. */
export function deepMerge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) {
    out[k] = isObj(v) && isObj(base?.[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

function get(obj, dotted) {
  return dotted.split('.').reduce((o, k) => o?.[k], obj);
}

/**
 * Перевірити конфіг. Повертає список помилок (порожній = все добре).
 * @param {object} cfg
 * @param {{needPublish?: boolean}} [opts]
 */
export function validate(cfg, { needPublish = false } = {}) {
  const errors = [];
  for (const [key, allowed] of Object.entries(ENUMS)) {
    if (!allowed.includes(get(cfg, key))) errors.push(`${key} має бути одним з: ${allowed.join(', ')}`);
  }
  const fb = cfg.firebird;
  if (!fb.database) errors.push('firebird.database не задано');
  if (!Number.isInteger(fb.port)) errors.push('firebird.port має бути цілим числом');
  if (!fb.password) errors.push('FB_PASSWORD не задано в .env');
  for (const [k, v] of Object.entries(cfg.guards)) {
    if (typeof v !== 'number' || v < 0 || v > 1) errors.push(`guards.${k} має бути числом від 0 до 1`);
  }
  if (typeof cfg.preorder.enabled !== 'boolean') errors.push('preorder.enabled має бути true або false');
  if (typeof cfg.onlineSales.enabled !== 'boolean') errors.push('onlineSales.enabled має бути true або false');
  if (!Number.isInteger(cfg.onlineSales.maxPerRun) || cfg.onlineSales.maxPerRun < 1) {
    errors.push('onlineSales.maxPerRun має бути цілим числом від 1');
  }
  if (!(cfg.feed.promo.minDropPct > 0 && cfg.feed.promo.minDropPct < 100)) {
    errors.push('feed.promo.minDropPct має бути від 0 до 100');
  }
  if (!cfg.site.skuSource.url && !cfg.site.skuSource.fallbackCsv) {
    errors.push('потрібен site.skuSource.url або site.skuSource.fallbackCsv');
  }
  if (needPublish) {
    if (!cfg.github.owner || !cfg.github.repo) errors.push('github.owner і github.repo мають бути задані');
    if (!cfg.secrets.githubToken) errors.push('GITHUB_TOKEN не задано в .env');
  }
  if (cfg.telegram.enabled && (!cfg.secrets.telegramToken || !cfg.secrets.telegramChatId)) {
    errors.push('telegram.enabled = true, але TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID не задано в .env');
  }
  return errors;
}

/**
 * Завантажити конфіг. Відносні шляхи рахуються від теки, де лежить config.json.
 * @param {string} configPath
 */
export function loadConfig(configPath = 'config.json') {
  const abs = path.resolve(configPath);
  const baseDir = path.dirname(abs);
  const envPath = path.join(baseDir, '.env');
  if (fs.existsSync(envPath)) {
    // Свій розбір замість process.loadEnvFile: файл, збережений у Windows, може мати BOM і CRLF.
    const vars = parseEnv(fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, ''));
    for (const [k, v] of Object.entries(vars)) if (process.env[k] === undefined) process.env[k] = v.trim();
  }

  const user = fs.existsSync(abs) ? JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')) : {};
  const cfg = deepMerge(DEFAULTS, user);
  cfg.baseDir = baseDir;
  cfg.firebird.password = process.env.FB_PASSWORD ?? '';
  cfg.secrets = {
    githubToken: process.env.GITHUB_TOKEN ?? '',
    telegramToken: process.env.TELEGRAM_BOT_TOKEN ?? '',
    telegramChatId: process.env.TELEGRAM_CHAT_ID ?? '',
  };
  /** Абсолютний шлях відносно теки конфігу. */
  cfg.resolve = (p) => (path.isAbsolute(p) ? p : path.join(baseDir, p));
  return cfg;
}
