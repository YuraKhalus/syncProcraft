// Сповіщення в Telegram. Помилка відправки ніколи не зриває синхронізацію.
import { fetchWithRetry } from '../http.js';

/**
 * @param {object} cfg
 * @param {string} text
 * @param {(level: string, msg: string) => void} [log]
 */
export async function notify(cfg, text, log) {
  if (!cfg.telegram.enabled) return false;
  try {
    await fetchWithRetry(`https://api.telegram.org/bot${cfg.secrets.telegramToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.secrets.telegramChatId, text: text.slice(0, 4000), disable_web_page_preview: true }),
      timeoutMs: 15_000,
    }, { retries: 2 });
    return true;
  } catch (e) {
    log?.('warn', `Telegram: не вдалося надіслати (${String(e.message).replace(cfg.secrets.telegramToken, '***')})`);
    return false;
  }
}

/** Перевірка токена: ім'я бота. */
export async function checkBot(cfg) {
  const res = await fetchWithRetry(`https://api.telegram.org/bot${cfg.secrets.telegramToken}/getMe`, {}, { retries: 1 });
  const j = await res.json();
  return j.result?.username;
}
