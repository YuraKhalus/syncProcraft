// Публікація фіду в GitHub через Contents API (один файл, кожне оновлення — коміт з історією).
import { fetchWithRetry } from '../http.js';

const API = 'https://api.github.com';

function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'procraft-sync',
  };
}

function contentsUrl(gh) {
  const p = gh.path.split('/').map(encodeURIComponent).join('/');
  return `${API}/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/contents/${p}`;
}

/** Поточний файл у репозиторії: {sha, content} або null, якщо файлу ще немає. */
export async function getRemote(gh, token) {
  try {
    const res = await fetchWithRetry(`${contentsUrl(gh)}?ref=${encodeURIComponent(gh.branch)}`, { headers: headers(token) });
    const j = await res.json();
    return { sha: j.sha, content: Buffer.from(j.content ?? '', 'base64').toString('utf8') };
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

/**
 * Записати фід. Якщо вміст (без дати) не змінився — нічого не робить.
 * @param {(s: string) => string} hashFn
 * @returns {Promise<{changed: boolean, commitUrl?: string}>}
 */
export async function publish(gh, token, xml, message, hashFn) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const remote = await getRemote(gh, token);
    if (remote && hashFn(remote.content) === hashFn(xml)) return { changed: false };
    try {
      const res = await fetchWithRetry(contentsUrl(gh), {
        method: 'PUT',
        headers: { ...headers(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          content: Buffer.from(xml, 'utf8').toString('base64'),
          branch: gh.branch,
          ...(remote ? { sha: remote.sha } : {}),
        }),
      });
      const j = await res.json();
      return { changed: true, commitUrl: j.commit?.html_url };
    } catch (e) {
      // 409/422: файл змінився між GET і PUT — перечитати sha і повторити один раз
      if ((e.status === 409 || e.status === 422) && attempt === 1) continue;
      throw e;
    }
  }
  throw new Error('GitHub: не вдалося записати фід після повтору');
}

/** Перевірка доступу: репозиторій існує і токен має право запису. */
export async function checkAccess(gh, token) {
  const res = await fetchWithRetry(`${API}/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}`, {
    headers: headers(token),
  }, { retries: 1 });
  const j = await res.json();
  return { private: j.private, canPush: Boolean(j.permissions?.push) };
}

export function rawUrl(gh) {
  return `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${gh.branch}/${gh.path}`;
}
