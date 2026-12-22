'use strict';

/* =========================================================
   Mis gastos — PWA local. Todo se guarda en localStorage
   de este dispositivo; no hay ninguna petición a internet.
   ========================================================= */

const KEY = 'misgastos.v1';
const DATE_LOCALE = 'es-CO'; // fechas siempre en español
const NUM_FORMATS = { co: 'es-CO', us: 'en-US' }; // co: 12.500,50 · us: 12,500.50
const numLocale = () => NUM_FORMATS[db.settings.numfmt] || 'es-CO';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

const DEFAULTS = {
  settings: { currency: 'COP', decimals: 2, ant: 15000, budget: 0, numfmt: 'co' },
  cats: {
    gasto: ['Comida', 'Café y snacks', 'Transporte', 'Mercado', 'Servicios', 'Arriendo', 'Salud', 'Ocio', 'Compras', 'Otros'],
    ingreso: ['Salario', 'Extra', 'Ventas', 'Otros'],
  },
  tx: [], // {id, type, amount, cat, note, date:'YYYY-MM-DD', ant:bool, ts}
};

/* ---------- Almacenamiento ---------- */
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULTS);
    return normalize(JSON.parse(raw));
  } catch (e) {
    return structuredClone(DEFAULTS);
  }
}
function normalize(d) {
  const out = structuredClone(DEFAULTS);
  if (d && typeof d === 'object') {
    Object.assign(out.settings, d.settings || {});
    if (d.cats && Array.isArray(d.cats.gasto) && d.cats.gasto.length) out.cats.gasto = d.cats.gasto.map(String);
    if (d.cats && Array.isArray(d.cats.ingreso) && d.cats.ingreso.length) out.cats.ingreso = d.cats.ingreso.map(String);
    if (Array.isArray(d.tx)) out.tx = d.tx.filter(validTx).map(t => ({ ...t, amount: +t.amount, ant: !!t.ant }));
  }
  out.settings.decimals = +out.settings.decimals === 0 ? 0 : 2;
  if (!NUM_FORMATS[out.settings.numfmt]) out.settings.numfmt = 'co';
  out.settings.ant = Math.max(0, +out.settings.ant || 0);
  out.settings.budget = Math.max(0, +out.settings.budget || 0);
  return out;
}
function validTx(t) {
  return t && (t.type === 'gasto' || t.type === 'ingreso') && isFinite(+t.amount) && +t.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(t.date);
}
let db = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast('No se pudo guardar: almacenamiento lleno'); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ---------- Utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad = n => String(n).padStart(2, '0');
const isoDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthOf = iso => iso.slice(0, 7);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const decSep = () => (1.5).toLocaleString(numLocale()).replace(/\d/g, '') || ',';

let fmtCache = null;
function fmt() {
  const { currency, decimals } = db.settings;
  const LOCALE = numLocale();
  const key = currency + decimals + LOCALE;
  if (fmtCache && fmtCache.key === key) return fmtCache;
  let money, plain;
  try {
    money = new Intl.NumberFormat(LOCALE, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  } catch (e) {
    money = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }
  plain = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 0, maximumFractionDigits: decimals });
  const symPart = money.formatToParts(0).find(p => p.type === 'currency');
  fmtCache = { key, money, plain, sym: symPart ? symPart.value : '' };
  return fmtCache;
}
const money = n => fmt().money.format(n);
const signed = (n, type) => (type === 'ingreso' ? '+' : '−') + money(n);

