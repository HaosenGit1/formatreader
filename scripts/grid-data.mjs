// Builds public/grid/data.json and public/grid/base.json for the wind-market map (grid.html).
//   node scripts/grid-data.mjs          (reuses downloads in .cache/grid/ when present)
//   node scripts/grid-data.mjs --fresh  (downloads everything again; a source that fails keeps its last copy)
// Runs every day in .github/workflows/grid-data.yml, which uploads the result to formatreader.com/grid/.
//
// Sources (all public; see SOURCES below):
//   EIA-860M monthly generator inventory, via Catalyst Cooperative's PUDL nightly build (CC BY 4.0)
//   U.S. Wind Turbine Database (USGS/LBNL/ACP, public domain) and Canadian Wind Turbine Database (NRCan, OGL-Canada)
//   OpenStreetMap wind farms in Mexico, Central America and the Caribbean (ODbL)
//   Interconnection queues: MISO, SPP, ERCOT, PJM, CAISO, NYISO (live), LBNL "Queued Up" for the other regions
//   Groundbroken data-center tracker (CC BY 4.0)
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { asyncBufferFromFile, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import * as XLSX from 'xlsx';
import { feature } from 'topojson-client';

const root = process.cwd();
const cache = join(root, '.cache/grid');
const outDir = join(root, 'public/grid');
const fresh = process.argv.includes('--fresh');
mkdirSync(cache, { recursive: true });
mkdirSync(outDir, { recursive: true });

const SOURCES = {
  eia: 'https://s3.us-west-2.amazonaws.com/pudl.catalyst.coop/nightly/core_eia860m__changelog_generators.parquet',
  uswtdb: 'https://energy.usgs.gov/uswtdb/assets/data/uswtdbCSV.zip',
  cawtdb: 'https://ftp.cartes.canada.ca/pub/nrcan_rncan/Wind-energy_Energie-eolienne/wind_turbines_database/Wind_Turbine_Database_en.xlsx',
  osm: 'https://overpass-api.de/api/interpreter',
  dc: 'https://groundbroken.com/api/sites',
  miso: 'https://www.misoenergy.org/api/giqueue/getprojects',
  spp: 'https://opsportal.spp.org/Studies/GenerateActiveCSV',
  ercotList: 'https://www.ercot.com/misapp/servlets/IceDocListJsonWS?reportTypeId=15933',
  ercotDoc: 'https://www.ercot.com/misdownload/servlets/mirDownload?doclookupId=',
  pjm: 'https://www.pjm.com/pub/planning/downloads/xml/PlanningQueues.xml',
  caiso: 'https://www.caiso.com/PublishedDocuments/PublicQueueReport.xlsx',
  nyiso: 'https://www.nyiso.com/documents/20142/1407078/NYISO-Interconnection-Queue.xlsx',
  // LBNL publishes once a year; update this link when the next edition is out (emp.lbl.gov/queues).
  // Alberta: the AESO posts a new connection project list every month; the newest link on this page is used.
  aeso: 'https://www.aeso.ca/grid/transmission-projects/connection-project-reporting/',
  lbnl: 'https://emp.lbl.gov/sites/default/files/2026-05/LBNL_Ix_Queue_Data_File_thru2025.xlsx',
  // EIA's own monthly file, for months the PUDL nightly hasn't picked up yet (EIA's site may refuse some clients).
  eiaMonth: (y, m) => `https://www.eia.gov/electricity/data/eia860m/xls/${['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'][m]}_generator${y}.xlsx`,
};
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

// When each file was last downloaded successfully (shown on the page as "as of").
const metaFile = join(cache, 'meta.json');
const meta = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, 'utf8')) : {};
const today = new Date().toISOString().slice(0, 10);
const warnings = [];

