/**
 * grid.html — internal map of the North American wind market (US, Canada, Mexico, Central America
 * incl. Panama, Caribbean), for finding turbine buyers:
 *   Opportunities: planned projects (EIA-860M), active interconnection-queue requests, and in Canada the AESO
 *   connection list plus provincial procurements (scripts/grid-canada.json), by timing.
 *   Canada: open and upcoming procurements and the developers winning them. Customers; Data centers as new demand.
 * Operating farms (and repowering) are on the turbine brand page (brands.html), not repeated here.
 * Data is rebuilt every day by scripts/grid-data.mjs.
 */
import '../style.css';
import './grid.css';
import * as L from 'leaflet';
import { h } from '../core/dom';
import { CA_STATUS, PROV, REGION_NOTE, S, STAGE, sectorKind } from './strings';
import { areaOf, baseMap, chip, exportCsv, header, lang, legendControl, legendDot, loadData, pop, radius, saveArea, savedArea, stat, t, table, twoLine, where, css, fmt, type Area, type Data, type DataCenter, type Operating } from './shared';

type Kind = 'utility' | 'ipp' | 'other';
interface Agg { i: number; name: string; kind: Kind; country: string; plannedMw: number; buildingMw: number; operMw: number; oldMw: number; oems: string; states: string[] }
/** Timing of an opportunity: talk now, get in early, or probably too late (turbines likely chosen). */
type Timing = 'hot' | 'early' | 'late';
interface Opp { src: 'eia' | 'queue' | 'order'; name: string; who: string; co: number | null; country: string; url: string; state: string; county: string; lat: number; lon: number; mw: number; timing: Timing; stage: string; due: string; region: string; exact: boolean; offshore: boolean; brand: string; note: string }

type Tab = 'opps' | 'canada' | 'companies' | 'dc';
const state = {
  tab: 'opps' as Tab,
  q: '',
  area: savedArea(),
  st: '',
  kind: 'all' as 'all' | Kind,
  timing: { hot: true, early: true, late: false } as Record<Timing, boolean>,
  offshore: false,
  layers: { opps: true, dc: false },
  selected: null as number | null,
  sort: { opps: { key: 'mw' }, devs: { key: 'mw' }, companies: { key: 'plannedMw' }, dc: { key: 'mw' }, detail: { key: 'mw' }, detail2: { key: 'mw' } },
};

let D: Data;
let aggs: Agg[] = [];
let opps: Opp[] = [];
const TIMING_COLOR = (tm: Timing) => css(`--gr-${tm}`, tm === 'hot' ? '#e4572e' : tm === 'early' ? '#2f5bea' : '#9aa0a6');

function prepare() {
  aggs = D.companies.map((c, i) => ({ i, name: c[1], kind: sectorKind(c[2]), country: c[3], plannedMw: 0, buildingMw: 0, operMw: 0, oldMw: 0, oems: '', states: [] }));
  const st = aggs.map(() => new Set<string>());
  const oem = aggs.map(() => new Map<string, number>());
  for (const p of D.planned) {
    const a = aggs[p[0]];
    a.plannedMw += p[6];
    if (['U', 'V', 'TS'].includes(p[7])) a.buildingMw += p[6];
    st[p[0]].add(p[2]);
  }
  for (const o of D.operating) {
    const a = aggs[o[0]];
    a.operMw += o[5];
    a.oldMw += o[8];
    st[o[0]].add(o[2]);
    for (const m of o[9].split(' / ').filter(Boolean)) oem[o[0]].set(m, (oem[o[0]].get(m) ?? 0) + o[5]);
  }
  aggs.forEach((a, i) => {
    a.states = [...st[i]].sort();
    a.oems = [...oem[i].entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k]) => k).join(' / ');
  });
  const brandOf = new Map(D.orders.filter((o) => o[11]).map((o) => [o[11], o[0]]));
  const year = D.asOf.year;
  opps = [
    ...D.planned.map((p): Opp => {
      const brand = brandOf.get(p[11]) ?? '';
      // Under construction, or a turbine order already announced → probably too late.
      const timing: Timing = ['U', 'V', 'TS'].includes(p[7]) || brand ? 'late' : 'hot';
      return { src: 'eia', name: p[1], who: aggs[p[0]].name, co: p[0], country: 'US', url: '', state: p[2], county: p[3], lat: p[4], lon: p[5], mw: p[6], timing, stage: STAGE[p[7]]?.[lang] ?? p[7], due: p[8], region: 'EIA-860M', exact: true, offshore: !!p[10], brand, note: '' };
    }),
    ...D.queue.map((q): Opp => {
      const dueYear = Number(q[11].slice(0, 4)) || 0;
      // In study → early; agreement signed and more than a year out → talk now; building or due within a year → late.
      const timing: Timing = q[9] === 2 || (q[9] === 1 && dueYear && dueYear <= year) ? 'late' : q[9] === 1 ? 'hot' : 'early';
      const stage = CA_STATUS[q[8]]?.[lang] ?? (q[8] || t(q[9] === 2 ? 'qBuilding' : q[9] === 1 ? 'qIa' : 'qStudy'));
      return { src: 'queue', name: q[1], who: q[2], co: null, country: q[14] || 'US', url: q[15] || '', state: q[3], county: q[4], lat: q[5], lon: q[6], mw: q[7], timing, stage, due: q[11], region: q[0], exact: false, offshore: !!q[12], brand: '', note: q[16] ?? '' };
    }),
    // Announced orders that are in no list above (mostly outside the US): turbines chosen, so late.
    ...D.orders.filter((o) => !o[11]).map((o): Opp => ({ src: 'order', name: o[2], who: o[12], co: null, country: o[3], url: o[10], state: o[4], county: '', lat: o[5], lon: o[6], mw: o[7], timing: 'late', stage: t(o[8] === 'build' ? 'stBuild' : 'stPlan'), due: o[9], region: t('orderWord'), exact: false, offshore: false, brand: o[0], note: '' })),
  ];
}

