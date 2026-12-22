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
  settings: { currency: 'COP', decimals: 2, ant: 15000, budget: 0, numfmt: 'co', achievements: true, backupEvery: 14, lastBackup: 0, backupSnooze: '' },
  cats: {
    gasto: ['Comida', 'Café y snacks', 'Transporte', 'Mercado', 'Servicios', 'Arriendo', 'Salud', 'Ocio', 'Compras', 'Otros'],
    ingreso: ['Salario', 'Extra', 'Ventas', 'Otros'],
  },
  tx: [], // {id, type, amount, cat, note, date:'YYYY-MM-DD', ant:bool, ts, debtId?}
  debts: [], // {id, dir:'debo'|'medeben', name, total, cuota, day, note, ts}
  payments: [], // {id, debtId, amount, date, txId|null, ts}
  ach: [], // logros: {key, type:'streak'|'ant'|'budget', n?, month?, saved?, under?, date}
  fixed: [], // gastos fijos: {id, name, amount, cat, day, ts}; el pago del mes es un tx con fixedId
};
const BACKUP_STEPS = [0, 7, 14, 30];
const DEBT_CAT = { debo: 'Pago de deuda', medeben: 'Cobro de deuda' };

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
    if (Array.isArray(d.debts)) out.debts = d.debts
      .filter(x => x && x.id && (x.dir === 'debo' || x.dir === 'medeben') && +x.total > 0)
      .map(x => ({ ...x, name: String(x.name || 'Deuda'), total: +x.total, cuota: Math.max(0, +x.cuota || 0), day: Math.min(31, Math.max(0, parseInt(x.day) || 0)) }));
    const ids = new Set(out.debts.map(x => x.id));
    if (Array.isArray(d.payments)) out.payments = d.payments
      .filter(p => p && ids.has(p.debtId) && +p.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(p.date))
      .map(p => ({ ...p, amount: +p.amount }));
    if (Array.isArray(d.ach)) out.ach = d.ach.filter(a => a && a.key && a.type);
    if (Array.isArray(d.fixed)) out.fixed = d.fixed
      .filter(f => f && f.id && +f.amount > 0)
      .map(f => ({ ...f, name: String(f.name || 'Gasto fijo'), amount: +f.amount, cat: String(f.cat || 'Otros'), day: Math.min(31, Math.max(0, parseInt(f.day) || 0)) }));
  }
  out.settings.backupEvery = BACKUP_STEPS.includes(+out.settings.backupEvery) ? +out.settings.backupEvery : 14;
  out.settings.lastBackup = +out.settings.lastBackup || 0;
  out.settings.backupSnooze = String(out.settings.backupSnooze || '');
  out.settings.achievements = out.settings.achievements !== false;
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
const ORDER = ['add', 'list', 'sum', 'debt', 'set'];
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
  if (name === 'debt') renderDebts();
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
  if (current !== 'add' || e.target.closest('input, select, textarea') || openSheetEl) return;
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
    checkAchievements(600);
    maybeNudge(1500);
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
    checkAchievements(300);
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
    // El logro llega al final de la cadena, cuando ya se revelaron las cifras.
    checkAchievements(450);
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
  const n = db.settings.achievements ? currentStreak() : 0;
  const box = $('#streak-box'), el = $('#head-streak');
  box.hidden = n < 2;
  const txt = `${n} días`;
  if (n >= 2 && el.textContent !== txt) reveal(el, txt, 140);
  renderDue(animate);
}

/* =========================================================
   Logros
   ========================================================= */
const STREAK_STEPS = [3, 7, 14, 30, 60, 100, 200, 365];
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + n));
}
// Un día cuenta para la racha si ese día registraste algo (o anotaste algo con esa fecha).
function activeDays() {
  const s = new Set();
  for (const t of db.tx) { s.add(t.date); if (t.ts) s.add(isoDate(new Date(t.ts))); }
  return s;
}
function currentStreak(days = activeDays()) {
  let d = isoDate();
  if (!days.has(d)) d = addDays(d, -1); // la racha sigue viva hasta que termine el día de hoy
  let n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}
function bestStreak(days = activeDays()) {
  let best = 0, run = 0, prev = null;
  for (const d of [...days].sort()) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}
function prevMonth(m) {
  const [y, mo] = m.split('-').map(Number);
  return monthOf(isoDate(new Date(y, mo - 2, 1)));
}
const achQueue = [];
function unlock(a) {
  if (db.ach.some(x => x.key === a.key)) return;
  const item = { ...a, date: isoDate() };
  db.ach.push(item);
  achQueue.push(item);
}
function checkAchievements(delay = 0) {
  if (!db.settings.achievements) return;
  const streak = currentStreak();
  for (const s of STREAK_STEPS) if (streak >= s) unlock({ key: 'streak-' + s, type: 'streak', n: s });
  // Logros mensuales: solo para meses que ya terminaron.
  const cur = monthOf(isoDate());
  const months = [...new Set(db.tx.map(t => monthOf(t.date)))].filter(m => m < cur).sort();
  const withData = new Set(months);
  for (const m of months) {
    const t = monthTotals(m);
    const p = prevMonth(m);
    if (withData.has(p)) {
      const tp = monthTotals(p);
      if (tp.ant > 0 && t.ant < tp.ant) unlock({ key: 'ant-' + m, type: 'ant', month: m, saved: Math.round((tp.ant - t.ant) * 100) / 100 });
    }
    const b = db.settings.budget;
    if (b > 0 && t.exp > 0 && t.exp <= b) unlock({ key: 'budget-' + m, type: 'budget', month: m, under: Math.round((b - t.exp) * 100) / 100 });
  }
  if (achQueue.length) { save(); setTimeout(showNextAch, delay); }
}
function achText(a) {
  const mes = a.month ? monthLabel(a.month).toLowerCase() : '';
  if (a.type === 'streak') return { t: `${a.n} días seguidos`, s: 'Registraste tus movimientos todos los días.' };
  if (a.type === 'ant') return { t: 'Hormiga a la baja', s: `En ${mes} gastaste ${money(a.saved)} menos en gastos hormiga que el mes anterior.` };
  return { t: 'Mes dentro del presupuesto', s: `En ${mes} no pasaste el tope y te sobraron ${money(a.under)}.` };
}
// Aviso de logro, en cadena: la tarjeta baja → el título se revela con máscara → aparece el detalle.
let achBusy = false;
function showNextAch() {
  if (achBusy || !achQueue.length) return;
  const card = $('#ach');
  let t, s;
  if (achQueue.length > 2) {
    t = `${achQueue.length} logros nuevos`;
    s = 'Míralos en Resumen.';
    achQueue.length = 0;
  } else {
    ({ t, s } = achText(achQueue.shift()));
  }
  achBusy = true;
  $('.ach-t', card).textContent = t;
  $('.ach-s', card).textContent = s;
  card.hidden = false;
  void card.offsetWidth;
  card.classList.add('is-on');
  reveal($('.ach-t', card), null, 160);
  setTimeout(() => {
    card.classList.remove('is-on');
    setTimeout(() => { card.hidden = true; achBusy = false; showNextAch(); }, 260);
  }, 3600);
}
$('#ach').addEventListener('click', () => {
  $('#ach').classList.remove('is-on');
});

