// Бізнес-правила ТЗ 1.4 / 1.4a: УкрСклад + каталог сайту + попередній стан → пропозиції фіду.
// Чисті функції: без мережі, бази та файлів.

/**
 * @typedef {import('./ukrsklad.js').SkladItem} SkladItem
 * @typedef {import('./siteCatalog.js').SiteProduct} SiteProduct
 *
 * @typedef {object} PromoState
 * @property {number} oldPrice   закреслена ціна
 * @property {string} since      ISO-дата початку
 * @property {'drop'|'ukrsklad'} source
 *
 * @typedef {object} StateItem
 * @property {number} base       «Розд. ціна», яку востаннє прийнято (база для порівняння)
 * @property {number} price      ціна, яку востаннє передано у фід
 * @property {number} qty        кількість, яку востаннє передано у фід
 * @property {PromoState|null} promo
 * @property {boolean} [seenInStock]  сайт показував «є» вже після того, як ми передали кількість > 0
 * @property {{qty: number, since: string}|null} [soldOnline]  продано на сайті, не проведено в УкрСкладі (qty — залишок УкрСкладу)
 *
 * @typedef {object} Offer
 * @property {string} sku
 * @property {number} [price]     відсутня → сайт ціну не змінює
 * @property {number} [oldPrice]  відсутня → не чіпати; 0 → прибрати акцію
 * @property {number} [qty]      відсутня → кількість не передається (передзамовлення)
 * @property {import('./siteCatalog.js').Availability} availability
 * @property {boolean} [isNew]
 * @property {boolean} [soldOnline]  кількість 0, бо товар розкупили на сайті
 * @property {string} [name]
 * @property {string} [category]
 *
 * @typedef {'synced'|'preorder'|'withdrawn'|'missing_in_ukrsklad'|'candidate'|'new'|'invalid'|'ignored'} Status
 *
 * @typedef {object} AssortmentRow
 * @property {string} sku
 * @property {Status} status
 * @property {string} name
 * @property {number|null} skladPrice
 * @property {number|null} skladQty
 * @property {number|null} sitePrice
 * @property {import('./siteCatalog.js').Availability|null} siteAvailability
 * @property {Offer|null} offer
 * @property {string} note
 */

const CYR = /[А-Яа-яЁёІіЇїЄєҐґ]/;
const LAT = /[A-Za-z]/;

export const round2 = (n) => Math.round(n * 100) / 100;

const stockOf = (qty) => (qty > 0 ? 'in_stock' : 'out_of_stock');

/** Чому SKU не можна створити на сайті (порожньо — можна). */
export function invalidReason(sku, duplicate) {
  if (sku.length < 3) return 'SKU коротший за 3 символи';
  if (duplicate) return 'SKU дублюється в УкрСкладі';
  if (CYR.test(sku) && LAT.test(sku)) return 'SKU змішує кирилицю й латиницю';
  return '';
}

/**
 * Згрупувати записи УкрСкладу за SKU (дублікати S60000, S80000).
 * Залишки сумуються; ціна — єдина додатна ціна серед записів, інакше конфлікт.
 * @param {SkladItem[]} items
 */
export function mergeSklad(items) {
  /** @type {Map<string, SkladItem[]>} */
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.sku)) groups.set(it.sku, []);
    groups.get(it.sku).push(it);
  }
  const merged = new Map();
  for (const [sku, recs] of groups) {
    const priced = recs.filter((r) => r.price > 0);
    const prices = [...new Set(priced.map((r) => round2(r.price)))];
    const qty = recs.reduce((s, r) => s + Math.max(0, Math.floor(r.qty)), 0);
    const main = priced[0] ?? recs[0];
    merged.set(sku, {
      sku,
      name: main.name,
      base: prices.length === 1 ? prices[0] : prices.length === 0 ? 0 : null, // null = конфлікт цін
      promoPrice: prices.length === 1 ? Math.max(0, ...priced.map((r) => r.promoPrice || 0)) : 0,
      qty,
      duplicate: recs.length > 1,
    });
  }
  return merged;
}

/**
 * Акції (ТЗ 1.4 п.6). Повертає {price, oldPrice?, promo}.
 * @param {{base: number, promoPrice: number}} cur
 * @param {StateItem|undefined} prevItem
 * @param {boolean} hasState  чи був хоч один попередній запуск
 * @param {object} feedCfg
 * @param {string} nowIso
 */
