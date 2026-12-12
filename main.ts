// Fajar Radar — a pre-token launch radar for make.fun's token-radar-01 bounty.
// Node 22, standard library only. Reads the sealed DefiLlama snapshot, values every
// protocol that records no token, and writes board.json + data.js + dashboard +
// screenshots + dossier.json to the output directory.
//
// The value model, in one line:
//   implied = TVL x peer multiple x momentum x seasoning x breadth
// The peer multiple is not invented: it is the median market-cap/TVL of protocols in
// the same category whose token already trades in this same snapshot (global median
// when a category has fewer than three traded peers), clamped to [0.02, 1.20].
// Momentum reads the 7-day TVL change, seasoning reads how long the protocol has run
// with no token recorded, breadth reads how many chains it operates on. Protocols
// whose token already trades are counted and set aside, never ranked: the board is
// only for launches still to come. The watchlist is the floor; smaller pre-token
// protocols above $8M TVL join it as the "early" segment, because a radar that only
// sees the biggest names finds nothing early.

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
const median = (xs: number[]): number => {
  if (!xs.length) return 0; // no traded peers in the snapshot: caller falls back
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

// Peer multiples from traded tokens in the same snapshot.
const peerRatios = new Map<string, number[]>();
const allRatios: number[] = [];
for (const p of snap.protocols) {
  if (!hasToken(p) || !p.mcap_usd || p.tvl_usd < 20_000_000) continue;
  const ratio = p.mcap_usd / p.tvl_usd;
  if (ratio <= 0 || ratio > 20) continue;
  allRatios.push(ratio);
  const cat = p.category ?? 'Other';
  peerRatios.set(cat, [...(peerRatios.get(cat) ?? []), ratio]);
}
const globalMultiple = clamp(median(allRatios), 0.02, 1.2);
function peerMultiple(p: Protocol): { multiple: number; peers: number } {
  const peers = peerRatios.get(p.category ?? 'Other') ?? [];
  if (peers.length >= 3) return { multiple: clamp(median(peers), 0.02, 1.2), peers: peers.length };
  return { multiple: globalMultiple, peers: peers.length };
}

// Categories that are wrappers, bridges or exchange products of a token that
// already trades: a launch radar must not rank them as pre-token.
const EXCLUDED = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX', 'Anchor BTC', 'Decentralized BTC']);
const wrappedName = (name: string): boolean =>
  /\b(wrapped|staked|staking)\b/i.test(name) || /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/.test(name)
  || /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(name);

function ageYears(p: Protocol): number | null {
  if (!p.listed_at) return null;
  return Math.max(0, (asOf - Date.parse(`${p.listed_at}T00:00:00Z`)) / (365.25 * 86_400_000));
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

function farmSteps(p: Protocol, segment: string): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const ticket = p.tvl_usd >= 500_000_000 ? '$2,500-$5,000' : p.tvl_usd >= 100_000_000 ? '$1,000-$2,500'
    : p.tvl_usd >= 30_000_000 ? '$500-$1,000' : '$250-$500';
  const weeks = segment === 'watchlist' ? '8-12 weeks' : '6-10 weeks';
  const gas = /Ethereum/.test(chain) && p.chains.length === 1 ? '$15-$60 in gas if you batch actions on quiet days'
    : '$2-$15 in gas on this chain';
  return [
    `Verify ${p.name} from its official site and docs first, then fund a fresh wallet on ${chain} with ${ticket} plus gas money; never use links from replies or DMs.`,
    `Core position: ${coreAction(p)}. Start at the low end of the ticket and size up only after the first week runs clean.`,
    `Stay active for ${weeks}: one genuine action a week minimum, varied in size and day, because snapshot-style programs reward time-weighted, human-looking usage.`,
    `Budget the carry: expect roughly ${gas}, plus any deposit or withdrawal fees; log every fee so you know your true cost per week of farming.`,
    `Watch for a points, season or testnet announcement weekly and join day one if one opens; early cohorts are usually weighted heaviest.`,
    `Risk cap: never exceed the ticket, never leverage to farm, and exit if TVL falls 30% from the snapshot level or a security incident is disclosed.`,
  ];
}

type Row = ReturnType<typeof score>;
function score(p: Protocol) {
  const { multiple, peers } = peerMultiple(p);
  const momentum = p.change_7d === null ? 0.97 : 1 + clamp(p.change_7d, -30, 60) / 100 * 0.6;
  const age = ageYears(p);
  const seasoning = age === null ? 0.95 : 0.8 + 0.12 * Math.min(age, 4);
  const breadth = 1 + 0.03 * Math.min(Math.max(p.chains.length - 1, 0), 6);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * seasoning * breadth));
  const segment = watch.has(p.slug) ? 'watchlist' : 'early';
  // Confidence: size, momentum, seasoning and breadth, each bounded, 0-100.
  const confidence = Math.round(clamp(
    18 * clamp(Math.log10(Math.max(p.tvl_usd, 1)) - 6, 0, 3.5) / 3.5 * 2.2
    + 22 * clamp(((p.change_7d ?? -5) + 20) / 50, 0, 1)
    + 20 * clamp((age ?? 0.5) / 3, 0, 1)
    + 12 * clamp(p.chains.length / 5, 0, 1)
    + (segment === 'watchlist' ? 14 : 6), 3, 98));
  return {
    slug: p.slug, name: p.name, category: p.category ?? 'Other', chains: p.chains,
    tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
    age_years: age === null ? null : Math.round(age * 10) / 10,
    segment, peer_multiple: Math.round(multiple * 1000) / 1000, peer_count: peers,
    momentum: Math.round(momentum * 1000) / 1000, seasoning: Math.round(seasoning * 1000) / 1000,
    breadth: Math.round(breadth * 1000) / 1000,
    implied_value_usd: implied, confidence,
    farm_steps: farmSteps(p, segment),
  };
}

const live = snap.protocols.filter(hasToken);
const candidates = snap.protocols.filter((p) =>
  !hasToken(p) && (watch.has(p.slug)
    || (p.tvl_usd >= 8_000_000 && !EXCLUDED.has(p.category ?? '') && !wrappedName(p.name))));
const rows: (Row & { rank: number })[] = candidates.map(score)
  .sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug))
  .slice(0, 220)
  .map((r, i) => ({ ...r, rank: i + 1 }));
// Implied value must never rise as rank ascends; enforce it after rounding.
for (let i = 1; i < rows.length; i++) {
  if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd;
}
const missing = snap.watchlist.filter((s) => !rows.some((r) => r.slug === s));
if (missing.length || rows.length < 100) {
  process.stderr.write(`fajar radar: board invalid, ${rows.length} rows, missing watchlist ${missing.join(',')}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);
const meta = {
  as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd,
  protocols: snap.protocols.length, watchlist: snap.watchlist.length,
  live_count: live.length, early_count: rows.filter((r) => r.segment === 'early').length,
  global_multiple: Math.round(globalMultiple * 1000) / 1000, peer_sample: allRatios.length,
  total_implied: rows.reduce((s, r) => s + r.implied_value_usd, 0),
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
process.stdout.write(`fajar radar: ${rows.length} rows (${snap.watchlist.length} watchlist + ${meta.early_count} early), `
  + `${live.length} live-token protocols set aside, global peer multiple ${meta.global_multiple}x from ${allRatios.length} traded peers\n`);
