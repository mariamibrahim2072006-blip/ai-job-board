// Telegram Bot API delivery. Needs TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in the environment.
export function telegramConfig() {
  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  const chatId = process.env.TELEGRAM_CHAT_ID || '';
  return { token, chatId, ready: !!(token && chatId) };
}

export async function sendTelegram(text, { token, chatId, disablePreview = true } = {}) {
  const cfg = telegramConfig();
  const t = token || cfg.token;
  const c = chatId || cfg.chatId;
  if (!t || !c) throw new Error('Telegram not configured: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required');
  const res = await fetch(`https://api.telegram.org/bot${t}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: c,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: disablePreview,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(`Telegram error ${res.status}: ${data.description || 'unknown'}`);
  return { message_id: data.result.message_id, chat: data.result.chat && (data.result.chat.username || data.result.chat.title || data.result.chat.id), date: data.result.date };
}

export async function telegramMe(token) {
  const cfg = telegramConfig();
  const t = token || cfg.token;
  if (!t) throw new Error('No bot token');
  const res = await fetch(`https://api.telegram.org/bot${t}/getMe`);
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram getMe failed: ${data.description || res.status}`);
  return data.result;
}
