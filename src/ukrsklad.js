// Читання товарів з бази УкрСкладу (Firebird 3). ЛИШЕ SELECT у read-only транзакції.
// Закупівельна ціна (CENA) та інші поля навмисно не вибираються.
import Firebird from 'node-firebird';

/**
 * @typedef {object} SkladItem
 * @property {string} sku        TRIM(KOD) — регістр і нулі на початку зберігаються
 * @property {string} name
 * @property {number} price      «Розд. ціна» (CENA_R)
 * @property {number} promoPrice «Акція ціна» (CENA_PROMO)
 * @property {number} qty        KOLVO + KOLVO_KASSA (з урахуванням не проведених продажів каси)
 */

const SQL = `
SELECT TRIM(t.KOD)                                 AS SKU,
       t.NAME                                      AS NAME,
       COALESCE(t.CENA_R, 0)                       AS PRICE,
       COALESCE(t.CENA_PROMO, 0)                   AS PROMO_PRICE,
       COALESCE(z.KOLVO, 0) + COALESCE(z.KOLVO_KASSA, 0) AS QTY
FROM TOVAR_NAME t
LEFT JOIN TOVAR_ZAL z ON z.TOVAR_ID = t.NUM AND z.SKLAD_ID = ?
WHERE t.VISIBLE = 1
  AND COALESCE(t.IS_USLUGA, 0) = 0
  AND TRIM(COALESCE(t.KOD, '')) <> ''`;

/** @param {object} fb конфіг firebird + пароль */
function connectOptions(fb) {
  return {
    host: fb.host,
    port: fb.port,
    database: fb.database,
    user: fb.user,
    password: fb.password,
    encoding: 'UTF8',
    lowercase_keys: false,
    retryConnectionInterval: 1000,
  };
}

/**
 * Прочитати всі товари одним запитом.
 * @param {object} fb {host, port, database, user, password, warehouseId}
 * @returns {Promise<SkladItem[]>}
 */
export async function readItems(fb) {
  const db = await Firebird.attachAsync(connectOptions(fb));
  try {
    const rows = await db.withTransaction(
      (tr) => tr.queryAsync(SQL, [fb.warehouseId]),
      { isolation: Firebird.ISOLATION_READ_COMMITTED_READ_ONLY, readOnly: true },
    );
    return rows.map((r) => ({
      sku: String(r.SKU),
      name: String(r.NAME ?? '').trim(),
      price: Number(r.PRICE),
      promoPrice: Number(r.PROMO_PRICE),
      qty: Number(r.QTY),
    }));
  } finally {
    await db.detachAsync();
  }
}

/** Перевірка з'єднання: версія сервера та кількість товарів. */
export async function ping(fb) {
  const db = await Firebird.attachAsync(connectOptions(fb));
  try {
    const [row] = await db.withTransaction(
      (tr) => tr.queryAsync(
        `SELECT rdb$get_context('SYSTEM','ENGINE_VERSION') AS V, (SELECT COUNT(*) FROM TOVAR_NAME) AS N FROM RDB$DATABASE`,
      ),
      { isolation: Firebird.ISOLATION_READ_COMMITTED_READ_ONLY, readOnly: true },
    );
    return { version: String(row.V), products: Number(row.N) };
  } finally {
    await db.detachAsync();
  }
}
