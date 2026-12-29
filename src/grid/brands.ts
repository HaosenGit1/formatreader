/**
 * brands.html — internal map of wind farms in North America (US, Canada, Mexico, Central America incl.
 * Panama, Caribbean) by turbine brand: operating (turbine databases: USWTDB, NRCan, OpenStreetMap),
 * under construction and planned (EIA-860M, with the brand only where an order was announced:
 * scripts/grid-orders.json, every entry with its source). For Goldwind and its competitors.
 * Also the repowering view (farms 15+ years old); planned projects without a known brand are on grid.html.
 */
import '../style.css';
import './grid.css';
import * as L from 'leaflet';
import { h } from '../core/dom';

import { areaOf, baseMap, chip, css, exportCsv, fmt, header, legendControl, legendDot, loadData, pct, pop, radius, saveArea, savedArea, stat, t, table, twoLine, where, type Area, type Data } from './shared';

/** One wind farm on this page. status: op operating, build under construction, plan planned. */
interface Site { name: string; brand: string; brands: string; model: string; status: 'op' | 'build' | 'plan'; mw: number; lat: number; lon: number; country: string; state: string; owner: string; year: string; source: string; url: string; turbines: number }

const FOCUS = 'Goldwind';
/** Map hues in fixed order (a map compares every pair, so three hues at most); Goldwind is a dark diamond; the rest gray. */
const MAP_BRANDS = ['GE Vernova', 'Vestas', 'Siemens Gamesa'];
const CHART_BRANDS = ['GE Vernova', 'Vestas', 'Siemens Gamesa', 'Nordex', 'Goldwind'];
const UNKNOWN = 'Unknown';

const state = {
  tab: 'overview' as 'overview' | 'sites',
  q: '',
  area: savedArea(),
  st: '',
  brand: '', // '' all brands; otherwise only this one
  status: { op: true, build: true, plan: true } as Record<Site['status'], boolean>,
  unknown: false, // show sites whose brand isn't public
  oldOnly: false, // operating farms 15+ years old (repowering)
  selected: null as string | null,
  sort: { overview: { key: 'op' }, sites: { key: 'mw' }, detail: { key: 'mw' } },
};

let D: Data;
let sites: Site[] = [];
const brandColor = (b: string) => (MAP_BRANDS.includes(b) ? css(`--series-${MAP_BRANDS.indexOf(b) + 1}`, '#257de0') : b === FOCUS ? css('--fg', '#1c1c1f') : css('--series-other', '#a3a7ae'));
/** Goldwind wears the text ink in the chart too, so it reads the same as its diamonds on the map. */
const chartColor = (b: string) => (b === FOCUS ? css('--fg', '#1c1c1f') : CHART_BRANDS.includes(b) ? css(`--series-${CHART_BRANDS.indexOf(b) + 1}`, '#257de0') : css('--series-other', '#a3a7ae'));
const statusLabel = (s: Site['status']) => t(s === 'op' ? 'stOp' : s === 'build' ? 'stBuild' : 'stPlan');
const brandLabel = (b: string) => (b === UNKNOWN ? t('brandUnknown') : b);

function prepare() {
  const co = (i: number) => D.companies[i]?.[1] ?? '';
  sites = D.operating.map((o) => ({ name: o[1], brand: o[17] || UNKNOWN, brands: o[9], model: o[10], status: 'op' as const, mw: o[5], lat: o[3], lon: o[4], country: o[16], state: o[2], owner: co(o[0]), year: String(o[6] || ''), source: o[18] ? t('srcOrder') : o[16] === 'US' ? 'USWTDB / EIA' : o[16] === 'CA' ? 'NRCan' : 'OpenStreetMap', url: o[18] ?? '', turbines: o[11] }));
  const orders = new Map(D.orders.filter((o) => o[11]).map((o) => [o[11], o]));
  const used = new Set<number>();
  for (const p of D.planned) {
    const o = orders.get(p[11]);
    if (o) used.add(p[11]);
    const status = ['U', 'V', 'TS'].includes(p[7]) ? 'build' : 'plan';
    sites.push({ name: p[1], brand: o?.[0] || UNKNOWN, brands: o?.[0] ?? '', model: o?.[1] ?? '', status, mw: p[6], lat: p[4], lon: p[5], country: 'US', state: p[2], owner: co(p[0]), year: p[8], source: o ? t('srcOrder') : 'EIA-860M', url: o?.[10] ?? '', turbines: 0 });
  }
  // Announced orders for projects EIA doesn't list (Canada, Mexico, Central America, or not reported yet).
  for (const o of D.orders) {
    if (o[11] && used.has(o[11])) continue;
    sites.push({ name: o[2], brand: o[0], brands: o[0], model: o[1], status: o[8] as Site['status'], mw: o[7], lat: o[5], lon: o[6], country: o[3], state: o[4], owner: o[12], year: o[9], source: t('srcOrder'), url: o[10], turbines: 0 });
  }
}