/** Acepta "12.500,50", "12,500.50", "12500.5"… */
function parseAmount(str) {
  let s = String(str || '').replace(/[^\d.,-]/g, '');
  if (!s) return NaN;
  const hasDot = s.includes('.'), hasComma = s.includes(',');
  if (hasDot && hasComma) {
    // el último separador es el decimal
    const decPos = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    s = s.slice(0, decPos).replace(/[.,]/g, '') + '.' + s.slice(decPos + 1);
  } else if (hasDot || hasComma) {
    const sep = hasDot ? '.' : ',';
    const parts = s.split(sep);
    // "12.500" o "1.250.000" → separador de miles; "12,5" → decimal
    if (parts.length > 2 || parts[1].length === 3) s = parts.join('');
    else s = parts[0] + '.' + parts[1];
  }
  const n = parseFloat(s);
  return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
const plainNum = n => (n ? fmt().plain.format(n) : '');

/* ---------- Revelado con máscara ---------- */
function reveal(el, text, delay = 0) {
  if (!el) return;
  if (text != null) el.textContent = text;
  if (reduceMotion.matches) return;
  el.classList.remove('reveal');
  void el.offsetWidth;
  el.style.setProperty('--d', delay + 'ms');
  el.classList.add('reveal');
}

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg, actionLabel, action) {
  const t = $('#toast');
  t.innerHTML = esc(msg);
  t.style.pointerEvents = 'none';
  if (actionLabel) {
    const b = document.createElement('button');
    b.textContent = actionLabel;
    b.style.cssText = 'margin-left:14px;font-weight:700;text-decoration:underline;color:inherit';
    b.onclick = () => { action(); t.classList.remove('is-on'); };
    t.appendChild(b);
    t.style.pointerEvents = 'auto';
  }
  t.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('is-on'); t.style.pointerEvents = 'none'; }, actionLabel ? 4500 : 2200);
}

/* =========================================================
   Navegación
   ========================================================= */
const ORDER = ['add', 'list', 'sum', 'set'];
let current = 'add';
let curMonth = monthOf(isoDate());

function go(name, opts = {}) {
  const prevIdx = ORDER.indexOf(current), nextIdx = ORDER.indexOf(name);
  $$('.screen').forEach(s => {
    const idx = ORDER.indexOf(s.dataset.screen);
    s.classList.toggle('from-left', idx < nextIdx);
    s.classList.toggle('is-active', s.dataset.screen === name);
  });
  $$('.tab').forEach(t => t.classList.toggle('is-on', t.dataset.go === name));
  $('.tab-ind').style.transform = `translateX(${nextIdx * 100}%)`;
  current = name;
  if (prevIdx !== nextIdx) reveal($(`#screen-${name} .screen-title .mask-in`));
  if (name === 'add') renderHead();
  if (name === 'list') renderList(opts.focusId);
  if (name === 'sum') renderSummary();
  if (name === 'set') renderSettings();
}
$('#tabs').addEventListener('click', e => {
  const t = e.target.closest('.tab');
  if (t) go(t.dataset.go);
});

/* =========================================================
   Registrar
   ========================================================= */
const entry = { type: 'gasto', amt: '', cat: null, antOverride: null };
const amountEl = $('#amount'), amountVal = $('#amount-val');

function setType(type) {
  entry.type = type;
  entry.cat = null;
  const seg = $('#type-seg');
  seg.dataset.v = type;
  $$('.seg-btn', seg).forEach(b => {
    const on = b.dataset.type === type;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-selected', on);
  });
  renderCats();
  updateAmount();
}
$('#type-seg').addEventListener('click', e => {
  const b = e.target.closest('.seg-btn');
  if (b && b.dataset.type !== entry.type) setType(b.dataset.type);
});

