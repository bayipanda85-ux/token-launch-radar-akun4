// Fajar Radar dashboard: renders window.RADAR (written by main.ts) with no network.
// Evidence first: the header accounts for every protocol in the snapshot and
// prints the held-out validation before the board. Board, filters (including
// the costed farm verdict), sortable columns and a per-protocol detail drawer
// with the value waterfall, farm economics and bootstrap rank range.
'use strict';
const { meta, rows } = window.RADAR;
const $ = (id) => document.getElementById(id);
const money = (v) => v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B'
  : v >= 1e6 ? '$' + (v / 1e6).toFixed(v >= 1e8 ? 0 : 1) + 'M'
  : v >= 1e3 ? '$' + Math.round(v / 1e3) + 'K' : '$' + v;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const maxImplied = rows[0].implied_value_usd;
const acc = meta.accounting, val = meta.validation, curve = meta.size_curve, pricing = meta.pricing;

$('lede').textContent = `Every protocol in the sealed DefiLlama snapshot of ${meta.as_of}, accounted for in the open: `
  + `the ones recording no token, ranked by what their token would be worth at peer valuations today — `
  + `with a costed farm verdict in dollars per hour for each.`;
$('kpis').innerHTML = [
  [`<em>${acc.total_protocols}</em>`, 'protocols in the snapshot, all accounted for'],
  [`<em>${rows.length}</em>`, `ranked pre-token (${acc.ranked_watchlist} watchlist + ${acc.ranked_early} early, down to the $5M floor)`],
  [`<em>${acc.live_token_set_aside}</em>`, 'live-token protocols set aside, never ranked'],
  [`<em>${acc.excluded_wrapper_bridge_exchange}</em>`, 'wrapper / bridge / exchange products excluded, by named reason'],
].map(([b, s]) => `<div class="kpi"><b>${b}</b><span>${s}</span></div>`).join('');
const excludedList = Object.entries(acc.excluded_by_category)
  .sort((a, b) => b[1] - a[1]).map(([c, n]) => `${esc(c)} ${n}`).join(' · ');
$('evidence').innerHTML =
  `<div><b>Held-out validation, same snapshot.</b> An ensemble odds model — logistic regression (35%) + `
  + `extra-trees (65%, 400 seeded trees), ${val.features} features with leave-one-out launched-share encodings — `
  + `predicting whether a protocol records a token (n=${val.population}, base rate ${val.base_rate}) scores `
  + `<b>AUC ${val.auc}</b> and <b>Brier ${val.brier}</b> out of fold (logistic ${val.logistic_auc}/${val.logistic_brier}, `
  + `extra-trees ${val.extra_trees_auc}/${val.extra_trees_brier}); temperature-calibrated Brier ${val.calibrated_brier}. `
  + `Its calibrated probability is each row's launch propensity. Pricing is fit on ${pricing.peer_sample} clean traded `
  + `peers only; held-out median pricing error <b>×${pricing.heldout_median_error_factor}</b>.</div>`
  + `<div><b>Excluded, by reason:</b> ${excludedList} · wrapped/versioned name ${acc.excluded_by_wrapped_or_versioned_name}. `
  + `<b>Verdicts:</b> ${meta.verdict_counts.farm} farm · ${meta.verdict_counts.watch} watch · ${meta.verdict_counts.skip} skip `
  + `at a $5/hour farm bar, costed per row. Rank ranges: bootstrap p10–p90 over ${meta.bootstrap_runs} seeded resamples of the peer multiples.</div>`;
$('formula').innerHTML = `<b>Implied value = TVL × blended multiple.</b> `
  + `Blended multiple: 90% size curve log<sub>10</sub>(market cap) = ${curve.a} + ${curve.b}·log<sub>10</sub>(TVL) `
  + `over ${curve.peer_sample} clean traded peers + 10% same-category peer median (global ${meta.global_multiple}×), `
  + `mixed in log space — the weights that priced best held out. Momentum, seasoning and breadth are shown per row `
  + `as context, not multipliers: as multipliers they made held-out pricing worse. Combined implied value ${money(meta.total_implied)}.`;

const fill = (id, values, label) => {
  $(id).innerHTML = `<option value="all">${label}</option>`
    + values.map((v) => `<option>${esc(v)}</option>`).join('');
};
fill('category', [...new Set(rows.map((r) => r.category))].sort(), 'All categories');
fill('chain', [...new Set(rows.flatMap((r) => r.chains))].sort(), 'All chains');