export function applyPromo(cur, prevItem, hasState, feedCfg, nowIso) {
  const { base, promoPrice } = cur;
  if (feedCfg.promoMode === 'off') return { price: base, promo: null };

  // 1. Явна акція з УкрСкладу
  if (promoPrice > 0 && promoPrice < base) {
    const promo = prevItem?.promo?.source === 'ukrsklad' && prevItem.promo.oldPrice === base
      ? prevItem.promo
      : { oldPrice: base, since: nowIso, source: 'ukrsklad' };
    return { price: round2(promoPrice), oldPrice: base, promo };
  }
  // Акція з УкрСкладу закінчилась → прибрати закреслення
  if (prevItem?.promo?.source === 'ukrsklad') return { price: base, oldPrice: 0, promo: null };

  // 4. Перший запуск або товар уперше синхронізується — без акцій
  if (!hasState || !prevItem) return { price: base, promo: null };

  const prevBase = prevItem.base;
  const active = prevItem.promo?.source === 'drop' ? prevItem.promo : null;

  if (active) {
    // 3. Триває до наступної зміни ціни: підвищення або повернення до старої → знімаємо
    if (base > prevBase || base >= active.oldPrice) return { price: base, oldPrice: 0, promo: null };
    // без змін або ще нижче — стара ціна лишається початковою
    return { price: base, oldPrice: active.oldPrice, promo: active };
  }

  // 2. Нове зниження
  if (base < prevBase) {
    const dropPct = ((prevBase - base) / prevBase) * 100;
    if (dropPct >= feedCfg.promo.minDropPct - 1e-9) {
      const promo = { oldPrice: prevBase, since: nowIso, source: 'drop' };
      return { price: base, oldPrice: prevBase, promo };
    }
  }
  // 5. Чужі акції не чіпаємо: oldPrice не передаємо
  return { price: base, promo: null };
}

/**
 * Захист від повторного продажу (ТЗ 1.4 п.9). Клієнт розкупив товар на сайті, а в УкрСкладі продаж
 * ще не проведено: передаємо 0, доки залишок УкрСкладу не зміниться або сайт знову не покаже «є».
 *
 * Спрацьовує лише на переході «є» → «немає»: щойно привезений товар сайт теж показує як «немає»,
 * доки не імпортує фід, і це не продаж.
 * @param {number} qty  залишок УкрСкладу
 * @param {import('./siteCatalog.js').Availability|null} siteAvail
 * @param {StateItem|undefined} prevItem
 * @param {boolean} siteLive  каталог сайту щойно завантажено (не кеш і не CSV)
 * @param {string} nowIso
 * @returns {{soldOnline: {qty: number, since: string}|null, seenInStock: boolean, isNew: boolean}}
 */
export function onlineSale(qty, siteAvail, prevItem, siteLive, nowIso) {
  const held = prevItem?.soldOnline ?? null;
  const seenBefore = prevItem?.seenInStock ?? false;
  if (held && qty === held.qty && !(siteLive && siteAvail === 'in_stock')) {
    return { soldOnline: held, seenInStock: false, isNew: false };
  }
  // Без свіжих даних сайту нічого нового не вирішуємо, лише пам'ятаємо попереднє спостереження
  if (!siteLive) return { soldOnline: null, seenInStock: seenBefore && qty > 0, isNew: false };
  if (qty > 0 && seenBefore && siteAvail === 'out_of_stock' && prevItem.qty === qty) {
    return { soldOnline: { qty, since: nowIso }, seenInStock: false, isNew: true };
  }
  const seenInStock = qty > 0 && siteAvail === 'in_stock' && (prevItem?.qty ?? 0) > 0;
  return { soldOnline: null, seenInStock, isNew: false };
}

/**
 * Головне перетворення.
 * @param {object} p
 * @param {SkladItem[]} p.items
 * @param {Map<string, SiteProduct>} p.site
 * @param {{items: Record<string, StateItem>}|null} p.prev
 * @param {Set<string>} p.approved     схвалені нові SKU
 * @param {object} p.cfg
 * @param {boolean} [p.approve]        --approve: прийняти різкі зміни цін (без утримання G3)
 * @param {Date} [p.now]
 * @param {boolean} [p.siteLive]       каталог сайту свіжий (з URL), а не з кешу чи CSV
 */
