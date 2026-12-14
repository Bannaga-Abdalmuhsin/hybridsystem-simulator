/*
 * views.js - supporting views for the static GSM hybrid EMS app.
 *
 * Pure, dependency-free ES module. It only turns data into HTML strings; it does
 * not touch the DOM, make network requests or keep state. The host app inserts
 * the returned HTML and wires up:
 *   - <input data-config="key">            editable config values
 *   - <button data-seek="minute">          jump playback to a minute
 *   - <button data-action="...">           csv | print | export-json | import-json | compare
 *
 * Public API:
 *   renderView(name, context) -> string
 *   VIEW_NAMES                -> ordered list of navigation labels
 *   CONFIG_KEYS               -> every config key an input can be generated for
 *
 * context = { config, rows, events, summary, comparisons?, currency? }
 * All data is treated as untrusted and HTML-escaped.
 */

export const VIEW_NAMES = Object.freeze([
  'Configuration', 'Equipment', 'Weather & load', 'EMS rules',
  'Event log', 'Compare', 'Financials', 'Reports',
]);

/* ------------------------------------------------------------------ helpers */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/** Finite number or null. Accepts numeric strings; never coerces null/''/NaN to 0. */
function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v)) return +v;
  return null;
}
const fmt = (v, d = 2) => {
  const n = num(v);
  return n === null ? '\u2014' : n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
};
const signed = (v, d = 2) => {
  const n = num(v);
  if (n === null) return '\u2014';
  return (n > 0 ? '+' : n < 0 ? '\u2212' : '') + fmt(Math.abs(n), d);
};
/** "HH:MM" or number -> minute of day, else null */
function minuteOf(v) {
  const n = num(v);
  if (n !== null) return n;
  const m = typeof v === 'string' && v.match(/^(\d{1,2}):(\d{2})$/);
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}
const hhmm = (min) => {
  const n = num(min);
  if (n === null) return '\u2014';
  const t = Math.round(n);
  return String(Math.floor(t / 60) % 24).padStart(2, '0') + ':' + String(((t % 60) + 60) % 60).padStart(2, '0');
};
const sum = (rows, k) => rows.reduce((a, r) => a + (num(r?.[k]) ?? 0), 0);
const maxOf = (rows, k) => rows.reduce((a, r) => Math.max(a, num(r?.[k]) ?? -Infinity), -Infinity);
const finiteOrNull = (v) => (Number.isFinite(v) ? v : null);
const kebab = (s) => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

/* ------------------------------------------------------ config definitions */

const GROUPS = [
  { title: 'Site demand', items: [
    { k: 'dcKw', l: 'Telecom DC load', u: 'kW', h: 'Load on the -48 V DC output of the telecom rectifier.' },
    { k: 'rectifierEff', l: 'Rectifier efficiency', u: 'eff', h: 'AC-to-DC efficiency used to convert DC load to AC input.' },
    { k: 'baseAcKw', l: 'Base AC load', u: 'kW', h: 'Other site loads (air conditioning, auxiliaries) at the MDB.' },
    { k: 'afternoonAcKw', l: 'Afternoon extra AC load', u: 'kW', h: 'Additional AC demand applied during the engine-defined afternoon window.' },
  ] },
  { title: 'AC1 generation', items: [
    { k: 'pvKw', l: 'Solar PV capacity', u: 'kWp', h: 'DC peak rating of the PV array.' },
    { k: 'windKw', l: 'Wind capacity', u: 'kW', h: 'Combined nameplate of the wind turbine sets.' },
    { k: 'inverterKw', l: 'Inverter AC rating', u: 'kW', h: 'Flat rating used by the model. No thermal derating is applied.' },
    { k: 'inverterEff', l: 'Inverter efficiency', u: 'eff', h: 'Single flat DC-to-AC efficiency.' },
  ] },
  { title: '48 V battery bank', items: [
    { k: 'batteryKwh', l: 'Usable bank energy', u: 'kWh', h: 'Energy capacity used for SOC arithmetic.' },
    { k: 'initialSoc', l: 'Initial SOC', u: 'soc', h: 'State of charge at the start of the run.' },
    { k: 'floorSoc', l: 'Hard floor SOC', u: 'soc', h: 'Battery is not discharged below this level.' },
    { k: 'maxSoc', l: 'Maximum SOC', u: 'soc', h: 'Charging stops here; surplus renewable energy is curtailed.' },
    { k: 'chargeKw', l: 'Max charge power', u: 'kW', h: 'Model limit on the DC bus. Not a verified battery rating.' },
    { k: 'dischargeKw', l: 'Max discharge power', u: 'kW', h: 'Model limit on the DC bus. Not a verified battery rating.' },
  ] },
  { title: 'ATS controller', items: [
    { k: 'startSoc', l: 'Start diesel at SOC', u: 'soc', h: 'Diesel is requested at or below this SOC when there is a power deficit.' },
    { k: 'returnSoc', l: 'Return to AC1 at SOC', u: 'soc', h: 'Upper threshold that must be reached before returning to AC1.' },
  ] },
  { title: 'AC2 generator and costs', items: [
    { k: 'genKw', l: 'Generator output', u: 'kW', h: 'Maximum AC output used by the model.' },
    { k: 'chargerKw', l: 'AC charger input', u: 'kW', h: 'Charger input power available on AC2 only. 0 means no generator charging.' },
    { k: 'tankLitres', l: 'Fuel tank', u: 'L', h: 'Tank volume used for autonomy arithmetic.' },
    { k: 'dieselPrice', l: 'Diesel price', u: 'cur/L', h: 'Editable cost input.' },
    { k: 'maintenancePerHour', l: 'Generator service cost', u: 'cur/h', h: 'Editable cost per generator running hour.' },
  ] },
];
export const CONFIG_KEYS = Object.freeze(GROUPS.flatMap((g) => g.items.map((i) => i.k)));
const DEF = Object.fromEntries(GROUPS.flatMap((g) => g.items).map((i) => [i.k, i]));

/* -------------------------------------------------------- context handling */

function prepare(context) {
  const c = context && typeof context === 'object' ? context : {};
  const config = c.config && typeof c.config === 'object' ? c.config : {};
  const rows = Array.isArray(c.rows) ? c.rows : [];
  const events = Array.isArray(c.events) ? c.events : [];
  const summary = c.summary && typeof c.summary === 'object' ? c.summary : {};

  // SOC / efficiency may arrive as 0-1 fractions or 0-100 percent. Detect once.
  const socPool = ['initialSoc', 'floorSoc', 'startSoc', 'returnSoc', 'maxSoc']
    .map((k) => num(config[k])).filter((v) => v !== null);
  const rs = rows.map((r) => num(r?.soc)).filter((v) => v !== null);
  if (num(summary.endSoc) !== null) socPool.push(num(summary.endSoc));
  const socMax = Math.max(...socPool, ...rs.slice(0, 2000));
  const socFrac = socPool.length > 0 && socMax <= 1;
  const effPool = ['rectifierEff', 'inverterEff'].map((k) => num(config[k])).filter((v) => v !== null);
  const effFrac = effPool.length > 0 && Math.max(...effPool) <= 1;

  let dtH = 1 / 60;
  if (rows.length > 1) {
    const a = minuteOf(rows[0]?.minute), b = minuteOf(rows[1]?.minute);
    if (a !== null && b !== null && b > a) dtH = (b - a) / 60;
  }
  const comparisons = normaliseComparisons(c.comparisons);
  const currency = typeof c.currency === 'string' && c.currency.trim() ? c.currency.trim() : 'SAR';
  const ctx = { config, rows, events, summary, comparisons, currency, socFrac, effFrac, dtH };
  ctx.derived = deriveFromRows(ctx);
  return ctx;
}