function renderCats() {
  const box = $('#cats');
  box.innerHTML = db.cats[entry.type]
    .map(c => `<button class="cat${c === entry.cat ? ' is-on' : ''}" role="option" aria-selected="${c === entry.cat}" data-cat="${esc(c)}">${esc(c)}</button>`)
    .join('');
  box.scrollLeft = 0;
}
$('#cats').addEventListener('click', e => {
  const b = e.target.closest('.cat');
  if (!b) return;
  entry.cat = entry.cat === b.dataset.cat ? null : b.dataset.cat;
  $$('.cat', $('#cats')).forEach(x => {
    const on = x.dataset.cat === entry.cat;
    x.classList.toggle('is-on', on);
    x.setAttribute('aria-selected', on);
  });
  // La "cámara" sigue a la categoría elegida: la centra en la fila.
  if (entry.cat) {
    const box = $('#cats');
    box.scrollTo({ left: b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  }
  updateSaveState();
});

function amountNumber() { return entry.amt ? parseFloat(entry.amt) : 0; }
function autoAnt() {
  const a = db.settings.ant;
  return entry.type === 'gasto' && a > 0 && amountNumber() > 0 && amountNumber() <= a;
}
function isAnt() { return entry.antOverride != null ? entry.antOverride : autoAnt(); }

function updateAmount() {
  const { decimals } = db.settings;
  const [i, d] = entry.amt.split('.');
  let txt = i ? fmt().plain.format(+i) : '0';
  if (decimals && d !== undefined) txt += decSep() + d;
  amountVal.textContent = txt;
  $('#amount-sym').textContent = fmt().sym || '$';
  amountEl.classList.toggle('is-empty', !entry.amt);
  amountEl.classList.toggle('is-income', !!entry.amt && entry.type === 'ingreso');
  // ajustar tamaño si no cabe
  amountEl.style.fontSize = '';
  const max = amountEl.parentElement.clientWidth - 8;
  if (amountEl.scrollWidth > max) {
    const base = parseFloat(getComputedStyle(amountEl).fontSize);
    amountEl.style.fontSize = Math.floor(base * max / amountEl.scrollWidth) + 'px';
  }
  const chip = $('#ant-chip');
  chip.hidden = !(entry.type === 'gasto' && amountNumber() > 0);
  chip.setAttribute('aria-pressed', isAnt());
  chip.textContent = isAnt() ? 'Gasto hormiga' : 'Marcar como hormiga';
  updateSaveState();
}
function updateSaveState() {
  $('#save').disabled = !(amountNumber() > 0 && entry.cat);
}

function press(k) {
  const { decimals } = db.settings;
  let a = entry.amt;
  if (k === 'back') a = a.slice(0, -1);
  else if (k === '.') {
    if (!decimals || a.includes('.')) return nope();
    a = (a || '0') + '.';
  } else {
    const [i, d] = a.split('.');
    if (d !== undefined) {
      if (d.length >= decimals) return nope();
    } else if ((i || '').length >= 12) return nope();
    if (a === '0') a = '';
    a += k;
  }
  if (a.endsWith('.') && k === 'back') a = a.slice(0, -1);
  entry.amt = a;
  if (!a) entry.antOverride = null;
  updateAmount();
  if (!reduceMotion.matches && k !== 'back') {
    amountEl.classList.add('bump');
    setTimeout(() => amountEl.classList.remove('bump'), 80);
  }
}
function nope() {
  if (reduceMotion.matches) return;
  amountEl.classList.remove('shake');
  void amountEl.offsetWidth;
  amountEl.classList.add('shake');
}

const keypad = $('#keypad');
keypad.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b) press(b.dataset.k);
});
// Mantener presionado "borrar" limpia todo
let holdTimer;
keypad.addEventListener('pointerdown', e => {
  const b = e.target.closest('[data-k="back"]');
  if (!b) return;
  holdTimer = setTimeout(() => { entry.amt = ''; entry.antOverride = null; updateAmount(); holdTimer = 'fired'; }, 500);
});
['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => keypad.addEventListener(ev, () => { if (holdTimer !== 'fired') clearTimeout(holdTimer); setTimeout(() => (holdTimer = null), 0); }));
keypad.addEventListener('click', e => { if (holdTimer === 'fired') e.stopImmediatePropagation(); }, true);

$('#ant-chip').addEventListener('click', () => {
  entry.antOverride = !isAnt();
  updateAmount();
});

document.addEventListener('keydown', e => {
  if (current !== 'add' || e.target.closest('input, select, textarea') || !$('#sheet').hidden) return;
  if (/^\d$/.test(e.key)) press(e.key);
  else if (e.key === '.' || e.key === ',') press('.');
  else if (e.key === 'Backspace') press('back');
  else if (e.key === 'Enter' && !$('#save').disabled) saveEntry();
  else return;
  e.preventDefault();
});

const dateEl = $('#date');
dateEl.value = isoDate();
let lastSeen = Date.now();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (Date.now() - lastSeen > 30 * 60 * 1000) dateEl.value = isoDate();
    if (current === 'add') renderHead();
  } else lastSeen = Date.now();
});

$('#save').addEventListener('click', saveEntry);

