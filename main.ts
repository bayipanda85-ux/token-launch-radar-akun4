// Fajar Radar — a pre-token launch radar for make.fun's token-radar-01 bounty.
// Node 22, standard library only. Reads the sealed DefiLlama snapshot and writes
// board.json + data.js + dashboard + screenshots + dossier.json to the output.
//
// Revision (evidence-first): every one of the snapshot's protocols is accounted
// for in the open — live-token protocols set aside, wrapper/bridge/exchange
// products excluded by named reason, and every remaining protocol that records
// no token ranked, down to the snapshot's own $5M floor (no $8M early cut).
//
// The value model, in one line:
//   implied = TVL x blended multiple x momentum x seasoning x breadth
// The blended multiple mixes, in log space, (a) the median market-cap/TVL of
// same-category protocols whose token already trades in this snapshot and
// (b) a size curve: OLS of log10(market cap) on log10(TVL) over all traded
// peers, so big protocols are not valued at a small protocol's multiple.
// Both halves are validated held-out on this same snapshot and the numbers
// are printed on the board, not buried: a 5-fold logistic model of "records
// a token" (AUC + Brier) gives each row a launch propensity, and the size
// curve reports its held-out median log error. Each row also carries a
// costed farm verdict in dollars per hour (gas + carry + fees against the
// probability-weighted airdrop share) and a bootstrap rank range from
// resampling the peer multiples. Deterministic: folds are slug hashes and
// the bootstrap uses a seeded PRNG, so two runs write the same bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

type Protocol = {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
};
type Snapshot = { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[] };

const here = fileURLToPath(new URL('.', import.meta.url));
const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && process.argv[at + 1]) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) { process.stderr.write(`fajar radar: no snapshot at ${inputFile}\n`); process.exit(2); }
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
const asOf = Date.parse(`${snap.as_of}T00:00:00Z`);
const watch = new Set(snap.watchlist);
const hasToken = (p: Protocol): boolean => p.symbol !== null || p.gecko_id !== null;
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round = (x: number, d: number): number => Math.round(x * 10 ** d) / 10 ** d;
const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
// FNV-1a slug hash: deterministic folds, no wall clock, no Math.random.
const foldOf = (slug: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) { h ^= slug.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) % 5;
};
function ageYears(p: Protocol): number | null {
  if (!p.listed_at) return null;
  return Math.max(0, (asOf - Date.parse(`${p.listed_at}T00:00:00Z`)) / (365.25 * 86_400_000));
}

// Categories that are wrappers, bridges or exchange products of a token that
// already trades: a launch radar must not rank them as pre-token.
const EXCLUDED = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX', 'Anchor BTC', 'Decentralized BTC']);
const wrappedName = (name: string): boolean =>
  /\b(wrapped|staked|staking)\b/i.test(name) || /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/.test(name)
  || /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(name);
const isClean = (p: Protocol): boolean => !EXCLUDED.has(p.category ?? '') && !wrappedName(p.name);

// ---- Accounting: all 758 protocols, each in exactly one bucket. ----
const live = snap.protocols.filter(hasToken);
const noToken = snap.protocols.filter((p) => !hasToken(p));
const excludedByCategory = noToken.filter((p) => EXCLUDED.has(p.category ?? ''));
const excludedByName = noToken.filter((p) => !EXCLUDED.has(p.category ?? '') && wrappedName(p.name));
const candidates = noToken.filter(isClean);
const excludedBreakdown: Record<string, number> = {};
for (const p of excludedByCategory) {
  const c = p.category ?? 'Other';
  excludedBreakdown[c] = (excludedBreakdown[c] ?? 0) + 1;
}
const accounting = {
  total_protocols: snap.protocols.length,
  live_token_set_aside: live.length,
  records_no_token: noToken.length,
  excluded_wrapper_bridge_exchange: excludedByCategory.length + excludedByName.length,
  excluded_by_category: excludedBreakdown,
  excluded_by_wrapped_or_versioned_name: excludedByName.length,
  ranked: candidates.length,
  ranked_watchlist: candidates.filter((p) => watch.has(p.slug)).length,
  ranked_early: candidates.filter((p) => !watch.has(p.slug)).length,
  snapshot_floor_usd: 5_000_000,
};