const textMatch = (...parts: string[]) => !state.q || parts.some((p) => p && p.toLowerCase().includes(state.q));
const placeOk = (s: Site) => (state.area === 'all' || areaOf(s.country) === state.area) && (!state.st || s.state === state.st);
const brandOk = (s: Site) => (state.selected ? s.brands.includes(state.selected) || s.brand === state.selected : state.brand ? s.brand === state.brand || s.brands.includes(state.brand) : true);
const isOld = (s: Site) => s.status === 'op' && Number(s.year) > 0 && Number(s.year) <= D.asOf.year - 15;
const siteRows = () => sites.filter((s) => (state.oldOnly ? isOld(s) : state.status[s.status]) && (state.unknown || s.brand !== UNKNOWN || state.selected) && brandOk(s) && placeOk(s) && textMatch(s.name, s.owner, s.brand, s.model, s.state));

// ---------- map ----------
let map: L.Map;
let legendEl: HTMLElement;
const renderer = L.canvas({ padding: 0.3 });
const layer = L.layerGroup();
const diamond = (size: number, color: string, ring: string, hollow: boolean) =>
  L.divIcon({ className: 'gr-diamond-icon', iconSize: [size, size], html: `<span class="gr-diamond" style="width:${size}px;height:${size}px;background:${hollow ? 'transparent' : color};border-color:${hollow ? color : ring}"></span>` });

