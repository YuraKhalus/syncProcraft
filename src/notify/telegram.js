// Сповіщення в Telegram. Помилка відправки ніколи не зриває синхронізацію.
import { fetchWithRetry } from '../http.js';

/** Список отримувачів: TELEGRAM_CHAT_ID може містити кілька ID через кому (особисті чати або групи). */
export function chatIds(cfg) {
  return String(cfg.secrets.telegramChatId ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * Надіслати повідомлення всім отримувачам. Повертає кількість чатів, куди дійшло.
 * @param {object} cfg
 * @param {string} text
 * @param {(level: string, msg: string) => void} [log]
 */
export async function notify(cfg, text, log) {
  if (!cfg.telegram.enabled) return 0;
  let sent = 0;
  for (const chatId of chatIds(cfg)) {
    try {
      await fetchWithRetry(`https://api.telegram.org/bot${cfg.secrets.telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), disable_web_page_preview: true }),
        timeoutMs: 15_000,
      }, { retries: 2 });
      sent++;
    } catch (e) {
      log?.('warn', `Telegram (чат ${chatId}): не вдалося надіслати (${String(e.message).replace(cfg.secrets.telegramToken, '***')})`);
    }
  }
  return sent;
}

/** Чати, які нещодавно писали боту (щоб дізнатися їхні ID). Telegram зберігає оновлення ~24 год. */
export async function recentChats(cfg) {
  const res = await fetchWithRetry(`https://api.telegram.org/bot${cfg.secrets.telegramToken}/getUpdates`, {}, { retries: 1 });
  const j = await res.json();
  const chats = new Map();
  for (const u of j.result ?? []) {
    const c = (u.message ?? u.my_chat_member ?? u.edited_message ?? u.channel_post)?.chat;
    if (c) chats.set(String(c.id), { id: String(c.id), type: c.type, name: c.title ?? [c.first_name, c.last_name].filter(Boolean).join(' ') + (c.username ? ` (@${c.username})` : '') });
  }
  return [...chats.values()];
}

/** Перевірка токена: ім'я бота. */
export async function checkBot(cfg) {
  const res = await fetchWithRetry(`https://api.telegram.org/bot${cfg.secrets.telegramToken}/getMe`, {}, { retries: 1 });
  const j = await res.json();
  return j.result?.username;
}