function normaliseComparisons(input) {
  if (!input || typeof input !== 'object') return [];
  const list = Array.isArray(input) ? input : Object.entries(input).map(([name, v]) => ({ name, ...(v && typeof v === 'object' ? v : {}) }));
  const out = [];
  list.forEach((item, i) => {
    if (!item || typeof item !== 'object') return;
    const summary = item.summary && typeof item.summary === 'object' ? item.summary : (item.fuel !== undefined ? item : null);
    if (!summary) return;
    const config = item.config && typeof item.config === 'object' ? item.config : null;
    out.push({ name: String(item.name ?? item.label ?? `Scenario ${i + 1}`), summary, config });
  });
  return out;
}

const soc100 = (ctx, v) => { const n = num(v); return n === null ? null : (ctx.socFrac ? n * 100 : n); };
const eff01 = (ctx, v) => { const n = num(v); return n === null ? null : (ctx.effFrac ? n : n / 100); };
const pctText = (ctx, v) => { const n = soc100(ctx, v); return n === null ? '\u2014' : fmt(n, 1) + '%'; };

/** Energies and peaks recomputed from rows (kW per row x row duration). */
function deriveFromRows(ctx) {
  const { rows, dtH } = ctx;
  if (!rows.length) return null;
  const peak = (k) => finiteOrNull(maxOf(rows, k));
  return {
    hours: rows.length * dtH,
    pvKwh: sum(rows, 'pv') * dtH,
    windKwh: sum(rows, 'wind') * dtH,
    loadKwh: sum(rows, 'load') * dtH,
    dcLoadKwh: sum(rows, 'dcLoad') * dtH,
    unmetAC: sum(rows, 'unmetAC') * dtH,
    unmetDC: sum(rows, 'unmetDC') * dtH,
    curtailed: sum(rows, 'curtailed') * dtH,
    dieselKwh: sum(rows, 'diesel') * dtH,
    fuel: sum(rows, 'fuel'),
    dieselHours: rows.filter((r) => (num(r?.fuel) ?? 0) > 0).length * dtH,
    peakPv: peak('pv'), peakWind: peak('wind'), peakLoad: peak('load'), peakDc: peak('dcLoad'),
  };
}

/** Peak AC load: from rows when available, otherwise estimated from config. */
function peakLoad(ctx) {
  if (ctx.derived && ctx.derived.peakLoad !== null) return { kw: ctx.derived.peakLoad, basis: 'maximum of rows.load' };
  const c = ctx.config, e = eff01(ctx, c.rectifierEff);
  const dc = num(c.dcKw), b = num(c.baseAcKw), a = num(c.afternoonAcKw);
  if (dc === null || e === null || e <= 0 || b === null || a === null) return null;
  return { kw: dc / e + b + a, basis: 'estimate: dcKw / rectifierEff + baseAcKw + afternoonAcKw' };
}

/* ------------------------------------------------------------ html pieces */

const STYLE = `<style>
.gv{--gv-line:#ddd6ed;--gv-muted:#605877;--gv-warn:#a32a35;--gv-amber:#854300;--gv-ok:#005946;font-size:14px;line-height:1.5}
.gv h2{margin:.2em 0 .4em}.gv h3{margin:1.2em 0 .4em}.gv p{margin:.4em 0}
.gv table{width:100%;border-collapse:collapse;font-size:13px;margin:.4em 0}
.gv caption{text-align:left;font-weight:600;padding:4px 0}
.gv th,.gv td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--gv-line);vertical-align:top}
.gv td.n,.gv th.n{text-align:right;font-variant-numeric:tabular-nums}
.gv .tw{overflow-x:auto}
.gv .gv-note,.gv .gv-callout{border:1px solid var(--gv-line);border-left:4px solid #552099;border-radius:8px;padding:8px 12px;margin:10px 0;font-size:13px}
.gv .gv-callout.bad{border-left-color:var(--gv-warn)}.gv .gv-callout.warn{border-left-color:#d26a07}
.gv .muted{color:var(--gv-muted)}
.gv .badge{display:inline-block;border-radius:999px;padding:0 8px;font-size:11px;font-weight:700;border:1px solid var(--gv-line);white-space:nowrap}
.gv .b-stated{background:#ccf6ed;color:var(--gv-ok)}.gv .b-model{background:#eee8fb;color:#3d1a73}
.gv .b-derived{background:#e3f0ff;color:#0b3d75}.gv .b-unverified{background:#ffebcf;color:var(--gv-amber)}
.gv .b-assumption{background:#fff6c9;color:#6b5600}.gv .b-high{background:#fde0e3;color:var(--gv-warn)}
.gv .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:4px 18px}
.gv .field{display:flex;flex-direction:column;gap:2px;padding:6px 0}
.gv .field>span{display:flex;justify-content:space-between;gap:8px;font-weight:600}
.gv .field input{width:100%;max-width:200px}
.gv .field small{color:var(--gv-muted);font-weight:400}
.gv .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:9px;margin:8px 0}
.gv .card{background:#f4f2fa;border-radius:10px;padding:10px 12px;font-size:12px}.gv .card b{display:block;font-size:20px}
.gv .actions{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
.gv ul.w{list-style:none;padding:0;margin:0}.gv ul.w>li{border:1px solid var(--gv-line);border-left:4px solid #d26a07;border-radius:8px;padding:8px 12px;margin:8px 0}
.gv ul.w>li.high{border-left-color:var(--gv-warn)}.gv ul.w>li.info{border-left-color:#552099}
.gv .bar{position:relative;height:26px;background:#f4f2fa;border-radius:6px;margin:26px 0 30px}
.gv .bar i{position:absolute;top:-4px;bottom:-4px;width:2px;background:#24183f}
.gv .bar em{position:absolute;font-style:normal;font-size:11px;white-space:nowrap;transform:translateX(-50%)}
.gv svg{width:100%;height:auto;display:block}
@media print{.gv .actions{display:none}}
</style>`;

const badge = (kind, text) => `<span class="badge b-${kind}">${esc(text)}</span>`;
const BASIS = {
  stated: () => badge('stated', 'Stated'),
  model: () => badge('model', 'Model input'),
  derived: () => badge('derived', 'Derived'),
  unverified: () => badge('unverified', 'Unverified'),
  assumption: () => badge('assumption', 'Assumption'),
};

function disclaimer() {
  return `<aside class="gv-note" role="note"><strong>Local planning model, illustrative only.</strong>
 Every figure is calculated in this browser from the editable inputs and the simulation shown. It is not an engineering design,
 equipment rating, procurement basis, safety certification or commissioning record. Verify with manufacturer datasheets,
 applicable codes and a qualified engineer before acting on any value.</aside>`;
}

function shell(name, title, intro, body) {
  return `${STYLE}<div class="gv" data-view="${esc(name)}"><h2>${esc(title)}</h2>${intro ? `<p class="muted">${intro}</p>` : ''}${body}${disclaimer()}</div>`;
}