// ---------- filters ----------
const textMatch = (...parts: string[]) => !state.q || parts.some((p) => p && p.toLowerCase().includes(state.q));
const kindOk = (co: number) => state.kind === 'all' || aggs[co].kind === state.kind;
const placeOk = (country: string, st: string) => (state.area === 'all' || areaOf(country) === state.area) && (!state.st || st === state.st);
const oppRows = () => opps.filter((o) => state.timing[o.timing] && (state.offshore || !o.offshore) && (state.selected === null || o.co === state.selected) && (o.co === null ? state.kind === 'all' || state.kind === 'ipp' : kindOk(o.co)) && placeOk(o.country, o.state) && textMatch(o.name, o.who, o.county, o.region));
const dcRows = () => (state.selected !== null ? [] : D.dcs.filter((d) => placeOk(d[9] || 'US', d[6]) && textMatch(d[0], d[1], d[8])));
const companyRows = () => aggs.filter((a) => a.name && (a.plannedMw > 0 || a.operMw > 0) && kindOk(a.i) && (state.area === 'all' || areaOf(a.country) === state.area) && (!state.st || a.states.includes(state.st)) && textMatch(a.name, a.oems));

// ---------- map ----------
let map: L.Map;
let legendEl: HTMLElement;
const renderer = L.canvas({ padding: 0.3 });
const layers = { dc: L.layerGroup(), opps: L.layerGroup() };
const coLink = (co: number) => (aggs[co]?.name ? h('button', { class: 'gr-linkbtn', type: 'button', onclick: () => selectCompany(co) }, `${aggs[co].name} ›`) : null);

