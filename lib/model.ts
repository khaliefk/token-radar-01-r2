// The token radar's model (radar-3): one snapshot of the protocol universe in, one ranked board out,
// with every protocol in the snapshot accounted for.
//
// Classification comes first. A protocol records a token when DefiLlama carries a market cap, a
// CoinGecko id or a symbol for it; those 416 protocols are the live set, shown at the market's own
// values and never ranked. Of the 342 that record no token, the house watchlist rule's visible
// heuristics separate the launch candidates from the products of tokens that already trade: a
// wrapped, staked or bridged product, a versioned pool and an exchange's own product are set aside
// with the reason stated, and the rest are ranked. The ranked rows carry a tier: watchlist (the
// house list, the floor), early (below the $50M floor, the radar's finds) and adjacent (at or above
// the floor, passing every visible heuristic, left off the house list by the parent-protocol record
// the snapshot does not carry; ranked, and flagged as adjacent wherever they appear).
//
// Implied value follows only from the snapshot's own figures:
//
//   multiple   = clamp(exp((n * ln(catGeo) + K * ln(globalGeo)) / (n + K)), 0.05, 1.5)
//   band       = the same log-shrinkage applied to the category's p10 and p90 ratios
//   growthMult = 1 + clamp(change_7d, -60, 120) / 100 * 0.5
//   maturity   = 0.6 + min(age_days, 1095) / 1095 * 0.4   (age unknown: 365 days, flagged)
//   implied    = round(tvl_usd * multiple * growthMult * maturity), band likewise
//
// catGeo is the geometric mean of mcap_usd / tvl_usd over the category's live protocols that carry
// a market cap, globalGeo the same over all of them, and K = 5 pseudo-observations of shrinkage.
// Ratios span orders of magnitude, so the geometric mean prices a category by its typical protocol
// rather than its loudest one, and the shrinkage keeps a category with a single live protocol from
// setting a multiple on its own. A category with no priced live protocol, and a null category, use
// the global geometric mean itself: the fallback comes from the snapshot, not from a constant.
//
// validateModel backtests the formula leave-one-out on the live protocols that carry a market cap
// and a category (128 of them): predict each one's market cap from the others, and report the rank
// correlation, the median error, the mean log error and how often the band held the true value. It
// runs the previous model (radar-2: category median, clamped, flat 0.25 fallback) through the same
// backtest, so the dashboard can show the two side by side. No protocol name is ever special-cased:
// the same functions classify, score and plan every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  shrink_k: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  shrink_k: 5,
  multiple_floor: 0.05,
  multiple_cap: 1.5,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-3';

/** Which set a protocol lands in. Ranked tiers first, then the two unranked sets. */
export type Tier = 'watchlist' | 'early' | 'adjacent' | 'live' | 'set-aside';

/** One category's priced live record and the multiples the model derives from it. */
export interface CategoryStats {
  n: number;
  geomean: number;
  median: number;
  p10: number;
  p90: number;
  multiple: number;
  low_multiple: number;
  high_multiple: number;
}

/** The priced live record over every category: the shrinkage target and the fallback. */
export interface GlobalStats {
  n: number;
  geomean: number;
  median: number;
  p10: number;
  p90: number;
  fallback_multiple: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A farm plan's money and time, summed from its steps' own figures. */
export interface FarmMeta {
  capital_usd: number;
  gas_setup_usd: number;
  gas_weekly_usd: number;
  hold_days: number;
  weeks: number;
  est_gas_usd: number;
  est_outlay_usd: number;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  tier: 'watchlist' | 'early' | 'adjacent';
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  model: {
    category_multiple: number;
    category_geomean: number | null;
    category_n: number;
    low_multiple: number;
    high_multiple: number;
    base_value_usd: number;
    growth_pct: number;
    growth_reported: boolean;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
    age_known: boolean;
  };
  peers: {
    category_ranked: number;
    tvl_percentile: number;
    growth_percentile: number | null;
  };
  farm_steps: string[];
  farm_meta: FarmMeta;
}

/** The dashboard's compact view of one ranked row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  tier: 'watchlist' | 'early' | 'adjacent';
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  category_multiple: number;
  low_multiple: number;
  high_multiple: number;
  category_n: number;
  base_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  growth_reported: boolean;
  age_known: boolean;
  category_ranked: number;
  tvl_percentile: number;
  growth_percentile: number | null;
  farm_steps: string[];
  farm_meta: FarmMeta;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
  age_days: number | null;
  mcap_tvl_ratio: number | null;
}

/** A protocol that records no token and is set aside, with the watchlist rule's reason. */
export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  reason: string;
}