function table(caption, head, body, opts = {}) {
  const th = head.map((h, i) => `<th scope="col"${opts.num?.includes(i) ? ' class="n"' : ''}>${h}</th>`).join('');
  const tr = body.map((r) => `<tr>${r.map((c, i) => `<td${opts.num?.includes(i) ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('');
  return `<div class="tw"><table>${caption ? `<caption>${esc(caption)}</caption>` : ''}<thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
}
const card = (label, value) => `<div class="card">${esc(label)}<b>${value}</b></div>`;
const button = (action, label, title) =>
  `<button type="button" data-action="${esc(action)}"${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</button>`;
const seekButton = (minute, label) => {
  const m = minuteOf(minute);
  return m === null ? esc(label) : `<button type="button" data-seek="${esc(Math.round(m))}" aria-label="Seek to ${esc(label)}">${esc(label)}</button>`;
};

function configInput(ctx, key) {
  const d = DEF[key];
  const v = num(ctx.config[key]);
  const isPct = d.u === 'soc' || d.u === 'eff';
  const frac = d.u === 'soc' ? ctx.socFrac : ctx.effFrac;
  const unit = isPct ? (frac ? 'fraction 0\u20131' : '%') : d.u.replace('cur', esc(ctx.currency));
  const max = isPct ? ` max="${frac ? 1 : 100}"` : '';
  const id = `gv-cfg-${key}`;
  return `<div class="field"><label for="${id}"><span>${esc(d.l)} <small>${esc(unit)}</small></span></label>
<input id="${id}" type="number" inputmode="decimal" required min="0"${max} step="any" name="${esc(key)}" data-config="${esc(key)}" value="${v === null ? '' : esc(v)}"${v === null ? ' aria-invalid="true"' : ''} aria-describedby="${id}-h">
<small id="${id}-h" class="muted">${esc(d.h)}${v === null ? ' <strong>Missing from config.</strong>' : ''}</small></div>`;
}

/* --------------------------------------------------- validation / warnings */

function configIssues(ctx) {
  const c = ctx.config, out = [];
  const missing = CONFIG_KEYS.filter((k) => num(c[k]) === null);
  if (missing.length) out.push(`Missing or non-numeric config values: ${missing.join(', ')}.`);
  const neg = CONFIG_KEYS.filter((k) => num(c[k]) !== null && num(c[k]) < 0);
  if (neg.length) out.push(`Negative values are not meaningful: ${neg.join(', ')}.`);
  const [fl, st, rt, mx, ini] = ['floorSoc', 'startSoc', 'returnSoc', 'maxSoc', 'initialSoc'].map((k) => soc100(ctx, c[k]));
  if ([fl, st, rt, mx].every((x) => x !== null) && !(fl < st && st < rt && rt <= mx)) out.push('SOC thresholds should satisfy floor < start < return \u2264 max.');
  if (mx !== null && mx > 100) out.push('Maximum SOC is above 100%.');
  if (ini !== null && fl !== null && ini < fl) out.push('Initial SOC is below the hard floor.');
  if (ini !== null && mx !== null && ini > mx) out.push('Initial SOC is above the maximum SOC.');
  ['rectifierEff', 'inverterEff'].forEach((k) => {
    const e = eff01(ctx, c[k]);
    if (e !== null && (e <= 0 || e > 1)) out.push(`${k} must be above 0 and at most 100%.`);
  });
  if (num(c.batteryKwh) !== null && num(c.batteryKwh) <= 0) out.push('batteryKwh must be greater than zero.');
  const pk = peakLoad(ctx);
  if (pk) {
    if (num(c.inverterKw) !== null && pk.kw > num(c.inverterKw) + 1e-9) out.push(`Peak AC load ${fmt(pk.kw)} kW exceeds inverterKw ${fmt(c.inverterKw)} kW; the model will request diesel for this.`);
    if (num(c.genKw) !== null && pk.kw > num(c.genKw) + 1e-9) out.push(`Peak AC load ${fmt(pk.kw)} kW exceeds genKw ${fmt(c.genKw)} kW; unserved energy is expected.`);
  }
  return out;
}

function safetyWarnings(ctx) {
  const c = ctx.config, w = [];
  const pk = peakLoad(ctx);
  const inv = num(c.inverterKw), invEff = eff01(ctx, c.inverterEff), disch = num(c.dischargeKw), chg = num(c.chargeKw);
  const pv = num(c.pvKw), batt = num(c.batteryKwh), dc = num(c.dcKw), rect = eff01(ctx, c.rectifierEff);

  w.push({
    level: 'high', status: 'Not verified: data missing', title: 'Cold-temperature PV open-circuit voltage (Voc)',
    html: `<p>Voc rises as modules get colder. The string Voc at the <em>lowest site temperature</em> must stay below the lowest of the MPPT controller maximum input voltage and the module and system voltage limits, with margin.</p>
<p>Check: <code>N_series \u00d7 Voc_STC \u00d7 (1 + \u03b2Voc \u00d7 (T_min \u2212 25 \u00b0C))</code> &lt; MPPT max Vdc and system limit.</p>
<p>The ${pv === null ? 'PV capacity' : `${esc(fmt(pv, 1))} kWp rating`} says nothing about voltage. Needed and not provided: module model, Voc and \u03b2Voc from the datasheet, modules per string, MPPT maximum input voltage, coldest recorded site temperature. <strong>No Voc compliance is claimed.</strong></p>`,
  });

  const pvA = pv !== null ? (pv * 1000) / 48 : null, chgA = chg !== null ? (chg * 1000) / 48 : null;
  w.push({
    level: 'high', status: 'Not verified: data missing', title: 'PV string currents, parallel strings and fusing',
    html: `<p>Verify per MPPT input: string Isc \u00d7 number of parallel strings against the controller maximum input and short-circuit current rating; conductor and fuse sizing using the Isc multipliers required by the applicable code; and module maximum series fuse rating. Where three or more strings are paralleled, reverse (back-feed) current protection is normally required.</p>
<p>Arithmetic only, at 48 V nominal: ${pvA === null ? 'PV current unavailable' : `${esc(fmt(pvA, 0))} A is what ${esc(fmt(pv, 1))} kWp would carry if every watt reached a 48 V bus`}${chgA === null ? '' : `; the model charge limit of ${esc(fmt(chg, 1))} kW is ${esc(fmt(chgA, 0))} A`}. This is <em>not</em> a controller or busbar rating; real battery voltage varies and controller output current limits apply. Number of MPPT controllers, per-input current limits and string layout are <strong>unverified</strong>.</p>`,
  });

  const failKw = dc;
  w.push({
    level: 'warn', status: 'Not verified: module count unknown', title: 'Telecom rectifier N+1 redundancy',
    html: `<p>N+1 holds only if, with any single rectifier module failed, the remaining modules still supply the full DC load${failKw === null ? '' : ` (<strong>${esc(fmt(failKw))} kW</strong> DC${rect && rect > 0 ? `, ${esc(fmt(failKw / rect))} kW AC input at the configured efficiency` : ''})`} plus any battery recharge current you intend to allow.</p>
<p>Required: <code>(N \u2212 1) \u00d7 module_rating \u2265 DC load + charge allowance</code>. Module count, per-module rating and whether the shelf shares a single controller are <strong>unverified</strong>, so N+1 is neither confirmed nor assumed. N+1 on modules does not cover a shared AC input, the MDB, the ATS or the DC distribution. The rectifier is listed as 230 V AC input while the inverter is three-phase: confirm which phase feeds it and the phase balance.</p>`,
  });

  let thermal;
  if (pk && inv !== null && inv > 0) {
    const need = pk.kw / inv;
    const dcIn = invEff && invEff > 0 ? (inv / invEff) : null;
    thermal = `<p>The model treats the inverter as <strong>${esc(fmt(inv))} kW</strong> at all times. Peak AC load is <strong>${esc(fmt(pk.kw))} kW</strong> (${esc(pk.basis)}), which is <strong>${esc(fmt(need * 100, 0))}%</strong> of that rating. ${need > 1 ? '<strong>This already exceeds the flat rating.</strong> ' : `If real output derating (heat, altitude, enclosure) falls below <strong>${esc(fmt(need * 100, 0))}%</strong> of nameplate, the peak load no longer fits. `}The derating curve, rated ambient and surge capability are <strong>unverified</strong>; compressor start-up surge is not modelled.</p>
<p>${dcIn === null ? '' : `At full rating the inverter would draw about ${esc(fmt(dcIn))} kW from the 48 V bus (${esc(fmt((dcIn * 1000) / 48, 0))} A at 48 V nominal, arithmetic only). `}${disch !== null && dcIn !== null && dcIn > disch ? `The battery discharge limit (${esc(fmt(disch))} kW) is below this, so full inverter output needs simultaneous renewable input.` : ''}</p>`;
  } else {
    thermal = '<p>Peak load or inverter rating is unavailable, so headroom cannot be computed. Derating curve and rated ambient are <strong>unverified</strong>.</p>';
  }
  w.push({ level: pk && inv !== null && pk.kw > inv ? 'high' : 'warn', status: pk && inv !== null ? 'Headroom computed; derating unverified' : 'Not verified', title: 'Inverter thermal derating', html: thermal });

  if (batt !== null && batt > 0 && disch !== null && chg !== null) {
    w.push({
      level: 'warn', status: 'Limits are model values', title: 'Battery limits, BMS compatibility and DC protection',
      html: `<p>Model limits: charge ${esc(fmt(chg))} kW (${esc(fmt(chg / batt, 2))} C), discharge ${esc(fmt(disch))} kW (${esc(fmt(disch / batt, 2))} C) on ${esc(fmt(batt))} kWh. These are simulation caps, not cell or BMS ratings. Chemistry, BMS communication with the inverter and charge controllers, temperature charge limits, and DC fuse/breaker interrupting rating for the bank's prospective short-circuit current are <strong>unverified</strong>.</p>`,
    });
  }
  w.push({
    level: 'warn', status: 'Not verified', title: 'Wind turbine controllers and ATS',
    html: '<p>Wind turbines must never be left unloaded: confirm a diversion/dump load or brake exists so a disconnected battery or tripped controller cannot cause overspeed or over-voltage. For the ATS, confirm a mechanical or electrical interlock prevents the generator and inverter from paralleling or back-feeding, and that the optional generator charger is enabled only on AC2 as modelled. None of this is simulated.</p>',
  });
  return w;
}