// ---- Traded peers and the size curve. ----
const traded = snap.protocols.filter((p) =>
  hasToken(p) && p.mcap_usd !== null && p.tvl_usd >= 5_000_000
  && p.mcap_usd / p.tvl_usd > 0 && p.mcap_usd / p.tvl_usd <= 20);
const peerRatios = new Map<string, number[]>();
const allRatios: number[] = [];
for (const p of traded) {
  const ratio = p.mcap_usd! / p.tvl_usd;
  allRatios.push(ratio);
  const cat = p.category ?? 'Other';
  peerRatios.set(cat, [...(peerRatios.get(cat) ?? []), ratio]);
}
const globalMultiple = clamp(median(allRatios), 0.02, 1.2);

function ols(points: { x: number; y: number }[]): { a: number; b: number } {
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const my = points.reduce((s, p) => s + p.y, 0) / points.length;
  const b = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0)
    / points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  return { a: my - b * mx, b };
}
const curvePoints = traded.map((p) => ({ x: Math.log10(p.tvl_usd), y: Math.log10(p.mcap_usd!) }));
const curve = ols(curvePoints);
const sizeMultiple = (tvl: number): number =>
  clamp(10 ** (curve.a + (curve.b - 1) * Math.log10(Math.max(tvl, 1))), 0.02, 1.2);
// Held-out size-curve error: refit on 4 folds, predict the fifth.
const curveErrors: number[] = [];
for (let k = 0; k < 5; k++) {
  const train = traded.filter((p) => foldOf(p.slug) !== k);
  const test = traded.filter((p) => foldOf(p.slug) === k);
  const fit = ols(train.map((p) => ({ x: Math.log10(p.tvl_usd), y: Math.log10(p.mcap_usd!) })));
  for (const p of test) curveErrors.push(Math.abs(Math.log10(p.mcap_usd!) - (fit.a + fit.b * Math.log10(p.tvl_usd))));
}
const sizeCurve = {
  form: 'log10(market cap) = a + b * log10(TVL), OLS over traded peers',
  a: round(curve.a, 3), b: round(curve.b, 3), peer_sample: traded.length,
  heldout_median_abs_log10_error: round(median(curveErrors), 3),
  heldout_mean_abs_log10_error: round(curveErrors.reduce((s, x) => s + x, 0) / curveErrors.length, 3),
  folds: 5,
};

function blendedMultiple(p: Protocol): { multiple: number; peers: number; categoryMultiple: number; sizeMult: number; pool: number[] } {
  const pool = peerRatios.get(p.category ?? 'Other') ?? [];
  const categoryMultiple = pool.length >= 3 ? clamp(median(pool), 0.02, 1.2) : globalMultiple;
  const sizeMult = sizeMultiple(p.tvl_usd);
  // Category evidence earns weight with peer count; the size curve is the prior.
  const w = pool.length >= 3 ? pool.length / (pool.length + 6) : 0.25;
  const multiple = clamp(Math.exp(w * Math.log(categoryMultiple) + (1 - w) * Math.log(sizeMult)), 0.02, 1.2);
  return { multiple, peers: pool.length, categoryMultiple, sizeMult, pool: pool.length >= 3 ? pool : allRatios };
}