/** One model's leave-one-out backtest over the priced live protocols. */
export interface ValidationResult {
  n: number;
  spearman: number;
  median_ape: number;
  mean_log_error: number;
  band_coverage: number | null;
  band_median_width: number | null;
}

/** The accounting every screen repeats: each protocol in exactly one set. */
export interface Counts {
  protocols: number;
  watchlist: number;
  ranked: number;
  early: number;
  adjacent: number;
  live: number;
  live_priced: number;
  set_aside: number;
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  category_stats: Record<string, CategoryStats>;
  global_stats: GlobalStats;
  validation: { radar3: ValidationResult; radar2: ValidationResult };
  counts: Counts;
  rows: RadarRow[];
  live: LiveRow[];
  set_aside: SetAsideRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
}

/** The geometric mean of positive numbers: the typical ratio when ratios span orders of magnitude. */
function geomean(values: number[]): number {
  return Math.exp(values.reduce((sum, v) => sum + Math.log(v), 0) / values.length);
}

/** The q-th percentile (0..1) of a non-empty list, linearly interpolated. */
function percentile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  const at = (s.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.min(lo + 1, s.length - 1);
  return s[lo]! + (s[hi]! - s[lo]!) * (at - lo);
}

/** Log-space shrinkage: n observations at `own` pulled toward `target` with K pseudo-observations. */
function shrinkLog(own: number, n: number, target: number, k: number): number {
  return Math.exp((n * Math.log(own) + k * Math.log(target)) / (n + k));
}

/** Whether a protocol records no token at all: no market cap, no CoinGecko id, no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a live protocol can price its category: a positive market cap, a TVL and a category. */
function isPriced(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== null;
}

/** The priced live ratios by category, and the global record they shrink toward. */
export function ratioStats(snapshot: Snapshot, model: ModelConstants = MODEL): { categories: Record<string, CategoryStats>; global: GlobalStats } {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (!isPriced(p)) continue;
    const ratio = p.mcap_usd! / p.tvl_usd;
    all.push(ratio);
    const ratios = byCategory.get(p.category!) ?? [];
    ratios.push(ratio);
    byCategory.set(p.category!, ratios);
  }
  const global: GlobalStats = {
    n: all.length,
    geomean: round4(geomean(all)),
    median: round4(median(all)),
    p10: round4(percentile(all, 0.1)),
    p90: round4(percentile(all, 0.9)),
    fallback_multiple: round4(clamp(geomean(all), model.multiple_floor, model.multiple_cap)),
  };
  const categories: Record<string, CategoryStats> = {};
  for (const [category, ratios] of [...byCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const n = ratios.length;
    const geo = geomean(ratios);
    const multiple = clamp(shrinkLog(geo, n, global.geomean, model.shrink_k), model.multiple_floor, model.multiple_cap);
    const low = clamp(shrinkLog(percentile(ratios, 0.1), n, global.p10, model.shrink_k), 0.01, model.multiple_cap);
    const high = clamp(shrinkLog(percentile(ratios, 0.9), n, global.p90, model.shrink_k), low, 3);
    categories[category] = {
      n,
      geomean: round4(geo),
      median: round4(median(ratios)),
      p10: round4(percentile(ratios, 0.1)),
      p90: round4(percentile(ratios, 0.9)),
      multiple: round4(multiple),
      low_multiple: round4(low),
      high_multiple: round4(high),
    };
  }
  return { categories, global };
}