function warningList(ws) {
  return `<ul class="w">${ws.map((x) => `<li class="${esc(x.level)}"><strong>${esc(x.title)}</strong> ${badge(x.level === 'high' ? 'high' : 'unverified', x.status)}<div>${x.html}</div></li>`).join('')}</ul>`;
}

/* ------------------------------------------------------------- costs/data */

function costOf(summary, config, fallbackConfig) {
  const f = num(summary?.fuel), rt = num(summary?.runtime);
  const price = num(config?.dieselPrice ?? fallbackConfig?.dieselPrice);
  const maint = num(config?.maintenancePerHour ?? fallbackConfig?.maintenancePerHour);
  if (f === null || rt === null || price === null || maint === null) return null;
  return { fuelCost: f * price, maintCost: rt * maint, total: f * price + rt * maint, usedFallback: !(config && num(config.dieselPrice) !== null) };
}

function consistency(ctx) {
  const d = ctx.derived, s = ctx.summary;
  if (!d) return [];
  const rows = [
    ['Diesel fuel (L)', s.fuel, d.fuel],
    ['Diesel runtime (h; rows with fuel > 0)', s.runtime, d.dieselHours],
    ['Unmet AC (kWh)', s.unmetAC, d.unmetAC],
    ['Unmet DC (kWh)', s.unmetDC, d.unmetDC],
    ['Curtailed (kWh)', s.curtailed, d.curtailed],
    ['Renewable (kWh; PV + wind produced)', s.renewable, d.pvKwh + d.windKwh],
    ['Load (kWh; sum of rows.load)', s.load, d.loadKwh],
  ];
  return rows.map(([label, a, b]) => {
    const sv = num(a);
    const ok = sv !== null && Math.abs(sv - b) <= Math.max(0.01, 0.01 * Math.abs(b));
    return { label, summary: sv, derived: b, ok };
  });
}
function consistencyTable(ctx) {
  const rows = consistency(ctx);
  if (!rows.length) return '<p class="muted">No rows supplied, so summary values cannot be cross-checked.</p>';
  const bad = rows.filter((r) => !r.ok).length;
  return `${table('Summary vs values recomputed from rows (assumes rows are kW or L per row interval)', ['Quantity', 'summary', 'From rows', 'Check'],
    rows.map((r) => [esc(r.label), fmt(r.summary), fmt(r.derived), r.ok ? 'Match' : 'Differs'] ), { num: [1, 2] })}
${bad ? '<div class="gv-callout warn" role="alert">Some values differ. Units or definitions in the summary may not be the ones assumed here (for example runtime in minutes, or renewable counted as delivered rather than produced). Interpret the affected numbers with care.</div>' : ''}`;
}

/* ------------------------------------------------------------------- charts */

function lineChart(ctx, { label, series, yMax, yUnit }) {
  const n = ctx.rows.length;
  if (n < 2) return '';
  const step = Math.max(1, Math.ceil(n / 480));
  const X0 = 40, W = 720, Y0 = 213, H = 195;
  const x = (i) => X0 + (i / (n - 1)) * W;
  let g = '';
  // diesel-active shading (rows with fuel > 0)
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const on = i < n && (num(ctx.rows[i]?.fuel) ?? 0) > 0;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { g += `<rect x="${x(start).toFixed(1)}" y="18" width="${Math.max(0.6, x(i - 1) - x(start)).toFixed(1)}" height="${H}" fill="#ffefd9"/>`; start = -1; }
  }
  for (let t = 0; t <= 4; t++) {
    const y = Y0 - (t * H) / 4;
    g += `<path d="M${X0} ${y}h${W}" stroke="#ddd"/><text x="${X0 - 4}" y="${y + 4}" text-anchor="end">${esc(fmt((yMax * t) / 4, yMax < 10 ? 1 : 0))}</text>`;
    const hrs = ctx.derived.hours;
    g += `<text x="${X0 + (t * W) / 4}" y="234" text-anchor="middle">${esc(fmt((hrs * t) / 4, 0))}h</text>`;
  }
  series.forEach((s) => {
    const pts = [];
    for (let i = 0; i < n; i += step) pts.push(`${x(i).toFixed(1)},${(Y0 - H * Math.min(1, Math.max(0, s.values[i] / yMax))).toFixed(1)}`);
    g += `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" points="${pts.join(' ')}"/>`;
  });
  const legend = series.map((s) => `<span style="color:${s.color}">\u2501 ${esc(s.label)}</span>`).join(' &nbsp; ');
  return `<figure style="margin:8px 0"><figcaption><strong>${esc(label)}</strong> <span class="muted">(${esc(yUnit)}; shaded = diesel burning)</span></figcaption>
<svg viewBox="0 0 800 242" role="img" aria-label="${esc(label)} over ${esc(fmt(ctx.derived.hours, 0))} hours"><g font-size="11" fill="#605877">${g}</g></svg><div>${legend}</div></figure>`;
}

