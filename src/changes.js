// Опис змін між попередньою публікацією і новим фідом — для повідомлення в Telegram.

/**
 * @param {Record<string, {price?: number, qty?: number}>|undefined} prevItems  стан останньої публікації
 * @param {import('./transform.js').Offer[]} offers
 * @param {Map<string, string>} names  sku → назва
 * @param {number} [maxLines]
 */
export function describeChanges(prevItems, offers, names, maxLines = 15) {
  const c = { priceUp: 0, priceDown: 0, inStock: 0, outOfStock: 0, lines: [], more: 0 };
  if (!prevItems) return c;
  const lines = [];
  for (const o of offers) {
    const p = prevItems[o.sku];
    if (!p) continue;
    const parts = [];
    if (o.price !== undefined && p.price !== undefined && Math.abs(o.price - p.price) > 0.009) {
      o.price > p.price ? c.priceUp++ : c.priceDown++;
      parts.push(`${p.price} → ${o.price} грн${o.oldPrice > 0 ? ' (акція)' : ''}`);
    }
    if (o.qty !== undefined && p.qty !== undefined) {
      if (p.qty === 0 && o.qty > 0) { c.inStock++; parts.push(`з'явився (${o.qty} шт.)`); }
      else if (p.qty > 0 && o.qty === 0) { c.outOfStock++; parts.push(o.soldOnline ? 'продано онлайн' : 'закінчився'); }
    }
    if (parts.length) lines.push(`• ${o.sku} ${(names.get(o.sku) ?? '').slice(0, 40)}: ${parts.join(', ')}`);
  }
  c.lines = lines.slice(0, maxLines);
  c.more = Math.max(0, lines.length - maxLines);
  return c;
}

/** Нагадування: замовлення з сайту, які ще не провели в УкрСкладі. */
export function soldOnlineMessage(list, maxLines = 20) {
  const lines = list.slice(0, maxLines).map((s) =>
    `• ${s.sku} ${s.name.slice(0, 40)}: в УкрСкладі ще ${s.qty} шт.${s.isNew ? ' (нове)' : ''}`);
  return ['🛒 Procraft: продано на сайті, але не проведено в УкрСкладі', ...lines,
    ...(list.length > maxLines ? [`…і ще ${list.length - maxLines}`] : []),
    'Проведіть продаж в УкрСкладі. До того на сайті буде «немає в наявності».',
    'Якщо замовлення скасовано — поверніть залишок товару в адмінці сайту.'].join('\n');
}

/** Текст повідомлення про публікацію. */
export function publishMessage(c, summary, isFirst) {
  if (isFirst) return `🔄 Procraft: перша повна публікація фіду. ${summary}\nСайт підтягне зміни при наступному автооновленні.`;
  const head = `🔄 Procraft: фід оновлено, сайт підтягне при наступному автооновленні\n` +
    `Ціни: ↑${c.priceUp} ↓${c.priceDown} · з'явились: ${c.inStock} · закінчились: ${c.outOfStock}`;
  return [head, ...c.lines, ...(c.more ? [`…і ще ${c.more}`] : [])].join('\n');
}