function saveEntry() {
  const amount = Math.round(amountNumber() * 100) / 100;
  if (!(amount > 0) || !entry.cat) return;
  const tx = {
    id: uid(),
    type: entry.type,
    amount,
    cat: entry.cat,
    note: $('#note').value.trim(),
    date: dateEl.value || isoDate(),
    ant: entry.type === 'gasto' && isAnt(),
    ts: Date.now(),
  };
  db.tx.push(tx);
  save();
  lastSavedId = tx.id;

  // Cadena: el monto viaja a "Movimientos" → la pestaña late → las cifras se revelan.
  const doneMsg = `${tx.type === 'ingreso' ? 'Ingreso' : 'Gasto'} guardado: ${money(tx.amount)}`;
  if (reduceMotion.matches || !amountEl.animate) {
    resetEntry();
    renderHead(true);
    toast(doneMsg);
    return;
  }
  const from = amountEl.getBoundingClientRect();
  const flyer = amountEl.cloneNode(true);
  flyer.removeAttribute('id');
  flyer.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
  flyer.className = 'flyer' + (tx.type === 'ingreso' ? ' amount is-income' : ' amount');
  flyer.style.fontSize = getComputedStyle(amountEl).fontSize;
  flyer.style.transition = 'none';
  document.body.appendChild(flyer);
  const tab = $('.tab[data-go="list"]').getBoundingClientRect();
  const sx = from.left, sy = from.top;
  const scale = 0.22;
  const ex = tab.left + tab.width / 2 - (from.width * scale) / 2;
  const ey = tab.top + tab.height / 2 - (from.height * scale) / 2;
  resetEntry();
  const anim = flyer.animate([
    { transform: `translate(${sx}px, ${sy}px) scale(1)`, opacity: 1 },
    { transform: `translate(${(sx + ex) / 2}px, ${sy - 24}px) scale(0.7)`, opacity: 1, offset: 0.35 },
    { transform: `translate(${ex}px, ${ey}px) scale(${scale})`, opacity: 0.2 },
  ], { duration: 460, easing: 'cubic-bezier(0.77, 0, 0.175, 1)', fill: 'forwards' });
  anim.onfinish = () => {
    flyer.remove();
    const t = $('.tab[data-go="list"]');
    t.classList.remove('pulse'); void t.offsetWidth; t.classList.add('pulse');
    renderHead(true);
  };
}
let lastSavedId = null;