/** Downloads `url` into the cache (once, or again with --fresh). On failure the last good copy is used. */
async function get(name, url, init = {}) {
  const file = join(cache, name);
  if (fresh || !existsSync(file)) {
    try {
      const res = await fetch(url, { ...init, headers: { 'user-agent': UA, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(180_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 200) throw new Error(`only ${buf.length} bytes`);
      writeFileSync(file, buf);
      meta[name] = today;
      console.log(`  ↓ ${name} (${(buf.length / 1e6).toFixed(1)} MB)`);
    } catch (e) {
      if (!existsSync(file)) throw new Error(`${name}: ${e.message}, and no earlier copy`);
      warnings.push(`${name}: download failed (${e.message}); using the copy from ${meta[name] ?? 'earlier'}`);
    }
  }
  if (!meta[name]) meta[name] = new Date(statSync(file).mtime).toISOString().slice(0, 10);
  return file;
}
/** Runs one source; a failure is logged and that source is left out instead of stopping the build. */
async function attempt(label, fn, fallback) {
  try {
    return await fn();
  } catch (e) {
    warnings.push(`${label}: ${e.message}`);
    return fallback;
  }
}

const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
const r1 = (x) => Math.round(x * 10) / 10;
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const ym = (d) => {
  if (!d) return '';
  const t = d instanceof Date ? d : new Date(d);
  return Number.isNaN(t.getTime()) || t.getUTCFullYear() < 1990 ? '' : t.toISOString().slice(0, 7);
};
const excelDate = (n) => (typeof n === 'number' && n > 20000 ? new Date((n - 25569) * 86400000) : n instanceof Date ? n : typeof n === 'string' && /\d/.test(n) ? new Date(n) : null);
const hash = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);
const jitter = (s, k) => ((hash(s + k) % 1000) / 1000) * 0.24 - 0.12;

// ---------- Turbine makers ----------
/** Groups makers into today's companies (e.g. Enron Wind → GE, NEG Micon → Vestas, Gamesa → Siemens Gamesa, Acciona → Nordex). */
function oemName(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return 'Unknown';
  if (/^GE\b|General Electric|Enron|Zond|Kenetech/i.test(s)) return 'GE Vernova';
  if (/Vestas|NEG ?Micon|^Micon|Nordtank/i.test(s)) return 'Vestas';
  if (/Siemens|Gamesa|^Bonus/i.test(s)) return 'Siemens Gamesa';
  if (/Nordex|Acciona/i.test(s)) return 'Nordex';
  if (/Goldwind/i.test(s)) return 'Goldwind';
  if (/Mitsubishi|MHI/i.test(s)) return 'Mitsubishi';
  if (/Suzlon|Suzion/i.test(s)) return 'Suzlon';
  if (/Enercon/i.test(s)) return 'Enercon';
  if (/Senvion|REpower/i.test(s)) return 'Senvion';
  if (/Clipper/i.test(s)) return 'Clipper';
  if (/Envision/i.test(s)) return 'Envision';
  if (/Ming ?yang/i.test(s)) return 'Mingyang';
  if (/Sany/i.test(s)) return 'Sany';
  return s;
}

// ---------- Places: US counties and states, for queue projects that only give a county ----------
const req = (p) => JSON.parse(readFileSync(join(root, 'node_modules', p), 'utf8'));
const STATE_FIPS = { '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY', '72': 'PR' };
const STATE_NAMES = Object.fromEntries(Object.entries({ Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY' }).map(([k, v]) => [k.toLowerCase(), v]));
const stateAbbr = (s) => {
  const t = String(s ?? '').trim();
  return /^[A-Z]{2}$/.test(t) ? t : STATE_NAMES[t.toLowerCase()] ?? t.slice(0, 2).toUpperCase();
};
function centroid(geom) {
  // Area-weighted centroid of the largest polygon (good enough to place a county marker).
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  let best = null, bestA = 0;
  for (const p of polys) {
    const ring = p[0];
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      a += f;
      cx += (ring[j][0] + ring[i][0]) * f;
      cy += (ring[j][1] + ring[i][1]) * f;
    }
    if (Math.abs(a) > bestA) { bestA = Math.abs(a); best = [cy / (3 * a), cx / (3 * a)]; }
  }
  return best;
}
const usCounties = req('us-atlas/counties-10m.json');
const countyKey = (name) => String(name ?? '').toLowerCase().replace(/\b(county|parish|borough|census area|municipality|city and borough)\b/g, '').replace(/\bsaint\b/g, 'st').replace(/[.'’]/g, '').replace(/\s+/g, ' ').trim();
const counties = new Map(); // "TX/glasscock" → [lat, lon]
for (const f of feature(usCounties, usCounties.objects.counties).features) {
  const st = STATE_FIPS[String(f.id).padStart(5, '0').slice(0, 2)];
  if (st && f.geometry) counties.set(`${st}/${countyKey(f.properties.name)}`, centroid(f.geometry));
}
const stateCentres = new Map();
for (const f of feature(usCounties, usCounties.objects.states).features) {
  const st = STATE_FIPS[String(f.id).padStart(2, '0')];
  if (st && f.geometry) stateCentres.set(st, centroid(f.geometry));
}
/** Where to put a queue project: its county's centre (spread a little so projects in one county don't stack), else its state's. */
function place(state, county, name) {
  for (const c of String(county ?? '').split(/[,;/&]| and /)) {
    const p = counties.get(`${state}/${countyKey(c)}`);
    if (p) return [r4(p[0] + jitter(name, 'a')), r4(p[1] + jitter(name, 'o')), 1];
  }
  const s = stateCentres.get(state);
  return s ? [r4(s[0] + jitter(name, 'a') * 3), r4(s[1] + jitter(name, 'o') * 3), 0] : null;
}

// =====================================================================================
// 1. EIA-860M: latest record of each US wind generator
// =====================================================================================
const companies = [];
const companyIdx = new Map();
/** key: EIA utility id, or "osm:<operator>"; kind 1 utility, 2 IPP, 0 other. */
const company = (key, name, sector, country) => {
  if (!companyIdx.has(key)) {
    companyIdx.set(key, companies.length);
    companies.push([typeof key === 'number' ? key : 0, String(name ?? '').trim(), sector, country]);
  }
  return companyIdx.get(key);
};
const UNKNOWN = company('unknown', '', 0, '');

const eiaRows = await attempt('EIA-860M', async () =>
  parquetReadObjects({
    file: await asyncBufferFromFile(await get('eia860m.parquet', SOURCES.eia)),
    compressors,
    columns: ['report_date', 'plant_id_eia', 'plant_name_eia', 'utility_id_eia', 'utility_name_eia', 'generator_id', 'balancing_authority_code_eia', 'capacity_mw', 'county', 'current_planned_generator_operating_date', 'generator_operating_date', 'latitude', 'longitude', 'operational_status_code', 'prime_mover_code', 'sector_id_eia', 'state', 'planned_repower_date'],
  }), []);
const latest = new Map();
let asOfEia = 0;
for (const r of eiaRows) {
  if (r.prime_mover_code !== 'WT' && r.prime_mover_code !== 'WS') continue;
  r.plant_id_eia = Number(r.plant_id_eia); // parquet BIGINT arrives as BigInt
  r.utility_id_eia = Number(r.utility_id_eia);
  r.sector_id_eia = Number(r.sector_id_eia);
  const t = new Date(r.report_date).getTime();
  if (t > asOfEia) asOfEia = t;
  const k = `${r.plant_id_eia}/${r.generator_id}`;
  const prev = latest.get(k);
  if (!prev || new Date(prev.report_date).getTime() < t) latest.set(k, r);
}
// EIA's own monthly 860M file (sheets Operating / Planned / Retired / Canceled), for the months around PUDL's
// newest and after it. Each file is a complete snapshot: a unit in it replaces an older PUDL record, units that
// moved to Retired or Canceled drop out, and planned units missing from the newest snapshot are dropped below.
// eia.gov refuses GitHub's servers, so the files are also kept in the site bucket under grid-src/ (EIA data is
// public domain): the daily job copies them into the cache first, and any run that reaches eia.gov adds new ones.
let eiaSnapshot = ''; // newest complete EIA month read, 'YYYY-MM'
if (asOfEia) {
  const sectorId = (s) => (/utility/i.test(s) ? 1 : /IPP/i.test(s) ? 2 : 4);
  const at = (y, m) => new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const now = new Date();
  const pudl = new Date(asOfEia);
  const thisMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  for (let d = new Date(Date.UTC(pudl.getUTCFullYear(), pudl.getUTCMonth() - 2, 1)); d.getTime() < thisMonth; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    const y = d.getUTCFullYear(), m = d.getUTCMonth();
    const name = `eia860m-${y}-${String(m + 1).padStart(2, '0')}.xlsx`;
    const file = join(cache, name);
    if (!existsSync(file)) {
      if (d.getTime() <= asOfEia) continue; // PUDL already has it; only fetch the gap
      try {
        const res = await fetch(SOURCES.eiaMonth(y, m), { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(120_000) });
        const buf = Buffer.from(await res.arrayBuffer());
        if (!res.ok || buf[0] !== 0x50) { console.log(`  EIA-860M ${y}-${m + 1}: not on eia.gov for this client (HTTP ${res.status})`); continue; }
        writeFileSync(file, buf);
        meta[name] = today;
      } catch (e) { console.log(`  EIA-860M ${y}-${m + 1}: ${e.message}`); continue; }
    }
    const ok = await attempt(`EIA-860M ${y}-${m + 1} (eia.gov file)`, async () => {
      const wb = XLSX.read(readFileSync(file), { type: 'buffer', dense: true });
      const snapshot = at(y, m);
      let n = 0;
      for (const sheet of wb.SheetNames) {
        const drop = /retired|cancel/i.test(sheet);
        if (/_PR$/.test(sheet) || (!drop && !/operating|planned/i.test(sheet))) continue; // _PR: Puerto Rico copies
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, raw: true });
        const hi = rows.findIndex((x) => x.includes('Entity ID'));
        if (hi < 0) continue;
        const h = rows[hi].map((x) => String(x ?? '').trim());
        const c = (k) => h.indexOf(k);
        for (const x of rows.slice(hi + 1)) {
          if (!['WT', 'WS'].includes(x[c('Prime Mover Code')]) || !Number(x[c('Plant ID')])) continue;
          const k = `${Number(x[c('Plant ID')])}/${String(x[c('Generator ID')]).trim()}`;
          const prev = latest.get(k) ?? {};
          if (prev.report_date && ym(prev.report_date) > ym(snapshot)) continue; // PUDL has a newer change
          const status = drop ? 'XX' : (String(x[c('Status')] ?? '').match(/^\((\w+)\)/)?.[1] ?? prev.operational_status_code);
          const opY = Number(x[c('Operating Year')]), opM = Number(x[c('Operating Month')]);
          const plY = Number(x[c('Planned Operation Year')]), plM = Number(x[c('Planned Operation Month')]);
          latest.set(k, {
            ...prev,
            report_date: snapshot,
            plant_id_eia: Number(x[c('Plant ID')]), plant_name_eia: x[c('Plant Name')], generator_id: String(x[c('Generator ID')]).trim(),
            utility_id_eia: Number(x[c('Entity ID')]), utility_name_eia: x[c('Entity Name')], sector_id_eia: sectorId(String(x[c('Sector')] ?? '')),
            state: x[c('Plant State')], county: x[c('County')], balancing_authority_code_eia: x[c('Balancing Authority Code')] ?? prev.balancing_authority_code_eia,
            capacity_mw: Number(x[c('Nameplate Capacity (MW)')]) || prev.capacity_mw, latitude: Number(x[c('Latitude')]) || prev.latitude, longitude: Number(x[c('Longitude')]) || prev.longitude,
            prime_mover_code: x[c('Prime Mover Code')], operational_status_code: status,
            generator_operating_date: opY ? at(opY, (opM || 1) - 1) : prev.generator_operating_date,
            current_planned_generator_operating_date: plY ? at(plY, (plM || 1) - 1) : prev.current_planned_generator_operating_date,
          });
          n++;
        }
      }
      if (n < 100) throw new Error(`only ${n} wind units read; file layout may have changed`);
      return true;
    }, false);
    if (!ok) continue;
    eiaSnapshot = ym(at(y, m));
    if (d.getTime() > asOfEia) asOfEia = d.getTime();
    console.log(`  EIA-860M ${y}-${m + 1}: complete monthly file read`);
  }
}
const yearNow = asOfEia ? new Date(asOfEia).getUTCFullYear() : new Date().getUTCFullYear();
const OLD = yearNow - 15;
const sectorOf = (s) => (Number(s) === 1 ? 1 : Number(s) === 2 || Number(s) === 3 ? 2 : 0);
const eiaCo = (g) => company(Number(g.utility_id_eia), g.utility_name_eia, sectorOf(g.sector_id_eia), 'US');

const PLANNED = new Set(['P', 'L', 'T', 'U', 'V', 'TS', 'OT']);
const OPERATING = new Set(['OP', 'OS', 'OA', 'SB']);
// A planned unit whose expected date passed long ago and that EIA stopped updating is most likely dead.
const staleBefore = new Date(`${yearNow - 2}-01-01`).getTime();
// A planned unit neither in the newest complete EIA file nor changed since (in PUDL's changelog) was
// cancelled, postponed or moved, and is dropped. Without any EIA file, PUDL alone can't tell, so none are.
const newestMonth = eiaSnapshot;
const plannedByPlant = new Map();
const operByPlant = new Map();
for (const g of latest.values()) {
  const code = g.operational_status_code;
  const mw = Number(g.capacity_mw ?? 0);
  if (PLANNED.has(code)) {
    const due = g.current_planned_generator_operating_date ? new Date(g.current_planned_generator_operating_date).getTime() : 0;
    if (new Date(g.report_date).getTime() < staleBefore && due < staleBefore) continue;
    if (newestMonth && ym(g.report_date) < newestMonth) continue;
    const k = `${g.plant_id_eia}/${code}`;
    const p = plannedByPlant.get(k) ?? { g, mw: 0, due: '' };
    p.mw += mw;
    const d = ym(g.current_planned_generator_operating_date);
    if (d && (!p.due || d > p.due)) p.due = d;
    plannedByPlant.set(k, p);
  } else if (OPERATING.has(code)) {
    const p = operByPlant.get(g.plant_id_eia) ?? { g, mw: 0, mwOld: 0, first: 9999, last: 0, repower: '' };
    p.mw += mw;
    const y = g.generator_operating_date ? new Date(g.generator_operating_date).getUTCFullYear() : 0;
    if (y) {
      p.first = Math.min(p.first, y);
      p.last = Math.max(p.last, y);
      if (y <= OLD) p.mwOld += mw;
    }
    if (g.planned_repower_date) p.repower = ym(g.planned_repower_date);
    operByPlant.set(g.plant_id_eia, p);
  }
}

// =====================================================================================
// 2. Turbines: USWTDB (US) and NRCan (Canada) → makes, models, and the competitor view
// =====================================================================================
function parseCsv(text) {
  const out = [];
  let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { f += '"'; i++; }
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f.replace(/\r$/, '')); out.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); out.push(row); }
  return out;
}
/** Turbine groups: one per EIA plant (US, matched), per USWTDB project (US, no EIA id), per Canadian project. */
const groups = new Map();
const turbine = (key, info, manu, model, kw, year, lat, lon, retro) => {
  const g = groups.get(key) ?? { ...info, oem: new Map(), model: new Map(), n: 0, kw: 0, retro: 0, lat: 0, lon: 0, first: 9999, last: 0, kwOld: 0, byYear: new Map() };
  const o = oemName(manu);
  g.oem.set(o, (g.oem.get(o) ?? 0) + kw);
  if (model) g.model.set(`${o === 'Unknown' ? '' : o + ' '}${model}`, (g.model.get(`${o === 'Unknown' ? '' : o + ' '}${model}`) ?? 0) + 1);
  g.n++;
  g.kw += kw;
  if (retro) g.retro++;
  if (Number.isFinite(lat) && Number.isFinite(lon)) { g.lat += lat; g.lon += lon; }
  if (year) {
    g.first = Math.min(g.first, year);
    g.last = Math.max(g.last, year);
    if (year <= OLD) g.kwOld += kw;
    const k = `${o}|${year}`;
    g.byYear.set(k, (g.byYear.get(k) ?? 0) + kw);
  }
  groups.set(key, g);
};
let usTurbineAsOf = '';
await attempt('USWTDB', async () => {
  const zip = unzipSync(readFileSync(await get('uswtdb.zip', SOURCES.uswtdb)));
  const name = Object.keys(zip).find((n) => /uswtdb.*\.csv$/i.test(n));
  const v = /V(\d+_\d+)_(\d{8})/.exec(name);
  usTurbineAsOf = v ? `V${v[1].replace('_', '.')} ${v[2].replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')}` : '';
  const [head, ...rows] = parseCsv(strFromU8(zip[name]));
  const c = Object.fromEntries(head.map((h, i) => [h, i]));
  for (const t of rows) {
    if (t.length < head.length) continue;
    const id = Number(t[c.eia_id]);
    const key = id && operByPlant.has(id) ? `eia:${id}` : `us:${t[c.p_name]}/${t[c.t_state]}`;
    turbine(key, { country: 'US', state: t[c.t_state], name: t[c.p_name], eia: id || 0 }, t[c.t_manu], t[c.t_model], Number(t[c.t_cap]) || 0, Number(t[c.p_year]) || 0, Number(t[c.ylat]), Number(t[c.xlong]), t[c.t_retrofit] === '1');
  }
}, null);

const PROV = { Alberta: 'AB', 'British Columbia': 'BC', Manitoba: 'MB', 'New Brunswick': 'NB', 'Newfoundland and Labrador': 'NL', 'Nova Scotia': 'NS', Ontario: 'ON', 'Prince Edward Island': 'PE', Quebec: 'QC', Québec: 'QC', Saskatchewan: 'SK', 'Northwest Territories': 'NT', Yukon: 'YT', Nunavut: 'NU' };
await attempt('Canadian Wind Turbine Database', async () => {
  const wb = XLSX.read(readFileSync(await get('ca-wtdb.xlsx', SOURCES.cawtdb)), { type: 'buffer', dense: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
  const h = rows[0].map(String);
  const c = (k) => h.findIndex((x) => x.startsWith(k));
  const [cp, cn, ccap, cm, cmo, cy, cla, clo] = [c('Province'), c('Project Name'), c('Turbine Rated Capacity'), c('Manufacturer'), c('Model'), c('Commissioning'), c('Latitude'), c('Longitude')];
  for (const r of rows.slice(1)) {
    if (!r[cn]) continue;
    const prov = PROV[String(r[cp]).trim()] ?? String(r[cp]).slice(0, 2).toUpperCase();
    const year = parseInt(String(r[cy]).match(/\d{4}/g)?.pop() ?? '0', 10);
    turbine(`ca:${r[cn]}/${prov}`, { country: 'CA', state: prov, name: String(r[cn]).trim(), eia: 0 }, r[cm], r[cmo], Number(r[ccap]) || 0, year, Number(r[cla]), Number(r[clo]), false);
  }
}, null);

// =====================================================================================
// 3. Operating plants
// operating: [co, plant, state, lat, lon, mw, first, last, mwOld, oems, model, turbines, retro, offshore, plantId, repower, country, oem]
// =====================================================================================
const operating = [];
for (const [id, { g, mw, mwOld, first, last, repower }] of operByPlant) {
  const t = groups.get(`eia:${id}`);
  operating.push([eiaCo(g), g.plant_name_eia, g.state, r4(g.latitude), r4(g.longitude), r1(mw), first === 9999 ? t?.first ?? 0 : first, last || t?.last || 0, r1(mwOld), t ? top(t.oem).slice(0, 3).join(' / ') : '', t ? top(t.model)[0] ?? '' : '', t?.n ?? 0, t?.retro ?? 0, g.prime_mover_code === 'WS' ? 1 : 0, Number(id), repower, 'US', t ? top(t.oem)[0] : '']);
}
for (const [key, t] of groups) {
  if (key.startsWith('eia:') || !t.n) continue;
  operating.push([UNKNOWN, t.name, t.state, r4(t.lat / t.n), r4(t.lon / t.n), r1(t.kw / 1000), t.first === 9999 ? 0 : t.first, t.last, r1(t.kwOld / 1000), top(t.oem).slice(0, 3).join(' / '), top(t.model)[0] ?? '', t.n, t.retro, 0, 0, '', t.country, top(t.oem)[0]]);
}

// Mexico, Central America (incl. Panama) and the Caribbean: wind farms mapped in OpenStreetMap.
const LATAM = ['MX', 'GT', 'BZ', 'SV', 'HN', 'NI', 'CR', 'PA', 'CU', 'JM', 'HT', 'DO', 'BS', 'BB', 'TT', 'AW', 'CW', 'BQ', 'LC', 'VC', 'GD', 'DM', 'AG', 'KN', 'GP', 'MQ'];
const osmQuery = `[out:json][timeout:150];(${LATAM.map((c) => `area["ISO3166-1"="${c}"][admin_level=2];`).join('')})->.a;(nwr["power"="plant"]["plant:source"="wind"](area.a););out center tags;foreach.a->.c{.c out tags;};`;
await attempt('OpenStreetMap', async () => {
  const file = await get('osm-wind.json', SOURCES.osm, { method: 'POST', body: new URLSearchParams({ data: osmQuery }), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'formatreader-grid-data' } });
  const els = JSON.parse(readFileSync(file, 'utf8')).elements;
  // Single turbines (power=generator): OSM often tags the maker on the turbine, not the farm.
  const genQuery = `[out:json][timeout:180];(${LATAM.map((c) => `area["ISO3166-1"="${c}"][admin_level=2];`).join('')})->.a;(node["power"="generator"]["generator:source"="wind"](area.a););out tags;`;
  const gens = await attempt('OpenStreetMap turbines', async () => JSON.parse(readFileSync(await get('osm-turbines.json', SOURCES.osm, { method: 'POST', body: new URLSearchParams({ data: genQuery }), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'formatreader-grid-data' } }), 'utf8')).elements.filter((e) => Number.isFinite(e.lat)), []);
  const farms = els.filter((e) => e.type !== 'area' && e.tags && Number.isFinite(e.center?.lat ?? e.lat)).map((e) => ({ e, lat: e.center?.lat ?? e.lat, lon: e.center?.lon ?? e.lon, n: 0, oem: new Map(), model: new Map() }));
  for (const g of gens) {
    let best = null, bd = 0.08 * 0.08; // within about 8 km
    for (const f of farms) {
      const d = (f.lat - g.lat) ** 2 + ((f.lon - g.lon) * Math.cos((g.lat * Math.PI) / 180)) ** 2;
      if (d < bd) { bd = d; best = f; }
    }
    if (!best) continue;
    best.n++;
    if (g.tags?.manufacturer) best.oem.set(oemName(g.tags.manufacturer), (best.oem.get(oemName(g.tags.manufacturer)) ?? 0) + 1);
    if (g.tags?.model) best.model.set(g.tags.model, (best.model.get(g.tags.model) ?? 0) + 1);
  }
  const farmOf = new Map(farms.map((f) => [f.e, f]));
  // Country of each plant: the nearest area isn't returned per element, so use rough boxes by longitude/latitude.
  const BOX = [['PA', 7, 9.7, -83.1, -77.1], ['CR', 8, 11.3, -86, -82.5], ['NI', 10.7, 15.1, -87.7, -82.6], ['HN', 12.9, 16.5, -89.4, -83.1], ['SV', 13.1, 14.5, -90.2, -87.6], ['GT', 13.7, 17.9, -92.3, -88.2], ['BZ', 15.8, 18.5, -89.3, -87.4], ['CU', 19.8, 23.3, -85, -74.1], ['JM', 17.7, 18.6, -78.4, -76.1], ['HT', 18, 20.1, -74.5, -71.6], ['DO', 17.5, 19.95, -71.95, -68.3], ['AW', 12.4, 12.7, -70.1, -69.8], ['CW', 12, 12.4, -69.2, -68.7], ['BQ', 12, 12.35, -68.5, -68.1], ['MX', 14.5, 32.8, -118.5, -86.7]];
  const countryOf = (lat, lon) => BOX.find(([, a, b, c, d]) => lat >= a && lat <= b && lon >= c && lon <= d)?.[0] ?? 'CB';
  for (const e of els) {
    if (e.type === 'area' || !e.tags) continue;
    const lat = e.center?.lat ?? e.lat, lon = e.center?.lon ?? e.lon;
    if (!Number.isFinite(lat)) continue;
    const t = e.tags;
    const out = String(t['plant:output:electricity'] ?? '');
    const m = /([\d.,]+)\s*(MW|kW|GW)?/i.exec(out);
    const mw = m ? Number(m[1].replace(',', '.')) * ((m[2] ?? 'MW').toUpperCase() === 'KW' ? 0.001 : (m[2] ?? '').toUpperCase() === 'GW' ? 1000 : 1) : 0;
    const year = parseInt(String(t.start_date ?? '').slice(0, 4), 10) || 0;
    const country = countryOf(lat, lon);
    const op = t.operator || t.owner || '';
    const co = op ? company(`osm:${op}`, op, /\b(CFE|ICE|ENEE|ETESA|UNE|EDH|CDEEE|JPS|Comisi[oó]n Federal|Instituto Costarricense)\b/i.test(op) ? 1 : 2, country) : UNKNOWN;
    const f = farmOf.get(e);
    const makers = t.manufacturer ? [oemName(t.manufacturer)] : top(f?.oem ?? new Map());
    const model = t.model || top(f?.model ?? new Map())[0] || '';
    operating.push([co, t.name || t['name:en'] || '(unnamed)', country, r4(lat), r4(lon), r1(mw), year, year, year && year <= OLD ? r1(mw) : 0, makers.slice(0, 3).join(' / '), model ? `${makers[0] ?? ''} ${model}`.trim() : '', f?.n ?? 0, 0, 0, 0, '', country, makers[0] ?? '']);
  }
}, null);
operating.sort((a, b) => b[5] - a[5]);

// planned (EIA): [co, plant, state, county, lat, lon, mw, status, due, ba, offshore, plantId]
const planned = [...plannedByPlant.values()]
  .map(({ g, mw, due }) => [eiaCo(g), g.plant_name_eia, g.state, g.county ?? '', r4(g.latitude), r4(g.longitude), r1(mw), g.operational_status_code, due, g.balancing_authority_code_eia ?? '', g.prime_mover_code === 'WS' ? 1 : 0, Number(g.plant_id_eia)])
  .sort((a, b) => b[6] - a[6]);

// =====================================================================================
// 4. Competitors: turbine makers across the US and Canada (turbine-level data)
// oems: [name, mw, turbines, plants, byYear {year: mw}, byState [[st, mw]], customers [[co, mw]], models [[model, n]], mwOld, mwLast3]
// =====================================================================================
const oemAgg = new Map();
const coOfGroup = (key) => (key.startsWith('eia:') ? eiaCo(operByPlant.get(Number(key.slice(4))).g) : UNKNOWN);
for (const [key, g] of groups) {
  const co = coOfGroup(key);
  for (const [o, kw] of g.oem) {
    const a = oemAgg.get(o) ?? { kw: 0, n: 0, plants: 0, byYear: {}, byState: new Map(), co: new Map(), models: new Map(), kwOld: 0, kwRecent: 0, countries: new Map() };
    a.kw += kw;
    a.plants++;
    a.byState.set(`${g.country}:${g.state}`, (a.byState.get(`${g.country}:${g.state}`) ?? 0) + kw);
    a.countries.set(g.country, (a.countries.get(g.country) ?? 0) + kw);
    if (co !== UNKNOWN) a.co.set(co, (a.co.get(co) ?? 0) + kw);
    for (const [m, n] of g.model) if (m.startsWith(o + ' ') || (o === 'Unknown' && !m.includes(' '))) { a.models.set(m, (a.models.get(m) ?? 0) + n); a.n += n; }
    oemAgg.set(o, a);
  }
  for (const [k, kw] of g.byYear) {
    const [o, y] = k.split('|');
    const a = oemAgg.get(o);
    a.byYear[y] = (a.byYear[y] ?? 0) + kw;
    if (Number(y) <= OLD) a.kwOld += kw;
    if (Number(y) >= yearNow - 2) a.kwRecent += kw;
  }
}
const oems = [...oemAgg.entries()]
  .filter(([, a]) => a.kw > 0)
  .sort((a, b) => b[1].kw - a[1].kw)
  .map(([name, a]) => [
    name, r1(a.kw / 1000), a.n, a.plants,
    Object.fromEntries(Object.entries(a.byYear).map(([y, kw]) => [y, r1(kw / 1000)])),
    [...a.byState.entries()].sort((x, y) => y[1] - x[1]).slice(0, 12).map(([s, kw]) => [s, r1(kw / 1000)]),
    [...a.co.entries()].sort((x, y) => y[1] - x[1]).slice(0, 15).map(([c, kw]) => [c, r1(kw / 1000)]),
    [...a.models.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8),
    r1(a.kwOld / 1000), r1(a.kwRecent / 1000),
    Object.fromEntries([...a.countries.entries()].map(([c, kw]) => [c, r1(kw / 1000)])),
  ]);

// =====================================================================================
// 5. Interconnection queues (wind requests still active)
// queue: [region, name, developer, state, county, lat, lon, mw, phase, stage, qYear, due, offshore, exact, country, url]
//   stage: 0 in study, 1 interconnection agreement signed (Canada: contract won), 2 construction started
//   country, url and note are set only for Canadian rows (US rows are 'US' with no url)
// =====================================================================================
const queue = [];
const queueAsOf = {};
const isWind = (s) => /wind|\bW\b|^WT$|^WIN$/i.test(String(s ?? ''));
const isOffshore = (s) => /offshore/i.test(String(s ?? ''));
function addQueue(region, { name, developer, state, county, mw, phase, stage, qDate, due, offshore }) {
  const st = stateAbbr(state);
  const p = place(st, county, `${region}${name}`);
  if (!p || !(mw > 0)) return;
  queue.push([region, String(name ?? '').trim() || '(unnamed)', String(developer ?? '').trim(), st, String(county ?? '').trim(), p[0], p[1], r1(mw), String(phase ?? '').trim(), stage, qDate ? new Date(qDate).getUTCFullYear() || 0 : 0, ym(due), offshore ? 1 : 0, p[2], 'US', '']);
}
const live = new Set();

await attempt('MISO queue', async () => {
  const rows = JSON.parse(readFileSync(await get('q-miso.json', SOURCES.miso), 'utf8'));
  for (const r of rows) {
    if (r.applicationStatus !== 'Active' || !(isWind(r.fuelType) || isWind(r.facilityType))) continue;
    addQueue('MISO', { name: r.projectNumber + (r.poiName ? ` · ${r.poiName}` : ''), state: r.state, county: r.county, mw: r.summerNetMW || r.dp1ErisMw || r.dp1NrisMw, phase: r.postGIAStatus || r.studyPhase || r.studyCycle, stage: r.postGIAStatus ? (/construction/i.test(r.postGIAStatus) ? 2 : 1) : /GIA/i.test(r.studyPhase) ? 1 : 0, qDate: r.queueDate, due: r.inService, offshore: isOffshore(r.facilityType) });
  }
  live.add('MISO');
  queueAsOf.MISO = meta['q-miso.json'];
}, null);

await attempt('SPP queue', async () => {
  const rows = parseCsv(readFileSync(await get('q-spp.csv', SOURCES.spp), 'utf8'));
  const hi = rows.findIndex((r) => r.some((c) => c.trim() === 'Generation Interconnection Number'));
  const h = rows[hi].map((c) => c.trim());
  const c = (k) => h.indexOf(k);
  for (const r of rows.slice(hi + 1)) {
    if (!isWind(r[c('Fuel Type')]) && !isWind(r[c('Generation Type')])) continue;
    const status = r[c('Status')] ?? '';
    if (/COMMERCIAL OPERATION|WITHDRAWN/i.test(status)) continue;
    addQueue('SPP', { name: r[c('Project')] || r[c('Generation Interconnection Number')], state: r[c('State')], county: r[c(' Nearest Town or County')] ?? r[c('Nearest Town or County')], mw: Number(r[c('Capacity')]) || Number(r[c('MAX Summer MW')]), phase: status, stage: /IA FULLY EXECUTED|IA PENDING/i.test(status) ? 1 : 0, qDate: r[c('Request Received')], due: r[c('Commercial Operation Date')] || r[c('In-Service Date')] });
  }
  live.add('SPP');
  queueAsOf.SPP = meta['q-spp.csv'];
}, null);

await attempt('ERCOT queue', async () => {
  const list = JSON.parse(readFileSync(await get('q-ercot-list.json', SOURCES.ercotList), 'utf8'));
  const docs = list.ListDocsByRptTypeRes.DocumentList.map((d) => d.Document).filter((d) => /^GIS_Report/i.test(d.FriendlyName)).sort((a, b) => String(b.PublishDate).localeCompare(String(a.PublishDate)));
  const doc = docs[0];
  const wb = XLSX.read(readFileSync(await get('q-ercot-gis.xlsx', SOURCES.ercotDoc + doc.DocID)), { type: 'buffer', dense: true, cellDates: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['Project Details - Large Gen'], { header: 1, raw: true });
  const hi = rows.findIndex((r) => r[0] === 'INR');
  const h = rows[hi].map((x) => String(x ?? '').trim());
  const c = (k) => h.indexOf(k);
  for (const r of rows.slice(hi + 1)) {
    if (!/^\d\dINR/.test(String(r[0] ?? '')) || String(r[c('Fuel')]).trim() !== 'WIN') continue;
    if (r[c('Approved for Synchronization')]) continue; // already running
    addQueue('ERCOT', { name: r[c('Project Name')], developer: r[c('Interconnecting Entity')], state: 'TX', county: r[c('County')], mw: Number(r[c('Capacity (MW)')]), phase: r[c('GIM Study Phase')], stage: r[c('Construction Start')] ? 2 : r[c('IA Signed')] ? 1 : 0, qDate: r[c('Screening Study Started')], due: r[c('Projected COD')] });
  }
  live.add('ERCOT');
  queueAsOf.ERCOT = `${doc.FriendlyName.replace(/^GIS_Report_?/, '')} (${String(doc.PublishDate).slice(0, 10)})`;
}, null);

await attempt('PJM queue', async () => {
  const xml = readFileSync(await get('q-pjm.xml', SOURCES.pjm), 'utf8');
  const tag = (block, t) => (new RegExp(`<${t}>([^<]*)</${t}>`).exec(block)?.[1] ?? '').trim();
  for (const m of xml.matchAll(/<Project>([\s\S]*?)<\/Project>/g)) {
    const b = m[1];
    const fuel = tag(b, 'Fuel');
    const status = tag(b, 'Status');
    if (!isWind(fuel) || !/^(Active|Engineering and Procurement|Under Construction|Partially in Service - Under Construction|Suspended)$/.test(status)) continue;
    const ia = tag(b, 'Interim-InterconnectionService-GenerationInterconnectionAgreement-Status');
    addQueue('PJM', { name: `${tag(b, 'ProjectNumber')} · ${tag(b, 'CommercialName') || tag(b, 'Name')}`, state: tag(b, 'State'), county: tag(b, 'County'), mw: Number(tag(b, 'MaximumFacilityOutput')) || Number(tag(b, 'MWEnergy')), phase: status, stage: /Construction/i.test(status) ? 2 : /Engineering/i.test(status) || /Executed|Document Posted/i.test(ia) ? 1 : 0, qDate: tag(b, 'SubmittedDate'), due: tag(b, 'RevisedInServiceDate') || tag(b, 'ProjectedInServiceDate'), offshore: isOffshore(fuel) });
  }
  live.add('PJM');
  queueAsOf.PJM = meta['q-pjm.xml'];
}, null);

await attempt('CAISO queue', async () => {
  const wb = XLSX.read(readFileSync(await get('q-caiso.xlsx', SOURCES.caiso)), { type: 'buffer', dense: true, cellDates: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['Grid GenerationQueue'], { header: 1, raw: true });
  const hi = rows.findIndex((r) => r[0] === 'Project Name');
  const h = rows[hi].map((x) => String(x ?? '').replace(/\s+/g, ' ').trim());
  const c = (k) => h.findIndex((x) => x.startsWith(k));
  for (const r of rows.slice(hi + 1)) {
    const fuels = [r[c('Fuel-1')], r[c('Fuel-2')], r[c('Fuel-3')]];
    const wi = fuels.findIndex(isWind);
    if (wi < 0 || !/ACTIVE/i.test(String(r[c('Application Status')]))) continue;
    const ia = String(r[c('Interconnection Agreement Status')] ?? '');
    addQueue('CAISO', { name: r[c('Project Name')], state: r[c('State')], county: r[c('County')], mw: Number(r[c(`MW-${wi + 1}`)]) || Number(r[c('Net MWs to Grid')]), phase: ia || r[c('Study Process')], stage: /Executed/i.test(ia) ? 1 : 0, qDate: r[c('Queue Date')], due: r[c('Current On-line Date')], offshore: isOffshore(fuels[wi]) });
  }
  live.add('CAISO');
  queueAsOf.CAISO = meta['q-caiso.xlsx'];
}, null);

await attempt('NYISO queue', async () => {
  const wb = XLSX.read(readFileSync(await get('q-nyiso.xlsx', SOURCES.nyiso)), { type: 'buffer', dense: true, cellDates: true });
  let n = 0;
  for (const sheet of wb.SheetNames.filter((s) => /^\s*(Interconnection Queue|Cluster Projects)\s*$/i.test(s))) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, raw: true });
    const hi = rows.findIndex((r) => r.some((x) => /^Queue Pos/i.test(String(x ?? ''))));
    if (hi < 0) continue;
    const h = rows[hi].map((x) => String(x ?? '').replace(/\s+/g, ' ').trim());
    const c = (k) => h.findIndex((x) => x.toLowerCase().startsWith(k.toLowerCase()));
    for (const r of rows.slice(hi + 1)) {
      const fuel = String(r[c('Type/ Fuel')] ?? r[c('Type')] ?? '');
      if (!/^(W|OSW)\b/i.test(fuel.trim())) continue;
      const status = Number(r[c('Project Status')] ?? r[c('S')]);
      addQueue('NYISO', { name: r[c('Project Name')], developer: r[c('Developer')], state: r[c('State')] || 'NY', county: r[c('County')], mw: Number(r[c('SP (MW)')]) || Number(r[c('WP (MW)')]), phase: Number.isFinite(status) ? `Status ${status}` : '', stage: status >= 13 ? 2 : status >= 11 ? 1 : 0, qDate: r[c('Date of IR')], due: excelDate(r[c('Proposed COD')]) ?? (typeof r[c('Proposed COD')] === 'string' ? new Date(r[c('Proposed COD')].replace(/^(\d\d)-(\d{4})$/, '$2-$1-01')) : null), offshore: /OSW/i.test(fuel) });
      n++;
    }
  }
  if (!n) throw new Error('no wind rows found');
  live.add('NYISO');
  queueAsOf.NYISO = meta['q-nyiso.xlsx'];
}, null);