function drawMap(fit = false) {
  layer.clearLayers();
  const bounds = L.latLngBounds([]);
  const surface = css('--surface', '#fff');
  const one = state.selected ?? state.brand;
  const rows = siteRows().sort((a, b) => (a.brand === FOCUS ? 1 : 0) - (b.brand === FOCUS ? 1 : 0) || b.mw - a.mw);
  for (const s of rows) {
    const c = one ? (one === FOCUS ? css('--fg', '#1c1c1f') : css('--series-1', '#257de0')) : brandColor(s.brand);
    const r = radius(s.mw, s.status === 'op' ? 2 : 4);
    const tip = `${s.name} · ${fmt(s.mw)} MW · ${brandLabel(s.brand)} · ${statusLabel(s.status)}`;
    const body = () => pop([h('b', {}, s.name), `${statusLabel(s.status)} · ${fmt(s.mw)} MW${s.turbines ? ` · ${s.turbines} ${t('turbines')}` : ''}`, `${t('brand')}: ${s.brands || brandLabel(s.brand)}`, s.model && `${t('model')}: ${s.model}`, where(s.state, s.country !== 'US' ? s.country : ''), s.owner && `${t('companyShort')}: ${s.owner}`, s.year && `${s.status === 'op' ? t('since') : t('due')}: ${s.year}`, s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener' }, `${t('source')}: ${s.source} ↗`) : `${t('source')}: ${s.source}`]);
    let m: L.Layer & { getLatLng(): L.LatLng };
    if (s.brand === FOCUS && !one) {
      m = L.marker([s.lat, s.lon], { icon: diamond(Math.max(9, r * 1.8), c, surface, s.status === 'plan'), zIndexOffset: 1000 });
    } else {
      // Operating: filled. Under construction: filled with a thick ring. Planned: ring only.
      m = L.circleMarker([s.lat, s.lon], { renderer, radius: r, color: s.status === 'op' ? surface : c, weight: s.status === 'op' ? 1 : s.status === 'build' ? 3 : 2, fillColor: c, fillOpacity: s.status === 'plan' ? 0.1 : s.brand === UNKNOWN && !one ? 0.35 : 0.8 });
    }
    m.bindTooltip(tip);
    m.bindPopup(body);
    m.addTo(layer);
    bounds.extend(m.getLatLng());
  }
  if (fit && bounds.isValid()) map.fitBounds(bounds.pad(0.08), { maxZoom: 8 });
  const parts: Node[] = [h('b', {}, t('brand'))];
  if (one) parts.push(legendDot(one === FOCUS ? css('--fg', '#1c1c1f') : css('--series-1', '#257de0'), one));
  else parts.push(...MAP_BRANDS.map((b) => legendDot(brandColor(b), b)), h('div', { class: 'gr-leg-row' }, h('span', { class: 'gr-diamond gr-diamond-leg', style: `background:${css('--fg', '#1c1c1f')}` }), FOCUS), legendDot(css('--series-other', '#a3a7ae'), t('otherMakers')));
  parts.push(h('b', {}, t('stage')), legendDot(css('--muted', '#6b6b73'), t('stOp')), h('div', { class: 'gr-leg-row' }, h('span', { class: 'gr-dot gr-dot-thick', style: `background:${css('--muted', '#6b6b73')};border-color:${css('--muted', '#6b6b73')}` }), t('stBuild')), legendDot(css('--muted', '#6b6b73'), t('stPlan'), true), h('div', { class: 'gr-leg-note' }, t('legSize')));
  legendEl.replaceChildren(...parts);
}

// ---------- side panel ----------
const side = document.getElementById('side')!;
const select = (b: string | null) => { state.selected = b; map.closePopup(); render(true); };

interface BrandRow { name: string; op: number; build: number; plan: number; opN: number; recent: number; share: number; recentShare: number; models: string }
function brandRows(): BrandRow[] {
  const by = new Map<string, BrandRow>();
  const rows = sites.filter((s) => placeOk(s) && s.brand !== UNKNOWN);
  for (const s of rows) {
    const r = by.get(s.brand) ?? { name: s.brand, op: 0, build: 0, plan: 0, opN: 0, recent: 0, share: 0, recentShare: 0, models: '' };
    r[s.status] += s.mw;
    if (s.status === 'op') r.opN++;
    by.set(s.brand, r);
  }
  const oem = new Map(D.oems.map((o) => [o[0], o]));
  const out = [...by.values()];
  const totalOp = out.reduce((s, r) => s + r.op, 0);
  const recentTotal = D.oems.reduce((s, o) => s + o[9], 0);
  for (const r of out) {
    const o = oem.get(r.name);
    r.share = totalOp ? r.op / totalOp : 0;
    r.recent = o?.[9] ?? 0;
    r.recentShare = recentTotal ? r.recent / recentTotal : 0;
    r.models = o ? o[7].slice(0, 3).map((m) => m[0].replace(r.name + ' ', '')).join(', ') : '';
  }
  return out.filter((r) => textMatch(r.name, r.models));
}

function chart(): HTMLElement {
  // New capacity per year by brand, US + Canada (turbine databases). Stacked bars in fixed slot order, "Other" last.
  const year = D.asOf.year;
  const years = Array.from({ length: year - 2000 + 1 }, (_, i) => 2000 + i);
  const series = [...CHART_BRANDS, 'other'];
  const val = (b: string, y: number) => (b === 'other' ? D.oems.filter((x) => !CHART_BRANDS.includes(x[0])).reduce((s, x) => s + (x[4][y] ?? 0), 0) : D.oems.find((x) => x[0] === b)?.[4][y] ?? 0);
  const stacks = years.map((y) => series.map((b) => val(b, y)));
  const max = Math.max(1, ...stacks.map((s) => s.reduce((a, b) => a + b, 0)));
  const W = 580, H = 190, padL = 38, padB = 18, padT = 6;
  const bw = (W - padL) / years.length;
  const ySc = (v: number) => ((H - padB - padT) * v) / max;
  const step = max > 12000 ? 5000 : max > 6000 ? 2000 : 1000;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'gr-chart');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('chartTitle'));
  const el = (tag: string, attrs: Record<string, string | number>, text?: string) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text) e.textContent = text;
    svg.append(e);
    return e;
  };
  for (let v = 0; v <= max; v += step) {
    const y = H - padB - ySc(v);
    el('line', { x1: padL, x2: W, y1: y, y2: y, class: 'gr-grid' });
    el('text', { x: padL - 4, y: y + 3, class: 'gr-axis', 'text-anchor': 'end' }, v ? `${v / 1000} GW` : '0');
  }
  const tip = h('div', { class: 'gr-tip', hidden: true });
  years.forEach((y, i) => {
    let acc = 0;
    const x = padL + i * bw + 1;
    stacks[i].forEach((v, s) => {
      if (v <= 0) return;
      const hgt = ySc(v);
      // 1px surface gap between stacked segments
      el('rect', { x, y: H - padB - acc - hgt, width: Math.max(1, bw - 2), height: Math.max(0.5, hgt - (acc ? 1 : 0)), fill: chartColor(series[s]) });
      acc += hgt;
    });
    if (y % 5 === 0) el('text', { x: x + bw / 2, y: H - 4, class: 'gr-axis', 'text-anchor': 'middle' }, String(y));
    const hit = el('rect', { x: padL + i * bw, y: padT, width: bw, height: H - padB - padT, fill: 'transparent', class: 'gr-hit' });
    hit.addEventListener('mouseenter', () => {
      const total = stacks[i].reduce((a, b) => a + b, 0);
      tip.replaceChildren(h('b', {}, `${y} · ${fmt(total)} MW`), ...series.map((b, s) => (stacks[i][s] > 0 ? h('div', { class: 'gr-leg-row' }, h('span', { class: 'gr-dot', style: `background:${chartColor(b)};border-color:${chartColor(b)}` }), `${b === 'other' ? t('otherMakers') : b}: ${fmt(stacks[i][s])} MW (${pct(total ? stacks[i][s] / total : 0)})`) : '')));
      tip.hidden = false;
      const left = ((padL + i * bw) / W) * 100;
      tip.style.left = left > 55 ? '' : `${left + 4}%`;
      tip.style.right = left > 55 ? `${100 - left + 1}%` : '';
    });
    hit.addEventListener('mouseleave', () => (tip.hidden = true));
  });
  const legend = h('div', { class: 'gr-chart-legend' }, ...series.map((b) => h('span', { class: 'gr-leg-row' }, h('span', { class: 'gr-dot', style: `background:${chartColor(b)};border-color:${chartColor(b)}` }), b === 'other' ? t('otherMakers') : b)));
  return h('div', { class: 'gr-chart-box' }, h('div', { class: 'gr-chart-title' }, t('chartTitle')), legend, h('div', { class: 'gr-chart-wrap' }, svg as unknown as HTMLElement, tip));
}