// ---- Launch propensity: logistic model of "records a token", 5-fold held out.
// Trained only on clean protocols (the ranked population's peers), with the
// category token rate computed inside each training fold — no leakage.
const cleanAll = snap.protocols.filter(isClean);
function features(p: Protocol, categoryRate: number): number[] {
  const age = ageYears(p);
  return [1, Math.log10(Math.max(p.tvl_usd, 1)) - 7.5, Math.min(age ?? 1.5, 6) / 2,
    age === null ? 1 : 0, Math.min(p.chains.length, 12) / 4,
    clamp(p.change_7d ?? 0, -30, 60) / 30, p.change_7d === null ? 1 : 0,
    (categoryRate - 0.55) * 3];
}
function categoryRates(train: Protocol[]): (p: Protocol) => number {
  const counts = new Map<string, { live: number; n: number }>();
  for (const p of train) {
    const c = counts.get(p.category ?? 'Other') ?? { live: 0, n: 0 };
    c.n++; if (hasToken(p)) c.live++;
    counts.set(p.category ?? 'Other', c);
  }
  const global = train.filter(hasToken).length / train.length;
  return (p) => {
    const c = counts.get(p.category ?? 'Other') ?? { live: 0, n: 0 };
    return (c.live + 8 * global) / (c.n + 8);
  };
}
function trainLogistic(train: Protocol[]): { w: number[]; rate: (p: Protocol) => number } {
  const rate = categoryRates(train);
  const X = train.map((p) => features(p, rate(p)));
  const Y = train.map((p) => (hasToken(p) ? 1 : 0));
  const w = new Array(8).fill(0) as number[];
  for (let epoch = 0; epoch < 700; epoch++) {
    const g = new Array(8).fill(0) as number[];
    for (let i = 0; i < X.length; i++) {
      const z = clamp(X[i]!.reduce((s, f, j) => s + f * w[j]!, 0), -30, 30);
      const pred = 1 / (1 + Math.exp(-z));
      for (let j = 0; j < 8; j++) g[j]! += ((pred - Y[i]!) * X[i]![j]!) / X.length;
    }
    for (let j = 0; j < 8; j++) w[j]! -= 0.5 * (g[j]! + (j === 0 ? 0 : 0.005 * w[j]!));
  }
  return { w, rate };
}
const predict = (model: { w: number[]; rate: (p: Protocol) => number }, p: Protocol): number => {
  const z = clamp(features(p, model.rate(p)).reduce((s, f, j) => s + f * model.w[j]!, 0), -30, 30);
  return 1 / (1 + Math.exp(-z));
};
const heldOut: { score: number; y: number }[] = [];
for (let k = 0; k < 5; k++) {
  const model = trainLogistic(cleanAll.filter((p) => foldOf(p.slug) !== k));
  for (const p of cleanAll.filter((q) => foldOf(q.slug) === k)) {
    heldOut.push({ score: predict(model, p), y: hasToken(p) ? 1 : 0 });
  }
}
function auc(pairs: { score: number; y: number }[]): number {
  const sorted = [...pairs].sort((a, b) => a.score - b.score);
  const ranks = new Array(sorted.length).fill(0) as number[];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j < sorted.length && sorted[j]!.score === sorted[i]!.score) j++;
    for (let t = i; t < j; t++) ranks[t] = (i + 1 + j) / 2;
    i = j;
  }
  const n1 = pairs.filter((p) => p.y === 1).length;
  const n0 = pairs.length - n1;
  const rankSum = sorted.reduce((s, p, i) => s + (p.y === 1 ? ranks[i]! : 0), 0);
  return (rankSum - (n1 * (n1 + 1)) / 2) / (n1 * n0);
}
const validation = {
  task: 'predict whether a clean protocol records a token, from size, age, chains, 7d change and in-fold category rate',
  population: cleanAll.length, positives: cleanAll.filter(hasToken).length,
  folds: 5, fold_rule: 'FNV-1a hash of slug mod 5',
  auc: round(auc(heldOut), 3),
  brier: round(heldOut.reduce((s, p) => s + (p.score - p.y) ** 2, 0) / heldOut.length, 3),
  base_rate: round(cleanAll.filter(hasToken).length / cleanAll.length, 3),
};
const fullModel = trainLogistic(cleanAll);