function drawMap(fit = false) {
  for (const g of Object.values(layers)) g.clearLayers();
  const bounds = L.latLngBounds([]);
  const surface = css('--surface', '#fff');
  if (state.layers.dc) {
    const c = css('--gr-dc', '#0f9d8a');
    for (const d of dcRows()) {
      const m = L.circleMarker([d[4], d[5]], { renderer, radius: Math.min(22, radius(d[3] || 10) * 0.6), color: c, weight: 1, opacity: 0.7, fillColor: c, fillOpacity: d[2] === 'O' ? 0.08 : 0.25 });
      m.bindTooltip(`${d[0]} · ${d[3] ? fmt(d[3]) + ' MW' : '?'}`);
      m.bindPopup(() => pop([h('b', {}, d[0]), d[1] && `${t('developer')}: ${d[1]}`, `${S[`dc_${d[2]}` as keyof typeof S][lang]} · ${d[3] ? fmt(d[3]) + ' MW' : t('mwUnknown')}`, where(d[8], d[6]), d[7] && `${t('opens')}: ${d[7]}`]));
      m.addTo(layers.dc);
      if (state.tab === 'dc') bounds.extend(m.getLatLng());
    }
  }
  if (state.layers.opps) {
    for (const o of oppRows().sort((a, b) => b.mw - a.mw)) {
      const c = TIMING_COLOR(o.timing);
      // EIA projects (exact site): filled. Queue requests (placed at the county centre): ring.
      const m = L.circleMarker([o.lat, o.lon], { renderer, radius: radius(o.mw, 4), color: o.exact ? surface : c, weight: o.exact ? 1.5 : 2, fillColor: c, fillOpacity: o.exact ? 0.9 : 0.15 });
      m.bindTooltip(`${o.name} · ${fmt(o.mw)} MW · ${t(`t_${o.timing}`)}`);
      m.bindPopup(() => pop([h('b', {}, o.name), `${t(`t_${o.timing}`)} · ${o.stage}${o.offshore ? ` · ${t('offshore')}` : ''}`, `${o.mw ? fmt(o.mw) + ' MW' : t('mwUnknown')} · ${where(o.county, o.state)}${o.exact ? '' : ` (${t('approx')})`}`, o.who && `${o.src === 'eia' ? t('companyShort') : t('developer')}: ${o.who}`, o.brand && `${t('orderedBrand')}: ${o.brand}`, o.due && `${t('due')}: ${o.due}`, o.note && h('div', { class: 'gr-sub' }, o.note), srcLine(o), o.co !== null && coLink(o.co)]));
      m.addTo(layers.opps);
      if (state.tab !== 'dc' && (state.tab !== 'canada' || o.country === 'CA')) bounds.extend(m.getLatLng());
    }
  }
  if (fit && bounds.isValid()) map.fitBounds(bounds.pad(0.1), { maxZoom: 8 });
  const parts: Node[] = [];
  if (state.layers.opps) parts.push(h('b', {}, t('legOpps')), legendDot(TIMING_COLOR('hot'), t('t_hot')), legendDot(TIMING_COLOR('early'), t('t_early')), legendDot(TIMING_COLOR('late'), t('t_late')), h('div', { class: 'gr-leg-note' }, t('legFilledRing')));
  if (state.layers.dc) parts.push(h('b', {}, t('legDemand')), legendDot(css('--gr-dc', '#0f9d8a'), t('legDc')));
  parts.push(h('div', { class: 'gr-leg-note' }, t('legSize')));
  legendEl.replaceChildren(...parts);
}

// ---------- side panel ----------
const side = document.getElementById('side')!;
const setTab = (tab: Tab) => {
  state.tab = tab;
  state.selected = null;
  if (tab === 'canada' && state.area !== 'all' && state.area !== 'CA') { state.area = 'CA'; state.st = ''; }
  render(true);
};
function selectCompany(co: number | null) { state.selected = co; map.closePopup(); render(true); }
const kindLabel = (k: Kind) => t(k === 'utility' ? 'kindUtility' : k === 'ipp' ? 'kindIpp' : 'kindOther');
const ext = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
/** "Source: …" for a popup: queue name and date, or a link to the announcement for Canadian and order rows. */
const srcLine = (o: Opp) => (o.url ? h('div', {}, `${t('source')}: `, ext(o.url, o.src === 'queue' && D.asOf.queue[o.region] ? `${o.region} · ${D.asOf.queue[o.region]}` : o.region)) : `${t('source')}: ${o.region}${o.src === 'queue' ? ` ${t('queueWord')} · ${D.asOf.queue[o.region] ?? ''}` : ''}`);
const timingCell = (o: Opp) => h('span', {}, chip(t(`t_${o.timing}`), TIMING_COLOR(o.timing)), h('span', { class: 'gr-sub' }, o.brand ? `${o.stage} · ${o.brand}` : o.stage));

