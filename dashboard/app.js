// Fajar Radar dashboard: renders window.RADAR (written by main.ts) with no network.
// Board, filters, sortable columns and a per-protocol detail drawer with the full
// value waterfall and farm plan. Clicking a row opens its detail.
'use strict';
const { meta, rows } = window.RADAR;
const $ = (id) => document.getElementById(id);
const money = (v) => v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B'
  : v >= 1e6 ? '$' + (v / 1e6).toFixed(v >= 1e8 ? 0 : 1) + 'M'
  : v >= 1e3 ? '$' + Math.round(v / 1e3) + 'K' : '$' + v;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const maxImplied = rows[0].implied_value_usd;

$('lede').textContent = `Every protocol in the sealed DefiLlama snapshot of ${meta.as_of} that records no token, `
  + `ranked by what its token would be worth if it launched at peer valuations today — and exactly how to farm it before it does.`;
$('kpis').innerHTML = [
  [`<em>${rows.length}</em>`, 'pre-token protocols ranked'],
  [`<em>${meta.watchlist}</em>`, 'watchlist covered, none missing'],
  [`<em>${meta.early_count}</em>`, 'early finds beyond the watchlist'],
  [`<em>${money(meta.total_implied)}</em>`, 'combined implied launch value'],
].map(([b, s]) => `<div class="kpi"><b>${b}</b><span>${s}</span></div>`).join('');
$('formula').innerHTML = `<b>Implied value = TVL × peer multiple × momentum × seasoning × breadth.</b> `
  + `Peer multiple: median market-cap/TVL of same-category protocols whose token already trades `
  + `(global median ${meta.global_multiple}× from ${meta.peer_sample} traded peers). `
  + `${meta.live_count} live-token protocols are set aside, never ranked.`;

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
  const rising = $('rising').checked;
  const out = rows.filter((r) =>
    (seg === 'all' || r.segment === seg)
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
function render() {
  const list = visible();
  $('count').textContent = `${list.length} of ${rows.length} shown`;
  $('rows').innerHTML = list.slice(0, 80).map((r) => `<tr data-slug="${esc(r.slug)}" tabindex="0">
    <td class="rank">${r.rank}</td>
    <td><div class="name">${esc(r.name)}</div><div class="sub">${esc(r.category)} · ${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ' +' + (r.chains.length - 3) : ''}</div></td>
    <td><div class="money">${money(r.implied_value_usd)}</div>
      <div class="bar"><i style="width:${Math.max(2, Math.round(100 * Math.sqrt(r.implied_value_usd / maxImplied)))}%"></i></div></td>
    <td>${money(r.tvl_usd)}</td>
    <td class="${r.change_7d === null ? 'flat' : r.change_7d >= 0 ? 'up' : 'down'}">${r.change_7d === null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'}</td>
    <td>${r.age_years === null ? 'unknown' : r.age_years.toFixed(1) + ' yrs'}</td>
    <td><div class="conf"><span>${r.confidence}</span><div class="bar"><i style="width:${r.confidence}%"></i></div></div></td>
    <td><span class="badge ${r.segment}">${r.segment === 'watchlist' ? 'WATCHLIST' : 'EARLY'}</span></td></tr>`).join('');
  $('note').textContent = list.length > 80
    ? `Showing the first 80 of ${list.length}; search or filter to narrow. Click any row for its value waterfall and farm plan.`
    : 'Click any row for its value waterfall and farm plan.';
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => openDetail(tr.dataset.slug));
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDetail(tr.dataset.slug); });
  }
}
function openDetail(slug) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  $('detail-body').innerHTML = `
    <span class="badge ${r.segment}">${r.segment === 'watchlist' ? 'WATCHLIST' : 'EARLY FIND'} · RANK #${r.rank}</span>
    <h2>${esc(r.name)}</h2>
    <div class="sub">${esc(r.category)} · records no token in the ${meta.as_of} snapshot · confidence ${r.confidence}/100</div>
    <div class="big">${money(r.implied_value_usd)}</div>
    <div class="sub">implied launch value if it issued at peer valuations today</div>
    <div class="waterfall">
      <div><span>TVL in snapshot</span><b>${money(r.tvl_usd)}</b></div>
      <div><span>× peer multiple (${r.peer_count >= 3 ? r.peer_count + ' traded ' + esc(r.category) + ' peers' : 'global peer median'})</span><b>${r.peer_multiple}×</b></div>
      <div><span>× momentum (7d TVL ${r.change_7d === null ? 'unreported' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'})</span><b>${r.momentum}×</b></div>
      <div><span>× seasoning (${r.age_years === null ? 'listing date unknown' : r.age_years.toFixed(1) + ' years, no token'})</span><b>${r.seasoning}×</b></div>
      <div><span>× breadth (${r.chains.length} chain${r.chains.length === 1 ? '' : 's'})</span><b>${r.breadth}×</b></div>
      <div><span>= implied value</span><b>${money(r.implied_value_usd)}</b></div>
    </div>
    <h3>Chains</h3><div class="chips">${r.chains.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>
    <h3>Farm plan — concrete steps, costed</h3>
    <ol class="farm">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <h3>What would change the call</h3>
    <p class="sub">A token announcement ends the farm and starts the claim window; a 30% TVL drawdown, a security
    incident, or a points program that excludes your region each cut this rank. Re-check the official channels weekly.</p>`;
  $('detail').hidden = false; $('scrim').hidden = false;
}
function closeDetail() { $('detail').hidden = true; $('scrim').hidden = true; }
$('close').addEventListener('click', closeDetail);
$('scrim').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });
for (const id of ['q', 'segment', 'category', 'chain', 'rising']) $(id).addEventListener('input', render);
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
// #filter=<segment> preselects a segment. No network, hash only.
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.get('filter')) { $('segment').value = hash.get('filter'); render(); }
if (hash.get('rising')) { $('rising').checked = true; render(); }
if (hash.get('detail')) openDetail(hash.get('detail'));