/** The multiples one category gets under `model`: its shrunk record, or the global fallback band. */
export function multiplesFor(
  category: string | null,
  categories: Record<string, CategoryStats>,
  global: GlobalStats,
  model: ModelConstants = MODEL,
): { multiple: number; low: number; high: number; n: number; geomean: number | null } {
  const stats = category === null ? undefined : categories[category];
  if (stats === undefined) {
    return { multiple: global.fallback_multiple, low: clamp(global.p10, 0.01, model.multiple_cap), high: clamp(global.p90, clamp(global.p10, 0.01, model.multiple_cap), 3), n: 0, geomean: null };
  }
  return { multiple: stats.multiple, low: stats.low_multiple, high: stats.high_multiple, n: stats.n, geomean: stats.geomean };
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The multipliers, the point value and the band one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  categories: Record<string, CategoryStats>,
  global: GlobalStats,
  model: ModelConstants = MODEL,
): { implied: number; low: number; high: number; growthPct: number; growthReported: boolean; growthMult: number; maturityMult: number; age: number | null; ageKnown: boolean; multiple: number; lowMultiple: number; highMultiple: number; categoryN: number; categoryGeomean: number | null; baseValue: number } {
  const age = ageDays(asOf, protocol.listed_at);
  const growthReported = protocol.change_7d !== null && Number.isFinite(protocol.change_7d);
  const growthPct = clamp(finite(protocol.change_7d, 0), model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;
  const m = multiplesFor(protocol.category, categories, global, model);
  const baseValue = Math.round(protocol.tvl_usd * m.multiple);
  const implied = Math.max(1, Math.round(protocol.tvl_usd * m.multiple * growthMult * maturityMult));
  const low = Math.min(implied, Math.max(1, Math.round(protocol.tvl_usd * m.low * growthMult * maturityMult)));
  const high = Math.max(implied, Math.round(protocol.tvl_usd * m.high * growthMult * maturityMult));
  return {
    implied, low, high, growthPct, growthReported, growthMult, maturityMult,
    age, ageKnown: age !== null, multiple: m.multiple, lowMultiple: m.low, highMultiple: m.high,
    categoryN: m.n, categoryGeomean: m.geomean, baseValue,
  };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the watchlist rule names as products of a token that already trades. */
const SET_ASIDE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A name carrying one of these whole words is a wrapped or staked product. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Exchange names a protocol name must not begin with under the watchlist rule. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * Why the watchlist rule sets a pre-token protocol aside, or null when it passes every visible
 * heuristic. The house rule also reads DefiLlama's parent-protocol record, which the snapshot does
 * not carry; a protocol at or above the floor that passes here and is still off the house list is
 * the adjacent tier, and the board says so rather than guessing at the parent.
 */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) {
    return p.category === 'CEX'
      ? 'CEX category: an exchange, not a launch candidate'
      : `${p.category} category: a bridged, staked or restaked product of a token that already trades`;
  }
  if (VERSIONED.test(p.name)) return 'versioned name: a pool of another protocol, not a launch of its own';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked product in its name: the underlying token already trades';
  const exchange = EXCHANGE_PREFIXES.find((e) => p.name.startsWith(e));
  if (exchange !== undefined) return `begins with ${exchange}: an exchange product, not an independent launch`;
  return null;
}

/** Whether a protocol is a launch candidate: records no token and passes every visible heuristic. */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  return isPreToken(p) && setAsideReason(p) === null;
}