function overview() {
  const known = sites.filter((s) => s.status !== 'op' && placeOk(s));
  const knownMw = known.filter((s) => s.brand !== UNKNOWN).reduce((a, s) => a + s.mw, 0);
  const allMw = known.reduce((a, s) => a + s.mw, 0);
  return h('div', {},
    chart(),
    table(brandRows(), [
      { key: 'name', label: t('brand'), get: (r) => r.name, cell: (r) => twoLine(r.name, r.models) },
      { key: 'op', label: t('stOpMw'), num: true, get: (r) => r.op },
      { key: 'share', label: t('share'), num: true, get: (r) => r.share, cell: (r) => pct(r.share) },
      { key: 'recentShare', label: t('recentShare'), num: true, get: (r) => r.recentShare, cell: (r) => (r.recent ? pct(r.recentShare) : '–') },
      { key: 'build', label: t('stBuildMw'), num: true, get: (r) => r.build, cell: (r) => (r.build ? fmt(r.build) : '–') },
      { key: 'plan', label: t('stPlanMw'), num: true, get: (r) => r.plan, cell: (r) => (r.plan ? fmt(r.plan) : '–') },
    ], state.sort.overview, renderList, (r) => select(r.name)),
    h('p', { class: 'gr-note gr-pad' }, `${t('brandKnownNote')} ${fmt(knownMw)} / ${fmt(allMw)} MW (${pct(allMw ? knownMw / allMw : 0)}).`),
    h('p', { class: 'gr-note gr-pad' }, t('oemNote')),
  );
}

