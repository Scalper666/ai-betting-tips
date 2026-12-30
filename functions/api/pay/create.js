// POST /api/pay/create {plan}: opens an invoice for a paid period and answers
// with the address of the provider's payment page. Only for a logged-in
// account: the period is added to the account that asked.
import { configured, currentUser, isAdmin, json, nowSec, payConfigured } from '../../_lib/auth.js';
import { createInvoice, INVOICE_HOURS } from '../../_lib/billing.js';
import { addStep, originTag } from '../../_lib/steps.js';
import { planById, priceCents } from '../../../src/lib/plans.js';
import { randomId } from '../../_lib/token.js';

export const onRequestPost = async ({ request, env }) => {
  if (!configured(env) || !payConfigured(env)) return json({ error: 'off' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad' }, 400); }
  const plan = planById(body?.plan);
  if (!plan) return json({ error: 'plan' }, 400);

  try {
    const user = await currentUser(request, env);
    if (!user) return json({ error: 'login' }, 401);
    // before the paid plan is switched on only the owner can buy: that is the test purchase
    if (env.AUTH_PRO !== 'on' && !isAdmin(env, user)) return json({ error: 'off' }, 503);
    const now = nowSec();
    const amount = priceCents(plan);

    // a second press within the invoice's life reopens the same invoice
    const open = await env.DB.prepare(`SELECT id, link FROM payments
      WHERE tg_id = ? AND plan = ? AND amount_c = ? AND status = 'pending' AND link IS NOT NULL AND created > ?
      ORDER BY created DESC LIMIT 1`).bind(user.tg_id, plan.id, amount, now - (INVOICE_HOURS * 3600 - 600)).first();
    if (open) return json({ url: open.link, order: open.id });

    const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM payments WHERE tg_id = ? AND created > ?').bind(user.tg_id, now - 3600).first();
    if ((recent?.n ?? 0) >= 6) return json({ error: 'busy' }, 429);

    // the order number travels to the provider and back in an address: letters and digits only
    const order = `A${randomId(10).replace(/[^A-Za-z0-9]/g, '')}`;
    const made = await createInvoice(env, order, plan);
    if (!made) return json({ error: 'provider' }, 502);
    const before = await env.DB.prepare('SELECT 1 AS x FROM payments WHERE tg_id = ? LIMIT 1').bind(user.tg_id).first();
    const tag = originTag(request, body.from);
    await env.DB.prepare('INSERT INTO payments (id, tg_id, plan, days, amount_c, created, invoice, link, tag) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(order, user.tg_id, plan.id, plan.days, amount, now, made.invoice, made.link, tag).run();
    // the owner's figures: people, not invoices; the owner and the test mode are left out
    if (!before && !isAdmin(env, user) && env.TRYBIT_TEST !== 'on') await addStep(env, 'invoice', tag);
    return json({ url: made.link, order });
  } catch {
    return json({ error: 'server' }, 500);
  }
};