/** The set one protocol lands in, from the snapshot's own watchlist and floor. */
export function tierOf(p: SnapshotProtocol, snapshot: Snapshot): Tier {
  if (!isPreToken(p)) return 'live';
  if (!isLaunchCandidate(p)) return 'set-aside';
  if (snapshot.watchlist.includes(p.slug)) return 'watchlist';
  return p.tvl_usd >= snapshot.floor_usd ? 'adjacent' : 'early';
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** Whole dollars with thousands separators, formatted by hand so every run writes the same bytes. */
function dollars(n: number): string {
  const s = String(Math.round(Math.abs(n)));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ',';
    out += s[i];
  }
  return `$${out}`;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/**
 * What a transaction costs to send, by the chain's own name: Ethereum mainnet and Bitcoin settle
 * dearest, the named L2s and Solana-class chains cheapest, everything else in between. The farm
 * plan budgets gas from this tier instead of one flat figure for every chain.
 */
export function gasTier(chain: string): { setup: number; weekly: number; label: string } {
  const c = chain.toLowerCase();
  if (c === 'ethereum' || c === 'bitcoin') return { setup: 12, weekly: 6, label: 'mainnet gas' };
  if (['base', 'arbitrum', 'optimism', 'polygon', 'solana', 'sui', 'avalanche', 'bsc', 'binance', 'mantle', 'ink', 'monad', 'unichain', 'katana', 'arc', 'corn', 'robinhood chain'].includes(c)) {
    return { setup: 2, weekly: 1, label: 'low-cost chain gas' };
  }
  return { setup: 5, weekly: 3, label: 'mid-cost chain gas' };
}

/**
 * How much capital one farm position needs, from the protocol's own TVL and its seven-day move:
 * the tier sets the size, and a protocol whose TVL fell more than 15% in the week gets half now
 * and half only if the fall stops, so the plan stages into weakness instead of chasing it.
 */
function capitalFor(p: SnapshotProtocol): { capital: number; staged: boolean } {
  let capital = 50;
  if (p.tvl_usd >= 5_000_000_000) capital = 250;
  else if (p.tvl_usd >= 1_000_000_000) capital = 150;
  else if (p.tvl_usd >= 100_000_000) capital = 100;
  const staged = p.change_7d !== null && p.change_7d < -15;
  return { capital: staged ? Math.round(capital / 2) : capital, staged };
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** One farm family: the main action and the weekly action, each in the words a farmer can follow. */
interface FarmFamily {
  main: (p: SnapshotProtocol, capital: number, chain: string) => string;
  weekly: (p: SnapshotProtocol, capital: number) => string;
}

const FAMILIES: Record<string, FarmFamily> = {
  lending: {
    main: (p, capital, chain) => `Supply ${dollars(capital)} of USDC to ${p.name} on ${chain} as a lender and keep the deposit open.`,
    weekly: () => `Add $10 to the deposit, borrow $10 against it, or repay $10 of the loan once a week.`,
  },
  dex: {
    main: (p, capital, chain) => `Provide ${dollars(capital)} of liquidity to ${p.name}'s main pool on ${chain} and keep the position open.`,
    weekly: () => `Swap $10 through the pool once a week and keep the receipts.`,
  },
  yield: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} of USDC into ${p.name}'s largest vault on ${chain} and hold the receipt tokens.`,
    weekly: () => `Claim the vault's yield once a week and restake it.`,
  },
  leveraged: {
    main: (p, capital, chain) => `Open a leveraged position of ${dollars(capital)} at 2x on ${p.name} on ${chain} and keep the health factor above the app's warning line.`,
    weekly: () => `Add or remove $10 of collateral once a week to keep the leverage near 2x.`,
  },
  bridge: {
    main: (p, capital, chain) => `Bridge ${dollars(capital)} of USDC to ${chain} through ${p.name} and use the bridged funds in the destination app.`,
    weekly: () => `Bridge $10 back or onward once a week and keep each receipt.`,
  },
  staking: {
    main: (p, capital, chain) => `Stake ${dollars(capital)} of the chain's staking asset through ${p.name} on ${chain} and keep the receipt token.`,
    weekly: () => `Restake the staking rewards once a week.`,
  },
  stakingpool: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} into the ${p.name} staking pool on ${chain} and hold the pool token.`,
    weekly: () => `Claim the pool rewards once a week and restake them.`,
  },
  perps: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} of USDC as margin on ${p.name} on ${chain} and open one small position of $20 notional.`,
    weekly: (p, capital) => `Close and reopen one $20 position each week, keeping the margin above ${dollars(capital)}.`,
  },
  prediction: {
    main: (p, capital, chain) => `Fund ${dollars(capital)} and place a $20 position on one market on ${p.name} on ${chain}.`,
    weekly: () => `Place one $10 position a week on a new market.`,
  },
  curator: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} into a ${p.name} vault on ${chain} and keep the vault shares.`,
    weekly: () => `Move $10 between the vault's strategies once a week, or add $10 to the deposit.`,
  },
  riskcurator: {
    main: (p, capital, chain) => `Allocate ${dollars(capital)} to a ${p.name} curated vault on ${chain} and keep the shares.`,
    weekly: () => `Read the vault's curator report once a week and shift $10 to the best-performing allocation.`,
  },
  stablecoin: {
    main: (p, capital, chain) => `Mint or deposit ${dollars(capital)} of the stable asset through ${p.name} on ${chain} and hold it in the wallet.`,
    weekly: () => `Mint $10 more of the stable asset, or swap $10 through it, once a week.`,
  },
  rwa: {
    main: (p, capital, chain) => `Mint ${dollars(capital)} of the protocol's yield-bearing asset on ${chain} and hold it in the wallet.`,
    weekly: () => `Add $10 to the position once a week and claim the yield it pays.`,
  },
  insurance: {
    main: (p, capital, chain) => `Buy ${dollars(capital)} of cover from ${p.name} on ${chain} and keep the policy active.`,
    weekly: () => `Check the cover once a week and extend it by $10 before it lapses.`,
  },
  payments: {
    main: (p, capital, chain) => `Send ${dollars(capital)} through ${p.name} on ${chain} to a second wallet you control and keep the receipt.`,
    weekly: () => `Send $10 through the rail once a week.`,
  },
  indexes: {
    main: (p, capital, chain) => `Buy ${dollars(capital)} of the ${p.name} index token on ${chain} and hold it.`,
    weekly: () => `Add $10 to the index position once a week.`,
  },
  launchpad: {
    main: (p, capital, chain) => `Commit ${dollars(capital)} to the next sale on ${p.name} on ${chain} and hold the allocation.`,
    weekly: () => `Stake $10 in the launchpad pool once a week to keep the tier.`,
  },
  governance: {
    main: (p, capital, chain) => `Lock ${dollars(capital)} through ${p.name} on ${chain} and vote on the next proposal.`,
    weekly: () => `Vote on one proposal a week with the locked position.`,
  },
  privacy: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} through ${p.name}'s shielded pool on ${chain} and keep the note safe.`,
    weekly: () => `Make one $10 shielded transfer a week.`,
  },
  ai: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} into the ${p.name} agent vault on ${chain} and let the agent run.`,
    weekly: () => `Check the agent's trades once a week and top up $10 while it is active.`,
  },
  chain: {
    main: (p, capital, chain) => `Bridge ${dollars(capital)} to the chain through ${p.name}, then stake it or deploy one contract.`,
    weekly: () => `Stake or delegate $10 once a week.`,
  },
  nft: {
    main: (p, capital, chain) => `Buy or list one NFT worth about ${dollars(capital)} on ${p.name} on ${chain} and keep the receipt.`,
    weekly: () => `Place one $10 bid or listing a week.`,
  },
  options: {
    main: (p, capital, chain) => `Buy a ${dollars(capital)} option on ${p.name} on ${chain} with at least 14 days to expiry.`,
    weekly: () => `Roll one option a week, closing the nearest expiry and opening the next.`,
  },
  farm: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} into ${p.name}'s farm on ${chain} and stake the LP tokens.`,
    weekly: () => `Harvest the farm rewards once a week and restake them.`,
  },
  liqmanager: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} into a managed ${p.name} range on ${chain} and keep the position in range.`,
    weekly: () => `Rebalance the range once a week if the price moved out of it.`,
  },
  locker: {
    main: (p, capital, chain) => `Lock ${dollars(capital)} of tokens through ${p.name} on ${chain} and keep the lock receipt.`,
    weekly: () => `Extend one lock by 7 days each week.`,
  },
  basis: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} into ${p.name}'s basis vault on ${chain} and hold the receipt.`,
    weekly: () => `Claim the funding-rate yield once a week and restake it.`,
  },
  cedefi: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} of USDC into ${p.name} on ${chain} and keep the position open.`,
    weekly: () => `Reinvest $10 of the yield once a week.`,
  },
  collateral: {
    main: (p, capital, chain) => `Post ${dollars(capital)} of collateral on ${p.name} on ${chain} and borrow $20 against it.`,
    weekly: () => `Adjust the collateral by $10 once a week to keep the loan healthy.`,
  },
  default: {
    main: (p, capital, chain) => `Deposit ${dollars(capital)} of USDC into ${p.name} on ${chain} and keep the position open.`,
    weekly: () => `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`,
  },
};

/** The farm family a category belongs to, from the category's own words. Order matters: the more specific match wins. */
function familyFor(category: string | null): FarmFamily {
  const c = (category ?? '').toLowerCase();
  const pick = (key: string): FarmFamily => FAMILIES[key]!;
  if (c.includes('collateral markets')) return pick('collateral');
  if (c.includes('cdp') || c.includes('lend') || c.includes('collateral')) return pick('lending');
  if (c.includes('dex')) return pick('dex');
  if (c.includes('leveraged')) return pick('leveraged');
  if (c.includes('yield')) return pick('yield');
  if (c.includes('bridge')) return pick('bridge');
  if (c.includes('staking pool')) return pick('stakingpool');
  if (c.includes('staking') || c.includes('restak')) return pick('staking');
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('synthetic')) return pick('perps');
  if (c.includes('prediction')) return pick('prediction');
  if (c.includes('risk curator')) return pick('riskcurator');
  if (c.includes('curator') || c.includes('allocator')) return pick('curator');
  if (c.includes('stable')) return pick('stablecoin');
  if (c.includes('rwa')) return pick('rwa');
  if (c.includes('insurance')) return pick('insurance');
  if (c.includes('payment') || c.includes('card issuer')) return pick('payments');
  if (c.includes('index')) return pick('indexes');
  if (c.includes('launchpad')) return pick('launchpad');
  if (c.includes('governance')) return pick('governance');
  if (c.includes('privacy')) return pick('privacy');
  if (c.includes('ai agent') || c.includes('decentralized ai')) return pick('ai');
  if (c.includes('chain')) return pick('chain');
  if (c.includes('nft')) return pick('nft');
  if (c.includes('option')) return pick('options');
  if (c.includes('farm')) return pick('farm');
  if (c.includes('liquidity manager')) return pick('liqmanager');
  if (c.includes('token locker')) return pick('locker');
  if (c.includes('basis')) return pick('basis');
  if (c.includes('cedefi')) return pick('cedefi');
  return pick('default');
}

/** The seven-day move in words, from the protocol's own figure. */
function growthWords(p: SnapshotProtocol): string {
  if (p.change_7d === null) return 'its seven-day TVL change is unreported in the snapshot';
  const pct = `${p.change_7d > 0 ? '+' : ''}${p.change_7d.toFixed(2)}%`;
  return `its TVL moved ${pct} in the last seven days`;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time, derived from the
 * protocol's own record. The main and weekly actions follow its category family, the capital
 * follows its TVL tier and stages down when its TVL is falling fast, the gas budget follows its
 * first chain's cost tier, the second-chain step names its actual second chain when it has one,
 * the hold follows its age, and the risk step checks its TVL against the snapshot figure the
 * reader started from. The meta sums the plan's own figures: capital, gas over the hold, and the
 * total outlay, so the detail view can state what the whole plan costs before step one.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null): { steps: FarmStep[]; meta: FarmMeta } {
  const chain = chainOf(p);
  const gas = gasTier(chain);
  const { capital, staged } = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.ceil(hold / 7);
  const family = familyFor(p.category);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const estGas = gas.setup + weeks * gas.weekly;
  const meta: FarmMeta = {
    capital_usd: capital,
    gas_setup_usd: gas.setup,
    gas_weekly_usd: gas.weekly,
    hold_days: hold,
    weeks,
    est_gas_usd: estGas,
    est_outlay_usd: capital + estGas + weeks * 10,
  };
  const steps: FarmStep[] = [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, keep its seed phrase offline, and budget ${dollars(gas.setup)} of ${gas.label} for the first transactions on ${chain}.`,
      cost: `about ${dollars(gas.setup)} of gas on ${chain}`,
      time: '10 minutes',
    },
    {
      text: family.main(p, capital, chain) + (staged ? ` Stage it: ${growthWords(p)}, so place half now and the other half only after seven days in which the fall has stopped.` : ''),
      cost: `${dollars(capital)} of capital and about ${dollars(gas.setup)} of gas`,
      time: '15 minutes to set up',
    },
    secondChain !== null
      ? {
          text: `Repeat a small $10 version of the same action on ${secondChain}, ${p.name}'s second chain in the snapshot, so the record shows activity on two chains rather than one.`,
          cost: '$10 of capital and about $2 of gas',
          time: '10 minutes',
        }
      : {
          text: `Open a second, smaller position of $10 in another pool or product of ${p.name} on ${chain}, so the record shows breadth inside the protocol and not one deposit alone.`,
          cost: '$10 of capital and about $2 of gas',
          time: '10 minutes',
        },
    {
      text: family.weekly(p, capital),
      cost: `about $10 of capital and ${dollars(gas.weekly)} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot${age === null ? '; the snapshot carries no listing date for this protocol, so the shorter default hold applies' : ''}.`,
      cost: `the ${dollars(capital)} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Each week, compare ${p.name}'s TVL with the ${dollars(p.tvl_usd)} the snapshot records (${growthWords(p)}). If it has fallen more than 20% from that level, or the app shows a health or liquidation warning on the position, withdraw half and reassess before adding more.`,
      cost: 'nothing to check; withdrawing half costs one transaction of gas',
      time: '5 minutes a week',
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page, reached from the link the protocol itself publishes, and confirm the contract address matches the one its documentation names. Never pay a fee to claim.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates, the amounts and every transaction in a farm log, including the gas spent against this plan's estimate of ${dollars(meta.est_outlay_usd)} all-in. To unwind, withdraw in the reverse order of the steps above and revoke the token approvals you granted.`,
      cost: 'nothing but the log; revoking approvals costs one transaction of gas',
      time: '10 minutes',
    },
  ];
  return { steps, meta };
}