function oppsView() {
  const total = (tm: Timing) => opps.filter((o) => o.timing === tm && (state.offshore || !o.offshore) && placeOk(o.country, o.state)).reduce((s, o) => s + o.mw, 0);
  const offshore = h('label', { class: 'gr-check' }, h('input', { type: 'checkbox', checked: state.offshore, onchange: (e) => { state.offshore = (e.target as HTMLInputElement).checked; render(); } }), t('withOffshore'));
  const toggles = h('div', { class: 'gr-row gr-timing' }, ...(['hot', 'early', 'late'] as Timing[]).map((tm) => h('label', { class: 'gr-check' }, h('input', { type: 'checkbox', checked: state.timing[tm], onchange: (e) => { state.timing[tm] = (e.target as HTMLInputElement).checked; render(); } }), chip(t(`t_${tm}`), TIMING_COLOR(tm)), h('span', { class: 'gr-sub-inline' }, `${fmt(total(tm) / 1000)} GW`))), offshore);
  const usOnly = state.area === 'MX' || state.area === 'CAR' ? h('p', { class: 'gr-note' }, t('oppsUsOnly')) : state.area === 'CA' ? h('p', { class: 'gr-note' }, t('oppsCaNote')) : null;
  return h('div', {},
    h('div', { class: 'gr-explain' }, toggles, h('p', {}, t('oppExplain')), usOnly),
    table(oppRows(), [
      { key: 'name', label: t('project'), get: (o) => o.name, cell: (o) => twoLine(o.name, where(o.who, o.county, o.state)) },
      { key: 'mw', label: 'MW', num: true, get: (o) => o.mw },
      { key: 'timing', label: t('timing'), get: (o) => ['hot', 'early', 'late'].indexOf(o.timing), cell: timingCell },
      { key: 'due', label: t('due'), get: (o) => o.due },
      { key: 'region', label: t('source'), get: (o) => o.region, cell: (o) => (o.url ? ext(o.url, o.region) : h('span', { class: 'gr-sub' }, o.region)) },
    ], state.sort.opps, renderList, (o) => map.setView([o.lat, o.lon], o.exact ? 9 : 8)),
  );
}

/** Canada: the procurements to watch, then who is developing the Canadian pipeline. */
function canadaView() {
  const ca = opps.filter((o) => o.country === 'CA' && (state.offshore || !o.offshore) && (!state.st || o.state === state.st) && textMatch(o.name, o.who, o.county, o.region));
  const devs = new Map<string, { name: string; mw: number; n: number; provs: Set<string>; hot: number }>();
  for (const o of ca) {
    const name = (o.who.split(' · ')[0] || '').trim();
    if (!name || name === '—') continue; // developer not announced yet
    const d = devs.get(name) ?? { name, mw: 0, n: 0, provs: new Set(), hot: 0 };
    d.mw += o.mw;
    d.n++;
    d.provs.add(o.state);
    if (o.timing === 'hot') d.hot += o.mw;
    devs.set(name, d);
  }
  const procs = D.canada.procurements.filter((p) => !state.st || p.prov === state.st);
  const byProv = new Map<string, number>();
  for (const o of ca) byProv.set(o.state, (byProv.get(o.state) ?? 0) + o.mw);
  return h('div', {},
    h('div', { class: 'gr-stats' }, ...[...byProv.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p, mw]) => stat(PROV[p]?.[lang] ?? p, `${fmt(mw)} MW`))),
    h('h3', {}, t('caProcure')),
    h('ul', { class: 'gr-procs' }, ...procs.map((p) => h('li', {}, h('b', {}, `${p.prov} · `, ext(p.url, p.name)), h('div', {}, p.size), h('div', { class: 'gr-sub' }, p.dates), p.note ? h('div', { class: 'gr-sub' }, p.note) : ''))),
    h('h3', {}, t('caDevs')),
    table([...devs.values()], [
      { key: 'name', label: t('developer'), get: (d) => d.name, cell: (d) => twoLine(d.name, [...d.provs].sort().join(' ')) },
      { key: 'mw', label: 'MW', num: true, get: (d) => Math.round(d.mw) },
      { key: 'hot', label: t('t_hot'), num: true, get: (d) => Math.round(d.hot) },
      { key: 'n', label: t('projects'), num: true, get: (d) => d.n },
    ], state.sort.devs, renderList, (d) => { state.q = d.name.toLowerCase(); state.tab = 'opps'; render(true); }),
    h('p', { class: 'gr-note' }, t('caNote'), ` ${t('updated')} ${D.asOf.canada}.`),
  );
}

function companiesView() {
  return table(companyRows(), [
    { key: 'name', label: t('company'), get: (a) => a.name, cell: (a) => twoLine(a.name, `${kindLabel(a.kind)} · ${a.country !== 'US' ? a.country + ' · ' : ''}${a.states.slice(0, 6).join(' ')}${a.states.length > 6 ? ' …' : ''}`) },
    { key: 'plannedMw', label: t('plannedMw'), num: true, get: (a) => Math.round(a.plannedMw) },
    { key: 'operMw', label: t('operMw'), num: true, get: (a) => Math.round(a.operMw) },
    { key: 'oldMw', label: t('oldMw'), num: true, get: (a) => Math.round(a.oldMw) },
    { key: 'oems', label: t('oems'), get: (a) => a.oems, cell: (a) => h('span', { class: 'gr-sub' }, a.oems) },
  ], state.sort.companies, renderList, (a) => selectCompany(a.i));
}

