// Edge middleware (Cloudflare Pages Functions): redirect table, geo-block, the
// www canonical and per-country removal of the crypto partner button, applied
// at the CDN before any page is served.
//
// The redirects live here rather than in _redirects because Cloudflare only
// honours roughly the first 100 entries of that file on our plan — we have 600+,
// and the ones past the cap silently did nothing for weeks (GSC kept failing its
// 404 validation while the file looked complete). A Map has no such limit.
// Regenerate redirects.json with scratchpad/mkredirects.py.
import REDIRECTS from './redirects.json';

// Edge geo-block. Countries where promoting
// offshore betting is actively prosecuted get HTTP 451 instead of the site.
// Runs at the CDN before any page is served; Googlebot (US) is unaffected.
// Edit BLOCKED to adjust policy.
const BLOCKED = new Set([
  'TR', // Turkey — state monopoly, promotion prosecuted
  'TH', // Thailand — gambling illegal
  'VN', // Vietnam — gambling illegal
  'ID', // Indonesia — gambling illegal
  'PK', // Pakistan — gambling illegal
  'BD', // Bangladesh — gambling illegal
  'KZ', // Kazakhstan — licensed-local-only market, offshore promotion banned
  'AE', // UAE — gambling promotion criminalised; sports betting unlicensed
  'SG', // Singapore — Remote Gambling Act criminalises offshore betting and its promotion
  'KH', // Cambodia — online betting banned by 2019 decree
  'NP', // Nepal — betting prohibited for citizens, promoters prosecuted
]);

// Countries where the BingX partner button (src/components/PromoCta.astro) is
// stripped from the HTML before it leaves the edge. The page itself is served
// as usual; only the crypto-exchange offer is withheld.
const NO_CRYPTO_AD = new Set([
  'GB', // UK - crypto promotions to consumers need FCA approval
  'US', // USA - BingX does not serve US customers (Googlebot also crawls from here)
  // British Crown Dependencies - own country codes, same caution as the UK
  'JE', 'GG', 'IM', // Jersey, Guernsey, Isle of Man
  // US territories - own country codes, same exclusion as the US
  'PR', 'GU', 'VI', 'AS', 'MP', // Puerto Rico, Guam, US Virgin Islands, American Samoa, Northern Marianas
  'KZ', // Kazakhstan - only licensed local exchanges may be promoted (also in BLOCKED)
]);

export async function onRequest(context) {
  // canonical host: www serves the same Pages project — fold it into the apex
  // with a 301 so Google stops crawling a full duplicate mirror
  const url = new URL(context.request.url);
  if (url.hostname === 'www.ai-betting-tips.com') {
    url.hostname = 'ai-betting-tips.com';
    return Response.redirect(url.toString(), 301);
  }
  // exact-match redirect table (slug migrations, retired family parents)
  const path = url.pathname.replace(/\/+$/, '') || '/';
  // Pages serves directory pages at /x/ and 308s /x -> /x/; a redirect to the
  // slash-less form therefore costs Googlebot TWO hops. Land on /x/ directly.
  const slashed = (p) => (p.endsWith('/') || /\.[a-z0-9]+$/i.test(p) || p.startsWith('/api/') ? p : p + '/');
  const target = REDIRECTS[path];
  if (target) {
    const dest = new URL(slashed(target), url.origin);
    dest.search = url.search;
    return Response.redirect(dest.toString(), 301);
  }

  // Retired families, folded into EN with a 301 (one hop, slash form):
  //  - per-match pages in every non-EN edition (compact editions on
  //    2026-09-02, es/pt/de/fr on 2026-09-19 — see MATCH_LANGS in src/i18n).
  //    Hub pages (/xx/predictions, today, tomorrow, weekend, daily) still exist.
  //  - every localized h2h page (hub, league hubs, pairs) — 2026-09-19.
  const LANGS = 'es|pt|de|fr|am|yo|ig|ha|sw';
  const retired = path.match(new RegExp(`^/(${LANGS})/predictions/(?!daily(/|$)|today$|tomorrow$|weekend$)([^/]+)$`))
    || path.match(new RegExp(`^/(${LANGS})/h2h(/.*)?$`));
  if (retired) {
    const rest = retired[0].startsWith(`/${retired[1]}/h2h`) ? `/h2h${retired[2] ?? ''}` : `/predictions/${retired[3]}`;
    const dest = new URL(slashed(rest), url.origin);
    dest.search = url.search;
    return Response.redirect(dest.toString(), 301);
  }

  const country = context.request.cf?.country;
  // The login bot's webhook and the payment provider's notification are
  // called by their own servers, which may sit in countries on the list
  // (Telegram's are in Singapore). Each endpoint checks the caller itself
  // (a secret header, a signed token), so both are safe to let through.
  if (country && BLOCKED.has(country) && path !== '/api/tg/webhook' && path !== '/api/pay/postback') {
    return new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not available</title>
<meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{background:#0f1720;color:#9cadbe;font:15px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px}b{color:#fff}</style>
</head><body><div><b>451 — Unavailable for legal reasons</b><br>
This service is not available in your country due to local regulations on betting-related content.</div></body></html>`,
      { status: 451, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }
    );
  }
  const res = await context.next();
  // 304s and non-HTML assets have nothing to rewrite
  if (!res.body || !(res.headers.get('content-type') || '').includes('text/html')) return res;
  const noAd = Boolean(country && NO_CRYPTO_AD.has(country));
  const paid = paidPlanOn(context.env);
  if (!noAd && !paid) return res;

  const rw = new HTMLRewriter();
  if (noAd) {
    // every BingX copy (header, row under it, bottom dock, burger menu). The
    // row and the dock stay: both also carry the AIScalp button, which is
    // shown everywhere.
    rw.on('a.bx-bingx', { element(el) { el.remove(); } });
  }
  if (paid) {
    // Search engines are told the truth about a page under the lock: its
    // content is paid, and which element holds it (Google's paywalled-content
    // markup). Without it a page whose text is in the HTML but covered for
    // visitors can be read as cloaking. The legal pages carry data-free on
    // <html> (src/layouts/Base.astro), are open to everyone and get nothing.
    let open = false;
    rw.on('html', { element(el) { open = el.hasAttribute('data-free'); } });
    rw.on('head', {
      element(el) {
        if (open) return;
        el.append(`<script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          url: url.origin + url.pathname,
          isAccessibleForFree: false,
          hasPart: { '@type': 'WebPageElement', isAccessibleForFree: false, cssSelector: '.paywall' },
        })}</script>`, { html: true });
      },
    });
  }
  return rw.transform(res);
}

/** The same switch /api/auth/me answers with as `pro`: login, payments and AUTH_PRO all in place. */
function paidPlanOn(env) {
  return Boolean(env && env.AUTH_PRO === 'on'
    && env.DB && env.TG_BOT_TOKEN && env.TG_BOT_USERNAME && env.TG_WEBHOOK_SECRET && env.SESSION_SECRET
    && env.TRYBIT_API_KEY && env.TRYBIT_SECRET && env.TRYBIT_SHOP_ID);
}