/** The ranked protocols, strongest first, with ranks 1..n and each row's standing among its category peers. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const { categories, global } = ratioStats(snapshot, model);
  const ranked = snapshot.protocols.filter((p) => {
    const tier = tierOf(p, snapshot);
    return tier === 'watchlist' || tier === 'early' || tier === 'adjacent';
  });
  const scored = ranked.map((p) => ({ p, tier: tierOf(p, snapshot) as BoardRow['tier'], v: impliedValue(p, snapshot.as_of, categories, global, model) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  // Peer standing inside the row's own category, among ranked rows: where its TVL and its
  // seven-day growth sit, as percentiles. A row with no reported growth gets no growth percentile.
  const byCategory = new Map<string, typeof scored>();
  for (const s of scored) {
    const key = s.p.category ?? 'Other';
    const list = byCategory.get(key) ?? [];
    list.push(s);
    byCategory.set(key, list);
  }
  const pctOf = (values: number[], own: number): number => Math.round((values.filter((v) => v <= own).length / values.length) * 100);

  return scored.map((s, i) => {
    const peers = byCategory.get(s.p.category ?? 'Other')!;
    const growthValues = peers.map((x) => x.p.change_7d).filter((v): v is number => v !== null);
    const plan = farmPlan(s.p, s.v.age);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      tier: s.tier,
      age_days: s.v.age,
      implied_value_usd: s.v.implied,
      implied_low_usd: s.v.low,
      implied_high_usd: s.v.high,
      model: {
        category_multiple: s.v.multiple,
        category_geomean: s.v.categoryGeomean,
        category_n: s.v.categoryN,
        low_multiple: s.v.lowMultiple,
        high_multiple: s.v.highMultiple,
        base_value_usd: s.v.baseValue,
        growth_pct: s.v.growthPct,
        growth_reported: s.v.growthReported,
        growth_multiplier: round4(s.v.growthMult),
        maturity_multiplier: round4(s.v.maturityMult),
        age_days: s.v.age,
        age_known: s.v.ageKnown,
      },
      peers: {
        category_ranked: peers.length,
        tvl_percentile: pctOf(peers.map((x) => x.p.tvl_usd), s.p.tvl_usd),
        growth_percentile: s.p.change_7d === null ? null : pctOf(growthValues, s.p.change_7d),
      },
      farm_steps: plan.steps.map(stepText),
      farm_meta: plan.meta,
    };
  });
}

/** Every live-token protocol, by market cap: the market's own values, set aside from the ranking. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
      age_days: ageDays(snapshot.as_of, p.listed_at),
      mcap_tvl_ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** Every pre-token protocol the watchlist rule sets aside, largest first, each with its reason. */
