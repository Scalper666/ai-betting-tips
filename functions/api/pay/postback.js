// POST /api/pay/postback: the payment provider's notification about an invoice.
//
// The provider signs it (a JWT in the `token` field, HS256 with the project's
// secret key); anything unsigned or signed with another key is refused. A
// signed notification is still only a reason to ask the provider's API about
// the invoice: access opens on that answer, never on the notification's words.
// The country gate lets this one path through, like the bot's.
import { configured, ensureSchema, json, payConfigured } from '../../_lib/auth.js';
import { bareInvoice, PAYMENT_COLUMNS, settle } from '../../_lib/billing.js';
import { readJwtHs256 } from '../../_lib/token.js';

export const onRequestPost = async ({ request, env }) => {
  if (!configured(env) || !payConfigured(env)) return json({ error: 'off' }, 503);

  // the provider sends JSON or a form, whichever the project is set to
  let body = {};
  try {
    const type = request.headers.get('content-type') ?? '';
    if (type.includes('json')) body = await request.json();
    else body = Object.fromEntries(new URLSearchParams(await request.text()));
  } catch {
    return json({ error: 'Invalid body' }, 400);
  }
  if (!body || typeof body !== 'object') return json({ error: 'Invalid body' }, 400);

  const claims = await readJwtHs256(body.token, env.TRYBIT_SECRET);
  if (!claims) return json({ error: 'Invalid token' }, 401);
  const invoice = bareInvoice(body.invoice_id);
  // the signature names the invoice it was made for
  if (!invoice || (claims.id != null && bareInvoice(String(claims.id)) !== invoice)) return json({ error: 'Invalid token' }, 401);

  try {
    await ensureSchema(env.DB);
    const pay = await env.DB.prepare(`SELECT ${PAYMENT_COLUMNS} FROM payments WHERE invoice = ?`).bind(invoice).first();
    // an invoice the site did not open (made by hand in the provider's account) is acknowledged and ignored
    if (pay) await settle(env, pay);
  } catch {
    // the provider may send the notification again; the buyer's page asks too
    return json({ error: 'server' }, 500);
  }
  return json({ message: 'Postback received' });
};