export function buildOffers({ items, site, prev, approved, cfg, approve = false, now = new Date(), siteLive = true }) {
  const nowIso = now.toISOString();
  const sklad = mergeSklad(items);
  const hasState = Boolean(prev);
  const prevItems = prev?.items ?? {};
  const maxChange = cfg.guards.maxItemPriceChange;

  /** @type {Offer[]} */ const offers = [];
  /** @type {AssortmentRow[]} */ const rows = [];
  /** @type {Array<{sku: string, name: string, from: number, to: number, changePct: number}>} */ const holds = [];
  /** @type {string[]} */ const warnings = [];
  /** @type {Record<string, StateItem>} */ const nextItems = { ...prevItems };
  /** @type {string[]} */ const approvedDone = [];
  /** @type {Array<{sku: string, name: string, qty: number, since: string, isNew: boolean}>} */ const soldOnline = [];

  const allSkus = new Set([...site.keys(), ...sklad.keys()]);
  for (const sku of [...allSkus].sort()) {
    const s = sklad.get(sku);
    const w = site.get(sku);
    const row = {
      sku,
      status: /** @type {Status} */ ('ignored'),
      name: s?.name ?? '',
      skladPrice: s ? s.base : null,
      skladQty: s ? s.qty : null,
      sitePrice: w?.price ?? null,
      siteAvailability: w?.availability ?? null,
      offer: null,
      note: '',
    };
    rows.push(row);

    if (w && !s) {
      row.status = 'missing_in_ukrsklad';
      if (cfg.missingInUkrsklad.mode === 'out_of_stock') {
        row.offer = { sku, qty: 0, availability: 'out_of_stock' };
        offers.push(row.offer);
      }
      continue;
    }

    if (w && s) {
      if (approved.has(sku)) approvedDone.push(sku);
      const prevItem = prevItems[sku];

      // Передзамовлення: ціна 0 або залишок 0 → статус preorder, ціну й кількість не передаємо
      if (cfg.preorder.enabled && (s.base === 0 || s.qty === 0)) {
        row.status = 'preorder';
        row.note = s.base === 0 ? 'передзамовлення: ціна 0 в УкрСкладі' : 'передзамовлення: залишок 0';
        row.offer = { sku, availability: 'preorder' };
        offers.push(row.offer);
        if (prevItem) nextItems[sku] = { ...prevItem, qty: 0 };
        continue;
      }
      if (s.base === 0) {
        row.status = 'withdrawn';
        row.note = 'ціна 0 в УкрСкладі — знято з продажу, не синхронізується';
        continue;
      }
      row.status = 'synced';
      /** @type {Offer} */
      const sale = cfg.onlineSales.enabled
        ? onlineSale(s.qty, w.availability, prevItem, siteLive, nowIso)
        : { soldOnline: null, seenInStock: false, isNew: false };
      const qty = sale.soldOnline ? 0 : s.qty;
      const stock = { qty, seenInStock: sale.seenInStock, soldOnline: sale.soldOnline };
      const offer = { sku, qty, availability: stockOf(qty) };
      if (sale.soldOnline) {
        offer.soldOnline = true;
        soldOnline.push({ sku, name: s.name, ...sale.soldOnline, isNew: sale.isNew });
      }

      if (s.base === null) {
        row.note = 'дублікат SKU з різними цінами — ціну не передаємо';
        warnings.push(`${sku}: ${row.note}`);
        if (prevItem) nextItems[sku] = { ...prevItem, ...stock };
      } else {
        // G3: різка зміна ціни відносно попередньої публікації (або сайту на першому запуску)
        const ref = prevItem?.base ?? w.price;
        const changePct = ref ? Math.abs(s.base - ref) / ref : 0;
        if (ref && changePct > maxChange && !approve) {
          holds.push({ sku, name: s.name, from: ref, to: s.base, changePct: round2(changePct * 100) });
          row.note = `утримано: ціна ${ref} → ${s.base} (${round2(changePct * 100)} %)`;
          if (prevItem) nextItems[sku] = { ...prevItem, ...stock };
        } else {
          const r = applyPromo(s, prevItem, hasState, cfg.feed, nowIso);
          offer.price = r.price;
          if (r.oldPrice !== undefined) offer.oldPrice = r.oldPrice;
          nextItems[sku] = { base: s.base, price: r.price, promo: r.promo, ...stock };
          if (r.promo && !prevItem?.promo) row.note = `акція: ${r.promo.oldPrice} → ${r.price}`;
          else if (r.oldPrice === 0) row.note = 'акцію знято';
        }
      }
      if (sale.soldOnline) {
        row.note = [row.note, `продано онлайн, не проведено в УкрСкладі (там ${s.qty} шт.)`].filter(Boolean).join('; ');
      }
      row.offer = offer;
      offers.push(offer);
      continue;
    }

    // Є в УкрСкладі, немає на сайті
    if (!s.base) {
      row.status = 'ignored';
      row.note = s.base === null ? 'дублікат з різними цінами' : 'ціна 0, на сайті немає';
      continue;
    }
    const bad = invalidReason(sku, s.duplicate);
    if (bad) {
      row.status = 'invalid';
      row.note = bad;
      continue;
    }
    row.status = 'candidate';
    if (cfg.newProducts.enabled && approved.has(sku)) {
      row.status = 'new';
      row.note = 'буде створено на сайті';
      row.offer = {
        sku,
        isNew: true,
        name: s.name,
        category: cfg.newProducts.category,
        price: s.base,
        qty: s.qty,
        availability: stockOf(s.qty),
      };
      offers.push(row.offer);
      nextItems[sku] = { base: s.base, price: s.base, qty: s.qty, promo: null };
    }
  }

  return { offers, rows, holds, warnings, nextItems, approvedDone, soldOnline };
}