function resetEntry() {
  entry.amt = '';
  entry.cat = null;
  entry.antOverride = null;
  $('#note').value = '';
  $$('.cat', $('#cats')).forEach(x => { x.classList.remove('is-on'); x.setAttribute('aria-selected', false); });
  $('#cats').scrollTo({ left: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  updateAmount();
}

function monthTotals(m) {
  let inc = 0, exp = 0, ant = 0, antN = 0;
  for (const t of db.tx) {
    if (monthOf(t.date) !== m) continue;
    if (t.type === 'ingreso') inc += t.amount;
    else { exp += t.amount; if (t.ant) { ant += t.amount; antN++; } }
  }
  return { inc, exp, bal: inc - exp, ant, antN };
}
function renderHead(animate = false) {
  const m = monthTotals(monthOf(isoDate()));
  const spent = $('#head-spent'), bal = $('#head-balance');
  const s = money(m.exp), b = money(m.bal);
  if (animate || spent.textContent !== s) reveal(spent, s, 0);
  if (animate || bal.textContent !== b) reveal(bal, b, 70);
}

/* =========================================================
   Meses (compartido por Movimientos y Resumen)
   ========================================================= */
function monthList() {
  const set = new Set(db.tx.map(t => monthOf(t.date)));
  const now = new Date();
  for (let i = 0; i < 6; i++) set.add(monthOf(isoDate(new Date(now.getFullYear(), now.getMonth() - i, 1))));
  set.add(curMonth);
  return [...set].sort();
}
function monthLabel(m) {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1, 1);
  const sameYear = y === new Date().getFullYear();
  return cap(d.toLocaleDateString(DATE_LOCALE, sameYear ? { month: 'long' } : { month: 'short', year: 'numeric' }).replace('.', ''));
}
function renderMonths(strip) {
  strip.innerHTML = monthList().map(m => `<button class="month${m === curMonth ? ' is-on' : ''}" data-m="${m}">${monthLabel(m)}</button>`).join('');
  followMonth(strip, false);
}
// La "cámara" sigue al mes elegido y lo mantiene centrado.
function followMonth(strip, smooth = true) {
  const b = $('.month.is-on', strip);
  if (!b) return;
  requestAnimationFrame(() => {
    strip.scrollTo({ left: b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2, behavior: smooth && !reduceMotion.matches ? 'smooth' : 'auto' });
  });
}
$$('[data-months]').forEach(strip => strip.addEventListener('click', e => {
  const b = e.target.closest('.month');
  if (!b || b.dataset.m === curMonth) return;
  curMonth = b.dataset.m;
  $$('.month', strip).forEach(x => x.classList.toggle('is-on', x === b));
  followMonth(strip);
  if (current === 'list') renderList(); else renderSummary(true);
}));

/* =========================================================
   Movimientos
   ========================================================= */
let filter = 'all';
$('#filters').addEventListener('click', e => {
  const b = e.target.closest('.chip');
  if (!b) return;
  filter = b.dataset.f;
  $$('.chip', $('#filters')).forEach(x => x.classList.toggle('is-on', x === b));
  renderList();
});

function dayLabel(iso) {
  const today = isoDate();
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (iso === today) return 'Hoy';
  if (iso === isoDate(y)) return 'Ayer';
  const [yy, mm, dd] = iso.split('-').map(Number);
  return cap(new Date(yy, mm - 1, dd).toLocaleDateString(DATE_LOCALE, { weekday: 'long', day: 'numeric', month: 'short' }).replace('.', ''));
}

function renderList(focusId) {
  renderMonths($('#screen-list [data-months]'));
  const items = db.tx
    .filter(t => monthOf(t.date) === curMonth)
    .filter(t => filter === 'all' || (filter === 'hormiga' ? t.ant : t.type === filter))
    .sort((a, b) => (b.date + b.ts).localeCompare(a.date + a.ts) || b.ts - a.ts);
  const box = $('#list');
  if (!items.length) {
    box.innerHTML = `<p class="empty">No hay movimientos ${filter === 'all' ? '' : 'con este filtro '}en ${monthLabel(curMonth).toLowerCase()}.</p>`;
    return;
  }
  const days = new Map();
  for (const t of items) { if (!days.has(t.date)) days.set(t.date, []); days.get(t.date).push(t); }
  let html = '';
  for (const [d, list] of days) {
    const net = list.reduce((s, t) => s + (t.type === 'ingreso' ? t.amount : -t.amount), 0);
    html += `<div class="day"><div class="day-head"><span>${dayLabel(d)}</span><span class="day-total">${net < 0 ? '−' : '+'}${money(Math.abs(net))}</span></div><div class="day-items">`;
    html += list.map(t => `
      <button class="tx" data-id="${t.id}">
        <span class="tx-cat">${t.ant ? '<span class="ant-dot" title="Gasto hormiga"></span>' : ''}${esc(t.cat)}</span>
        <span class="tx-amt${t.type === 'ingreso' ? ' in' : ''}">${signed(t.amount, t.type)}</span>
        ${t.note ? `<span class="tx-note">${esc(t.note)}</span>` : ''}
      </button>`).join('');
    html += '</div></div>';
  }
  box.innerHTML = html;
  const fid = focusId || lastSavedId;
  if (fid) {
    const el = box.querySelector(`[data-id="${fid}"]`);
    if (el) {
      // La "cámara" lleva al último movimiento guardado y lo resalta.
      el.scrollIntoView({ block: 'center', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      el.classList.add('flash');
    }
    lastSavedId = null;
  }
}
$('#list').addEventListener('click', e => {
  const b = e.target.closest('.tx');
  if (b) openSheet(b.dataset.id);
});

/* =========================================================
   Hoja de edición
   ========================================================= */
let editing = null;
function openSheet(id) {
  const t = db.tx.find(x => x.id === id);
  if (!t) return;
  editing = { ...t };
  $('#ed-amount').value = plainNum(t.amount);
  $('#ed-note').value = t.note || '';
  $('#ed-date').value = t.date;
  $('#ed-ant').checked = !!t.ant;
  setEdType(t.type);
  const back = $('#sheet-back'), sheet = $('#sheet');
  back.hidden = false; sheet.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => { back.classList.add('is-open'); sheet.classList.add('is-open'); }));
}
function setEdType(type) {
  editing.type = type;
  const seg = $('#ed-seg');
  seg.dataset.v = type;
  $$('.seg-btn', seg).forEach(b => b.classList.toggle('is-on', b.dataset.type === type));
  const cats = [...db.cats[type]];
  if (editing.cat && !cats.includes(editing.cat)) cats.push(editing.cat);
  $('#ed-cat').innerHTML = cats.map(c => `<option${c === editing.cat ? ' selected' : ''}>${esc(c)}</option>`).join('');
  $('#ed-ant-row').hidden = type !== 'gasto';
}
$('#ed-seg').addEventListener('click', e => {
  const b = e.target.closest('.seg-btn');
  if (b) { editing.cat = null; setEdType(b.dataset.type); }
});
function closeSheet() {
  const back = $('#sheet-back'), sheet = $('#sheet');
  back.classList.remove('is-open'); sheet.classList.remove('is-open');
  setTimeout(() => { back.hidden = true; sheet.hidden = true; }, reduceMotion.matches ? 0 : 240);
  editing = null;
}
$('#sheet-back').addEventListener('click', closeSheet);
$('#ed-cancel').addEventListener('click', closeSheet);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && editing) closeSheet(); });
$('#ed-save').addEventListener('click', () => {
  const amount = parseAmount($('#ed-amount').value);
  if (!(amount > 0)) { $('#ed-amount').focus(); toast('Escribe un monto válido'); return; }
  const t = db.tx.find(x => x.id === editing.id);
  Object.assign(t, {
    type: editing.type,
    amount,
    cat: $('#ed-cat').value,
    note: $('#ed-note').value.trim(),
    date: $('#ed-date').value || t.date,
    ant: editing.type === 'gasto' && $('#ed-ant').checked,
  });
  save();
  const id = t.id;
  closeSheet();
  if (monthOf(t.date) !== curMonth) curMonth = monthOf(t.date);
  renderList(id);
  toast('Cambios guardados');
});
$('#ed-del').addEventListener('click', () => {
  const idx = db.tx.findIndex(x => x.id === editing.id);
  if (idx < 0) return;
  const [removed] = db.tx.splice(idx, 1);
  save();
  closeSheet();
  renderList();
  toast('Movimiento eliminado', 'Deshacer', () => { db.tx.push(removed); save(); renderList(removed.id); });
});

