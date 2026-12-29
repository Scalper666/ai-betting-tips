// Paid periods: invoices at the payment provider (Trybit), the access a paid
// invoice opens, and the bot's reminders. A file without an onRequest export
// is not a route. Ported from AIScalp (functions/_lib/billing.ts there),
// without the invitation rewards.
//
// An invoice is believed only when the provider's own API says it is paid.
// The notification the provider sends is a signal to go and ask, nothing more:
// a forged or replayed notification therefore opens nothing.
import { nowSec, tg } from './auth.js';
import { billCopy, proLink } from './billCopy.js';
import { priceCents } from '../../src/lib/plans.js';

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
 * Opens the period a paid invoice bought. The two writes are one transaction
 * and both look at the invoice's state, so an invoice counts once however
 * many times this runs.
 */
async function apply(env, pay, test = false) {
  const now = nowSec();
  const done = await env.DB.batch([
    // a period bought before the last one ran out is added to what is left
    env.DB.prepare(`UPDATE users SET paid_until = MAX(COALESCE(paid_until, 0), ?1) + ?2, trial = 0, reminded = 0
      WHERE tg_id = ?3 AND EXISTS (SELECT 1 FROM payments WHERE id = ?4 AND status != 'paid')`)
      .bind(now, pay.days * 86400, pay.tg_id, pay.id),
    env.DB.prepare("UPDATE payments SET status = 'paid', paid = ?1, test = ?3 WHERE id = ?2 AND status != 'paid'").bind(now, pay.id, test ? 1 : 0),
  ]);
  if (!done[1]?.meta?.changes) return;

  const buyer = await env.DB.prepare('SELECT lang, paid_until FROM users WHERE tg_id = ?').bind(pay.tg_id).first();
  if (buyer?.paid_until) {
    await tg(env, 'sendMessage', { chat_id: pay.tg_id, text: billCopy(buyer.lang).paid.replace('{date}', dateText(buyer.paid_until, buyer.lang)) });
  }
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