function plantsTable(rows: Operating[], sort: { key: string }, exportable = true) {
  return table(rows, [
    { key: 'plant', label: t('plant'), get: (o) => o[1], cell: (o) => twoLine(o[1], where(aggs[o[0]].name, o[2], o[16] !== 'US' ? o[16] : '')) },
    { key: 'oldMw', label: t('oldMw'), num: true, get: (o) => o[8] },
    { key: 'mw', label: t('operMw'), num: true, get: (o) => o[5] },
    { key: 'first', label: t('since'), get: (o) => o[6], cell: (o) => String(o[6] || '') },
    { key: 'model', label: t('model'), get: (o) => o[10] || o[9], cell: (o) => h('span', { class: 'gr-sub' }, o[10] || o[9]) },
  ], sort, renderList, (o) => map.setView([o[3], o[4]], 9), 300, exportable);
}

function dcView() {
  return table<DataCenter>(dcRows(), [
    { key: 'name', label: t('dcName'), get: (d) => d[0], cell: (d) => twoLine(d[0], `${d[1] ? d[1] + ' · ' : ''}${where(d[8], d[6])}`) },
    { key: 'mw', label: 'MW', num: true, get: (d) => d[3] },
    { key: 'status', label: t('stage'), get: (d) => d[2], cell: (d) => S[`dc_${d[2]}` as keyof typeof S][lang] },
    { key: 'opens', label: t('opens'), get: (d) => d[7] },
  ], state.sort.dc, renderList, (d) => map.setView([d[4], d[5]], 9));
}

function companyDetail(co: number) {
  const a = aggs[co];
  const c = D.companies[co];
  const oper = D.operating.filter((o) => o[0] === co);
  const myOpps = opps.filter((o) => o.co === co);
  const q = encodeURIComponent(`"${a.name.replace(/,? (LLC|Inc\.?|LP|L\.P\.|Corp\.?)$/i, '')}"`);
  return h('div', { class: 'gr-detail' },
    h('button', { class: 'gr-back', type: 'button', onclick: () => selectCompany(null) }, `‹ ${t('back')}`),
    h('h2', {}, a.name),
    h('div', { class: 'gr-sub' }, `${kindLabel(a.kind)}${c[0] ? ` · EIA utility ${c[0]}` : ''} · ${a.country} · ${a.states.join(' ')}`),
    h('div', { class: 'gr-stats' }, stat(t('plannedMw'), fmt(a.plannedMw)), stat(t('buildingMw'), fmt(a.buildingMw)), stat(t('operMw'), fmt(a.operMw)), stat(t('oldMw'), fmt(a.oldMw))),
    a.oems ? h('p', {}, `${t('oems')}: ${a.oems}`) : null,
    h('p', { class: 'gr-links' }, h('a', { href: `https://www.google.com/search?q=${q}+wind`, target: '_blank', rel: 'noopener' }, t('searchWeb')), ' · ', h('a', { href: `https://www.linkedin.com/search/results/companies/?keywords=${q}`, target: '_blank', rel: 'noopener' }, 'LinkedIn')),
    myOpps.length ? h('h3', {}, `${t('tabOpps')} (${myOpps.length})`) : null,
    myOpps.length ? table(myOpps, [
      { key: 'name', label: t('project'), get: (o) => o.name, cell: (o) => twoLine(o.name, where(o.county, o.state)) },
      { key: 'mw', label: 'MW', num: true, get: (o) => o.mw },
      { key: 'timing', label: t('timing'), get: (o) => o.timing, cell: timingCell },
      { key: 'due', label: t('due'), get: (o) => o.due },
    ], state.sort.detail, renderList, (o) => map.setView([o.lat, o.lon], 9)) : null,
    oper.length ? h('h3', {}, `${t('operatingPlants')} (${oper.length})`) : null,
    oper.length ? plantsTable(oper, state.sort.detail2, !myOpps.length) : null,
    h('p', { class: 'gr-note' }, t('spvNote')),
  );
}