/* =========================================================
   Resumen
   ========================================================= */
function daysForAvg(m) {
  const [y, mo] = m.split('-').map(Number);
  const now = new Date();
  if (y === now.getFullYear() && mo === now.getMonth() + 1) return now.getDate();
  return new Date(y, mo, 0).getDate();
}
function renderSummary() {
  renderMonths($('#screen-sum [data-months]'));
  const m = monthTotals(curMonth);
  const { budget } = db.settings;
  const txs = db.tx.filter(t => monthOf(t.date) === curMonth);
  const box = $('#summary');

  if (!txs.length) {
    box.innerHTML = `<p class="empty">Sin movimientos en ${monthLabel(curMonth).toLowerCase()}.</p>`;
    return;
  }

  const byCat = type => {
    const map = new Map();
    for (const t of txs) if (t.type === type) map.set(t.cat, (map.get(t.cat) || 0) + t.amount);
    return [...map].sort((a, b) => b[1] - a[1]);
  };
  const bars = (rows, total) => {
    const max = rows.length ? rows[0][1] : 1;
    return rows.map(([c, v], i) => `
      <div class="bar">
        <div class="bar-top"><span class="bar-name">${esc(c)}</span><span><span class="bar-amt">${money(v)}</span><span class="bar-pct">${Math.round((v / total) * 100)}%</span></span></div>
        <div class="track"><div class="fill" data-w="${v / max}" style="--d:${180 + i * 45}ms"></div></div>
      </div>`).join('');
  };

  const pctAnt = m.exp ? Math.round((m.ant / m.exp) * 100) : 0;
  const avgAnt = m.ant / daysForAvg(curMonth);
  const gastoRows = byCat('gasto'), ingresoRows = byCat('ingreso');

  box.innerHTML = `
    <div class="kpis">
      <div class="kpi wide"><span class="kpi-label">Saldo del mes</span><span class="mask"><span class="mask-in ${m.bal < 0 ? 'neg' : ''}">${money(m.bal)}</span></span></div>
      <div class="kpi"><span class="kpi-label">Ingresos</span><span class="mask"><span class="mask-in in">${money(m.inc)}</span></span></div>
      <div class="kpi"><span class="kpi-label">Gastos</span><span class="mask"><span class="mask-in">${money(m.exp)}</span></span></div>
    </div>
    ${budget > 0 ? `
    <div class="kpi budget">
      <span class="kpi-label">Presupuesto: ${money(m.exp)} de ${money(budget)}</span>
      <div class="track"><div class="fill${m.exp > budget ? ' over' : ''}" data-w="${Math.min(1, m.exp / budget)}" style="--d:160ms"></div></div>
      <div class="kpi-sub">${m.exp > budget ? `Te pasaste por ${money(m.exp - budget)}` : `Te quedan ${money(budget - m.exp)}`}</div>
    </div>` : ''}

    <h2 class="section-title">Gastos hormiga</h2>
    <div class="ant-box">
      <span class="kpi-label">Total en el mes</span>
      <span class="mask"><span class="mask-in" style="font:600 26px/1.2 var(--font-display);color:var(--ant)">${money(m.ant)}</span></span>
      <div class="track"><div class="fill ant" data-w="${m.exp ? m.ant / m.exp : 0}" style="--d:200ms"></div></div>
      <div class="ant-grid">
        <div><div class="v">${pctAnt}%</div><div class="l">de tus gastos</div></div>
        <div><div class="v">${m.antN}</div><div class="l">compras</div></div>
        <div><div class="v">${money(avgAnt)}</div><div class="l">por día</div></div>
      </div>
    </div>

    ${gastoRows.length ? `<h2 class="section-title">Gastos por categoría</h2><div class="bars">${bars(gastoRows, m.exp)}</div>` : ''}
    ${ingresoRows.length ? `<h2 class="section-title">Ingresos por categoría</h2><div class="bars">${bars(ingresoRows, m.inc)}</div>` : ''}
  `;
  // Cadena: primero se revelan las cifras, luego crecen las barras.
  $$('.mask-in', box).forEach((el, i) => reveal(el, null, i * 60));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $$('.fill', box).forEach(f => (f.style.transform = `scaleX(${f.dataset.w})`));
  }));
}

