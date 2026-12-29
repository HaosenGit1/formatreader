/** Shared by the two internal wind-market pages: grid.html (customers, opportunities) and brands.html (turbine brands). */
import 'leaflet/dist/leaflet.css';
import * as L from 'leaflet';
import { h } from '../core/dom';
import { S, type Lang } from './strings';

export type Company = [id: number, name: string, sector: number, country: string];
export type Planned = [co: number, plant: string, state: string, county: string, lat: number, lon: number, mw: number, status: string, due: string, ba: string, offshore: number, plantId: number];
export type Operating = [co: number, plant: string, state: string, lat: number, lon: number, mw: number, first: number, last: number, mwOld: number, oems: string, model: string, turbines: number, retro: number, offshore: number, plantId: number, repower: string, country: string, oem: string, sourceUrl?: string];
export type Queue = [region: string, name: string, developer: string, state: string, county: string, lat: number, lon: number, mw: number, phase: string, stage: number, qYear: number, due: string, offshore: number, exact: number, country: string, url: string, note?: string];
export type Oem = [name: string, mw: number, turbines: number, plants: number, byYear: Record<string, number>, byState: [string, number][], customers: [number, number][], models: [string, number][], mwOld: number, mwRecent: number, countries: Record<string, number>];
export type DataCenter = [name: string, developer: string, status: string, mw: number, lat: number, lon: number, state: string, opens: string, county: string, country: string];
/** An announced turbine order: [brand, model, project, country, state, lat, lon, mw, status, year, source url, eia plant id, note] */
export type Order = [oem: string, model: string, project: string, country: string, state: string, lat: number, lon: number, mw: number, status: string, year: string, url: string, plantId: number, note: string];
export interface Data {
  asOf: { eia: string; uswtdb: string; cawtdb: string; osm: string; dc: string; orders: string; canada: string; queue: Record<string, string>; built: string; year: number };
  companies: Company[];
  planned: Planned[];
  operating: Operating[];
  queue: Queue[];
  oems: Oem[];
  dcs: DataCenter[];
  orders: Order[];
  canada: { updated: string; procurements: Procurement[] };
}
/** An open or upcoming Canadian power procurement (hand-kept in scripts/grid-canada.json). */
export interface Procurement { prov: string; name: string; size: string; dates: string; note: string; url: string }

