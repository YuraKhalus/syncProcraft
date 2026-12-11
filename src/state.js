// Стан між запусками: остання публікація (ціни, акції), службові позначки.
import fs from 'node:fs';
import path from 'node:path';

/**
 * @typedef {object} State
 * @property {string} publishedAt
 * @property {string} hash             хеш опублікованого фіду (без дати)
 * @property {number} offerCount
 * @property {number} siteSkuCount
 * @property {Record<string, import('./transform.js').StateItem>} items
 */

/** @typedef {{lastSummaryDate?: string, lastRunFailed?: boolean}} Meta */

function readJson(p) {
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}

/** Атомарний запис: у тимчасовий файл, потім перейменування. */
export function writeJsonAtomic(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, p);
}

export function statePaths(cfg) {
  const dir = cfg.resolve(cfg.paths.state);
  return { published: path.join(dir, 'last-published.json'), meta: path.join(dir, 'meta.json') };
}

/** @returns {State|null} */
export function loadState(cfg) {
  return readJson(statePaths(cfg).published);
}

/** @param {State} state */
export function saveState(cfg, state) {
  writeJsonAtomic(statePaths(cfg).published, state);
}

/** @returns {Meta} */
export function loadMeta(cfg) {
  return readJson(statePaths(cfg).meta) ?? {};
}

/** @param {Meta} meta */
export function saveMeta(cfg, meta) {
  writeJsonAtomic(statePaths(cfg).meta, meta);
}

// ── Схвалений список нових товарів (по одному SKU на рядок, # — коментар) ──

export function loadApproved(cfg) {
  const p = cfg.resolve(cfg.newProducts.approvedFile);
  if (!fs.existsSync(p)) return new Set();
  return new Set(
    fs.readFileSync(p, 'utf8').split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean),
  );
}

export function saveApproved(cfg, skus) {
  const p = cfg.resolve(cfg.newProducts.approvedFile);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const header = '# Схвалені нові товари: по одному SKU на рядок. Створені на сайті прибираються автоматично.\n';
  fs.writeFileSync(p, header + [...skus].sort().join('\n') + (skus.size ? '\n' : ''));
}