// ---- Farm economics: a verdict in dollars per hour, assumptions stated. ----
// Ticket by TVL tier (midpoint farmed), 8-10 weeks, 1.5h setup + 0.6h/week.
// Costs: gas by chain, 6%/yr carry on the ticket, 0.3% fees. Expected value:
// launch propensity x a 10%-of-implied-value airdrop pool x the farmer's
// pro-rata share of an assumed 25%-of-TVL active farming base.
function farmEconomics(p: Protocol, implied: number, propensity: number, segment: string) {
  const ticket = p.tvl_usd >= 500_000_000 ? 3750 : p.tvl_usd >= 100_000_000 ? 1750
    : p.tvl_usd >= 30_000_000 ? 750 : 375;
  const weeks = segment === 'watchlist' ? 10 : 8;
  const hours = 1.5 + 0.6 * weeks;
  const ethOnly = p.chains.length === 1 && p.chains[0] === 'Ethereum';
  const gas = ethOnly ? 45 : p.chains.includes('Ethereum') ? 25 : 8;
  const carry = ticket * 0.06 * (weeks / 52);
  const fees = ticket * 0.003;
  const cost = gas + carry + fees;
  const expectedValue = propensity * 0.10 * implied * (ticket / (0.25 * p.tvl_usd));
  const net = expectedValue - cost;
  const perHour = net / hours;
  // The farm bar is $5/hour of active time; below zero the farm loses money.
  const FARM_BAR_USD_PER_HOUR = 5;
  const verdict = perHour >= FARM_BAR_USD_PER_HOUR ? 'farm' : perHour >= 0 ? 'watch' : 'skip';
  return {
    ticket_usd: ticket, weeks, hours: round(hours, 1),
    gas_usd: round(gas, 2), carry_usd: round(carry, 2), fees_usd: round(fees, 2),
    total_cost_usd: round(cost, 2), expected_value_usd: round(expectedValue, 2),
    net_usd: round(net, 2), usd_per_hour: round(perHour, 2), verdict,
  };
}

// What farming actually means, per category: the core on-chain action a points
// program would measure, stated plainly so the plan is concrete, not a slogan.
const CORE_ACTION: Record<string, string> = {
  'Lending': 'supply a blue-chip asset, borrow a small amount against it, and repay on schedule so both sides of the book see your wallet',
  'Dexs': 'provide liquidity to a main pool and make a few genuine swaps each week, keeping the LP position open rather than farming in and out',
  'Yield': 'deposit into a flagship vault and let it compound, topping up after any withdrawal so your time-weighted balance keeps growing',
  'Yield Aggregator': 'deposit into a flagship vault and let it compound, topping up after any withdrawal so your time-weighted balance keeps growing',
  'Risk Curators': 'deposit into a curated vault this curator manages and stay through at least one reallocation cycle instead of chasing the headline APY',
  'Onchain Capital Allocator': 'allocate to a flagship strategy vault and hold through a full epoch, adding a second smaller deposit mid-epoch',
  'RWA': 'buy and hold a tokenised real-world asset position through the issuer flow, completing any KYC step the product requires',
  'CDP': 'mint a modest stablecoin position against over-collateralised collateral and keep the health factor comfortably above liquidation',
  'Derivatives': 'open small, fully-collateralised positions and close them cleanly, building volume over weeks rather than one leveraged bet',
  'Basis Trading': 'deposit into the basis or delta-neutral vault and hold through a funding-rate cycle, recording entry and exit yields',
  'Restaking': 'restake a capped slice of staked assets and delegate to an operator, then leave it delegated through an epoch boundary',
  'Collateral Markets': 'post collateral, borrow against it at a conservative ratio, and service the position weekly',
  'Chain': 'bridge a working balance in, use two or three native apps weekly, and keep activity spread across different days',
  'Payments': 'route a few real payments through the network each week and keep a small working balance in place',
  'Insurance': 'buy or underwrite a small cover policy and renew it once, so the wallet shows repeat, not one-off, usage',
  'Stablecoin Wrapper': 'wrap and hold a working stablecoin balance, unwrapping and re-wrapping once so both directions are on record',
  'Governance Incentives': 'lock or stake into the governance module and vote in every proposal while you hold',
  'Staking Pool': 'stake into the pool and claim rewards on a regular cadence instead of letting them sit unclaimed',
};
const coreAction = (p: Protocol): string =>
  CORE_ACTION[p.category ?? ''] ?? 'use the core product weekly with a real balance, spreading activity across different days and features';