/* =========================================================
   Ajustes
   ========================================================= */
function renderSettings() {
  const s = db.settings;
  $('#set-currency').value = s.currency;
  if ($('#set-currency').value !== s.currency) {
    const o = new Option(s.currency, s.currency); $('#set-currency').add(o); $('#set-currency').value = s.currency;
  }
  $('#set-decimals').value = String(s.decimals);
  $('#set-numfmt').value = s.numfmt;
  $('#set-ant').value = plainNum(s.ant);
  $('#set-budget').value = plainNum(s.budget);
  renderCatEditor('gasto');
  renderCatEditor('ingreso');
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('#install-hint').hidden = standalone;
}
function settingsChanged() {
  fmtCache = null;
  save();
  updateAmount();
  renderHead();
}
$('#set-currency').addEventListener('change', e => { db.settings.currency = e.target.value; settingsChanged(); });
$('#set-decimals').addEventListener('change', e => {
  db.settings.decimals = +e.target.value;
  if (!db.settings.decimals) entry.amt = entry.amt.split('.')[0];
  $('#key-dec').style.visibility = db.settings.decimals ? '' : 'hidden';
  settingsChanged();
  renderSettings();
});
$('#set-numfmt').addEventListener('change', e => {
  db.settings.numfmt = e.target.value;
  $('#key-dec').textContent = decSep();
  settingsChanged();
  renderSettings();
});
function numSetting(id, key) {
  $(id).addEventListener('change', e => {
    const v = e.target.value.trim() ? parseAmount(e.target.value) : 0;
    if (!(v >= 0)) { toast('Número no válido'); renderSettings(); return; }
    db.settings[key] = v;
    settingsChanged();
    e.target.value = plainNum(v);
    toast('Guardado');
  });
}
numSetting('#set-ant', 'ant');
numSetting('#set-budget', 'budget');

