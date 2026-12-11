// Звіти для людини: що зміниться на сайті, статуси асортименту, кандидати на додавання.
import fs from 'node:fs';
import path from 'node:path';
import { toCsv } from './csv.js';

const STATUS_UA = {
  synced: 'синхронізується',
  preorder: 'передзамовлення',
  withdrawn: 'ціна 0 — знято з продажу',
  missing_in_ukrsklad: 'немає в УкрСкладі',
  candidate: 'можна додати на сайт',
  new: 'буде створено',
  invalid: 'не можна створити',
  ignored: 'не на сайті, ціна 0',
};

const AVAIL_UA = { in_stock: 'є', out_of_stock: 'немає', preorder: 'передзамовлення', backorder: 'під замовлення' };
const avail = (v) => (v ? AVAIL_UA[v] ?? v : '');

/** Рядки, де щось зміниться на сайті (або утримано). */
export function changeRows(rows) {
  const out = [];
  for (const r of rows) {
    const o = r.offer;
    const priceChange = o?.price !== undefined && r.sitePrice !== null && Math.abs(o.price - r.sitePrice) > 0.009;
    const stockChange = o && o.availability !== r.siteAvailability;
    const isHold = r.note.startsWith('утримано');
    if (!(priceChange || stockChange || isHold || o?.isNew || o?.oldPrice !== undefined)) continue;
    out.push({
      sku: r.sku,
      name: r.name,
      status: STATUS_UA[r.status],
      site_price: r.sitePrice ?? '',
      new_price: o?.price ?? '',
      old_price: o?.oldPrice ?? '',
      site_stock: avail(r.siteAvailability),
      new_stock: o ? avail(o.availability) : '',
      qty: o?.qty ?? '',
      note: r.note,
    });
  }
  return out;
}

/**
 * Записати out/report.csv, out/assortment.csv, out/new-candidates.csv.
 * @returns {{report: string, assortment: string, candidates: string, counts: Record<string, number>}}
 */
export function writeReports(cfg, rows) {
  const dir = cfg.resolve(cfg.paths.out);
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    report: path.join(dir, 'report.csv'),
    assortment: path.join(dir, 'assortment.csv'),
    candidates: path.join(dir, 'new-candidates.csv'),
  };
  fs.writeFileSync(
    files.report,
    toCsv(['sku', 'name', 'status', 'site_price', 'new_price', 'old_price', 'site_stock', 'new_stock', 'qty', 'note'], changeRows(rows)),
  );
  fs.writeFileSync(
    files.assortment,
    toCsv(
      ['sku', 'name', 'status', 'sklad_price', 'sklad_qty', 'site_price', 'site_stock', 'note'],
      rows.map((r) => ({
        sku: r.sku,
        name: r.name,
        status: STATUS_UA[r.status],
        sklad_price: r.skladPrice ?? '',
        sklad_qty: r.skladQty ?? '',
        site_price: r.sitePrice ?? '',
        site_stock: avail(r.siteAvailability),
        note: r.note,
      })),
    ),
  );
  fs.writeFileSync(
    files.candidates,
    toCsv(
      ['sku', 'name', 'price', 'qty'],
      rows.filter((r) => r.status === 'candidate' || r.status === 'new')
        .map((r) => ({ sku: r.sku, name: r.name, price: r.skladPrice, qty: r.skladQty })),
    ),
  );
  const counts = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return { ...files, counts };
}