function sitesTable(rows = siteRows(), exportable = true) {
  return table(rows, [
    { key: 'name', label: t('plant'), get: (s) => s.name, cell: (s) => twoLine(s.name, where(s.owner, s.state, s.country !== 'US' ? s.country : '')) },
    { key: 'mw', label: 'MW', num: true, get: (s) => s.mw },
    { key: 'brand', label: t('brand'), get: (s) => s.brand, cell: (s) => h('span', {}, h('span', { class: 'gr-name' }, brandLabel(s.brand)), h('span', { class: 'gr-sub' }, s.model)) },
    { key: 'status', label: t('stage'), get: (s) => ['plan', 'build', 'op'].indexOf(s.status), cell: (s) => chip(statusLabel(s.status), s.status === 'op' ? css('--muted', '#6b6b73') : s.status === 'build' ? css('--gr-hot', '#e4572e') : css('--gr-early', '#2f5bea')) },
    { key: 'year', label: t('yearCol'), get: (s) => s.year },
  ], state.sort.sites, renderList, (s) => map.setView([s.lat, s.lon], 9), 300, exportable);
}

function brandDetail(name: string) {
  const o = D.oems.find((x) => x[0] === name);
  const mine = sites.filter((s) => (s.brand === name || s.brands.includes(name)) && placeOk(s));
  const sum = (st: Site['status']) => mine.filter((s) => s.status === st).reduce((a, s) => a + s.mw, 0);
  const total = D.oems.reduce((s, x) => s + x[1], 0);
  return h('div', { class: 'gr-detail' },
    h('button', { class: 'gr-back', type: 'button', onclick: () => select(null) }, `‹ ${t('back')}`),
    h('h2', {}, name),
    h('div', { class: 'gr-stats' }, stat(t('stOpMw'), fmt(sum('op'))), stat(t('stBuildMw'), fmt(sum('build'))), stat(t('stPlanMw'), fmt(sum('plan'))), stat(t('share'), o ? pct(o[1] / total) : '–')),
    o ? h('p', {}, `${t('turbines')}: ${fmt(o[2])} · ${t('recentMw')}: ${fmt(o[9])} MW · ${t('oldMw')}: ${fmt(o[8])} MW`) : null,
    o ? h('h3', {}, t('topModels')) : null,
    o ? h('p', { class: 'gr-sub' }, o[7].map(([m, n]) => `${m.replace(name + ' ', '')} (${fmt(n)})`).join(' · ')) : null,
    o ? h('h3', {}, t('topStates')) : null,
    o ? h('p', { class: 'gr-sub' }, o[5].map(([s, mw]) => `${s.replace(/^US:/, '').replace(/^CA:/, 'CA·')} ${fmt(mw)}`).join(' · ') + ' MW') : null,
    o?.[6].length ? h('h3', {}, t('topCustomers')) : null,
    o?.[6].length ? h('p', { class: 'gr-sub' }, o[6].map(([co, mw]) => `${D.companies[co][1]} ${fmt(mw)} MW`).join(' · ')) : null,
    h('h3', {}, `${t('plantsWord')} (${mine.length})`),
    sitesTable(mine),
  );
}

