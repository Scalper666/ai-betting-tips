// POST /api/step {step, from}: one more browser reached a step on the way to a
// payment, or pressed a partner button. Only the day's figures grow: no
// address, cookie or account is read or kept. The answer is always empty.
import { configured, ensureSchema } from '../_lib/auth.js';
import { addStep, originTag } from '../_lib/steps.js';
import { FROM_BROWSER } from '../../src/lib/steps.js';

const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|python|curl|wget/i;

// A browser has eight steps to report in its whole life. An address that sends
// far more is not counted for a while. Kept in this isolate's memory only.
const LIMIT = 40;
const WINDOW = 600000;
let seen = new Map();
let since = 0;
function tooMany(ip) {
  const now = Date.now();
  if (now - since > WINDOW || seen.size > 5000) { seen = new Map(); since = now; }
  const n = (seen.get(ip) ?? 0) + 1;
  seen.set(ip, n);
  return n > LIMIT;
}

export const onRequestPost = async ({ request, env }) => {
  const done = new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  if (!configured(env)) return done;
  // a browser says where a request comes from; other sites' pages are not counted
  if (request.headers.get('origin') !== new URL(request.url).origin) return done;
  if (BOT.test(request.headers.get('user-agent') ?? 'bot')) return done;
  if (tooMany(request.headers.get('cf-connecting-ip') ?? '')) return done;
  try {
    const body = await request.json();
    if (!FROM_BROWSER.includes(body?.step)) return done;
    await ensureSchema(env.DB);
    await addStep(env, body.step, originTag(request, body.from));
  } catch { /* a lost count is not worth an error */ }
  return done;
};