function achSummary(m) {
  if (!db.settings.achievements) return '';
  const list = db.ach.filter(a => a.month === m || (a.type === 'streak' && monthOf(a.date) === m))
    .sort((a, b) => a.date.localeCompare(b.date));
  const isCur = m === monthOf(isoDate());
  if (!list.length && !isCur) return '';
  const days = activeDays();
  const rows = [];
  if (isCur) {
    rows.push(`<div class="bar bar-top"><span class="bar-name">Racha actual</span><span class="bar-amt">${currentStreak(days)} días</span></div>`);
    rows.push(`<div class="bar bar-top"><span class="bar-name">Mejor racha</span><span class="bar-amt">${bestStreak(days)} días</span></div>`);
  }
  for (const a of list) {
    const { t, s } = achText(a);
    rows.push(`<div class="bar ach-row"><span class="ach-dot" aria-hidden="true"></span><div><div class="bar-name">${esc(t)}</div><div class="kpi-sub">${esc(s)}</div></div></div>`);
  }
  return `<h2 class="section-title">Logros</h2><div class="bars">${rows.join('')}</div>`;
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
  showSheet($('#sheet'));
}
/* Hojas inferiores: entran deslizándose desde abajo (transform) */
let openSheetEl = null;
function showSheet(sheet) {
  const back = $('#sheet-back');
  openSheetEl = sheet;
  back.hidden = false; sheet.hidden = false;
  sheet.scrollTop = 0;
  requestAnimationFrame(() => requestAnimationFrame(() => { back.classList.add('is-open'); sheet.classList.add('is-open'); }));
}
function hideSheet() {
  const back = $('#sheet-back'), sheet = openSheetEl;
  if (!sheet) return;
  openSheetEl = null;
  back.classList.remove('is-open'); sheet.classList.remove('is-open');
  setTimeout(() => { if (openSheetEl !== sheet) { sheet.hidden = true; if (!openSheetEl) back.hidden = true; } }, reduceMotion.matches ? 0 : 240);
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
  hideSheet();
  editing = null;
}
$('#sheet-back').addEventListener('click', () => { editing = null; hideSheet(); });
$('#ed-cancel').addEventListener('click', closeSheet);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && openSheetEl) { editing = null; hideSheet(); } });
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
  // Si el movimiento es un abono a una deuda, el abono se actualiza igual.
  const pay = t.debtId && db.payments.find(p => p.txId === t.id);
  if (pay) { pay.amount = t.amount; pay.date = t.date; }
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
  // Si era un abono a una deuda, también se quita el abono.
  const pIdx = db.payments.findIndex(p => p.txId === removed.id);
  const removedPay = pIdx > -1 ? db.payments.splice(pIdx, 1)[0] : null;
  save();
  closeSheet();
  renderList();
  toast(removedPay ? 'Movimiento y abono eliminados' : 'Movimiento eliminado', 'Deshacer', () => {
    db.tx.push(removed);
    if (removedPay) db.payments.push(removedPay);
    save(); renderList(removed.id);
  });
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
    box.innerHTML = `<p class="empty">Sin movimientos en ${monthLabel(curMonth).toLowerCase()}.</p>${dueSummary(curMonth)}`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      $$('.fill', box).forEach(f => (f.style.transform = `scaleX(${f.dataset.w})`));
    }));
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

    ${projectionCard(curMonth)}

    ${dueSummary(curMonth)}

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

    ${achSummary(curMonth)}

    ${debtSummary(curMonth)}

    ${gastoRows.length ? `<h2 class="section-title">Gastos por categoría</h2><div class="bars">${bars(gastoRows, m.exp)}</div>` : ''}
    ${ingresoRows.length ? `<h2 class="section-title">Ingresos por categoría</h2><div class="bars">${bars(ingresoRows, m.inc)}</div>` : ''}
  `;
  // Cadena: primero se revelan las cifras, luego crecen las barras.
  $$('.mask-in', box).forEach((el, i) => reveal(el, null, i * 60));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $$('.fill', box).forEach(f => (f.style.transform = `scaleX(${f.dataset.w})`));
  }));
}

/* ---------- Proyección de fin de mes ---------- */
// Lo variable se proyecta al ritmo diario; lo fijo (pagos fijos y cuotas) se suma tal cual,
// para que pagar el arriendo el día 1 no infle la proyección.
function projection(m) {
  if (m !== monthOf(isoDate())) return null;
  const elapsed = new Date().getDate(), dim = daysInMonth(m);
  let committed = 0, variable = 0;
  for (const t of db.tx) {
    if (t.type !== 'gasto' || monthOf(t.date) !== m) continue;
    if (t.fixedId || t.debtId) committed += t.amount; else variable += t.amount;
  }
  const pending = dueList(m).filter(i => !i.paid).reduce((s, i) => s + i.amount, 0);
  const total = r2((variable / elapsed) * dim + committed + pending);
  return { total, spent: variable + committed, pending, elapsed, dim };
}
function projectionCard(m) {
  const p = projection(m);
  if (!p || !p.spent) return '';
  const { budget } = db.settings;
  const scale = Math.max(p.total, budget) || 1;
  const prev = monthTotals(prevMonth(m)).exp;
  let line1 = `A este ritmo terminarías el mes gastando ${money(p.total)}.`;
  let tone = '';
  if (budget > 0) {
    if (p.total > budget) { line1 = `A este ritmo te pasarías del presupuesto por ${money(p.total - budget)}.`; tone = ' neg'; }
    else line1 = `A este ritmo te sobrarían ${money(budget - p.total)} del presupuesto.`;
  }
  const notes = [];
  if (prev > 0) {
    const diff = Math.round(((p.total - prev) / prev) * 100);
    const mes = monthLabel(prevMonth(m)).toLowerCase();
    notes.push(diff === 0 ? `Igual que en ${mes} (${money(prev)}).` : `${Math.abs(diff)}% ${diff > 0 ? 'más' : 'menos'} que en ${mes} (${money(prev)}).`);
  }
  if (p.pending > 0) notes.push(`Incluye ${money(p.pending)} de pagos fijos pendientes.`);
  if (p.elapsed < 5) notes.push('Con pocos días del mes, el cálculo es aproximado.');
  return `
    <div class="kpi proj">
      <span class="kpi-label">Proyección a fin de mes</span>
      <span class="mask"><span class="mask-in${tone}">${money(p.total)}</span></span>
      <div class="track proj-track">
        <div class="fill ghost${tone ? ' over' : ''}" data-w="${p.total / scale}" style="--d:520ms"></div>
        <div class="fill" data-w="${p.spent / scale}" style="--d:200ms"></div>
        ${budget > 0 ? `<i class="proj-mark" style="left:calc(${(budget / scale) * 100}% - 1px)"></i>` : ''}
      </div>
      <div class="proj-legend">
        <span><i class="lg"></i>Gastado ${money(p.spent)}</span>
        <span><i class="lg ghost${tone ? ' over' : ''}"></i>Proyectado</span>
        ${budget > 0 ? '<span><i class="lg mark"></i>Presupuesto</span>' : ''}
      </div>
      <div class="kpi-sub${tone ? ' warn' : ''}">${line1}</div>
      ${notes.length ? `<div class="kpi-sub">${notes.join(' ')}</div>` : ''}
    </div>`;
}
function dueSummary(m) {
  if (m !== monthOf(isoDate())) return '';
  const items = dueList(m);
  if (!items.length) return '';
  const total = items.reduce((s, i) => s + i.amount, 0);
  const pend = items.filter(i => !i.paid);
  const paid = total - pend.reduce((s, i) => s + i.amount, 0);
  return `
    <h2 class="section-title">Pagos fijos</h2>
    <button class="kpi due-box" id="due-open">
      <span class="kpi-label">Pagado ${money(paid)} de ${money(total)}</span>
      <div class="track"><div class="fill in" data-w="${total ? paid / total : 0}" style="--d:240ms"></div></div>
      <div class="kpi-sub">${pend.length ? `Faltan: ${pend.map(i => esc(i.name)).join(', ')}` : 'Ya pagaste todo lo de este mes.'}</div>
    </button>`;
}
$('#summary').addEventListener('click', e => { if (e.target.closest('#due-open')) openDue(); });

/* =========================================================
   Deudas
   ========================================================= */
const r2 = n => Math.round(n * 100) / 100;
const paidOf = id => r2(db.payments.filter(p => p.debtId === id).reduce((s, p) => s + p.amount, 0));
const remainingOf = d => Math.max(0, r2(d.total - paidOf(d.id)));
const pctOf = d => Math.min(1, paidOf(d.id) / d.total);
let debtFocus = null; // la "cámara" va a esta deuda al volver a la lista

function debtSummary(m) {
  let out = 0, inn = 0;
  for (const p of db.payments) {
    if (monthOf(p.date) !== m) continue;
    const d = db.debts.find(x => x.id === p.debtId);
    if (!d) continue;
    if (d.dir === 'debo') out += p.amount; else inn += p.amount;
  }
  const owe = db.debts.filter(d => d.dir === 'debo').reduce((s, d) => s + remainingOf(d), 0);
  const owed = db.debts.filter(d => d.dir === 'medeben').reduce((s, d) => s + remainingOf(d), 0);
  if (!out && !inn && !owe && !owed) return '';
  return `
    <h2 class="section-title">Deudas</h2>
    <div class="bars">
      <div class="bar bar-top"><span class="bar-name">Abonaste este mes</span><span class="bar-amt">${money(out)}</span></div>
      <div class="bar bar-top"><span class="bar-name">Te pagaron este mes</span><span class="bar-amt">${money(inn)}</span></div>
      <div class="bar bar-top"><span class="bar-name">Debes en total</span><span class="bar-amt">${money(owe)}</span></div>
      ${owed ? `<div class="bar bar-top"><span class="bar-name">Te deben en total</span><span class="bar-amt">${money(owed)}</span></div>` : ''}
    </div>`;
}

function debtCard(d, i) {
  const paid = paidOf(d.id), rem = remainingOf(d);
  const sub = rem > 0
    ? (d.cuota ? `Cuota ${money(d.cuota)}${d.day ? ` · día ${d.day}` : ''}` : '')
    : 'Pagada';
  return `
    <button class="debt" data-id="${d.id}">
      <div class="debt-top"><span class="debt-name">${esc(d.name)}</span><span class="mask"><span class="mask-in debt-rem">${money(rem)}</span></span></div>
      <div class="track"><div class="fill${d.dir === 'medeben' ? ' in' : ''}" data-w="${pctOf(d)}" style="--d:${160 + i * 50}ms"></div></div>
      <div class="debt-sub"><span>${d.dir === 'debo' ? 'Pagado' : 'Recibido'} ${money(paid)} de ${money(d.total)}</span><span>${sub}</span></div>
    </button>`;
}

function renderDebts() {
  const box = $('#debts');
  const open = db.debts.filter(d => remainingOf(d) > 0);
  const closed = db.debts.filter(d => remainingOf(d) <= 0);
  const total = dir => open.filter(d => d.dir === dir).reduce((s, d) => s + remainingOf(d), 0);
  let i = 0;
  const section = (list, title) => list.length
    ? `<h2 class="section-title">${title}</h2><div class="debt-list">${list.map(d => debtCard(d, i++)).join('')}</div>` : '';
  box.innerHTML = `
    <div class="kpis">
      <div class="kpi"><span class="kpi-label">Debes</span><span class="mask"><span class="mask-in">${money(total('debo'))}</span></span></div>
      <div class="kpi"><span class="kpi-label">Te deben</span><span class="mask"><span class="mask-in in">${money(total('medeben'))}</span></span></div>
    </div>
    <button class="btn primary block" id="debt-new">Nueva deuda</button>
    ${db.debts.length ? '' : '<p class="empty">Aún no tienes deudas registradas. Agrega lo que debes o lo que te deben, y registra los abonos a medida que pagas.</p>'}
    ${section(open.filter(d => d.dir === 'debo'), 'Lo que debes')}
    ${section(open.filter(d => d.dir === 'medeben'), 'Lo que te deben')}
    ${section(closed, 'Pagadas')}`;
  // Cadena: cifras con máscara y luego las barras de avance.
  $$('.mask-in', box).forEach((el, k) => reveal(el, null, Math.min(k, 8) * 50));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $$('.fill', box).forEach(f => (f.style.transform = `scaleX(${f.dataset.w})`));
  }));
  if (debtFocus) {
    const el = box.querySelector(`.debt[data-id="${debtFocus}"]`);
    if (el) { el.scrollIntoView({ block: 'center', behavior: reduceMotion.matches ? 'auto' : 'smooth' }); el.classList.add('flash'); }
    debtFocus = null;
  }
}
$('#debts').addEventListener('click', e => {
  if (e.target.closest('#debt-new')) return openDebtForm();
  const c = e.target.closest('.debt');
  if (c) openDebt(c.dataset.id);
});

/* ---------- Formulario: nueva / editar deuda ---------- */
function openDebtForm(id) {
  const d = id ? db.debts.find(x => x.id === id) : null;
  const dir = d ? d.dir : 'debo';
  const sh = $('#dsheet');
  sh.innerHTML = `
    <div class="sheet-grip" aria-hidden="true"></div>
    <h2>${d ? 'Editar deuda' : 'Nueva deuda'}</h2>
    <div class="seg small" id="df-seg" data-v="${dir}">
      <button class="seg-btn${dir === 'debo' ? ' is-on' : ''}" data-dir="debo">Yo debo</button>
      <button class="seg-btn${dir === 'medeben' ? ' is-on' : ''}" data-dir="medeben">Me deben</button>
      <span class="seg-thumb" aria-hidden="true"></span>
    </div>
    <div class="group">
      <label class="row"><span id="df-name-l">${dir === 'debo' ? 'A quién' : 'Quién'}</span><input id="df-name" type="text" maxlength="40" placeholder="Ej: Tarjeta, Banco, Juan" autocomplete="off" value="${d ? esc(d.name) : ''}"></label>
      <label class="row"><span>Monto total</span><input id="df-total" type="text" inputmode="decimal" autocomplete="off" value="${d ? plainNum(d.total) : ''}"></label>
      <label class="row"><span>Cuota mensual</span><input id="df-cuota" type="text" inputmode="decimal" placeholder="Opcional" autocomplete="off" value="${d && d.cuota ? plainNum(d.cuota) : ''}"></label>
      <label class="row"><span>Día de pago</span><input id="df-day" type="text" inputmode="numeric" placeholder="Opcional" maxlength="2" autocomplete="off" value="${d && d.day ? d.day : ''}"></label>
      <label class="row"><span>Nota</span><input id="df-note" type="text" maxlength="80" autocomplete="off" value="${d && d.note ? esc(d.note) : ''}"></label>
    </div>
    <div class="sheet-actions${d ? '' : ' two'}">
      ${d ? '<button class="btn ghost danger" id="df-del">Eliminar</button>' : ''}
      <button class="btn ghost" id="df-cancel">Cancelar</button>
      <button class="btn primary" id="df-save">Guardar</button>
    </div>`;
  let curDir = dir;
  $('#df-seg').onclick = e => {
    const b = e.target.closest('.seg-btn');
    if (!b) return;
    curDir = b.dataset.dir;
    $('#df-seg').dataset.v = curDir;
    $$('.seg-btn', $('#df-seg')).forEach(x => x.classList.toggle('is-on', x === b));
    $('#df-name-l').textContent = curDir === 'debo' ? 'A quién' : 'Quién';
  };
  $('#df-cancel').onclick = () => (d ? openDebt(d.id, true) : hideSheet());
  $('#df-save').onclick = () => {
    const name = $('#df-name').value.trim();
    const total = parseAmount($('#df-total').value);
    const cuota = $('#df-cuota').value.trim() ? parseAmount($('#df-cuota').value) : 0;
    const day = parseInt($('#df-day').value, 10) || 0;
    if (!name) { $('#df-name').focus(); toast('Escribe a quién corresponde la deuda'); return; }
    if (!(total > 0)) { $('#df-total').focus(); toast('Escribe el monto total'); return; }
    if (!(cuota >= 0)) { $('#df-cuota').focus(); toast('Cuota no válida'); return; }
    if (day < 0 || day > 31) { $('#df-day').focus(); toast('El día debe estar entre 1 y 31'); return; }
    const data = { dir: curDir, name, total, cuota, day, note: $('#df-note').value.trim() };
    let target;
    if (d) { Object.assign(d, data); target = d; }
    else { target = { id: uid(), ts: Date.now(), ...data }; db.debts.push(target); }
    save();
    debtFocus = target.id;
    renderDebts();
    if (d) openDebt(d.id, true); else hideSheet();
    toast(d ? 'Deuda actualizada' : 'Deuda agregada');
  };
  if (d) $('#df-del').onclick = () => {
    const n = db.payments.filter(p => p.debtId === d.id).length;
    if (!confirm(`¿Eliminar "${d.name}"${n ? ` y sus ${n} abonos` : ''}? Los movimientos que ya están en el historial se conservan.`)) return;
    db.debts = db.debts.filter(x => x.id !== d.id);
    db.payments = db.payments.filter(p => p.debtId !== d.id);
    db.tx.forEach(t => { if (t.debtId === d.id) delete t.debtId; });
    save();
    hideSheet();
    renderDebts();
    toast('Deuda eliminada');
  };
  if (openSheetEl !== sh) showSheet(sh);
  if (!d) setTimeout(() => $('#df-name').focus(), 350);
}

/* ---------- Detalle: avance y abonos ---------- */
function openDebt(id, keepOpen = false, fromPct = null) {
  const d = db.debts.find(x => x.id === id);
  if (!d) return;
  const debo = d.dir === 'debo';
  const rem = remainingOf(d), paid = paidOf(d.id);
  const pays = db.payments.filter(p => p.debtId === id).sort((a, b) => b.date.localeCompare(a.date) || b.ts - a.ts);
  const sh = $('#dsheet');
  sh.innerHTML = `
    <div class="sheet-grip" aria-hidden="true"></div>
    <h2>${esc(d.name)}</h2>
    <div class="debt-hero">
      <span class="kpi-label">${rem > 0 ? (debo ? 'Te falta pagar' : 'Te falta recibir') : (debo ? 'Deuda pagada' : 'Ya te pagaron todo')}</span>
      <span class="mask"><span class="mask-in" id="dd-rem">${money(rem)}</span></span>
      <div class="track"><div class="fill${debo ? '' : ' in'}" id="dd-fill"></div></div>
      <div class="debt-sub"><span>${debo ? 'Pagado' : 'Recibido'} ${money(paid)} de ${money(d.total)}</span><span>${d.cuota ? `Cuota ${money(d.cuota)}${d.day ? ` · día ${d.day}` : ''}` : ''}</span></div>
      ${d.note ? `<div class="debt-sub">${esc(d.note)}</div>` : ''}
    </div>
    ${rem > 0 ? `
    <div class="group">
      <label class="row"><span>Abono</span><input id="dp-amount" type="text" inputmode="decimal" autocomplete="off" placeholder="Monto" value="${d.cuota ? plainNum(Math.min(d.cuota, rem)) : ''}"></label>
      <label class="row"><span>Fecha</span><input id="dp-date" type="date" value="${isoDate()}"></label>
      <label class="row"><span>Contar como ${debo ? 'gasto' : 'ingreso'} del mes</span><input id="dp-count" type="checkbox" class="switch" checked></label>
    </div>
    <p class="help" id="dp-help"></p>
    <button class="btn primary block" id="dp-add">Registrar abono</button>` : ''}
    <h3 class="group-title">Abonos</h3>
    <div class="group">
      ${pays.length ? pays.map(p => `
        <div class="pay-row">
          <span class="d">${dayLabel(p.date)}<small>${p.txId ? `En historial como ${debo ? 'gasto' : 'ingreso'}` : 'Solo en la deuda'}</small></span>
          <span class="a">${money(p.amount)}</span>
          <button class="cat-del" data-pay="${p.id}" aria-label="Eliminar abono">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          </button>
        </div>`).join('') : '<p class="empty">Todavía no hay abonos.</p>'}
    </div>
    <div class="sheet-actions two">
      <button class="btn ghost" id="dd-edit">Editar deuda</button>
      <button class="btn ghost" id="dd-close">Cerrar</button>
    </div>`;

  const helpTxt = () => {
    const c = $('#dp-count');
    if (!c) return;
    $('#dp-help').textContent = c.checked
      ? `El abono también se registra en tu historial como ${debo ? 'gasto' : 'ingreso'} (“${DEBT_CAT[d.dir]}”).`
      : `El abono solo baja el saldo de la deuda. Útil si ya registraste esas compras como gastos, por ejemplo con una tarjeta de crédito.`;
  };
  helpTxt();
  if ($('#dp-count')) $('#dp-count').onchange = helpTxt;

  // La barra crece desde el avance anterior hasta el nuevo; la cifra se revela con máscara.
  const fill = $('#dd-fill');
  const to = pctOf(d);
  fill.style.transition = 'none';
  fill.style.transform = `scaleX(${fromPct != null ? fromPct : 0})`;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    fill.style.transition = '';
    fill.style.setProperty('--d', fromPct != null ? '120ms' : '200ms');
    fill.style.transform = `scaleX(${to})`;
  }));
  reveal($('#dd-rem'), null, fromPct != null ? 0 : 80);

  $('#dd-close').onclick = () => { debtFocus = d.id; hideSheet(); renderDebts(); };
  $('#dd-edit').onclick = () => openDebtForm(d.id);

  if ($('#dp-add')) $('#dp-add').onclick = () => {
    const amount = parseAmount($('#dp-amount').value);
    if (!(amount > 0)) { $('#dp-amount').focus(); toast('Escribe el monto del abono'); return; }
    if (amount > rem + 0.005 && !confirm(`El abono (${money(amount)}) es mayor que lo que falta (${money(rem)}). ¿Registrarlo igual?`)) return;
    const date = $('#dp-date').value || isoDate();
    const before = pctOf(d);
    const pay = { id: uid(), debtId: d.id, amount, date, txId: null, ts: Date.now() };
    if ($('#dp-count').checked) {
      const tx = { id: uid(), type: debo ? 'gasto' : 'ingreso', amount, cat: DEBT_CAT[d.dir], note: `Abono · ${d.name}`, date, ant: false, ts: Date.now(), debtId: d.id };
      db.tx.push(tx);
      pay.txId = tx.id;
    }
    db.payments.push(pay);
    save();
    renderHead();
    debtFocus = d.id;
    renderDebts();
    openDebt(d.id, true, before);
    toast(remainingOf(d) <= 0 ? (debo ? '¡Deuda pagada!' : '¡Te pagaron todo!') : `Abono registrado: ${money(amount)}`);
    if (pay.txId) checkAchievements(900);
  };

  sh.onclick = e => {
    const b = e.target.closest('[data-pay]');
    if (!b) return;
    const p = db.payments.find(x => x.id === b.dataset.pay);
    if (!p) return;
    const before = pctOf(d);
    db.payments = db.payments.filter(x => x !== p);
    const txIdx = p.txId ? db.tx.findIndex(t => t.id === p.txId) : -1;
    const tx = txIdx > -1 ? db.tx.splice(txIdx, 1)[0] : null;
    save();
    renderHead(); renderDebts();
    openDebt(d.id, true, before);
    toast(tx ? 'Abono y movimiento eliminados' : 'Abono eliminado', 'Deshacer', () => {
      db.payments.push(p);
      if (tx) db.tx.push(tx);
      save(); renderHead(); renderDebts();
      if (openSheetEl === sh) openDebt(d.id, true, pctOf(d) - p.amount / d.total);
    });
  };

  if (!keepOpen || openSheetEl !== sh) showSheet(sh);
}

/* =========================================================
   Gastos fijos: pagos del mes
   ========================================================= */
function daysInMonth(m) {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo, 0).getDate();
}
// Gastos fijos + cuotas de deudas que debes, con su estado en el mes.
function dueList(m = monthOf(isoDate())) {
  const items = [];
  const dim = daysInMonth(m);
  for (const f of db.fixed) {
    const paid = db.tx.filter(t => t.fixedId === f.id && monthOf(t.date) === m);
    items.push({
      kind: 'fixed', id: f.id, name: f.name, cat: f.cat, day: Math.min(f.day, dim),
      amount: paid.length ? r2(paid.reduce((s, t) => s + t.amount, 0)) : f.amount,
      paid: paid.length > 0, paidDate: paid.length ? paid[paid.length - 1].date : null,
    });
  }
  for (const d of db.debts) {
    if (d.dir !== 'debo' || !d.cuota) continue;
    const pays = db.payments.filter(p => p.debtId === d.id && monthOf(p.date) === m);
    if (!pays.length && (remainingOf(d) <= 0 || monthOf(isoDate(new Date(d.ts))) > m)) continue;
    items.push({
      kind: 'debt', id: d.id, name: d.name, cat: 'Cuota de deuda', day: Math.min(d.day, dim),
      amount: pays.length ? r2(pays.reduce((s, p) => s + p.amount, 0)) : Math.min(d.cuota, remainingOf(d)),
      paid: pays.length > 0, paidDate: pays.length ? pays[pays.length - 1].date : null,
    });
  }
  return items.sort((a, b) => a.paid - b.paid || (a.day || 99) - (b.day || 99) || a.name.localeCompare(b.name));
}
function dueState(i) {
  if (!i.day) return { txt: 'Sin día fijo', late: false };
  const today = new Date().getDate();
  if (i.day < today) return { txt: `Venció el ${i.day}`, late: true };
  if (i.day === today) return { txt: 'Vence hoy', late: true };
  return { txt: `Vence el ${i.day}`, late: false };
}
function renderDue(animate = false) {
  const pend = dueList().filter(i => !i.paid);
  const pill = $('#due-pill');
  pill.hidden = !pend.length;
  if (!pend.length) return;
  const total = pend.reduce((s, i) => s + i.amount, 0);
  pill.classList.toggle('late', pend.some(i => dueState(i).late));
  const txt = `${pend.length} ${pend.length === 1 ? 'pago pendiente' : 'pagos pendientes'} · ${money(total)}`;
  if (animate || $('#due-txt').textContent !== txt) reveal($('#due-txt'), txt, 200);
}
$('#due-pill').addEventListener('click', () => openDue());

function openDue(focus) {
  const m = monthOf(isoDate());
  const items = dueList(m);
  const pend = items.filter(i => !i.paid), done = items.filter(i => i.paid);
  const total = items.reduce((s, i) => s + i.amount, 0);
  const paidSum = done.reduce((s, i) => s + i.amount, 0);
  const sh = $('#dsheet');
  sh.innerHTML = `
    <div class="sheet-grip" aria-hidden="true"></div>
    <h2>Pagos de ${monthLabel(m).toLowerCase()}</h2>
    ${items.length ? `
    <div class="debt-hero">
      <span class="kpi-label">${pend.length ? 'Te falta pagar' : 'Todo pagado este mes'}</span>
      <span class="mask"><span class="mask-in" id="due-rem">${money(total - paidSum)}</span></span>
      <div class="track"><div class="fill in" id="due-fill"></div></div>
      <div class="debt-sub"><span>Pagado ${money(paidSum)} de ${money(total)}</span><span>${done.length} de ${items.length}</span></div>
    </div>` : '<p class="empty">Agrega tus gastos fijos (arriendo, servicios, suscripciones) y cada mes verás aquí lo que falta por pagar. Las cuotas de tus deudas también aparecen.</p>'}
    ${pend.length ? `<h3 class="group-title">Por pagar</h3><div class="group">${pend.map(i => {
      const st = dueState(i);
      return `<div class="due-row" data-kind="${i.kind}" data-id="${i.id}">
        <div class="d"><b>${esc(i.name)}</b><small class="${st.late ? 'late' : ''}">${st.txt} · ${esc(i.cat)}</small></div>
        <input class="due-amt" type="text" inputmode="decimal" autocomplete="off" aria-label="Monto de ${esc(i.name)}" value="${plainNum(i.amount)}">
        <button class="btn primary sm" data-pay>Pagar</button>
      </div>`;
    }).join('')}</div>
    <p class="help">Puedes cambiar el monto antes de pagar, por ejemplo si un recibo llegó más alto. Se registra como gasto con la fecha de hoy.</p>` : ''}
    ${done.length ? `<h3 class="group-title">Pagados</h3><div class="group">${done.map(i => `
      <div class="due-row paid" data-id="${i.id}">
        <span class="due-check" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
        <div class="d"><b>${esc(i.name)}</b><small>Pagado ${dayLabel(i.paidDate).toLowerCase()}</small></div>
        <span class="a">${money(i.amount)}</span>
      </div>`).join('')}</div>` : ''}
    <div class="sheet-actions two">
      <button class="btn ghost" id="due-edit">${db.fixed.length ? 'Editar gastos fijos' : 'Agregar gasto fijo'}</button>
      <button class="btn ghost" id="due-close">Cerrar</button>
    </div>`;

  const fill = $('#due-fill');
  if (fill) {
    const to = total ? paidSum / total : 0;
    const from = focus && focus.from != null ? focus.from : 0;
    fill.style.transition = 'none';
    fill.style.transform = `scaleX(${from})`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      fill.style.transition = '';
      fill.style.setProperty('--d', focus ? '80ms' : '200ms');
      fill.style.transform = `scaleX(${to})`;
    }));
    reveal($('#due-rem'), null, focus ? 0 : 80);
  }
  // La "cámara" sigue al pago recién hecho: lo lleva a la vista y lo resalta.
  if (focus && focus.id) {
    const el = sh.querySelector(`.due-row.paid[data-id="${focus.id}"]`);
    if (el) { el.classList.add('flash'); el.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' }); }
  }

  $('#due-close').onclick = hideSheet;
  $('#due-edit').onclick = () => {
    if (!db.fixed.length) return openFixedForm(null, 'due');
    hideSheet();
    go('set');
    // La cámara baja hasta la sección de gastos fijos.
    setTimeout(() => {
      const g = $('#fixed-title');
      g.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      $('#fixed-list').classList.remove('flash'); void $('#fixed-list').offsetWidth; $('#fixed-list').classList.add('flash');
    }, 280);
  };
  sh.onclick = e => {
    const b = e.target.closest('[data-pay]');
    if (!b) return;
    const row = b.closest('.due-row');
    const amount = parseAmount($('.due-amt', row).value);
    if (!(amount > 0)) { $('.due-amt', row).focus(); toast('Escribe un monto válido'); return; }
    payDue(row.dataset.kind, row.dataset.id, amount, row, total ? paidSum / total : 0);
  };
  if (openSheetEl !== sh) showSheet(sh);
}

function payDue(kind, id, amount, row, fromPct) {
  const date = isoDate();
  let tx, pay = null, name;
  if (kind === 'fixed') {
    const f = db.fixed.find(x => x.id === id);
    if (!f) return;
    name = f.name;
    tx = { id: uid(), type: 'gasto', amount, cat: f.cat, note: f.name, date, ant: false, ts: Date.now(), fixedId: f.id };
  } else {
    const d = db.debts.find(x => x.id === id);
    if (!d) return;
    name = d.name;
    tx = { id: uid(), type: 'gasto', amount, cat: DEBT_CAT.debo, note: `Abono · ${d.name}`, date, ant: false, ts: Date.now(), debtId: d.id };
    pay = { id: uid(), debtId: d.id, amount, date, txId: tx.id, ts: Date.now() };
    db.payments.push(pay);
  }
  db.tx.push(tx);
  save();
  const finish = () => {
    renderHead(true);
    if (current === 'sum') renderSummary();
    if (current === 'debt') renderDebts();
    if (openSheetEl === $('#dsheet')) openDue({ id, from: fromPct });
    checkAchievements(900);
  };
  // Cadena: la fila sale hacia la derecha → la barra avanza → el pago aparece en "Pagados".
  if (row && !reduceMotion.matches) { row.classList.add('paying'); setTimeout(finish, 220); }
  else finish();
  toast(`Pagado: ${name}`, 'Deshacer', () => {
    db.tx = db.tx.filter(t => t.id !== tx.id);
    if (pay) db.payments = db.payments.filter(p => p.id !== pay.id);
    save();
    renderHead();
    if (current === 'sum') renderSummary();
    if (current === 'debt') renderDebts();
    if (openSheetEl === $('#dsheet')) openDue();
  });
}

/* ---------- Formulario: nuevo / editar gasto fijo ---------- */
function openFixedForm(id, back = 'set') {
  const f = id ? db.fixed.find(x => x.id === id) : null;
  const cats = [...db.cats.gasto];
  if (f && !cats.includes(f.cat)) cats.push(f.cat);
  const defCat = f ? f.cat : (cats.includes('Servicios') ? 'Servicios' : cats[0]);
  const sh = $('#dsheet');
  sh.innerHTML = `
    <div class="sheet-grip" aria-hidden="true"></div>
    <h2>${f ? 'Editar gasto fijo' : 'Nuevo gasto fijo'}</h2>
    <div class="group">
      <label class="row"><span>Nombre</span><input id="ff-name" type="text" maxlength="40" placeholder="Ej: Arriendo, Internet" autocomplete="off" value="${f ? esc(f.name) : ''}"></label>
      <label class="row"><span>Monto</span><input id="ff-amount" type="text" inputmode="decimal" autocomplete="off" value="${f ? plainNum(f.amount) : ''}"></label>
      <label class="row"><span>Categoría</span><select id="ff-cat">${cats.map(c => `<option${c === defCat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label class="row"><span>Día de pago</span><input id="ff-day" type="text" inputmode="numeric" placeholder="Opcional" maxlength="2" autocomplete="off" value="${f && f.day ? f.day : ''}"></label>
    </div>
    <p class="help">Si el monto cambia cada mes (como los servicios), pon un valor aproximado. Lo puedes ajustar al pagar.</p>
    <div class="sheet-actions${f ? '' : ' two'}">
      ${f ? '<button class="btn ghost danger" id="ff-del">Eliminar</button>' : ''}
      <button class="btn ghost" id="ff-cancel">Cancelar</button>
      <button class="btn primary" id="ff-save">Guardar</button>
    </div>`;
  const leave = () => {
    renderSettings();
    renderHead();
    if (back === 'due') openDue(); else hideSheet();
  };
  $('#ff-cancel').onclick = () => (back === 'due' ? openDue() : hideSheet());
  $('#ff-save').onclick = () => {
    const name = $('#ff-name').value.trim();
    const amount = parseAmount($('#ff-amount').value);
    const day = parseInt($('#ff-day').value, 10) || 0;
    if (!name) { $('#ff-name').focus(); toast('Escribe un nombre'); return; }
    if (!(amount > 0)) { $('#ff-amount').focus(); toast('Escribe el monto'); return; }
    if (day < 0 || day > 31) { $('#ff-day').focus(); toast('El día debe estar entre 1 y 31'); return; }
    const data = { name, amount, cat: $('#ff-cat').value, day };
    if (f) Object.assign(f, data);
    else db.fixed.push({ id: uid(), ts: Date.now(), ...data });
    save();
    fixedFocus = f ? f.id : db.fixed[db.fixed.length - 1].id;
    leave();
    toast(f ? 'Gasto fijo actualizado' : 'Gasto fijo agregado');
  };
  if (f) $('#ff-del').onclick = () => {
    if (!confirm(`¿Eliminar "${f.name}"? Los pagos que ya están en el historial se conservan.`)) return;
    db.fixed = db.fixed.filter(x => x.id !== f.id);
    save();
    leave();
    toast('Gasto fijo eliminado');
  };
  if (openSheetEl !== sh) showSheet(sh);
  if (!f) setTimeout(() => $('#ff-name').focus(), 350);
}

let fixedFocus = null;
function renderFixedSettings() {
  const box = $('#fixed-list');
  box.innerHTML = db.fixed
    .slice().sort((a, b) => (a.day || 99) - (b.day || 99) || a.name.localeCompare(b.name))
    .map(f => `<button class="row action fixed-row" data-fixed="${f.id}"><span class="fx-name">${esc(f.name)}</span><span class="fx-v">${money(f.amount)}${f.day ? ` · día ${f.day}` : ''}</span></button>`)
    .join('') + '<button class="row action" id="fixed-add">Agregar gasto fijo</button>';
  if (fixedFocus) {
    const el = box.querySelector(`[data-fixed="${fixedFocus}"]`);
    if (el) el.classList.add('flash');
    fixedFocus = null;
  }
}
$('#fixed-list').addEventListener('click', e => {
  if (e.target.closest('#fixed-add')) return openFixedForm();
  const r = e.target.closest('[data-fixed]');
  if (r) openFixedForm(r.dataset.fixed);
});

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
  $('#set-ach').checked = s.achievements;
  renderFixedSettings();
  $('#set-backup').value = String(s.backupEvery);
  $('#backup-note').textContent = s.lastBackup
    ? `Último respaldo completo: ${agoText(s.lastBackup)}.`
    : 'Todavía no has hecho un respaldo completo.';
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
$('#set-ach').addEventListener('change', e => {
  db.settings.achievements = e.target.checked;
  save();
  renderHead();
  if (e.target.checked) checkAchievements(300);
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
    try { await navigator.share({ files: [file], title: name }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
function agoText(ts) {
  const start = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const n = Math.round((start(Date.now()) - start(ts)) / 864e5);
  return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : `hace ${n} días`;
}
async function exportBackup() {
  const ok = await shareOrDownload(`respaldo-gastos-${isoDate()}.json`, JSON.stringify({ app: 'misgastos', version: 1, exported: new Date().toISOString(), ...db }, null, 1), 'application/json');
  if (ok) {
    db.settings.lastBackup = Date.now();
    db.settings.backupSnooze = '';
    save();
    if (current === 'set') renderSettings();
  }
  return ok;
}

/* ---------- Recordatorio de respaldo ---------- */
function backupDue() {
  const s = db.settings;
  if (!s.backupEvery || !db.tx.length) return false;
  if (s.backupSnooze && s.backupSnooze > isoDate()) return false;
  const first = db.tx.reduce((m, t) => Math.min(m, t.ts || Date.now()), Date.now());
  return Date.now() - Math.max(s.lastBackup, first) >= s.backupEvery * 864e5;
}
let nudgeTimer;
function maybeNudge(delay = 1500) {
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => {
    const n = $('#nudge');
    if (!n.hidden || !$('#update').hidden || openSheetEl || !backupDue()) return;
    const s = db.settings;
    $('#nudge-s').textContent = s.lastBackup
      ? `Tu último respaldo fue ${agoText(s.lastBackup)}. Guárdalo en Archivos o iCloud por si cambias o pierdes el teléfono.`
      : 'Aún no tienes una copia de tus datos. Guárdala en Archivos o iCloud por si cambias o pierdes el teléfono.';
    n.hidden = false;
    document.body.classList.add('nudge-on');
    void n.offsetWidth;
    n.classList.add('is-on');
    reveal($('.nudge-t .mask-in', n), null, 160);
  }, delay);
}
function hideNudge() {
  const n = $('#nudge');
  n.classList.remove('is-on');
  document.body.classList.remove('nudge-on');
  setTimeout(() => { if (!n.classList.contains('is-on')) n.hidden = true; }, reduceMotion.matches ? 0 : 260);
}
$('#nudge-later').addEventListener('click', () => {
  db.settings.backupSnooze = addDays(isoDate(), 3);
  save();
  hideNudge();
  toast('Te lo recuerdo en 3 días');
});
$('#nudge-go').addEventListener('click', async () => {
  if (await exportBackup()) { hideNudge(); toast('Respaldo listo'); }
});
$('#set-backup').addEventListener('change', e => {
  db.settings.backupEvery = +e.target.value;
  save();
  toast('Guardado');
});
const csvCell = v => /[",\n;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
$('#exp-csv').addEventListener('click', () => {
  const rows = [['fecha', 'tipo', 'categoria', 'monto', 'hormiga', 'nota']];
  [...db.tx].sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts)
    .forEach(t => rows.push([t.date, t.type, t.cat, t.amount.toFixed(2), t.ant ? 'si' : 'no', t.note || '']));
  shareOrDownload(`gastos-${isoDate()}.csv`, '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\n'), 'text/csv');
});
$('#exp-json').addEventListener('click', async () => {
  if (await exportBackup()) { if (!$('#nudge').hidden) hideNudge(); toast('Respaldo listo'); }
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
checkAchievements(900);
maybeNudge(1800);

/* ---------- Aviso de versión nueva ---------- */
// El service worker nuevo se instala en segundo plano y toma el control; si ya había uno
// (no es la primera instalación), se avisa para recargar y ver la versión nueva.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  let reg = null, lastCheck = Date.now();
  navigator.serviceWorker.register('sw.js').then(r => (reg = r)).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) showUpdate();
  });
  // En iPhone la app puede quedar abierta días: al volver a ella, buscar actualizaciones.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && reg && Date.now() - lastCheck > 60 * 1000) {
      lastCheck = Date.now();
      reg.update().catch(() => {});
    }
  });
}
function showUpdate() {
  const u = $('#update');
  if (!u.hidden) return;
  if (!$('#nudge').hidden) hideNudge();
  clearTimeout(nudgeTimer);
  u.hidden = false;
  document.body.classList.add('nudge-on');
  void u.offsetWidth;
  u.classList.add('is-on');
  reveal($('.nudge-t .mask-in', u), null, 160);
}
$('#update-go').addEventListener('click', () => location.reload());
$('#update-later').addEventListener('click', () => {
  const u = $('#update');
  u.classList.remove('is-on');
  document.body.classList.remove('nudge-on');
  setTimeout(() => (u.hidden = true), reduceMotion.matches ? 0 : 260);
});
