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
// Ported from AIScalp (functions/api/tg/webhook.ts there).
import { adminId, CODE_TTL, configured, ensureSchema, json, nowSec, refPercent, tg } from '../../_lib/auth.js';
import { billCopy, inviteLink } from '../../_lib/billCopy.js';
import { closePayout, refSummary } from '../../_lib/billing.js';
import { botCopy } from '../../_lib/botCopy.js';
import { addStep } from '../../_lib/steps.js';
import { fingerprint, randomId, sameText } from '../../_lib/token.js';
import { usdt } from '../../../src/lib/plans.js';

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

  if (m.from.id === adminId(env) && await onOwner(env, m.chat.id, text)) return;

  const del = text.match(/^\/delete(?:@\w+)?(?:\s+(\S+))?$/i);
  if (del) {
    const uid = m.from.id;
    const had = await env.DB.prepare('SELECT lang, paid_until, trial, reminded FROM users WHERE tg_id = ?').bind(uid).first();
    if (!had) {
      await env.DB.prepare('DELETE FROM login_codes WHERE tg_id = ?').bind(uid).run();
      await tg(env, 'sendMessage', { chat_id: m.chat.id, text: own.noAccount });
      return;
    }
    // a reward not paid out yet is lost with the account: say so before it happens
    const sum = await refSummary(env, uid);
    if (sum.balance + sum.pending > 0 && (del[1] ?? '').toLowerCase() !== 'yes') {
      await tg(env, 'sendMessage', { chat_id: m.chat.id, text: billCopy(had.lang ?? m.from.language_code).deleteWarn.replace('{balance}', usdt(sum.balance + sum.pending)) });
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
      // the invitation reward goes with the account; what was paid out stays as a sum
      env.DB.prepare('UPDATE payments SET ref_to = NULL WHERE ref_to = ?').bind(uid),
      env.DB.prepare("DELETE FROM payouts WHERE tg_id = ? AND status != 'done'").bind(uid),
      env.DB.prepare("UPDATE payouts SET tg_id = 0, wallet = '' WHERE tg_id = ?").bind(uid),
      env.DB.prepare('UPDATE users SET ref_by = NULL WHERE ref_by = ?').bind(uid),
      env.DB.prepare('UPDATE grants SET tg_id = 0 WHERE tg_id = ?').bind(uid),
    ]);
    await tg(env, 'sendMessage', { chat_id: m.chat.id, text: own.deleted });
    return;
  }

  if (/^\/ref(@\w+)?$/i.test(text)) {
    const me = await env.DB.prepare('SELECT lang, ref FROM users WHERE tg_id = ?').bind(m.from.id).first();
    if (!me?.ref) {
      await tg(env, 'sendMessage', { chat_id: m.chat.id, text: own.noAccount });
      return;
    }
    const sum = await refSummary(env, m.from.id);
    await tg(env, 'sendMessage', {
      chat_id: m.chat.id,
      disable_web_page_preview: true,
      text: billCopy(me.lang ?? m.from.language_code).refInfo
        .replace('{url}', inviteLink(me.lang, me.ref))
        .replace('{n}', String(refPercent(env)))
        .replace('{balance}', usdt(sum.balance)),
    });
    return;
  }

  const start = text.match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/i);
  const code = start?.[1];
  if (!code) {
    await tg(env, 'sendMessage', { chat_id: m.chat.id, text: own.hello, disable_web_page_preview: true });
    return;
  }

  const row = CODE_RE.test(code)
    ? await env.DB.prepare('SELECT code, pin, lang, created, tg_id, confirmed, ref FROM login_codes WHERE code = ?').bind(code).first()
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

/**
 * The owner's commands: the invitation rewards are paid by hand, and this is
 * one of the two places (the other is /admin/) where a request is seen and
 * closed. True when the message was one of them.
 */
async function onOwner(env, chat, text) {
  const say = (t, html = false) => tg(env, 'sendMessage', { chat_id: chat, text: t, ...(html ? { parse_mode: 'HTML' } : {}) });
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  if (/^\/payouts(@\w+)?$/i.test(text)) {
    const list = await env.DB.prepare(`SELECT p.id, p.amount_c, p.network, p.wallet, p.tg_id, u.first_name, u.username
      FROM payouts p LEFT JOIN users u ON u.tg_id = p.tg_id WHERE p.status = 'pending' ORDER BY p.id LIMIT 20`).all();
    const rows = list.results ?? [];
    if (!rows.length) { await say('Заявок на выплату нет.'); return true; }
    await say(rows.map((p) => `#${p.id}: <b>${usdt(p.amount_c)} USDT</b> (${esc(p.network)})\n<code>${esc(p.wallet)}</code>\n${esc(p.username ? '@' + p.username : (p.first_name ?? String(p.tg_id)))}\n/paid ${p.id} · /reject ${p.id}`).join('\n\n'), true);
    return true;
  }

  const act = text.match(/^\/(paid|reject)(?:@\w+)?\s+#?(\d{1,9})$/i);
  if (!act) return false;
  const done = act[1].toLowerCase() === 'paid';
  const id = Number(act[2]);
  if (!(await closePayout(env, id, done))) { await say(`Заявки #${id} среди открытых нет.`); return true; }
  await say(done ? `Заявка #${id} закрыта как выплаченная, участнику сообщено.` : `Заявка #${id} отклонена, сумма вернулась участнику на баланс.`);
  return true;
}

async function onButton(env, q) {
  const [verb, code] = (q.data ?? '').split(':');
  const row = code && CODE_RE.test(code)
    ? await env.DB.prepare('SELECT code, pin, lang, created, tg_id, confirmed, ref, tag FROM login_codes WHERE code = ?').bind(code).first()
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
    // an account that was here before, deleted ones included, is not a new one in the owner's figures
    const known = await env.DB.prepare('SELECT 1 AS x FROM users WHERE tg_id = ?1 UNION ALL SELECT 1 FROM gone WHERE h = ?2 LIMIT 1').bind(q.from.id, h).first();
    await env.DB.batch([
      // A new account gets its own invitation code and remembers who invited
      // it (never itself). A returning one keeps both: only the profile moves.
      // An account that was deleted and comes back gets the access it had.
      env.DB.prepare(`INSERT INTO users (tg_id, first_name, username, lang, created, seen, ref, ref_by, paid_until, trial, reminded)
        VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, (SELECT tg_id FROM users WHERE ref = ?8 AND tg_id != ?1),
          (SELECT paid_until FROM gone WHERE h = ?7), COALESCE((SELECT trial FROM gone WHERE h = ?7), 0), COALESCE((SELECT reminded FROM gone WHERE h = ?7), 0))
        ON CONFLICT(tg_id) DO UPDATE SET first_name = excluded.first_name, username = excluded.username, lang = excluded.lang, seen = excluded.seen`)
        .bind(q.from.id, q.from.first_name ?? null, q.from.username ?? null, row.lang ?? null, now, randomId(6), h, row.ref ?? ''),
      env.DB.prepare('DELETE FROM gone WHERE h = ?').bind(h),
      env.DB.prepare('UPDATE login_codes SET confirmed = 1 WHERE code = ?').bind(row.code),
    ]);
    if (!known && !row.confirmed && q.from.id !== adminId(env)) await addStep(env, 'account', row.tag);
    await tg(env, 'answerCallbackQuery', { callback_query_id: q.id });
    await edit(copy.done);
    return;
  }

  await env.DB.prepare('DELETE FROM login_codes WHERE code = ?').bind(row.code).run();
  await tg(env, 'answerCallbackQuery', { callback_query_id: q.id });
  await edit(copy.denied);
}
