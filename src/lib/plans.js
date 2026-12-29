// The paid periods. One list for the server, which issues the invoice, and
// for the pages, which show the price: the two cannot disagree. Money is
// counted in USDT cents, as whole numbers. Same scheme as AIScalp
// (owner's decision, 29 Dec 2026): 22 a month, 3 months -10%, a year -22%.

export const PLANS = [
  { id: 'm1', months: 1, days: 30, full: 2200, off: 0 },
  { id: 'm3', months: 3, days: 90, full: 6600, off: 10 },
  { id: 'y1', months: 12, days: 365, full: 26400, off: 22 },
];

export function planById(id) {
  return PLANS.find((p) => p.id === id) ?? null;
}

/** What the period costs, USDT cents. */
export function priceCents(plan) {
  return Math.round(plan.full * (100 - plan.off) / 100);
}

/** Cents as a sum: 2200 is "22", 5940 is "59.4", 20592 is "205.92". */
export function usdt(cents) {
  const v = Math.round(cents) / 100;
  return v.toFixed(2).replace(/\.?0+$/, '');
}

/** The inviter's share of every payment, percent, and the smallest sum that can be asked out, USDT cents. */
export const REF_PERCENT = 20;
export const REF_MIN_PAYOUT_C = 1000;

/** The inviter's share of a payment, USDT cents, rounded down to a cent. */
export function refShare(cents, percent) {
  if (!(cents > 0) || !(percent > 0)) return 0;
  return Math.floor(cents * Math.min(percent, 100) / 100);
}

/** The networks a reward can be paid out in. */
export const PAYOUT_NETWORKS = ['TRC20', 'BEP20', 'TON', 'ERC20', 'Arbitrum'];

/** A wallet address is checked only for shape: it is the owner who pays it out, by hand. */
export function walletLooksRight(wallet) {
  return typeof wallet === 'string' && /^[A-Za-z0-9_-]{24,100}$/.test(wallet);
}