function renderCatEditor(type) {
  const box = $('#cats-' + type);
  box.innerHTML = db.cats[type].map((c, i) => `
    <div class="cat-row"><span>${esc(c)}</span>
      <button class="cat-del" data-type="${type}" data-i="${i}" aria-label="Quitar ${esc(c)}">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      </button></div>`).join('') + `
    <form class="cat-add" data-type="${type}">
      <input type="text" placeholder="Nueva categoría" maxlength="24" autocomplete="off" enterkeyhint="done">
      <button type="submit">Agregar</button>
    </form>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('.cat-del');
  if (!b) return;
  const list = db.cats[b.dataset.type];
  if (list.length <= 1) { toast('Debe quedar al menos una categoría'); return; }
  const [name] = list.splice(+b.dataset.i, 1);
  save();
  renderCatEditor(b.dataset.type);
  renderCats();
  toast(`“${name}” quitada`, 'Deshacer', () => { list.splice(+b.dataset.i, 0, name); save(); renderCatEditor(b.dataset.type); renderCats(); });
});
document.addEventListener('submit', e => {
  const f = e.target.closest('.cat-add');
  if (!f) return;
  e.preventDefault();
  const name = f.querySelector('input').value.trim();
  const list = db.cats[f.dataset.type];
  if (!name) return;
  if (list.some(c => c.toLowerCase() === name.toLowerCase())) { toast('Esa categoría ya existe'); return; }
  list.push(name);
  save();
  renderCatEditor(f.dataset.type);
  renderCats();
});

/* ---------- Respaldo ---------- */
async function shareOrDownload(name, text, mime) {
  const blob = new Blob([text], { type: mime });
  const file = new File([blob], name, { type: mime });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const csvCell = v => /[",\n;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
$('#exp-csv').addEventListener('click', () => {
  const rows = [['fecha', 'tipo', 'categoria', 'monto', 'hormiga', 'nota']];
  [...db.tx].sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts)
    .forEach(t => rows.push([t.date, t.type, t.cat, t.amount.toFixed(2), t.ant ? 'si' : 'no', t.note || '']));
  shareOrDownload(`gastos-${isoDate()}.csv`, '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\n'), 'text/csv');
});
$('#exp-json').addEventListener('click', () => {
  shareOrDownload(`respaldo-gastos-${isoDate()}.json`, JSON.stringify({ app: 'misgastos', version: 1, exported: new Date().toISOString(), ...db }, null, 1), 'application/json');
});
$('#imp').addEventListener('click', () => $('#imp-file').click());
$('#imp-file').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const text = (await f.text()).replace(/^\ufeff/, '');
  try {
    if (/^\s*[{[]/.test(text)) {
      const data = normalize(JSON.parse(text));
      if (!confirm(`Este respaldo tiene ${data.tx.length} movimientos. Reemplazará todos tus datos actuales (${db.tx.length} movimientos). ¿Continuar?`)) return;
      db = data;
    } else {
      const rows = parseCSV(text);
      const head = rows.shift().map(h => h.trim().toLowerCase());
      const ix = k => head.indexOf(k);
      const seen = new Set(db.tx.map(t => [t.date, t.type, t.amount, t.cat, t.note].join('|')));
      const add = [];
      for (const r of rows) {
        const t = {
          id: uid(), date: (r[ix('fecha')] || '').trim(), type: (r[ix('tipo')] || '').trim().toLowerCase(),
          cat: (r[ix('categoria')] || 'Otros').trim(), amount: parseFloat(r[ix('monto')]),
          ant: /^s[ií]|true|1$/i.test((r[ix('hormiga')] || '').trim()), note: (r[ix('nota')] || '').trim(), ts: Date.now() + add.length,
        };
        if (!validTx(t)) continue;
        const k = [t.date, t.type, t.amount, t.cat, t.note].join('|');
        if (seen.has(k)) continue;
        seen.add(k); add.push(t);
      }
      if (!add.length) { toast('No se encontraron movimientos nuevos en el archivo'); return; }
      if (!confirm(`Se agregarán ${add.length} movimientos. ¿Continuar?`)) return;
      db.tx.push(...add);
      for (const t of add) if (!db.cats[t.type].includes(t.cat)) db.cats[t.type].push(t.cat);
    }
    save();
    fmtCache = null;
    renderSettings(); renderCats(); updateAmount(); renderHead();
    toast('Importación lista');
  } catch (err) {
    toast('No se pudo leer el archivo');
  }
});
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = ''; if (row.some(x => x !== '')) rows.push(row); row = [];
    } else cell += c;
  }
  row.push(cell); if (row.some(x => x !== '')) rows.push(row);
  return rows;
}
$('#wipe').addEventListener('click', () => {
  if (!confirm('¿Borrar todos los movimientos, categorías y ajustes de este dispositivo?')) return;
  if (!confirm('Esto no se puede deshacer. ¿Seguro?')) return;
  db = structuredClone(DEFAULTS);
  save();
  fmtCache = null;
  setType('gasto'); renderHead(); renderSettings();
  toast('Datos borrados');
});

/* =========================================================
   Inicio
   ========================================================= */
$('#key-dec').textContent = decSep();
$('#key-dec').style.visibility = db.settings.decimals ? '' : 'hidden';
setType('gasto');
renderHead(true);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