function render(fit = false) {
  header('title', { href: 'brands.html', key: 'toBrands' }, `${t('updated')} ${D.asOf.built} · EIA-860M ${D.asOf.eia}`);
  const statesIn = (area: Area) => [...new Set([...opps.filter((o) => area === 'all' || areaOf(o.country) === area).map((o) => o.state), ...D.operating.filter((o) => area === 'all' || areaOf(o[16]) === area).map((o) => o[2])])].filter(Boolean).sort();
  const tabs: [Tab, string][] = [['opps', t('tabOpps')], ['canada', t('tabCanada')], ['companies', t('tabCompanies')], ['dc', t('tabDc')]];
  const search = h('input', { class: 'gr-search', type: 'search', placeholder: t('search'), value: state.q });
  search.addEventListener('input', () => { state.q = search.value.trim().toLowerCase(); renderList(); drawMap(); });
  const areaSel = h('select', { class: 'gr-sel', onchange: (e) => { state.area = (e.target as HTMLSelectElement).value as Area; saveArea(state.area); state.st = ''; render(true); } }, ...(['all', 'US', 'CA', 'MX', 'CAR'] as Area[]).map((a) => h('option', { value: a, selected: a === state.area }, t(`area_${a}`))));
  const stSel = h('select', { class: 'gr-sel', onchange: (e) => { state.st = (e.target as HTMLSelectElement).value; render(true); } }, h('option', { value: '' }, t('allStates')), ...statesIn(state.area).map((s) => h('option', { value: s, selected: s === state.st }, s)));
  const kindSel = h('select', { class: 'gr-sel', onchange: (e) => { state.kind = (e.target as HTMLSelectElement).value as typeof state.kind; render(); } }, ...(['all', 'utility', 'ipp', 'other'] as const).map((k) => h('option', { value: k, selected: k === state.kind }, k === 'all' ? t('allKinds') : kindLabel(k))));
  const layer = (k: keyof typeof state.layers, label: string) => h('label', { class: 'gr-check' }, h('input', { type: 'checkbox', checked: state.layers[k], onchange: (e) => { state.layers[k] = (e.target as HTMLInputElement).checked; drawMap(); } }), label);
  side.replaceChildren(
    h('div', { class: 'gr-filters' },
      h('div', { class: 'gr-row' }, search),
      h('div', { class: 'gr-row' }, areaSel, stSel, kindSel, h('button', { class: 'btn gr-export', type: 'button', onclick: () => exportCsv(`wind-${state.selected !== null ? aggs[state.selected].name : state.tab}-${D.asOf.built}`) }, t('export'))),
      h('div', { class: 'gr-row gr-layers' }, layer('opps', t('legOpps')), layer('dc', t('legDc')), h('a', { class: 'gr-sub-inline', href: 'brands.html' }, t('operOnBrands'))),
    ),
    h('nav', { class: 'gr-tabs' }, ...tabs.map(([k, label]) => h('button', { type: 'button', class: k === state.tab && state.selected === null ? 'on' : '', onclick: () => setTab(k) }, label))),
    h('div', { class: 'gr-list', id: 'list' }),
    h('footer', { class: 'gr-foot' }, sourcesLine()),
  );
  renderList();
  drawMap(fit);
}

function sourcesLine(): HTMLElement {
  const a = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  const q = Object.entries(D.asOf.queue).map(([r, d]) => `${r} ${d}`).join(' · ');
  return h('div', {},
    h('div', {}, t('sources'), ' ', a('https://catalyst.coop/pudl/', 'EIA-860M'), ` ${D.asOf.eia} · `, a('https://energy.usgs.gov/uswtdb/', 'USWTDB'), ` ${D.asOf.uswtdb} · `, a('https://open.canada.ca/data/en/dataset/79fdad93-9025-49ad-ba16-c26d718cc070', 'NRCan'), ' · ', a('https://www.openstreetmap.org/copyright', 'OpenStreetMap'), ` ${D.asOf.osm} · `, a('https://groundbroken.com/', 'Groundbroken'), ` ${D.asOf.dc} · `, a('https://www.aeso.ca/grid/transmission-projects/connection-project-reporting/', 'AESO'), ` ${D.asOf.queue.AESO ?? ''} · ${t('caSources')} ${D.asOf.canada}`),
    h('div', {}, `${t('queueWord')}: ${q}`),
    h('div', {}, t('caveat'), ' ', REGION_NOTE[lang]),
  );
}

function renderList() {
  document.getElementById('list')!.replaceChildren(state.selected !== null ? companyDetail(state.selected) : state.tab === 'opps' ? oppsView() : state.tab === 'canada' ? canadaView() : state.tab === 'companies' ? companiesView() : dcView());
}

(async () => {
  side.textContent = '…';
  D = await loadData();
  prepare();
  map = await baseMap('map');
  layers.dc.addTo(map);
  layers.opps.addTo(map);
  legendEl = legendControl(map);
  render(true);
})();
