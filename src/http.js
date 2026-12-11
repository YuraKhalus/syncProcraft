// fetch з тайм-аутом і повторами (мережеві помилки, 429, 5xx).

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {string} url
 * @param {RequestInit & {timeoutMs?: number}} [init]
 * @param {{retries?: number, baseDelayMs?: number}} [opts]
 */
export async function fetchWithRetry(url, init = {}, { retries = 3, baseDelayMs = 2000 } = {}) {
  const { timeoutMs = 30_000, ...rest } = init;
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return res;
      const retriable = res.status === 429 || res.status >= 500;
      const body = await res.text().catch(() => '');
      lastErr = Object.assign(new Error(`HTTP ${res.status} ${res.statusText}: ${body.slice(0, 300)}`), { status: res.status });
      if (!retriable) throw lastErr;
    } catch (e) {
      lastErr = e;
      if (e.status && e.status < 500 && e.status !== 429) throw e;
    }
    if (attempt < retries) await sleep(baseDelayMs * 2 ** (attempt - 1));
  }
  throw lastErr;
}