export let lang: Lang = (localStorage.getItem('fr.grid.lang') as Lang) || (navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en');
export const t = (k: keyof typeof S) => S[k][lang];
export const fmt = (n: number) => Math.round(n).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US');
export const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
export const css = (v: string, fb: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || fb;
export const where = (...p: string[]) => p.filter(Boolean).join(', ');
export const chip = (label: string, color: string) => h('span', { class: 'gr-chip', style: `--c:${color}` }, label);
export const twoLine = (a: string, b: string) => h('span', {}, h('span', { class: 'gr-name' }, a), h('span', { class: 'gr-sub' }, b));
export type Area = 'all' | 'US' | 'CA' | 'MX' | 'CAR';
/** The area filter is remembered; Canada is the default focus. */
export const savedArea = (): Area => (localStorage.getItem('fr.grid.area') as Area) || 'CA';
export const saveArea = (a: Area) => localStorage.setItem('fr.grid.area', a);
export const areaOf = (country: string): Area => (country === 'US' ? 'US' : country === 'CA' ? 'CA' : country === 'MX' ? 'MX' : 'CAR');

/** Circle radius: area proportional to MW, on the same scale on both pages. */
export const radius = (mw: number, min = 2.5) => Math.max(min, Math.sqrt(Math.max(mw, 0)) / 2);
export const pop = (lines: (string | Node | null | false | undefined)[]) => h('div', { class: 'gr-pop' }, ...lines.filter(Boolean).map((l) => (typeof l === 'string' ? h('div', {}, l) : (l as Node))));

export async function loadData(): Promise<Data> {
  return (await (await fetch('grid/data.json', { cache: 'no-cache' })).json()) as Data;
}

/** A Leaflet map with North America drawn from grid/base.json (no outside map tiles). */
export async function baseMap(id: string): Promise<L.Map> {
  const map = L.map(id, { zoomSnap: 0.25, minZoom: 2, maxZoom: 12, preferCanvas: true }).setView([36, -97], 3.6);
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('EIA-860M (PUDL) · USWTDB · NRCan · © OpenStreetMap contributors (ODbL) · ISO/RTO queues · LBNL · Groundbroken (CC BY 4.0) · Natural Earth');
  const base = (await (await fetch('grid/base.json')).json()) as { countries: GeoJSON.Feature[]; others: GeoJSON.Feature[]; states: GeoJSON.Feature[] };
  const fc = (features: GeoJSON.Feature[]) => ({ type: 'FeatureCollection', features }) as GeoJSON.FeatureCollection;
  const line = css('--line', '#ddd');
  L.geoJSON(fc(base.others), { style: { color: line, weight: 1, fillColor: css('--surface-2', '#f0f0f3'), fillOpacity: 1 }, interactive: false }).addTo(map);
  L.geoJSON(fc(base.countries), { style: { color: line, weight: 1, fillColor: css('--surface', '#fff'), fillOpacity: 1 }, interactive: false }).addTo(map);
  L.geoJSON(fc(base.states), { style: { color: line, weight: 0.7, fill: false }, interactive: false }).addTo(map);
  return map;
}

export function header(titleKey: keyof typeof S, other: { href: string; key: keyof typeof S }, asOf: string) {
  document.documentElement.lang = lang;
  document.title = t(titleKey);
  document.getElementById('title')!.textContent = t(titleKey);
  const link = document.getElementById('other') as HTMLAnchorElement;
  link.href = other.href;
  link.textContent = t(other.key);
  document.getElementById('asof')!.textContent = asOf;
  const btn = document.getElementById('lang')!;
  btn.textContent = lang === 'zh' ? 'English' : '中文';
  btn.onclick = () => {
    lang = lang === 'zh' ? 'en' : 'zh';
    localStorage.setItem('fr.grid.lang', lang);
    location.reload();
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => location.reload());
}

export type Col<T> = { key: string; label: string; num?: boolean; get: (r: T) => string | number; cell?: (r: T) => string | Node };
/** What "Export CSV" saves: the last table drawn. */
export const exportState: { cols: Col<never>[]; rows: unknown[]; name: string } = { cols: [], rows: [], name: 'wind' };

/** A sortable table (click a heading). Rows beyond `limit` are only in the CSV export. */
export function table<T>(rows: T[], cols: Col<T>[], sort: { key: string }, redraw: () => void, onRow?: (r: T) => void, limit = 300, exportable = true): HTMLElement {
  const col = cols.find((c) => c.key === sort.key) ?? cols[1] ?? cols[0];
  const sorted = [...rows].sort((a, b) => {
    const x = col.get(a), y = col.get(b);
    return typeof x === 'number' && typeof y === 'number' ? y - x : String(x).localeCompare(String(y));
  });
  const head = h('tr', {}, ...cols.map((c) => h('th', { class: `${c.num ? 'num' : ''} ${c.key === col.key ? 'on' : ''}`, onclick: () => { sort.key = c.key; redraw(); } }, c.label)));
  const body = h('tbody', {});
  for (const r of sorted.slice(0, limit)) {
    const tr = h('tr', { class: onRow ? 'click' : '' }, ...cols.map((c) => h('td', { class: c.num ? 'num' : '' }, c.cell ? c.cell(r) : typeof c.get(r) === 'number' ? fmt(c.get(r) as number) : String(c.get(r)))));
    if (onRow) tr.addEventListener('click', () => onRow(r));
    body.append(tr);
  }
  const wrap = h('div', { class: 'gr-table-wrap' }, h('table', { class: 'gr-table' }, h('thead', {}, head), body));
  if (sorted.length > limit) wrap.append(h('div', { class: 'gr-more' }, `${t('showing')} ${limit} / ${sorted.length} · ${t('exportAll')}`));
  if (exportable) {
    exportState.cols = cols as unknown as Col<never>[];
    exportState.rows = sorted;
  }
  return wrap;
}

export function exportCsv(name: string) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [exportState.cols.map((c) => esc(c.label)).join(','), ...exportState.rows.map((r) => exportState.cols.map((c) => esc(c.get(r as never))).join(','))];
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${name}.csv` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const stat = (label: string, v: string) => h('div', { class: 'gr-stat' }, h('div', { class: 'gr-stat-v' }, v), h('div', { class: 'gr-stat-l' }, label));

export function legendControl(map: L.Map): HTMLElement {
  let el!: HTMLElement;
  const c = new L.Control({ position: 'bottomleft' });
  c.onAdd = () => (el = h('div', { class: 'gr-legend' }));
  c.addTo(map);
  return el;
}
export const legendDot = (c: string, label: string, ring = false) => h('div', { class: 'gr-leg-row' }, h('span', { class: 'gr-dot', style: ring ? `border-color:${c};background:transparent` : `background:${c};border-color:${c}` }), label);