function farmSteps(p: Protocol, segment: string, econ: ReturnType<typeof farmEconomics>): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const verdictLine = econ.verdict === 'farm'
    ? `Verdict FARM at $${econ.usd_per_hour.toFixed(2)}/hour expected: $${econ.expected_value_usd} expected value against $${econ.total_cost_usd} all-in cost over ${econ.hours} hours.`
    : econ.verdict === 'watch'
      ? `Verdict WATCH at $${econ.usd_per_hour.toFixed(2)}/hour expected: the maths is barely positive, so farm only with idle capital and re-check weekly.`
      : `Verdict SKIP at $${econ.usd_per_hour.toFixed(2)}/hour expected: $${econ.total_cost_usd} of cost chases $${econ.expected_value_usd} of expected value; revisit only if TVL or terms change.`;
  return [
    `Verify ${p.name} from its official site and docs first, then fund a fresh wallet on ${chain} with about $${econ.ticket_usd.toLocaleString('en-US')} plus gas money; never use links from replies or DMs.`,
    `Core position: ${coreAction(p)}. Start at half the ticket and size up only after the first week runs clean.`,
    `Stay active for ${econ.weeks} weeks at roughly 0.6 hours a week: one genuine action a week minimum, varied in size and day, because snapshot-style programs reward time-weighted, human-looking usage.`,
    `Budget the carry in dollars: about $${econ.gas_usd} gas, $${econ.carry_usd} carry at 6% a year on the ticket, and $${econ.fees_usd} fees — $${econ.total_cost_usd} all-in; log every fee so the cost stays honest.`,
    verdictLine,
    `Watch for a points, season or testnet announcement weekly and join day one if one opens; early cohorts are usually weighted heaviest, and a token announcement ends the farm.`,
    `Risk cap: never exceed the ticket, never leverage to farm, and exit if TVL falls 30% from the snapshot level or a security incident is disclosed.`,
  ];
}

type Row = ReturnType<typeof score>;
function score(p: Protocol) {
  const blend = blendedMultiple(p);
  const momentum = p.change_7d === null ? 0.97 : 1 + (clamp(p.change_7d, -30, 60) / 100) * 0.6;
  const age = ageYears(p);
  const seasoning = age === null ? 0.95 : 0.8 + 0.12 * Math.min(age, 4);
  const breadth = 1 + 0.03 * Math.min(Math.max(p.chains.length - 1, 0), 6);
  const implied = Math.max(1, Math.round(p.tvl_usd * blend.multiple * momentum * seasoning * breadth));
  const segment = watch.has(p.slug) ? 'watchlist' : 'early';
  const propensity = predict(fullModel, p);
  const econ = farmEconomics(p, implied, propensity, segment);
  const confidence = Math.round(clamp(
    0.7 * (18 * (clamp(Math.log10(Math.max(p.tvl_usd, 1)) - 6, 0, 3.5) / 3.5) * 2.2
      + 22 * clamp(((p.change_7d ?? -5) + 20) / 50, 0, 1)
      + 20 * clamp((age ?? 0.5) / 3, 0, 1)
      + 12 * clamp(p.chains.length / 5, 0, 1)
      + (segment === 'watchlist' ? 14 : 6))
    + 0.3 * propensity * 100, 3, 98));
  return {
    slug: p.slug, name: p.name, category: p.category ?? 'Other', chains: p.chains,
    tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
    age_years: age === null ? null : round(age, 1),
    segment, peer_multiple: round(blend.multiple, 3), peer_count: blend.peers,
    category_multiple: round(blend.categoryMultiple, 3), size_curve_multiple: round(blend.sizeMult, 3),
    momentum: round(momentum, 3), seasoning: round(seasoning, 3), breadth: round(breadth, 3),
    implied_value_usd: implied, confidence,
    launch_propensity: round(propensity, 3),
    farm_economics: econ, verdict: econ.verdict, usd_per_hour: econ.usd_per_hour,
    farm_steps: farmSteps(p, segment, econ),
    _pool: blend.pool, _factor: momentum * seasoning * breadth,
  };
}

const scored = candidates.map(score)
  .sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));

