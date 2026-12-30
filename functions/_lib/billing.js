// Paid periods: invoices at the payment provider (Trybit), the access a paid
// invoice opens, the inviter's share, days given by hand and the bot's
// reminders. A file without an onRequest export is not a route. Ported from
// AIScalp (functions/_lib/billing.ts there).
//
// An invoice is believed only when the provider's own API says it is paid.
// The notification the provider sends is a signal to go and ask, nothing more:
// a forged or replayed notification therefore opens nothing.
import { adminId, nowSec, refPercent, tg } from './auth.js';
import { billCopy, proLink } from './billCopy.js';
import { addStep } from './steps.js';
import { priceCents, refShare, usdt } from '../../src/lib/plans.js';

const API = 'https://api.trybit.com/v2';
/** how long an invoice waits for the transfer */
export const INVOICE_HOURS = 2;

export const PAYMENT_COLUMNS = 'id, tg_id, plan, days, amount_c, status, created, paid, invoice, link';

async function trybit(env, path, body) {
  try {
    const r = await fetch(`${env.TRYBIT_API_URL || API}${path}`, {
      method: 'POST',
      headers: { authorization: `Token ${env.TRYBIT_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await r.json();
  } catch {
    return null;
  }
}

/** The provider writes an invoice number with and without its INV- prefix; the site keeps the bare one. */
export function bareInvoice(id) {
  return typeof id === 'string' ? id.trim().replace(/^INV-/i, '').toUpperCase() : '';
}

/** Opens an invoice for `plan`. Null when the provider did not answer with one. */
export async function createInvoice(env, orderId, plan) {
  // the payer picks from every currency the project accepts, as on the provider's own page;
  // TRYBIT_CURRENCIES narrows an invoice to the listed codes
  const own = (env.TRYBIT_CURRENCIES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const d = await trybit(env, '/invoice/create', {
    shop_id: env.TRYBIT_SHOP_ID,
    // the provider counts in US dollars; the price in USDT is the same number
    amount: priceCents(plan) / 100,
    currency: 'USD',
    order_id: orderId,
    add_fields: {
      time_to_pay: { hours: INVOICE_HOURS, minutes: 0 },
      ...(own.length ? { available_currencies: own } : {}),
    },
  });
  const r = d?.result;
  if (d?.status !== 'success' || !r || typeof r.link !== 'string') return null;
  const invoice = bareInvoice(r.uuid);
  if (!/^[A-Z0-9]{4,32}$/.test(invoice)) return null;
  // the visitor is sent to this address: it has to be the provider's own page
  try {
    const u = new URL(r.link);
    if (u.protocol !== 'https:' || !/(^|\.)trybit\.com$/.test(u.hostname)) return null;
  } catch {
    return null;
  }
  return { invoice, link: r.link };
}

/**
 * Asks the provider what became of an invoice and acts on the answer: a paid
 * one opens its period, a cancelled one is closed. Safe to call any number of
 * times, from the notification and from the buyer's page alike.
 * Answers 'paid' | 'pending' | 'canceled'.
 */
export async function settle(env, pay) {
  if (pay.status === 'paid') return 'paid';
  const was = pay.status === 'canceled' ? 'canceled' : 'pending';
  if (!pay.invoice) return was;
  // an invoice cancelled days ago is not asked about again
  if (was === 'canceled' && nowSec() - pay.created > 3 * 86400) return was;
  const d = await trybit(env, '/invoice/merchant/info', { uuids: [`INV-${pay.invoice}`] });
  const list = Array.isArray(d?.result) ? d.result : [];
  const inv = list.find((x) => x && bareInvoice(x.uuid) === pay.invoice);
  if (d?.status !== 'success' || !inv) return was;
  // the invoice must be the one opened for this very order
  if (inv.order_id != null && String(inv.order_id) !== pay.id) return was;
  // an invoice confirmed in the provider's test mode costs nothing: it counts only while testing
  if (inv.test_mode === true && env.TRYBIT_TEST !== 'on') return was;

  const status = String(inv.status ?? '');
  if (status === 'paid' || status === 'overpaid') {
    const billed = Number(inv.amount_in_fiat ?? inv.amount_usd);
    if (Number.isFinite(billed) && Math.round(billed * 100) + 1 < pay.amount_c) return was;
    await apply(env, pay, inv.test_mode === true);
    return 'paid';
  }
  if (status === 'canceled') {
    await env.DB.prepare("UPDATE payments SET status = 'canceled' WHERE id = ? AND status = 'pending'").bind(pay.id).run();
    return 'canceled';
  }
  return was;
}

const dateText = (sec, lang) => {
  try {
    return new Date(sec * 1000).toLocaleDateString(lang || 'en', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  } catch {
    return new Date(sec * 1000).toISOString().slice(0, 10);
  }
};

/**
 * Opens the period a paid invoice bought and credits the inviter. The two
 * writes are one transaction and both look at the invoice's state, so an
 * invoice counts once however many times this runs. An invoice confirmed in
 * the provider's test mode brought no money: it credits nobody.
 */
async function apply(env, pay, test = false) {
  const now = nowSec();
  const share = test ? 0 : refShare(pay.amount_c, refPercent(env));
  const done = await env.DB.batch([
    // a period bought before the last one ran out is added to what is left
    env.DB.prepare(`UPDATE users SET paid_until = MAX(COALESCE(paid_until, 0), ?1) + ?2, trial = 0, reminded = 0
      WHERE tg_id = ?3 AND EXISTS (SELECT 1 FROM payments WHERE id = ?4 AND status != 'paid')`)
      .bind(now, pay.days * 86400, pay.tg_id, pay.id),
    // the inviter is credited only while that account exists
    env.DB.prepare(`UPDATE payments SET status = 'paid', paid = ?1, test = ?5,
      ref_to = CASE WHEN ?3 > 0 THEN (SELECT i.tg_id FROM users u JOIN users i ON i.tg_id = u.ref_by WHERE u.tg_id = ?2) ELSE NULL END,
      ref_c = CASE WHEN ?3 > 0 AND EXISTS (SELECT 1 FROM users u JOIN users i ON i.tg_id = u.ref_by WHERE u.tg_id = ?2) THEN ?3 ELSE 0 END
      WHERE id = ?4 AND status != 'paid'`)
      .bind(now, pay.tg_id, share, pay.id, test ? 1 : 0),
  ]);
  if (!done[1]?.meta?.changes) return;
  await countBuyer(env, pay, test, now);

  const buyer = await env.DB.prepare('SELECT lang, paid_until FROM users WHERE tg_id = ?').bind(pay.tg_id).first();
  if (buyer?.paid_until) {
    await tg(env, 'sendMessage', { chat_id: pay.tg_id, text: billCopy(buyer.lang).paid.replace('{date}', dateText(buyer.paid_until, buyer.lang)) });
  }
  const row = await env.DB.prepare('SELECT ref_to, ref_c FROM payments WHERE id = ?').bind(pay.id).first();
  if (row?.ref_to && row.ref_c > 0) {
    const inviter = await env.DB.prepare('SELECT lang FROM users WHERE tg_id = ?').bind(row.ref_to).first();
    const sum = await refSummary(env, row.ref_to);
    await tg(env, 'sendMessage', {
      chat_id: row.ref_to,
      text: billCopy(inviter?.lang).refEarned.replace('{sum}', usdt(row.ref_c)).replace('{balance}', usdt(sum.balance)),
    });
  }
}

/**
 * The owner's figures: a first real payment is one more buyer. The note of
 * where the visit began has done its work then; one left on an invoice that
 * was never paid goes after three days.
 */
async function countBuyer(env, pay, test, now) {
  try {
    if (!test && pay.tg_id !== adminId(env)) {
      const r = await env.DB.prepare(`SELECT (SELECT tag FROM payments WHERE id = ?1) AS tag,
        (SELECT COUNT(*) FROM payments WHERE tg_id = ?2 AND status = 'paid' AND test = 0) AS n`).bind(pay.id, pay.tg_id).first();
      if (Number(r?.n) === 1) await addStep(env, 'paid', r.tag);
    }
    await env.DB.prepare('UPDATE payments SET tag = NULL WHERE tag IS NOT NULL AND (id = ? OR created < ?)').bind(pay.id, now - 3 * 86400).run();
  } catch { /* the period is open all the same */ }
}

/**
 * An account's invitation reward: how many accounts came through its link,
 * how many of them paid, and the money (USDT cents): credited, paid out,
 * asked out and not paid yet, and what can be asked out now.
 */
export async function refSummary(env, uid) {
  const r = await env.DB.prepare(`SELECT
    (SELECT COUNT(*) FROM users WHERE ref_by = ?1) AS invited,
    (SELECT COUNT(DISTINCT tg_id) FROM payments WHERE ref_to = ?1 AND status = 'paid' AND tg_id != 0) AS paying,
    (SELECT COALESCE(SUM(ref_c), 0) FROM payments WHERE ref_to = ?1 AND status = 'paid') AS earned,
    (SELECT COALESCE(SUM(amount_c), 0) FROM payouts WHERE tg_id = ?1 AND status = 'done') AS paidOut,
    (SELECT COALESCE(SUM(amount_c), 0) FROM payouts WHERE tg_id = ?1 AND status = 'pending') AS pending`)
    .bind(uid).first();
  const s = { invited: Number(r?.invited ?? 0), paying: Number(r?.paying ?? 0), earned: Number(r?.earned ?? 0), paidOut: Number(r?.paidOut ?? 0), pending: Number(r?.pending ?? 0) };
  return { ...s, balance: Math.max(0, s.earned - s.paidOut - s.pending) };
}

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Tells the owner about a payout request, with the address ready to copy. */
export async function announcePayout(env, id) {
  const admin = adminId(env);
  if (admin === null) return;
  const p = await env.DB.prepare(`SELECT p.id, p.amount_c, p.network, p.wallet, p.tg_id, u.first_name, u.username
    FROM payouts p LEFT JOIN users u ON u.tg_id = p.tg_id WHERE p.id = ?`).bind(id).first();
  if (!p) return;
  const who = p.username ? `@${p.username}` : (p.first_name ?? String(p.tg_id));
  await tg(env, 'sendMessage', {
    chat_id: admin,
    parse_mode: 'HTML',
    text: `Заявка на выплату #${p.id}: <b>${usdt(p.amount_c)} USDT</b> (${esc(p.network)})\n<code>${esc(p.wallet)}</code>\n${esc(who)}\n\nОтправил перевод: /paid ${p.id}\nОтказать: /reject ${p.id}`,
  });
}

/**
 * Closes an open payout request: sent (`done`) or declined, in which case the
 * sum goes back to the account's balance. The account is told in the bot.
 * False when there is no such open request. The bot's /paid and /reject and
 * the admin page both end here.
 */
export async function closePayout(env, id, done) {
  const took = await env.DB.prepare("UPDATE payouts SET status = ?, done = ? WHERE id = ? AND status = 'pending'")
    .bind(done ? 'done' : 'rejected', nowSec(), id).run();
  if (!took.meta?.changes) return false;
  const p = await env.DB.prepare('SELECT p.tg_id, p.amount_c, p.network, u.lang FROM payouts p LEFT JOIN users u ON u.tg_id = p.tg_id WHERE p.id = ?').bind(id).first();
  if (p && p.tg_id) {
    const c = billCopy(p.lang);
    await tg(env, 'sendMessage', { chat_id: p.tg_id, text: (done ? c.payoutDone : c.payoutRejected).replace('{sum}', usdt(p.amount_c)).replace('{net}', p.network) });
  }
  return true;
}

/**
 * Days of access the owner gives an account by hand (a negative number takes
 * days back). No money is involved, so no invoice is written and nobody is
 * credited: the gift is kept in its own table. Answers the new end of the
 * period, or null when there is no such account or nothing to take from.
 */
export async function grantDays(env, uid, days) {
  const now = nowSec();
  const secs = days * 86400;
  const took = days > 0
    ? await env.DB.prepare(`UPDATE users SET paid_until = MAX(COALESCE(paid_until, 0), ?1) + ?2, trial = 0, reminded = 0 WHERE tg_id = ?3`)
      .bind(now, secs, uid).run()
    // taking days back never reminds the account that its period "has ended"
    : await env.DB.prepare(`UPDATE users SET paid_until = paid_until + ?2, reminded = CASE WHEN paid_until + ?2 <= ?1 THEN 3 ELSE reminded END
        WHERE tg_id = ?3 AND paid_until IS NOT NULL`).bind(now, secs, uid).run();
  if (!took.meta?.changes) return null;
  const u = await env.DB.prepare('SELECT lang, paid_until FROM users WHERE tg_id = ?').bind(uid).first();
  await env.DB.prepare('INSERT INTO grants (tg_id, days, until, created) VALUES (?, ?, ?, ?)').bind(uid, days, u?.paid_until ?? null, now).run();
  if (days > 0 && u?.paid_until) {
    await tg(env, 'sendMessage', {
      chat_id: uid,
      text: billCopy(u.lang).gift.replace('{days}', String(days)).replace('{date}', dateText(u.paid_until, u.lang)),
    });
  }
  return u?.paid_until ?? null;
}

let lastSweepTry = 0;

/**
 * The bot's reminders: three days before a paid period ends, a day before it
 * ends, and once it has ended. Pages has no timer of its own, so the sweep
 * rides on visitors' requests: whichever comes first after half an hour does
 * it, and the database makes sure only one does.
 */
export async function sweepReminders(env) {
  const now = nowSec();
  if (now - lastSweepTry < 600) return;
  lastSweepTry = now;
  try {
    const claim = await env.DB.prepare(`INSERT INTO meta (k, v) VALUES ('sweep', ?1)
      ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE CAST(meta.v AS INTEGER) < ?2`).bind(String(now), now - 1800).run();
    if (!claim.meta?.changes) return;
    const due = await env.DB.prepare(`SELECT tg_id, lang, paid_until, trial FROM users WHERE paid_until IS NOT NULL AND (
        (reminded < 1 AND trial = 0 AND paid_until > ?1 AND paid_until - ?1 <= 259200)
        OR (reminded < 2 AND paid_until > ?1 AND paid_until - ?1 <= 86400)
        OR (reminded < 3 AND paid_until <= ?1 AND paid_until > ?1 - 604800)
      ) LIMIT 25`).bind(now).all();
    for (const u of due.results ?? []) {
      const stage = u.paid_until <= now ? 3 : u.paid_until - now <= 86400 ? 2 : 1;
      // the stage is written first: a message that fails is skipped, never repeated
      const took = await env.DB.prepare('UPDATE users SET reminded = ? WHERE tg_id = ? AND paid_until = ? AND reminded < ?').bind(stage, u.tg_id, u.paid_until, stage).run();
      if (!took.meta?.changes) continue;
      const c = billCopy(u.lang);
      const text = (stage === 3 ? c.ended : stage === 2 ? c.remind1 : c.remind3)
        .replace('{date}', dateText(u.paid_until, u.lang))
        .replace('{url}', proLink(u.lang));
      await tg(env, 'sendMessage', { chat_id: u.tg_id, text, disable_web_page_preview: true });
    }
  } catch { /* the next sweep tries again */ }
}