export function setAsideRows(snapshot: Snapshot): SetAsideRow[] {
  return snapshot.protocols
    .filter((p) => tierOf(p, snapshot) === 'set-aside')
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      reason: setAsideReason(p) ?? 'set aside by the watchlist rule',
    }));
}

/** Average ranks for Spearman's correlation, ties sharing their mean rank. */
function averageRanks(values: number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let at = 0;
  while (at < order.length) {
    let end = at;
    while (end + 1 < order.length && order[end + 1]!.v === order[at]!.v) end++;
    const mean = (at + end) / 2;
    for (let j = at; j <= end; j++) ranks[order[j]!.i] = mean;
    at = end + 1;
  }
  return ranks;
}

/** Spearman's rank correlation between two equal-length series. */
function spearman(a: number[], b: number[]): number {
  const ra = averageRanks(a);
  const rb = averageRanks(b);
  const n = a.length;
  const ma = ra.reduce((s, v) => s + v, 0) / n;
  const mb = rb.reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (ra[i]! - ma) * (rb[i]! - mb);
    da += (ra[i]! - ma) ** 2;
    db += (rb[i]! - mb) ** 2;
  }
  return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
}

/**
 * The leave-one-out backtest: predict each priced live protocol's market cap from the others.
 * radar-3 shrinks the category geometric mean toward the global one; radar-2, the previous model,
 * takes the category median clamped to [0.05, 1.5] with a flat 0.25 fallback. Both then apply the
 * same growth and maturity multipliers, so the comparison isolates the multiple. The band is
 * radar-3's p10-p90 shrinkage, and its coverage is how often the true market cap fell inside it.
 */
