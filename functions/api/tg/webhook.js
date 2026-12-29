// POST /api/tg/webhook: the login bot's updates, sent by Telegram.
//
// Telegram proves itself with the secret the site gave it (the
// X-Telegram-Bot-Api-Secret-Token header); anything without it is refused.
// The country gate in functions/_middleware.js lets this one path through,
// because Telegram's servers call from countries the site is closed in.
//
// A login is two steps in the bot, on purpose. Opening the link only shows
// the question with the site's four digits; the account is opened by the
// button under it, and only for the Telegram user the question was shown to.
// A link sent by a stranger therefore logs nobody in by being opened.
//
// Ported from AIScalp (functions/api/tg/webhook.ts there), without the
// payment and invitation commands.
import { CODE_TTL, configured, ensureSchema, json, nowSec, tg } from '../../_lib/auth.js';
import { botCopy } from '../../_lib/botCopy.js';
import { fingerprint, randomId, sameText } from '../../_lib/token.js';

const CODE_RE = /^[A-Za-z0-9_-]{16,64}$/;

export const onRequestPost = async ({ request, env }) => {
  if (!configured(env)) return json({ ok: false }, 503);
  const given = request.headers.get('x-telegram-bot-api-secret-token') ?? '';
  if (!sameText(given, env.TG_WEBHOOK_SECRET)) return json({ ok: false }, 403);

  let update;
  try { update = await request.json(); } catch { return json({ ok: true }); }

  // Telegram repeats an update that was not answered with 200, so every
  // failure below still ends in 200: a broken login is better than a loop.
  try {
    await ensureSchema(env.DB);
    if (update.callback_query) await onButton(env, update.callback_query);
    else if (update.message) await onMessage(env, update.message);
  } catch { /* */ }
  return json({ ok: true });
};

async function onMessage(env, m) {
  if (m.chat.type !== 'private' || !m.from) return;
  const text = (m.text ?? '').trim();
  const own = botCopy(m.from.language_code);

  if (/^\/delete(@\w+)?$/i.test(text)) {
    const uid = m.from.id;
    const had = await env.DB.prepare('SELECT paid_until, trial, reminded FROM users WHERE tg_id = ?').bind(uid).first();
    if (!had) {
      await env.DB.prepare('DELETE FROM login_codes WHERE tg_id = ?').bind(uid).run();
      await tg(env, 'sendMessage', { chat_id: m.chat.id, text: own.noAccount });
      return;
    }
    const h = await fingerprint(uid, env.SESSION_SECRET);
    await env.DB.batch([
      // The account's access outlives it as a keyed fingerprint, not as an id:
      // coming back gives the paid days back and does not give a second trial.
      env.DB.prepare(`INSERT INTO gone (h, paid_until, trial, reminded) SELECT ?1, ?2, ?3, ?4 WHERE ?2 IS NOT NULL
        ON CONFLICT(h) DO UPDATE SET paid_until = excluded.paid_until, trial = excluded.trial, reminded = excluded.reminded`)
        .bind(h, had.paid_until, had.trial, had.reminded),
      env.DB.prepare('DELETE FROM users WHERE tg_id = ?').bind(uid),
      env.DB.prepare('DELETE FROM login_codes WHERE tg_id = ?').bind(uid),
      // invoices stay as sums and dates, cut loose from the Telegram id
      env.DB.prepare('UPDATE payments SET tg_id = 0 WHERE tg_id = ?').bind(uid),
    ]);
    await tg(env, 'sendMessage', { chat_id: m.chat.id, text: own.deleted });
    return;
  }

  const start = text.match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/i);
  const code = start?.[1];
  if (!code) {
    await tg(env, 'sendMessage', { chat_id: m.chat.id, text: own.hello, disable_web_page_preview: true });
    return;
  }

  const row = CODE_RE.test(code)
    ? await env.DB.prepare('SELECT code, pin, lang, created, tg_id, confirmed FROM login_codes WHERE code = ?').bind(code).first()
    : null;
  // a link is for one Telegram user: once someone opened it, nobody else can take it over
  if (!row || row.confirmed || nowSec() - row.created > CODE_TTL || (row.tg_id !== null && row.tg_id !== m.from.id)) {
    await tg(env, 'sendMessage', { chat_id: m.chat.id, text: botCopy(row?.lang ?? m.from.language_code).expired });
    return;
  }

  await env.DB.prepare('UPDATE login_codes SET tg_id = ?, first_name = ?, username = ? WHERE code = ?')
    .bind(m.from.id, m.from.first_name ?? null, m.from.username ?? null, row.code).run();
  const copy = botCopy(row.lang ?? m.from.language_code);
  await tg(env, 'sendMessage', {
    chat_id: m.chat.id,
    text: copy.ask.replace('{pin}', row.pin),
    reply_markup: {
      inline_keyboard: [
        [{ text: copy.ok, callback_data: `ok:${row.code}` }],
        [{ text: copy.no, callback_data: `no:${row.code}` }],
      ],
    },
  });
}

async function onButton(env, q) {
  const [verb, code] = (q.data ?? '').split(':');
  const row = code && CODE_RE.test(code)
    ? await env.DB.prepare('SELECT code, pin, lang, created, tg_id, confirmed FROM login_codes WHERE code = ?').bind(code).first()
    : null;
  const copy = botCopy(row?.lang ?? q.from.language_code);
  const edit = (text) => (q.message
    ? tg(env, 'editMessageText', { chat_id: q.message.chat.id, message_id: q.message.message_id, text })
    : Promise.resolve(null));

  // only the Telegram user the question was shown to may answer it
  if (!row || row.tg_id !== q.from.id || nowSec() - row.created > CODE_TTL) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: q.id });
    await edit(copy.expired);
    return;
  }

  if (verb === 'ok') {
    const now = nowSec();
    const h = await fingerprint(q.from.id, env.SESSION_SECRET);
    await env.DB.batch([
      // A new account gets its own invitation code (unused until a paid plan
      // exists). A returning one keeps it: only the profile moves. An account
      // that was deleted and comes back gets the access it had.
      env.DB.prepare(`INSERT INTO users (tg_id, first_name, username, lang, created, seen, ref, paid_until, trial, reminded)
        VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6,
          (SELECT paid_until FROM gone WHERE h = ?7), COALESCE((SELECT trial FROM gone WHERE h = ?7), 0), COALESCE((SELECT reminded FROM gone WHERE h = ?7), 0))
        ON CONFLICT(tg_id) DO UPDATE SET first_name = excluded.first_name, username = excluded.username, lang = excluded.lang, seen = excluded.seen`)
        .bind(q.from.id, q.from.first_name ?? null, q.from.username ?? null, row.lang ?? null, now, randomId(6), h),
      env.DB.prepare('DELETE FROM gone WHERE h = ?').bind(h),
      env.DB.prepare('UPDATE login_codes SET confirmed = 1 WHERE code = ?').bind(row.code),
    ]);
    await tg(env, 'answerCallbackQuery', { callback_query_id: q.id });
    await edit(copy.done);
    return;
  }

  await env.DB.prepare('DELETE FROM login_codes WHERE code = ?').bind(row.code).run();
  await tg(env, 'answerCallbackQuery', { callback_query_id: q.id });
  await edit(copy.denied);
}
