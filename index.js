import { call, addr, API, KEY_URL, MemecoinApiError } from './lib/client.js';
import { usd, pct, num, short, ago, yes, table } from './lib/format.js';
export { API, KEY_URL, MemecoinApiError };
export const USAGE = 'Usage: pumpfun-new-tokens [--limit 20] [--watch] [--json] [--interval] [--min-dev-buy] [--min-mcap <usd>]';

/** The newest pump.fun launches, newest first. */
export const newTokens = ({ limit = 20, ...o } = {}) => call('/v1/memecoin/launches', { ...o, query: { limit } });

export const view = (d) => table(d.launches || [], [
  ['TICKER', (t) => t.symbol], ['NAME', (t) => (t.name || '').slice(0, 24)], ['MCAP', (t) => usd(t.market_cap_usd)],
  ['CURVE', (t) => t.progress_pct == null ? '-' : t.progress_pct + '%'], ['DEV BUY', (t) => t.creator_bought_sol == null ? '-' : num(t.creator_bought_sol) + ' SOL'],
  ['AGE', (t) => ago(t.created_at)], ['MINT', (t) => t.mint],
]);

export async function run(args) {
  let limit;
  if (args.limit === undefined) { limit = 20; }
  else { limit = Number(args.limit); if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('Invalid --limit: expected an integer between 1 and 50\n' + USAGE); }
  let interval;
  if (args.interval === undefined) { interval = 5; }
  else { interval = Number(args.interval); if (!Number.isFinite(interval) || !Number.isInteger(interval) || interval < 1) throw new Error('Invalid interval'); }
  let minDevBuy;
  if (args['min-dev-buy'] === undefined) { minDevBuy = 0; }
  else { minDevBuy = Number(args['min-dev-buy']); if (!Number.isFinite(minDevBuy) || minDevBuy < 0) throw new Error('Invalid --min-dev-buy'); }
  let minMcap;
  if (args['min-mcap'] === undefined) { minMcap = 0; }
  else { minMcap = args['min-mcap'] === true ? NaN : Number(args['min-mcap']); if (!Number.isFinite(minMcap) || minMcap < 0) throw new Error('Invalid --min-mcap'); }

  const atLeast = (value, min) => min === 0 || (value != null && value >= min);
  const filterData = (data) => ({ ...data, launches: (data.launches || []).filter((t) => atLeast(t.creator_bought_sol, minDevBuy) && atLeast(t.market_cap_usd, minMcap)) });

  if (!args.watch) {
    const data = await newTokens({ limit });
    const filtered = filterData(data);
    return { data: filtered, text: view(filtered) };
  }

  const seen = new Set();
  let failures = 0;
  for (;;) {
    try {
      const d = await newTokens({ limit: 50 });
      const copy = filterData(d);
      const fresh = copy.launches.filter((t) => !seen.has(t.mint)).reverse();
      for (const t of fresh) { if (args.json) console.log(JSON.stringify(t)); else if (seen.size) console.log([new Date().toLocaleTimeString(), t.symbol, usd(t.market_cap_usd), t.mint].join('  ')); seen.add(t.mint); }
      if (args.once) return { data: copy, text: '' };
    } catch (e) {
      failures += 1;
      if (args.once && failures > 1) throw e;
      console.error('watch poll failed, retrying:', e.message);
      if (args.once) continue;
    }
    await new Promise((r) => setTimeout(r, interval * 1000));
  }
}