export function validateModel(snapshot: Snapshot, model: ModelConstants = MODEL): { radar3: ValidationResult; radar2: ValidationResult } {
  const priced = snapshot.protocols.filter(isPriced);
  const ratioOf = (p: SnapshotProtocol): number => p.mcap_usd! / p.tvl_usd;
  const growthMultOf = (p: SnapshotProtocol): number => 1 + (clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap) / 100) * model.growth_weight;
  const maturityOf = (p: SnapshotProtocol): number => {
    const age = ageDays(snapshot.as_of, p.listed_at) ?? model.unknown_age_days;
    return model.maturity_floor + (clamp(age, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;
  };
  const run = (kind: 'radar3' | 'radar2'): ValidationResult => {
    const predicted: number[] = [];
    const actual: number[] = [];
    let covered = 0;
    const widths: number[] = [];
    for (const p of priced) {
      const others = priced.filter((q) => q.category === p.category && q.slug !== p.slug).map(ratioOf);
      const globalOthers = priced.filter((q) => q.slug !== p.slug).map(ratioOf);
      const gm = growthMultOf(p);
      const mm = maturityOf(p);
      let multiple: number;
      if (kind === 'radar3') {
        const globalGeo = geomean(globalOthers);
        multiple = others.length === 0
          ? clamp(globalGeo, model.multiple_floor, model.multiple_cap)
          : clamp(shrinkLog(geomean(others), others.length, globalGeo, model.shrink_k), model.multiple_floor, model.multiple_cap);
        const lowM = others.length === 0
          ? clamp(percentile(globalOthers, 0.1), 0.01, model.multiple_cap)
          : clamp(shrinkLog(percentile(others, 0.1), others.length, percentile(globalOthers, 0.1), model.shrink_k), 0.01, model.multiple_cap);
        const highM = others.length === 0
          ? clamp(percentile(globalOthers, 0.9), lowM, 3)
          : clamp(shrinkLog(percentile(others, 0.9), others.length, percentile(globalOthers, 0.9), model.shrink_k), lowM, 3);
        const low = p.tvl_usd * lowM * gm * mm;
        const high = p.tvl_usd * highM * gm * mm;
        if (low <= p.mcap_usd! && p.mcap_usd! <= high) covered++;
        widths.push(high / Math.max(low, 1));
      } else {
        multiple = others.length === 0 ? 0.25 : clamp(median(others), 0.05, 1.5);
      }
      predicted.push(p.tvl_usd * multiple * gm * mm);
      actual.push(p.mcap_usd!);
    }
    const apes = predicted.map((v, i) => Math.abs(v - actual[i]!) / actual[i]!);
    const logErrors = predicted.map((v, i) => Math.abs(Math.log(v / actual[i]!)));
    return {
      n: priced.length,
      spearman: round4(spearman(predicted, actual)),
      median_ape: round4(median(apes)),
      mean_log_error: round4(logErrors.reduce((s, v) => s + v, 0) / logErrors.length),
      band_coverage: kind === 'radar3' ? round4(covered / priced.length) : null,
      band_median_width: kind === 'radar3' ? round4(median(widths)) : null,
    };
  };
  return { radar3: run('radar3'), radar2: run('radar2') };
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    tier: row.tier,
    implied_value_usd: row.implied_value_usd,
    implied_low_usd: row.implied_low_usd,
    implied_high_usd: row.implied_high_usd,
    category_multiple: row.model.category_multiple,
    low_multiple: row.model.low_multiple,
    high_multiple: row.model.high_multiple,
    category_n: row.model.category_n,
    base_value_usd: row.model.base_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    growth_reported: row.model.growth_reported,
    age_known: row.model.age_known,
    category_ranked: row.peers.category_ranked,
    tvl_percentile: row.peers.tvl_percentile,
    growth_percentile: row.peers.growth_percentile,
    farm_steps: row.farm_steps,
    farm_meta: row.farm_meta,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { categories, global } = ratioStats(snapshot, model);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const setAside = setAsideRows(snapshot);
  const counts: Counts = {
    protocols: snapshot.protocols.length,
    watchlist: board.filter((r) => r.tier === 'watchlist').length,
    ranked: board.length,
    early: board.filter((r) => r.tier === 'early').length,
    adjacent: board.filter((r) => r.tier === 'adjacent').length,
    live: live.length,
    live_priced: snapshot.protocols.filter(isPriced).length,
    set_aside: setAside.length,
  };
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    category_stats: categories,
    global_stats: global,
    validation: validateModel(snapshot, model),
    counts,
    rows: board.map(radarRow),
    live,
    set_aside: setAside,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, bands and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows, under the gate's 100`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!(r.implied_low_usd >= 1 && r.implied_low_usd <= r.implied_value_usd && r.implied_value_usd <= r.implied_high_usd)) {
      return `${r.slug} has a band ${r.implied_low_usd}..${r.implied_high_usd} around ${r.implied_value_usd}`;
    }
    if (r.tier === 'watchlist' && !snapshot.watchlist.includes(r.slug)) return `${r.slug} is tiered watchlist but is not on the snapshot's list`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