// LBNL: every other region (West, Southeast, ISO-NE), plus any live region that failed above.
await attempt('LBNL queue', async () => {
  const wb = XLSX.read(readFileSync(await get('q-lbnl.xlsx', SOURCES.lbnl)), { type: 'buffer', dense: true, sheets: '03. Complete Queue Data' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['03. Complete Queue Data'], { header: 1, raw: true });
  const hi = rows.findIndex((r) => r[0] === 'q_id');
  const h = rows[hi];
  // Column names changed between editions (2025: type1, mw1, IA_status_clean; 2026: type_1, mw_1, IA_phase_clean).
  const c = (k) => { const i = h.indexOf(k); return i >= 0 ? i : h.indexOf(k.replace(/(type|mw)(\d)$/, '$1_$2').replace('IA_status_clean', 'IA_phase_clean')); };
  if (c('type1') < 0 || c('mw1') < 0) throw new Error('LBNL columns changed');
  const regions = new Set();
  for (const r of rows.slice(hi + 1)) {
    const region = r[c('region')];
    if (live.has(region) || r[c('q_status')] !== 'active' || !/Wind/.test(String(r[c('type_clean')]))) continue;
    const types = [r[c('type1')], r[c('type2')], r[c('type3')]];
    const wi = Math.max(0, types.findIndex(isWind));
    const iaStatus = String(r[c('IA_status_clean')] ?? '');
    const na = (v) => (v === 'NA' ? '' : v);
    addQueue(region, { name: na(r[c('project_name')]) || `${r[c('q_id')]} · ${na(r[c('poi_name')])}`, developer: na(r[c('developer')]), state: r[c('state')], county: r[c('county')], mw: Number(r[c(`mw${wi + 1}`)]) || Number(r[c('mw1')]), phase: `${iaStatus} (${r[c('utility')]})`, stage: /IA Executed|Construction/i.test(iaStatus) ? 1 : 0, qDate: excelDate(r[c('q_date')]), due: excelDate(r[c('prop_date')]), offshore: /Offshore/.test(String(r[c('type_clean')])) });
    regions.add(region);
  }
  for (const reg of regions) queueAsOf[reg] = 'LBNL, end of 2025';
}, null);

// Projects already in EIA's planned list are shown from EIA (better data): drop their queue twins.
const simple = (s) => String(s ?? '').toLowerCase().replace(/\b(wind|energy|farm|project|power|center|centre|llc|lp|inc|repower(ing)?|phase|the)\b|[^a-z0-9]/g, '');
const eiaNames = new Set(planned.map((p) => `${p[2]}/${simple(p[1])}`));
const queueAll = queue.length;
for (let i = queue.length - 1; i >= 0; i--) {
  const n = simple(queue[i][1].replace(/^[A-Z0-9-]+ · /, ''));
  if (n.length > 3 && eiaNames.has(`${queue[i][3]}/${n}`)) queue.splice(i, 1);
}
queue.sort((a, b) => b[7] - a[7]);

// =====================================================================================
// 5b. Canada. No national list of planned projects exists, so: Alberta's AESO connection list
// (monthly, read automatically) plus the provincial procurements kept by hand in
// scripts/grid-canada.json (Québec, BC, Ontario, Saskatchewan, Nova Scotia, New Brunswick, NL).
// =====================================================================================
const queueUs = queue.length;
const canadaFile = JSON.parse(readFileSync(join(root, 'scripts/grid-canada.json'), 'utf8'));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
await attempt('AESO list', async () => {
  const page = readFileSync(await get('aeso-page.html', SOURCES.aeso), 'utf8');
  const links = [...page.matchAll(/href="([^"]*\/(\w+)-(\d{4})-Project-List\.xlsx)"/g)]
    .filter((m) => MONTHS.includes(m[2]))
    .map((m) => ({ url: new URL(m[1], SOURCES.aeso).href, key: Number(m[3]) * 12 + MONTHS.indexOf(m[2]), label: `${m[2]} ${m[3]}` }))
    .sort((a, b) => b.key - a.key);
  if (!links.length) throw new Error('no project list link on the AESO page');
  const wb = XLSX.read(readFileSync(await get('q-aeso.xlsx', links[0].url)), { type: 'buffer', cellDates: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
  const h = rows[0].map((x) => String(x ?? '').trim());
  const c = (k) => h.indexOf(k);
  if (c('Project Name') < 0 || c('MW Type') < 0) throw new Error('AESO list columns changed');
  let n = 0;
  for (const r of rows.slice(1)) {
    if (!/wind/i.test(String(r[c('MW Type')] ?? '')) || /energized|cancel|withdrawn/i.test(String(r[c('Status')] ?? ''))) continue;
    // A project can connect in up to 3 steps (EN1..EN3); its size is the largest supply (STS) MW.
    const mw = Math.max(...[1, 2, 3].map((k) => Number(r[c(`EN${k} STS MW`)]) || 0));
    const isd = [1, 2, 3].map((k) => r[c(`EN${k} ISD`)]).filter((d) => d instanceof Date).sort((a, b) => b - a)[0];
    const area = String(r[c('Planning Area')] ?? '');
    const at = canadaFile.aesoAreas[area.slice(0, 2)];
    if (!at) { warnings.push(`AESO: unknown planning area "${area}" (add it to aesoAreas in grid-canada.json)`); continue; }
    const stageNo = Number(r[c('Stage')]) || 0;
    const name = String(r[c('Project Name')] ?? '').trim();
    // AESO stages: 1 scope, 2 proposal, 3 needs/facility application, 4 approval, 5 construction / energization.
    queue.push(['AESO', name.replace(/^P\d+\s+/, ''), '', 'AB', `${area.slice(3)} (planning area)`, r4(at[0] + jitter(name, 'a')), r4(at[1] + jitter(name, 'o')), r1(mw), `AESO stage ${stageNo}${r[c('Cluster')] ? ` · ${r[c('Cluster')]}` : ''} · ${r[c('Status')]}`, stageNo >= 5 ? 2 : stageNo >= 3 ? 1 : 0, r[c('Applied On')] instanceof Date ? r[c('Applied On')].getUTCFullYear() : 0, isd ? ym(isd) : '', 0, 0, 'CA', links[0].url]);
    n++;
  }
  if (!n) throw new Error('no wind rows found');
  queueAsOf.AESO = links[0].label;
}, null);

const CA_STAGE = { zone: 0, proposed: 0, selected: 1, contracted: 1, approved: 1, build: 2 };
for (const p of canadaFile.projects) {
  if (!p.url || !(p.lat && p.lon) || !(p.status in CA_STAGE)) { warnings.push(`grid-canada.json: skipped "${p.name}" (needs url, lat/lon and a known status)`); continue; }
  queue.push([p.program ? p.program.replace(/\s*\(.*\)$/, '') : p.prov, p.name, [p.developer || '—', p.partners].filter(Boolean).join(' · '), p.prov, p.place.split(',')[0], p.lat, p.lon, r1(p.mw || 0), p.status, CA_STAGE[p.status], 0, p.due ?? '', p.offshore ? 1 : 0, 0, 'CA', p.url, p.note ?? '']);
}
queue.sort((a, b) => b[7] - a[7]);

// =====================================================================================
// 6. Data centers (North America incl. Central America and the Caribbean), not cancelled
// dcs: [name, developer, status, mw, lat, lon, state, opens, county, country]
// =====================================================================================
let dcAsOf = '';
const DC_STATUS = { planned: 'P', permitted: 'A', under_construction: 'U', operational: 'O', paused: 'H' };
const dcs = await attempt('Groundbroken', async () => {
  const j = JSON.parse(readFileSync(await get('groundbroken-sites.json', SOURCES.dc), 'utf8'));
  dcAsOf = j.sites.reduce((m, s) => (s.as_of && s.as_of > m ? s.as_of : m), '');
  return j.sites
    .filter((s) => DC_STATUS[s.status] && Number.isFinite(s.lat) && Number.isFinite(s.lon) && s.lat > 5 && s.lon < -50 && s.lon > -170 && !(s.lat < 13 && s.lon > -77))
    .map((s) => [s.name ?? '', s.developer ?? '', DC_STATUS[s.status], r1(Number(s.mw) || 0), r4(s.lat), r4(s.lon), s.state ?? s.country, String(s.opens ?? ''), s.county ?? '', s.country ?? ''])
    .sort((a, b) => b[3] - a[3]);
}, []);

// =====================================================================================
// 7. Announced turbine orders (hand-kept in scripts/grid-orders.json, every entry with its source)
// orders: [oem, model, project, country, state, lat, lon, mw, status, year, url, eiaPlantId, note]
// =====================================================================================
const ordersFile = JSON.parse(readFileSync(join(root, 'scripts/grid-orders.json'), 'utf8'));
const plannedById = new Map(planned.map((p) => [p[11], p]));
// Orders for operating farms: give the farm its brand (and the source), by name.
const opName = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
for (const o of ordersFile.orders.filter((x) => x.status === 'op' && x.url)) {
  const row = operating.find((r) => opName(r[1]) === opName(o.project) && (!o.country || r[16] === o.country));
  if (!row) { warnings.push(`order for operating farm "${o.project}" matched no farm`); continue; }
  const brand = oemName(o.brand);
  row[9] = row[9] ? row[9] : brand;
  row[17] = row[17] || brand;
  row[10] = row[10] || `${brand} ${o.model ?? ''}`.trim();
  row[18] = o.url;
}
const orders = ordersFile.orders
  .filter((o) => o.url && o.brand && o.status !== 'op')
  .map((o) => {
    const p = o.eia ? plannedById.get(o.eia) : null;
    return [oemName(o.brand), o.model ?? '', o.project, o.country ?? 'US', o.state ?? p?.[2] ?? '', o.lat ?? p?.[4] ?? 0, o.lon ?? p?.[5] ?? 0, o.mw ?? p?.[6] ?? 0, o.status ?? 'build', o.year ?? p?.[8] ?? '', o.url, o.eia ?? 0, o.owner ?? ''];
  })
  .filter((o) => o[5] && o[6]);

// =====================================================================================
// Output
// =====================================================================================
const data = {
  asOf: { eia: asOfEia ? ym(asOfEia) : '', uswtdb: usTurbineAsOf, cawtdb: meta['ca-wtdb.xlsx'] ?? '', osm: meta['osm-wind.json'] ?? '', dc: dcAsOf, orders: ordersFile.updated ?? '', canada: canadaFile.updated ?? '', queue: queueAsOf, built: today, year: yearNow },
  companies,
  planned,
  operating,
  queue,
  oems,
  dcs,
  orders,
  canada: { updated: canadaFile.updated, procurements: canadaFile.procurements },
};

// Base map: North American countries (Natural Earth via world-atlas) and US states (us-atlas).
const NA = new Set(['124', '484', '840', '304', '084', '188', '222', '320', '340', '558', '591', '192', '214', '332', '388', '044', '630', '780', '052', '533', '531', '535', '662', '670', '308', '212', '028', '659', '850', '092', '136', '796', '652', '663', '534', '660', '500', '312', '474']);
const roundC = (c) => (typeof c[0] === 'number' ? [Math.round(c[0] * 1000) / 1000, Math.round(c[1] * 1000) / 1000] : c.map(roundC));
const slim = (f) => ({ type: 'Feature', properties: { name: f.properties.name }, geometry: { type: f.geometry.type, coordinates: roundC(f.geometry.coordinates) } });
const world = req('world-atlas/countries-50m.json');
const countries = feature(world, world.objects.countries).features.filter((f) => f.geometry && NA.has(String(f.id).padStart(3, '0'))).map(slim);
const others = feature(world, world.objects.countries).features.filter((f) => f.geometry && ['170', '862', '218', '328'].includes(String(f.id).padStart(3, '0'))).map(slim);
const states = feature(usCounties, usCounties.objects.states).features.map(slim);

// Guard: never publish a broken build over a good one.
if (operating.length < 1000 || oems.length < 5) {
  console.error(`✗ too little data (operating ${operating.length}, makers ${oems.length}); not writing.`);
  for (const w of warnings) console.error(`  ! ${w}`);
  process.exit(1);
}
writeFileSync(join(outDir, 'data.json'), JSON.stringify(data));
writeFileSync(join(outDir, 'base.json'), JSON.stringify({ countries, others, states }));
writeFileSync(metaFile, JSON.stringify(meta, null, 1));

const sum = (a, i) => Math.round(a.reduce((s, r) => s + r[i], 0));
const byCountry = operating.reduce((m, o) => ((m[o[16]] = (m[o[16]] ?? 0) + o[5]), m), {});
console.log(`✓ ${join(outDir, 'data.json')} (${(JSON.stringify(data).length / 1024).toFixed(0)} KB)`);
console.log(`  EIA-860M ${data.asOf.eia}: ${planned.length} planned wind projects (${sum(planned, 6)} MW)`);
console.log(`  operating: ${operating.length} plants, MW by country ${JSON.stringify(Object.fromEntries(Object.entries(byCountry).map(([k, v]) => [k, Math.round(v)])))}`);
console.log(`  queues: ${queue.length} active wind requests (${sum(queue, 7)} MW; ${queueAll - queueUs} already in EIA; ${queue.length - queueUs} in Canada) ${JSON.stringify(queueAsOf)}`);
console.log(`  makers: ${oems.slice(0, 6).map((o) => `${o[0]} ${Math.round(o[1])}`).join(', ')}`);
console.log(`  data centers: ${dcs.length} (${sum(dcs, 3)} MW), as of ${dcAsOf}`);
for (const w of warnings) console.log(`  ! ${w}`);
