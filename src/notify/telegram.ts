/**
 * Optional Telegram notifier. This is what makes review_all mode livable --
 * the bot runs on your laptop, but you approve from your phone.
 * Silently no-ops when the env vars are unset.
 */
const token = () => process.env['TELEGRAM_BOT_TOKEN'];
const chat = () => process.env['TELEGRAM_CHAT_ID'];

export const notifyEnabled = () => Boolean(token() && chat());

export async function notify(text: string): Promise<void> {
  if (!notifyEnabled()) return;
  try {
    await fetch(`https://api.telegram.org/bot${token()}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chat(),
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
  } catch {
    // Never let a notification failure take down the run.
  }
}

export async function notifyQueue(
  items: Array<{ company: string; title: string; score: number; comp_mid: number | null; location_raw: string }>,
  webPort: string | number,
): Promise<void> {
  if (!notifyEnabled() || items.length === 0) return;
  const top = items.slice(0, 10)
    .map(i => `• <b>${esc(i.company)}</b> — ${esc(i.title)}\n  ${esc(i.location_raw)} · ~${i.comp_mid ?? '?'} LPA · score ${i.score}`)
    .join('\n');
  const more = items.length > 10 ? `\n\n…and ${items.length - 10} more.` : '';
  await notify(`<b>${items.length} new role(s) queued</b>\n\n${top}${more}\n\nReview: http://localhost:${webPort}`);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
