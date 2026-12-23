// Захисні правила рівня всього фіду (ТЗ 1.5). G3 (утримання окремої ціни) — у transform.js, G5 — validateYml.

/**
 * @param {object} p
 * @param {number} p.siteCount           SKU у каталозі сайту зараз
 * @param {{siteSkuCount?: number, offerCount?: number, items?: Record<string, any>}|null} p.prev
 * @param {import('./transform.js').Offer[]} p.offers
 * @param {Map<string, {price: number|null}>} p.site
 * @param {Set<string>} p.approved
 * @param {object} p.cfg
 * @param {boolean} p.approve            --approve
 * @param {number} [p.soldOnlineNew]     скільки товарів щойно визнано проданими онлайн
 * @returns {{abort: string[], stats: {priceChanged: number, priced: number, changedShare: number, newCount: number}}}
 */
export function checkFeed({ siteCount, prev, offers, site, approved, cfg, approve, soldOnlineNew = 0 }) {
  const g = cfg.guards;
  const abort = [];

  // G1
  if (siteCount === 0) abort.push('G1: перелік товарів сайту порожній');
  else if (prev?.siteSkuCount && siteCount < prev.siteSkuCount * g.minSiteSkuRatio) {
    abort.push(`G1: товарів на сайті ${siteCount}, минулого разу ${prev.siteSkuCount} (менше ${g.minSiteSkuRatio * 100} %)`);
  }

  // G2
  if (prev?.offerCount && offers.length < prev.offerCount * g.minOffersRatio) {
    abort.push(`G2: у фіді ${offers.length} товарів, минулого разу ${prev.offerCount} (менше ${g.minOffersRatio * 100} %)`);
  }

  // G4: частка змінених цін відносно попередньої публікації (або сайту, якщо стану ще немає)
  let priced = 0;
  let priceChanged = 0;
  for (const o of offers) {
    if (o.isNew || o.price === undefined) continue;
    priced++;
    const ref = prev?.items?.[o.sku]?.price ?? site.get(o.sku)?.price ?? null;
    if (ref !== null && Math.abs(ref - o.price) > 0.009) priceChanged++;
  }
  const changedShare = priced ? priceChanged / priced : 0;
  if (changedShare > g.maxChangedShare && !approve) {
    abort.push(
      `G4: змінюється ціна у ${priceChanged} з ${priced} товарів (${Math.round(changedShare * 100)} % > ${g.maxChangedShare * 100} %). ` +
        'Перегляньте out/report.csv і запустіть з --approve',
    );
  }

  // G6
  const newOffers = offers.filter((o) => o.isNew);
  if (newOffers.length > cfg.newProducts.maxPerRun) {
    abort.push(`G6: нових товарів ${newOffers.length} > ліміт ${cfg.newProducts.maxPerRun}`);
  }
  const rogue = newOffers.filter((o) => !approved.has(o.sku)).map((o) => o.sku);
  if (rogue.length) abort.push(`G6: нові SKU без схвалення: ${rogue.join(', ')}`);
  if (offers.some((o) => !o.isNew && !site.has(o.sku))) abort.push('G6: у фіді є SKU, якого немає на сайті');

  // G7: забагато «проданих онлайн» одразу — схоже на збій фіду сайту, а не на замовлення
  if (soldOnlineNew > cfg.onlineSales.maxPerRun && !approve) {
    abort.push(
      `G7: ${soldOnlineNew} товарів одночасно зникли з продажу на сайті (ліміт ${cfg.onlineSales.maxPerRun}). ` +
        'Перевірте сайт; якщо це справді продажі — запустіть з --approve',
    );
  }

  return { abort, stats: { priceChanged, priced, changedShare, newCount: newOffers.length } };
}