/* -------------------------------------------------------------------- views */

function viewConfiguration(ctx) {
  const issues = configIssues(ctx);
  const body = `${issues.length ? `<div class="gv-callout bad" role="alert"><strong>Input checks</strong><ul>${issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>` : '<div class="gv-callout">All inputs pass the basic range and ordering checks. This does not validate them against real equipment.</div>'}
<form class="config-form" onsubmit="return false" novalidate>${GROUPS.map((g) => `<fieldset style="border:1px solid var(--gv-line,#ddd6ed);border-radius:10px;margin:10px 0"><legend><strong>${esc(g.title)}</strong></legend><div class="fields">${g.items.map((i) => configInput(ctx, i.k)).join('')}</div></fieldset>`).join('')}</form>
<p class="muted">SOC and efficiency values are shown in the form the engine supplies (${ctx.socFrac ? 'SOC as 0\u20131 fractions' : 'SOC as percent'}; ${ctx.effFrac ? 'efficiency as 0\u20131 fractions' : 'efficiency as percent'}). Currency shown as ${esc(ctx.currency)}; this is an assumption carried over from the legacy simulator, not a verified tariff.</p>
<div class="actions">${button('export-json', 'Export JSON', 'Download current configuration and results')}${button('import-json', 'Import JSON', 'Load configuration from a JSON file')}</div>`;
  return shell('configuration', 'Configuration', 'Edit the model inputs. The app recalculates the run when a value changes.', body);
}

function viewEquipment(ctx) {
  const c = ctx.config;
  const v = (k, d = 2) => fmt(c[k], d);
  const b = (kind) => BASIS[kind]();
  const diagram = 'Site diagram (original page)';
  const pvDiff = num(c.pvKw) !== null && num(c.pvKw) !== 12 ? ` Model value ${esc(v('pvKw'))} kWp differs from the stated 12 kWp.` : '';
  const windDiff = num(c.windKw) !== null && num(c.windKw) !== 2 ? ` Model value ${esc(v('windKw'))} kW differs from the stated 2 kW.` : '';
  const ahEq = num(c.batteryKwh) !== null && c.batteryKwh > 0 ? fmt((c.batteryKwh * 1000) / 48, 0) : null;
  const inv = [
    ['Wind turbine sets', `4 \u00d7 500 W, 2 kW combined${windDiff}`, b('stated'), `${diagram}. Model windKw = ${esc(v('windKw'))} kW. Make, rotor size, cut-in speed and power curve not provided.`],
    ['Wind rectifiers and charge controllers', 'Ratings not provided', b('unverified'), 'Voltage, current, dump-load/brake arrangement unknown.'],
    ['Solar PV array', `12 kWp${pvDiff}`, b('stated'), `${diagram}. Model pvKw = ${esc(v('pvKw'))} kWp. Module model, count, Voc, Isc and string layout not provided.`],
    ['PV combiner and DC protection panel', 'Ratings not provided', b('unverified'), 'Fuse and SPD ratings, string count unknown.'],
    ['MPPT solar charge controllers', 'Quantity and ratings not provided', b('unverified'), 'Max input voltage and per-input current unknown. Needed for the Voc and string-current checks.'],
    ['48 V DC distribution panel', '48 V DC', b('stated'), 'Busbar and breaker ratings not provided.'],
    ['48 V hybrid battery bank', `48 V, shared by wind and solar; model capacity ${esc(v('batteryKwh'))} kWh`, `${b('stated')} ${b('model')}`, `Voltage and sharing stated. Capacity is a model input${ahEq ? `; equals about ${esc(ahEq)} Ah at 48 V nominal (${b('derived')})` : ''}. Chemistry, BMS and rated C-rate unverified. Model limits: charge ${esc(v('chargeKw'))} kW, discharge ${esc(v('dischargeKw'))} kW; SOC floor ${esc(pctText(ctx, c.floorSoc))}, max ${esc(pctText(ctx, c.maxSoc))}.`],
    ['Hybrid inverter', `48 V DC to three-phase AC; model rating ${esc(v('inverterKw'))} kW at ${esc(pctText({ ...ctx, socFrac: ctx.effFrac }, c.inverterEff))} efficiency`, `${b('stated')} ${b('model')}`, 'Topology stated. kW rating and efficiency are model inputs. Make, model, overload and thermal derating curve unverified.'],
    ['Automatic transfer switch (ATS)', 'Selects AC1 (inverter) or AC2 (generator)', b('stated'), 'Rating, transfer time and interlock type unverified. Transfers are idealised in the model.'],
    ['Main distribution board (MDB)', 'Feeds rectifier and other site loads', b('stated'), 'Rating unverified.'],
    ['Telecom rectifier', `230 V AC input, \u221248 V DC output; model load ${esc(v('dcKw'))} kW DC at ${esc(pctText({ ...ctx, socFrac: ctx.effFrac }, c.rectifierEff))} efficiency`, `${b('stated')} ${b('model')}`, 'Module count, per-module rating and N+1 status unverified. Single-phase input on a three-phase site: phase assignment unverified.'],
    ['\u221248 V DC output / telecom equipment', 'Telecom load', b('stated'), 'Individual equipment loads not provided.'],
    ['Other site loads', `Air conditioning and auxiliaries; model base ${esc(v('baseAcKw'))} kW, afternoon extra ${esc(v('afternoonAcKw'))} kW`, `${b('stated')} ${b('model')}`, 'Load magnitudes are model inputs. Starting surge and power factor not modelled.'],
    ['Diesel generator', `Model output ${esc(v('genKw'))} kW, tank ${esc(v('tankLitres', 0))} L`, `${b('stated')} ${b('model')}`, 'Presence stated. Rating, tank size, fuel curve and start/transfer behaviour are model inputs or unverified.'],
    ['Generator AC charger', num(c.chargerKw) > 0 ? `Input ${esc(v('chargerKw'))} kW, AC2 only` : 'Disabled (0 kW)', b('model'), 'Optional item, not on the site diagram. Compatibility with the battery BMS unverified.'],
  ];
  const assumptions = [
    ['48 V nominal bus voltage is used for ampere arithmetic. Real voltage varies with SOC and load.', 'assumption'],
    ['The bank is a single shared battery for PV, wind and inverter. No direct hybrid-bank connection to the telecom DC bus is modelled.', 'assumption'],
    ['Every non-stated rating (PV Voc/Isc, MPPT limits, wind controller, rectifier modules, inverter derating, battery chemistry) is unknown and is <strong>not filled in</strong> by this app.', 'unverified'],
    ['Efficiencies are flat single values with no load or temperature dependence.', 'assumption'],
  ];
  const body = `${table('Equipment inventory', ['Item', 'Specification', 'Basis', 'Notes'], inv)}
<h3>Assumptions and unknowns</h3>
<ul>${assumptions.map(([t, k]) => `<li>${BASIS[k]()} ${t}</li>`).join('')}</ul>
<p class="muted">Basis key: ${b('stated')} from the site diagram; ${b('model')} editable value in Configuration; ${b('derived')} arithmetic from stated or model values; ${b('assumption')} chosen for the model; ${b('unverified')} not provided, so no value is shown.</p>
<h3>Safety and compatibility warnings</h3>${warningList(safetyWarnings(ctx))}`;
  return shell('equipment', 'Equipment', 'Inventory of the site and the checks required before any of these numbers are relied on.', body);
}

function viewWeatherLoad(ctx) {
  const d = ctx.derived;
  if (!d) return shell('weather-load', 'Weather & load', '', '<div class="gv-callout">No simulation rows yet. Run the simulation to see generation and load profiles.</div>');
  const n = ctx.rows.length;
  const col = (k) => ctx.rows.map((r) => num(r?.[k]) ?? 0);
  const top = Math.max(1, Math.ceil(Math.max(d.peakLoad ?? 0, ...col('pv').map((p, i) => p + col('wind')[i]))));
  const pv = col('pv'), wd = col('wind');
  const ren = pv.map((p, i) => p + wd[i]);
  const socPct = col('soc').map((s) => soc100(ctx, s));
  const charts = lineChart(ctx, { label: 'Renewable generation vs AC load', yMax: top, yUnit: 'kW', series: [
    { label: 'PV + wind', color: '#078878', values: ren }, { label: 'AC load', color: '#50209a', values: col('load') }] })
    + lineChart(ctx, { label: 'Battery SOC', yMax: 100, yUnit: '%', series: [{ label: 'SOC', color: '#d26a07', values: socPct }] });
  const perHour = Math.max(1, Math.round(1 / ctx.dtH));
  const buckets = new Map();
  ctx.rows.forEach((r, i) => {
    const h = Math.floor(i / perHour);
    if (!buckets.has(h)) buckets.set(h, { first: r, i0: i, cnt: 0, pv: 0, wind: 0, load: 0, dc: 0, cur: 0, unmet: 0, fuel: 0 });
    const b = buckets.get(h);
    b.cnt++; b.pv += num(r?.pv) ?? 0; b.wind += num(r?.wind) ?? 0; b.load += num(r?.load) ?? 0; b.dc += num(r?.dcLoad) ?? 0;
    b.cur += (num(r?.curtailed) ?? 0) * ctx.dtH; b.unmet += ((num(r?.unmetAC) ?? 0) + (num(r?.unmetDC) ?? 0)) * ctx.dtH; b.fuel += num(r?.fuel) ?? 0;
  });
  const hourly = [...buckets.entries()].map(([h, b]) => [
    seekButton(b.first?.minute ?? h * 60, hhmm(minuteOf(b.first?.minute) ?? h * 60)),
    fmt(b.pv / b.cnt), fmt(b.wind / b.cnt), fmt(b.load / b.cnt), fmt(b.dc / b.cnt),
    pctText(ctx, b.first?.soc), fmt(b.cur), fmt(b.unmet, 3), fmt(b.fuel),
  ]);
  const body = `<div class="gv-callout">No measured weather data is used. PV and wind are modelled profiles from the engine; their shape and any scenario presets are defined by the engine, not here.</div>
<div class="cards">${card('Peak PV', fmt(d.peakPv) + ' kW')}${card('Peak wind', fmt(d.peakWind) + ' kW')}${card('Peak AC load', fmt(d.peakLoad) + ' kW')}${card('Peak telecom DC', fmt(d.peakDc) + ' kW')}
${card('PV energy', fmt(d.pvKwh, 1) + ' kWh')}${card('Wind energy', fmt(d.windKwh, 1) + ' kWh')}${card('AC load energy', fmt(d.loadKwh, 1) + ' kWh')}${card('Curtailed', fmt(d.curtailed, 1) + ' kWh')}</div>
${charts}
${table(`Hourly summary (${n} rows, ${fmt(ctx.dtH * 60, 0)} min each; power columns are averages, SOC is at the start of the hour)`, ['Time', 'PV kW', 'Wind kW', 'AC load kW', 'DC load kW', 'SOC', 'Curtailed kWh', 'Unmet kWh', 'Fuel L'], hourly, { num: [1, 2, 3, 4, 5, 6, 7, 8] })}`;
  return shell('weather-load', 'Weather & load', 'Generation and demand profile for the simulated period.', body);
}

function viewEmsRules(ctx) {
  const c = ctx.config, p = (k) => pctText(ctx, c[k]);
  const st = soc100(ctx, c.startSoc), rt = soc100(ctx, c.returnSoc), fl = soc100(ctx, c.floorSoc), mx = soc100(ctx, c.maxSoc);
  const pos = (x) => Math.min(100, Math.max(0, x));
  const marks = [['Floor', fl], ['Start diesel', st], ['Return to AC1', rt], ['Max', mx]].filter(([, x]) => x !== null);
  const bar = marks.length ? `<div class="bar" role="img" aria-label="${esc(marks.map(([l, x]) => `${l} ${fmt(x, 0)}%`).join(', '))}">${marks.map(([l, x], i) => `<i style="left:${pos(x)}%"></i><em style="left:${pos(x)}%;${i % 2 ? 'top:30px' : 'top:-22px'}">${esc(l)} ${esc(fmt(x, 0))}%</em>`).join('')}</div>` : '';
  const band = st !== null && rt !== null ? fmt(rt - st, 0) : null;
  const rules = [
    ['1', 'Default source', 'AC1: PV and wind feed the shared 48 V bank; the inverter serves the AC load through the ATS.'],
    ['2', 'Request diesel (AC2)', `Inverter unavailable or faulted; AC load above inverter rating (${esc(fmt(c.inverterKw))} kW); available DC supply below load; or SOC at or below ${esc(p('startSoc'))} while load exceeds renewable supply.`],
    ['3', 'Startup', 'AC1 keeps supplying whatever it can while the generator starts. Start delay is engine-defined.'],
    ['4', 'Return to AC1', `SOC at or above ${esc(p('returnSoc'))}, AC1 able to carry the load, and the engine-defined minimum run and AC1-stable intervals have elapsed.`],
    ['5', 'Battery floor', `Discharge stops at ${esc(p('floorSoc'))} SOC. Discharge is capped at ${esc(fmt(c.dischargeKw))} kW. Any deficit becomes unserved energy.`],
    ['6', 'Battery ceiling', `Charging stops at ${esc(p('maxSoc'))} SOC and is capped at ${esc(fmt(c.chargeKw))} kW. Surplus renewable energy is curtailed.`],
    ['7', 'Generator charging', num(c.chargerKw) > 0 ? `Charger input up to ${esc(fmt(c.chargerKw))} kW, only while on AC2 and within generator spare capacity (${esc(fmt(c.genKw))} kW total).` : 'Disabled (charger input is 0 kW).'],
  ];
  const groups = new Map();
  ctx.events.forEach((e) => { const k = `${e?.source ?? '\u2014'}\u0001${e?.reason ?? '\u2014'}`; groups.set(k, (groups.get(k) || 0) + 1); });
  const obs = [...groups.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => { const [s, r] = k.split('\u0001'); return [esc(s), esc(r), String(n)]; });
  const s = ctx.summary;
  const body = `<div class="gv-callout warn"><strong>Source of these rules.</strong> The rule text follows the behaviour documented on the legacy simulator page, with thresholds filled in from the current config. It is a description, not a copy of engine.js. Timing values (startup delay, minimum run, AC1-stable interval) and the afternoon window are not in <code>config</code> and are therefore not shown; check the engine for the values in use.</div>
<h3>SOC thresholds</h3>${bar}<p>Hysteresis band between start and return thresholds: ${band === null ? '\u2014' : esc(band) + ' percentage points'}.</p>
${table('Rules', ['#', 'Rule', 'Behaviour'], rules)}
<h3>Observed in this run</h3>
<div class="cards">${card('Diesel starts', fmt(s.starts, 0))}${card('Diesel runtime', fmt(s.runtime) + ' h')}${card('Events', String(ctx.events.length))}${card('Unmet AC', fmt(s.unmetAC) + ' kWh')}</div>
${obs.length ? table('Events by source and reason', ['Source', 'Reason', 'Count'], obs, { num: [2] }) : '<p class="muted">No controller events in this run.</p>'}`;
  return shell('ems-rules', 'EMS rules', 'How the controller chooses between AC1 (hybrid inverter) and AC2 (diesel generator).', body);
}

function viewEventLog(ctx) {
  const rows = ctx.events.map((e) => {
    const m = minuteOf(e?.minute);
    const t = typeof e?.time === 'string' && e.time ? e.time : hhmm(m);
    return [seekButton(m, t), esc(e?.source ?? '\u2014'), esc(e?.reason ?? '\u2014'), pctText(ctx, e?.soc)];
  });
  const body = `<div class="actions">${button('csv', 'Export CSV', 'Download the minute-by-minute rows as CSV')}</div>
${rows.length ? table(`${rows.length} controller event${rows.length === 1 ? '' : 's'}`, ['Time', 'Source', 'Decision / reason', 'SOC'], rows, { num: [3] }) : '<div class="gv-callout">No controller events in this run. The site stayed on one source, or the simulation has not been run.</div>'}`;
  return shell('event-log', 'Event log', 'Controller decisions in time order. Select a time to jump playback to that minute.', body);
}

function viewCompare(ctx) {
  const s = ctx.summary, cmp = ctx.comparisons;
  const metrics = [
    ['Diesel fuel (L)', 'fuel', 2], ['Diesel runtime (h)', 'runtime', 2], ['Diesel starts', 'starts', 0],
    ['Unmet AC (kWh)', 'unmetAC', 2], ['Unmet DC (kWh)', 'unmetDC', 2], ['End SOC', 'endSoc', 1],
    ['Renewable (kWh)', 'renewable', 1], ['Load (kWh)', 'load', 1], ['Curtailed (kWh)', 'curtailed', 1],
  ];
  const val = (sm, k, dgt) => (k === 'endSoc' ? (num(sm[k]) === null ? '\u2014' : fmt(soc100(ctx, sm[k]), 1) + '%') : fmt(sm[k], dgt));
  const delta = (sm, k, dgt) => {
    const a = num(sm[k]), b = num(s[k]);
    if (a === null || b === null) return '';
    const dv = k === 'endSoc' ? soc100(ctx, a) - soc100(ctx, b) : a - b;
    return ` <span class="muted">(${signed(dv, dgt)})</span>`;
  };
  if (!cmp.length) {
    const cur = metrics.map(([l, k, dgt]) => [esc(l), val(s, k, dgt)]);
    return shell('compare', 'Compare', 'Side-by-side results for alternative scenarios.', `<div class="gv-callout warn"><strong>No comparison results available.</strong> A comparison needs the same site simulated under other conditions (for example a diesel-only baseline or another preset). None has been supplied, and nothing is estimated here.</div>
<div class="actions">${button('compare', 'Run comparison', 'Ask the app to simulate comparison scenarios')}</div>
${table('Current run only', ['Metric', 'Current'], cur, { num: [1] })}`);
  }
  const head = ['Metric', 'Current', ...cmp.map((x) => esc(x.name) + ' <span class="muted">(\u0394 vs current)</span>')];
  const costs = [costOf(s, ctx.config), ...cmp.map((x) => costOf(x.summary, x.config, ctx.config))];
  const body = metrics.map(([l, k, dgt]) => [esc(l), val(s, k, dgt), ...cmp.map((x) => val(x.summary, k, dgt) + delta(x.summary, k, dgt))]);
  body.push([`Fuel + service cost (${esc(ctx.currency)})`, costs[0] ? fmt(costs[0].total) : '\u2014',
    ...cmp.map((x, i) => (costs[i + 1] ? fmt(costs[i + 1].total) + (costs[0] ? ` <span class="muted">(${signed(costs[i + 1].total - costs[0].total)})</span>` : '') : '\u2014')]);
  const notes = [];
  const batt = num(ctx.config.batteryKwh);
  cmp.forEach((x) => {
    const e1 = soc100(ctx, s.endSoc), e2 = soc100(ctx, x.summary.endSoc);
    if (e1 !== null && e2 !== null && Math.abs(e1 - e2) > 1) {
      notes.push(`${x.name}: end SOC differs by ${fmt(Math.abs(e2 - e1), 1)} percentage points${batt ? ` (about ${fmt((Math.abs(e2 - e1) / 100) * batt, 1)} kWh of stored energy at the current bank size)` : ''}. The runs are not energy-neutral, so a cost difference partly reflects battery charge, not savings.`);
    }
    const um = (num(x.summary.unmetAC) ?? 0) + (num(x.summary.unmetDC) ?? 0);
    if (um > 1e-7) notes.push(`${x.name}: serves ${fmt(um, 2)} kWh less load than demanded. Its cost is not like-for-like.`);
    if (costs[cmp.indexOf(x) + 1]?.usedFallback) notes.push(`${x.name}: no prices supplied for this scenario; current diesel price and service cost were applied.`);
  });
  const um0 = (num(s.unmetAC) ?? 0) + (num(s.unmetDC) ?? 0);
  if (um0 > 1e-7) notes.push(`Current run leaves ${fmt(um0, 2)} kWh unserved. Cost comparisons are not like-for-like.`);
  return shell('compare', 'Compare', 'Current run against supplied comparison scenarios. Differences are comparison minus current.',
    `${table('Scenario comparison', head, body, { num: cmp.map((_, i) => i + 1).concat(1) })}
${notes.length ? `<div class="gv-callout warn" role="note"><strong>Read with care</strong><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
<div class="actions">${button('compare', 'Re-run comparison')}</div>`);
}

function viewFinancials(ctx) {
  const s = ctx.summary, c = ctx.config, cur = esc(ctx.currency);
  const cost = costOf(s, c);
  const d = ctx.derived;
  const period = d ? d.hours : null;
  const load = num(s.load);
  const tank = num(c.tankLitres), fuel = num(s.fuel);
  const rows = cost ? [
    ['Diesel fuel', `${fmt(fuel)} L \u00d7 ${fmt(c.dieselPrice)} ${cur}/L`, fmt(cost.fuelCost)],
    ['Generator service', `${fmt(s.runtime)} h \u00d7 ${fmt(c.maintenancePerHour)} ${cur}/h`, fmt(cost.maintCost)],
    ['<strong>Total simulated cost</strong>', period ? `over ${esc(fmt(period, 1))} h simulated` : 'over the simulated period', `<strong>${fmt(cost.total)}</strong>`],
  ] : [];
  const ratios = [];
  if (cost && load !== null && load > 0) {
    ratios.push(['Fuel and service cost per kWh of load', `${fmt(cost.total / load, 3)} ${cur}/kWh`]);
    if (fuel !== null) ratios.push(['Diesel per kWh of load', `${fmt(fuel / load, 3)} L/kWh`]);
  }
  if (tank !== null && tank > 0 && fuel !== null && period) {
    ratios.push(['Tank autonomy at this run\'s average burn', fuel > 0 ? `${fmt(tank / (fuel / period), 1)} h (extrapolated from this run only)` : 'No diesel burned in this run']);
  }
  const base = ctx.comparisons;
  const sav = base.length ? base.map((x) => {
    const b = costOf(x.summary, x.config, c);
    if (!cost || !b) return [esc(x.name), '\u2014', 'Missing fuel, runtime or price'];
    const um = (n) => (num(n.unmetAC) ?? 0) + (num(n.unmetDC) ?? 0);
    const caveats = [];
    if (um(s) > 1e-7 || um(x.summary) > 1e-7) caveats.push('unserved energy differs from zero');
    const e1 = soc100(ctx, s.endSoc), e2 = soc100(ctx, x.summary.endSoc);
    if (e1 !== null && e2 !== null && Math.abs(e1 - e2) > 1) caveats.push(`end SOC differs by ${fmt(Math.abs(e1 - e2), 1)} points`);
    if (b.usedFallback) caveats.push('current prices applied');
    return [esc(x.name), `${signed(b.total - cost.total)} ${cur}`, caveats.length ? 'Caution: ' + esc(caveats.join('; ')) : 'Like-for-like on fuel and service only'];
  }) : null;
  const body = `<h3>Editable costs</h3><form onsubmit="return false" novalidate><div class="fields">${configInput(ctx, 'dieselPrice')}${configInput(ctx, 'maintenancePerHour')}</div></form>
<p class="muted">Currency is shown as ${cur} (carried over from the legacy simulator, not a verified tariff). Costs cover diesel fuel and hourly generator service only.</p>
${cost ? `<div class="cards">${card('Fuel cost', fmt(cost.fuelCost) + ' ' + cur)}${card('Service cost', fmt(cost.maintCost) + ' ' + cur)}${card('Total', fmt(cost.total) + ' ' + cur)}</div>${table('Cost computed from the run summary', ['Item', 'Basis', `Amount (${ctx.currency})`], rows, { num: [2] })}` : '<div class="gv-callout bad" role="alert">Cost cannot be computed: fuel, runtime, diesel price or service cost is missing.</div>'}
${ratios.length ? table('Derived ratios', ['Measure', 'Value'], ratios, { num: [1] }) : ''}
<h3>Savings</h3>
${sav ? table('Cost difference vs comparison scenarios (comparison minus current; positive means the current run costs less)', ['Scenario', 'Difference', 'Validity'], sav, { num: [1] })
      : `<div class="gv-callout warn"><strong>Savings are not calculated.</strong> A saving only exists relative to another simulated scenario. None has been supplied, and none is assumed.</div><div class="actions">${button('compare', 'Run comparison')}</div>`}
<h3>Not included</h3><p>Capital cost, battery wear and replacement, fuel logistics and theft, fixed site costs, taxes, financing, inflation and carbon pricing. A single simulated period is not annualised, because one day is not representative of a year.</p>
<h3>Data check</h3>${consistencyTable(ctx)}`;
  return shell('financials', 'Financials', 'Operating cost computed from the run summary and the editable prices.', body);
}

function viewReports(ctx) {
  const s = ctx.summary, d = ctx.derived;
  const items = [
    ['Diesel fuel', fmt(s.fuel) + ' L'], ['Diesel runtime', fmt(s.runtime) + ' h'], ['Diesel starts', fmt(s.starts, 0)],
    ['Unmet AC', fmt(s.unmetAC) + ' kWh'], ['Unmet DC', fmt(s.unmetDC) + ' kWh'], ['End SOC', pctText(ctx, s.endSoc)],
    ['Renewable energy', fmt(s.renewable, 1) + ' kWh'], ['Load', fmt(s.load, 1) + ' kWh'], ['Curtailed', fmt(s.curtailed, 1) + ' kWh'],
  ];
  const cost = costOf(s, ctx.config);
  const cfgRows = GROUPS.flatMap((g) => g.items.map((i) => {
    const isPct = i.u === 'soc' || i.u === 'eff';
    const unit = isPct ? ((i.u === 'soc' ? ctx.socFrac : ctx.effFrac) ? 'fraction' : '%') : i.u.replace('cur', ctx.currency);
    return [esc(g.title), esc(i.l), fmt(ctx.config[i.k], 3), esc(unit)];
  }));
  const ws = safetyWarnings(ctx);
  const issues = configIssues(ctx);
  const body = `<div class="actions">${button('print', 'Print report')}${button('csv', 'Export CSV')}${button('export-json', 'Export JSON')}${button('import-json', 'Import JSON')}</div>
<p class="muted">CSV exports the minute rows; JSON exports configuration and results; import is handled by the app and replaces configuration values.</p>
<h3>Run summary</h3><div class="cards">${items.map(([l, v]) => card(l, esc(v))).join('')}</div>
${cost ? `<p>Fuel and service cost for the period: <strong>${esc(fmt(cost.total))} ${esc(ctx.currency)}</strong>. Savings are not stated; see Compare and Financials.</p>` : ''}
${d ? `<p class="muted">Period: ${esc(fmt(d.hours, 1))} h (${ctx.rows.length} rows). Peak AC load ${esc(fmt(d.peakLoad))} kW.</p>` : '<p class="muted">No simulation rows supplied.</p>'}
<h3>Input checks</h3>${issues.length ? `<ul>${issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '<p>No range or ordering problems found. This is not validation against real equipment.</p>'}
<h3>Open safety and compatibility items</h3>
<ul>${ws.map((x) => `<li><strong>${esc(x.title)}</strong>: ${esc(x.status)}</li>`).join('')}</ul>
<p class="muted">Details are in the Equipment view. None of these items are marked as passed by this app.</p>
<h3>Configuration used</h3>${table('', ['Group', 'Parameter', 'Value', 'Unit'], cfgRows, { num: [2] })}
<h3>Data check</h3>${consistencyTable(ctx)}
<p>Controller events recorded: <strong>${ctx.events.length}</strong>.</p>`;
  return shell('reports', 'Reports', 'Printable record of the current run, its inputs and its open items.', body);
}

/* -------------------------------------------------------------- public API */

const VIEWS = {
  configuration: viewConfiguration,
  equipment: viewEquipment,
  weatherandload: viewWeatherLoad,
  weatherload: viewWeatherLoad,
  emsrules: viewEmsRules,
  eventlog: viewEventLog,
  compare: viewCompare,
  financials: viewFinancials,
  reports: viewReports,
};

/**
 * Render a navigation view to an HTML string.
 * @param {string} name  One of VIEW_NAMES (case/punctuation-insensitive).
 * @param {{config?:object,rows?:object[],events?:object[],summary?:object,comparisons?:(object[]|object),currency?:string}} context
 * @returns {string}
 */
export function renderView(name, context) {
  const fn = VIEWS[kebab(name)];
  if (!fn) {
    return `<div class="gv" role="alert"><p>Unknown view "${esc(name)}". Available views: ${VIEW_NAMES.map(esc).join(', ')}.</p></div>`;
  }
  try {
    return fn(prepare(context));
  } catch (err) {
    return `<div class="gv" role="alert"><p>The ${esc(name)} view could not be rendered: ${esc(err && err.message)}.</p></div>`;
  }
}