let sortKey = 'rank', sortDir = 1;
function visible() {
  const q = $('q').value.trim().toLowerCase();
  const seg = $('segment').value, cat = $('category').value, chain = $('chain').value;
  const verdict = $('verdict').value, rising = $('rising').checked;
  const out = rows.filter((r) =>
    (seg === 'all' || r.segment === seg)
    && (verdict === 'all' || r.verdict === verdict)
    && (cat === 'all' || r.category === cat)
    && (chain === 'all' || r.chains.includes(chain))
    && (!rising || (r.change_7d ?? 0) > 0)
    && (!q || `${r.name} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q)));
  out.sort((a, b) => {
    const x = a[sortKey], y = b[sortKey];
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sortDir;
  });
  return out;
}
const verdictBadge = (r) =>
  `<span class="badge verdict-${r.verdict}">${r.verdict.toUpperCase()} ${r.usd_per_hour >= 0 ? '+' : '−'}$${Math.abs(r.usd_per_hour).toFixed(2)}/h</span>`;
function render() {
  const list = visible();
  $('count').textContent = `${list.length} of ${rows.length} shown`;
  $('rows').innerHTML = list.slice(0, 80).map((r) => `<tr data-slug="${esc(r.slug)}" tabindex="0">
    <td class="rank">${r.rank}<div class="sub">p10–p90 ${r.rank_p10}–${r.rank_p90}</div></td>
    <td><div class="name">${esc(r.name)}</div><div class="sub">${esc(r.category)} · ${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ' +' + (r.chains.length - 3) : ''}</div></td>
    <td><div class="money">${money(r.implied_value_usd)}</div>
      <div class="bar"><i style="width:${Math.max(2, Math.round(100 * Math.sqrt(r.implied_value_usd / maxImplied)))}%"></i></div></td>
    <td>${money(r.tvl_usd)}</td>
    <td class="${r.change_7d === null ? 'flat' : r.change_7d >= 0 ? 'up' : 'down'}">${r.change_7d === null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'}</td>
    <td>${verdictBadge(r)}</td>
    <td><div class="conf"><span>${Math.round(r.launch_propensity * 100)}%</span><div class="bar"><i style="width:${Math.round(r.launch_propensity * 100)}%"></i></div></div></td>
    <td><span class="badge ${r.segment}">${r.segment === 'watchlist' ? 'WATCHLIST' : 'EARLY'}</span></td></tr>`).join('');
  $('note').textContent = list.length > 80
    ? `Showing the first 80 of ${list.length}; search or filter to narrow. Click any row for its value waterfall, farm economics and plan.`
    : 'Click any row for its value waterfall, farm economics and plan.';
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => openDetail(tr.dataset.slug));
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDetail(tr.dataset.slug); });
  }
}
function openDetail(slug) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  const e = r.farm_economics;
  $('detail-body').innerHTML = `
    <span class="badge ${r.segment}">${r.segment === 'watchlist' ? 'WATCHLIST' : 'EARLY FIND'} · RANK #${r.rank} (BOOTSTRAP p10–p90 ${r.rank_p10}–${r.rank_p90})</span>
    <h2>${esc(r.name)}</h2>
    <div class="sub">${esc(r.category)} · records no token in the ${meta.as_of} snapshot · launch propensity ${Math.round(r.launch_propensity * 100)}% · confidence ${r.confidence}/100</div>
    <div class="big">${money(r.implied_value_usd)}</div>
    <div class="sub">implied launch value if it issued at peer valuations today</div>
    <div class="waterfall">
      <div><span>TVL in snapshot</span><b>${money(r.tvl_usd)}</b></div>
      <div><span>× blended multiple (90% size curve ${r.size_curve_multiple}× + 10% category ${r.category_multiple}× from ${r.peer_count} clean peers)</span><b>${r.peer_multiple}×</b></div>
      <div><span>context: momentum (7d TVL ${r.change_7d === null ? 'unreported' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'})</span><b>${r.momentum}×</b></div>
      <div><span>context: seasoning (${r.age_years === null ? 'listing date unknown' : r.age_years.toFixed(1) + ' years, no token'})</span><b>${r.seasoning}×</b></div>
      <div><span>context: breadth (${r.chains.length} chain${r.chains.length === 1 ? '' : 's'})</span><b>${r.breadth}×</b></div>
      <div><span>= implied value</span><b>${money(r.implied_value_usd)}</b></div>
    </div>
    <h3>Farm verdict — costed in $/hour</h3>
    <p>${verdictBadge(r)}</p>
    <div class="waterfall">
      <div><span>Ticket / duration / active time</span><b>$${e.ticket_usd.toLocaleString('en-US')} · ${e.weeks} wks · ${e.hours} h</b></div>
      <div><span>Gas + carry (6%/yr) + fees</span><b>$${e.gas_usd} + $${e.carry_usd} + $${e.fees_usd} = $${e.total_cost_usd}</b></div>
      <div><span>Expected value (propensity × 10% pool × pro-rata share)</span><b>$${e.expected_value_usd}</b></div>
      <div><span>Net / per hour</span><b>$${e.net_usd} · $${e.usd_per_hour.toFixed(2)}/h</b></div>
    </div>
    <h3>Chains</h3><div class="chips">${r.chains.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>
    <h3>Farm plan — concrete steps, costed</h3>
    <ol class="farm">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <h3>What would change the call</h3>
    <p class="sub">A token announcement ends the farm and starts the claim window; a 30% TVL drawdown, a security
    incident, or a points program that excludes your region each cut this rank. The bootstrap range
    (#${r.rank_p10}–#${r.rank_p90}) says how much of the rank is peer-multiple noise. Re-check official channels weekly.</p>`;
  $('detail').hidden = false; $('scrim').hidden = false;
}
function closeDetail() { $('detail').hidden = true; $('scrim').hidden = true; }
$('close').addEventListener('click', closeDetail);
$('scrim').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });
for (const id of ['q', 'segment', 'verdict', 'category', 'chain', 'rising']) $(id).addEventListener('input', render);
for (const th of document.querySelectorAll('th[data-sort]')) {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (sortKey === key) sortDir *= -1;
    else { sortKey = key; sortDir = key === 'name' || key === 'rank' ? 1 : -1; }
    render();
  });
}
render();
// Deep links for screenshots and sharing: #detail=<slug> opens a protocol,
// #filter=<segment> / #verdict=<verdict> preselect filters. No network, hash only.
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.get('filter')) { $('segment').value = hash.get('filter'); render(); }
if (hash.get('verdict')) { $('verdict').value = hash.get('verdict'); render(); }
if (hash.get('rising')) { $('rising').checked = true; render(); }
if (hash.get('detail')) openDetail(hash.get('detail'));
