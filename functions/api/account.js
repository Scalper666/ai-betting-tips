// GET /api/account: what the account's windows show beyond the name: an
// invoice still open and the invitation reward (link, numbers, a payout
// request that waits). Ported from AIScalp (functions/api/account.ts there).
import { adminId, configured, currentUser, json, nowSec, payConfigured, refMinPayout, refPercent } from '../_lib/auth.js';
import { INVOICE_HOURS, refSummary } from '../_lib/billing.js';

export const onRequestGet = async ({ request, env }) => {
  if (!configured(env)) return json({ error: 'off' }, 503);
  try {
    const user = await currentUser(request, env);
    if (!user) return json({ error: 'login' }, 401);
    const open = await env.DB.prepare(`SELECT id, plan, link FROM payments
      WHERE tg_id = ? AND status = 'pending' AND link IS NOT NULL AND created > ? ORDER BY created DESC LIMIT 1`)
      .bind(user.tg_id, nowSec() - INVOICE_HOURS * 3600).first();
    const asked = await env.DB.prepare("SELECT amount_c, network FROM payouts WHERE tg_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1")
      .bind(user.tg_id).first();
    const sum = await refSummary(env, user.tg_id);
    return json({
      pay: payConfigured(env) && env.AUTH_PRO === 'on',
      open: open ? { order: open.id, plan: open.plan, url: open.link } : null,
      ref: {
        code: user.ref,
        percent: refPercent(env),
        ...sum,
        min: refMinPayout(env),
        // without an owner to tell, a request would wait unseen
        payouts: adminId(env) !== null,
        request: asked ? { amount: asked.amount_c, network: asked.network } : null,
      },
    });
  } catch {
    return json({ error: 'server' }, 500);
  }
};
