// GET /api/pay/status?order=ID: what became of the account's own invoice, or
// of its latest one when no number is given. While the invoice is open the
// provider is asked again, so a lost notification never loses a payment.
import { configured, currentUser, json, payConfigured, publicUser, USER_COLUMNS } from '../../_lib/auth.js';
import { PAYMENT_COLUMNS, settle } from '../../_lib/billing.js';

const ORDER_RE = /^A[A-Za-z0-9]{6,24}$/;

export const onRequestGet = async ({ request, env }) => {
  if (!configured(env) || !payConfigured(env)) return json({ status: 'none' });
  try {
    const user = await currentUser(request, env);
    if (!user) return json({ error: 'login' }, 401);
    const order = new URL(request.url).searchParams.get('order') ?? '';
    const pay = ORDER_RE.test(order)
      ? await env.DB.prepare(`SELECT ${PAYMENT_COLUMNS} FROM payments WHERE id = ? AND tg_id = ?`).bind(order, user.tg_id).first()
      : await env.DB.prepare(`SELECT ${PAYMENT_COLUMNS} FROM payments WHERE tg_id = ? ORDER BY created DESC LIMIT 1`).bind(user.tg_id).first();
    if (!pay) return json({ status: 'none' });
    const status = await settle(env, pay);
    const fresh = status === 'paid'
      ? await env.DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE tg_id = ?`).bind(user.tg_id).first()
      : null;
    return json({
      status,
      order: pay.id,
      // an open invoice can be reopened from the account
      url: status === 'pending' ? pay.link : undefined,
      user: fresh ? publicUser(fresh) : undefined,
    });
  } catch {
    return json({ error: 'server' }, 500);
  }
};