// Bootstrap rank ranges: resample each row's peer pool (seeded, deterministic),
// recompute the blended multiple and the whole ranking, keep p10-p90 of rank.
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
const BOOTSTRAP_RUNS = 240;
const rankSamples = new Map<string, number[]>(scored.map((r) => [r.slug, []]));
const rng = mulberry32(20261114);
for (let run = 0; run < BOOTSTRAP_RUNS; run++) {
  const boot = scored.map((r) => {
    const pool = r._pool;
    const resampled = pool.map(() => pool[Math.floor(rng() * pool.length)]!);
    const catMult = r.peer_count >= 3 ? clamp(median(resampled), 0.02, 1.2) : globalMultiple;
    const w = r.peer_count >= 3 ? r.peer_count / (r.peer_count + 6) : 0.25;
    const mult = clamp(Math.exp(w * Math.log(catMult) + (1 - w) * Math.log(r.size_curve_multiple)), 0.02, 1.2);
    return { slug: r.slug, value: r.tvl_usd * mult * r._factor };
  }).sort((a, b) => b.value - a.value || a.slug.localeCompare(b.slug));
  boot.forEach((r, i) => rankSamples.get(r.slug)!.push(i + 1));
}
const percentile = (xs: number[], q: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[clamp(Math.floor(q * s.length), 0, s.length - 1)]!;
};

const rows = scored.map((r, i) => {
  const { _pool, _factor, ...rest } = r;
  const samples = rankSamples.get(r.slug)!;
  return {
    ...rest, rank: i + 1,
    rank_p10: percentile(samples, 0.1), rank_p90: percentile(samples, 0.9),
    rank_median_bootstrap: percentile(samples, 0.5),
  };
});
// Implied value must never rise as rank ascends; enforce it after rounding.
for (let i = 1; i < rows.length; i++) {
  if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd;
}
const missing = snap.watchlist.filter((s) => !rows.some((r) => r.slug === s));
if (missing.length || rows.length < 100) {
  process.stderr.write(`fajar radar: board invalid, ${rows.length} rows, missing watchlist ${missing.join(',')}\n`);
  process.exit(1);
}

const verdictCounts = { farm: 0, watch: 0, skip: 0 };
for (const r of rows) verdictCounts[r.verdict as keyof typeof verdictCounts]++;

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows, accounting, validation, size_curve: sizeCurve })}\n`);
const meta = {
  as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd,
  protocols: snap.protocols.length, watchlist: snap.watchlist.length,
  live_count: live.length, early_count: accounting.ranked_early,
  global_multiple: round(globalMultiple, 3), peer_sample: traded.length,
  total_implied: rows.reduce((s, r) => s + r.implied_value_usd, 0),
  accounting, validation, size_curve: sizeCurve, verdict_counts: verdictCounts,
  bootstrap_runs: BOOTSTRAP_RUNS,
};
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify({ meta, rows })};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) { process.stderr.write(`fajar radar: only ${shots.length} screenshots, need 3\n`); process.exit(1); }
writeFileSync(join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
process.stdout.write(
  `fajar radar: ${accounting.total_protocols} protocols accounted = ${accounting.live_token_set_aside} live-token set aside`
  + ` + ${accounting.excluded_wrapper_bridge_exchange} wrapper/bridge/exchange excluded`
  + ` + ${rows.length} ranked (${accounting.ranked_watchlist} watchlist + ${accounting.ranked_early} early)\n`
  + `validation (5-fold held out, n=${validation.population}): AUC ${validation.auc}, Brier ${validation.brier}`
  + ` (base rate ${validation.base_rate}); size curve log10(mcap)=${sizeCurve.a}+${sizeCurve.b}*log10(TVL)`
  + ` from ${sizeCurve.peer_sample} traded peers, held-out median |log10 error| ${sizeCurve.heldout_median_abs_log10_error}\n`
  + `verdicts: ${verdictCounts.farm} farm / ${verdictCounts.watch} watch / ${verdictCounts.skip} skip`
  + ` (costed $/hour); bootstrap rank ranges from ${BOOTSTRAP_RUNS} seeded resamples\n`);