function render(fit = false) {
  header('brandsTitle', { href: 'grid.html', key: 'toMarket' }, `${t('updated')} ${D.asOf.built}`);
  const statesIn = [...new Set(sites.filter((s) => state.area === 'all' || areaOf(s.country) === state.area).map((s) => s.state))].filter(Boolean).sort();
  const search = h('input', { class: 'gr-search', type: 'search', placeholder: t('searchBrands'), value: state.q });
  search.addEventListener('input', () => { state.q = search.value.trim().toLowerCase(); renderList(); drawMap(); });
  const areaSel = h('select', { class: 'gr-sel', onchange: (e) => { state.area = (e.target as HTMLSelectElement).value as Area; saveArea(state.area); state.st = ''; render(true); } }, ...(['all', 'US', 'CA', 'MX', 'CAR'] as Area[]).map((a) => h('option', { value: a, selected: a === state.area }, t(`area_${a}`))));
  const stSel = h('select', { class: 'gr-sel', onchange: (e) => { state.st = (e.target as HTMLSelectElement).value; render(true); } }, h('option', { value: '' }, t('allStates')), ...statesIn.map((s) => h('option', { value: s, selected: s === state.st }, s)));
  const brands = [...new Set([...CHART_BRANDS, ...D.oems.map((o) => o[0]), ...D.orders.map((o) => o[0])])].filter((b) => b !== UNKNOWN);
  const brandSel = h('select', { class: 'gr-sel', onchange: (e) => { state.brand = (e.target as HTMLSelectElement).value; render(true); } }, h('option', { value: '' }, t('allMakers')), ...brands.map((b) => h('option', { value: b, selected: b === state.brand }, b)));
  const check = (k: Site['status'], label: string) => h('label', { class: 'gr-check' }, h('input', { type: 'checkbox', checked: state.status[k], onchange: (e) => { state.status[k] = (e.target as HTMLInputElement).checked; render(); } }), label);
  const unknown = h('label', { class: 'gr-check' }, h('input', { type: 'checkbox', checked: state.unknown, onchange: (e) => { state.unknown = (e.target as HTMLInputElement).checked; render(); } }), t('showUnknown'));
  const old = h('label', { class: 'gr-check' }, h('input', { type: 'checkbox', checked: state.oldOnly, onchange: (e) => { state.oldOnly = (e.target as HTMLInputElement).checked; if (state.oldOnly) { state.tab = 'sites'; state.selected = null; } render(true); } }), t('oldOnly'));
  side.replaceChildren(
    h('div', { class: 'gr-filters' },
      h('div', { class: 'gr-row' }, search),
      h('div', { class: 'gr-row' }, areaSel, stSel, brandSel, h('button', { class: 'btn gr-export', type: 'button', onclick: () => exportCsv(`wind-brands-${state.selected ?? state.tab}-${D.asOf.built}`) }, t('export'))),
      h('div', { class: 'gr-row gr-layers' }, check('op', t('stOp')), check('build', t('stBuild')), check('plan', t('stPlan')), unknown, old),
    ),
    h('nav', { class: 'gr-tabs' }, ...([['overview', t('tabBrands')], ['sites', t('tabSites')]] as const).map(([k, label]) => h('button', { type: 'button', class: k === state.tab && !state.selected ? 'on' : '', onclick: () => { state.tab = k; state.selected = null; render(true); } }, label))),
    h('div', { class: 'gr-list', id: 'list' }),
    h('footer', { class: 'gr-foot' }, h('div', {}, `${t('sources')} USWTDB ${D.asOf.uswtdb} · NRCan ${D.asOf.cawtdb} · OpenStreetMap ${D.asOf.osm} · EIA-860M ${D.asOf.eia} · ${t('srcOrder')} ${D.asOf.orders}`), h('div', {}, t('brandsCaveat'))),
  );
  renderList();
  drawMap(fit);
}

function renderList() {
  document.getElementById('list')!.replaceChildren(state.selected ? brandDetail(state.selected) : state.tab === 'overview' ? overview() : sitesTable());
}

(async () => {
  side.textContent = '…';
  D = await loadData();
  prepare();
  map = await baseMap('map');
  layer.addTo(map);
  legendEl = legendControl(map);
  render(true);
})();
