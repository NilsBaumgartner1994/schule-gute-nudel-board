import { encodeState, decodeState, readCodeFromHash, normalizeGroups, HASH_KEY } from './codec.js';
import { SHAPES, roundedPolygonPath, layoutNames } from './shapes.js';
import qrcode from '../vendor/qrcode.mjs';

// ---------- Speicher ----------
//
// Auf dem Gerät wird nichts gespeichert. Der ganze Stand (Gruppen, Stern,
// Ampel, Einstellungen) steht nur in der Adresse (URL) hinter dem "#".
// Jede Änderung schreibt die Adresse sofort neu.

const OLD_STORE_KEY = 'gnb:v1'; // früher: Speicher auf dem Gerät

const EXAMPLE = [
  {
    name: 'Klasse 1a',
    kids: ['Anna', 'Ben', 'Can', 'Daria', 'Emil', 'Fatma', 'Greta', 'Hugo', 'Ida', 'Jonas', 'Lea', 'Mia'],
  },
  { name: 'Gruppe 2', kids: ['Noah', 'Ole', 'Paula', 'Quentin', 'Rosa', 'Sami'] },
];

function defaultSettings() {
  return {
    mode: 'star', // 'star', 'ampel' oder 'rad' (Glücksrad)
    animations: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    shape: 'star',
    sidebarOpen: true,
  };
}

function defaultState() {
  return {
    groups: structuredClone(EXAMPLE),
    current: EXAMPLE[0].name,
    star: {}, // Gruppenname -> Namen im Stern
    ampel: {}, // Gruppenname -> { Name: 'yellow' | 'orange' | 'red' } (fehlt = grün)
    rad: {}, // Gruppenname -> Namen, die beim Glücksrad schon gezogen wurden
    settings: defaultSettings(),
  };
}

/** Übernimmt einen (dekodierten) Stand in state. */
function applyState(s) {
  state.groups = normalizeGroups(s.groups || []);
  state.current = s.current ?? null;
  state.star = s.star && typeof s.star === 'object' ? s.star : {};
  state.ampel = s.ampel && typeof s.ampel === 'object' ? s.ampel : {};
  state.rad = s.rad && typeof s.rad === 'object' ? s.rad : {};
  state.settings = { ...defaultSettings(), ...(s.settings || {}) };
  if (!state.groups.some((g) => g.name === state.current)) state.current = state.groups[0]?.name ?? null;
}

/** Alte, auf dem Gerät gespeicherte Daten einmalig holen und vom Gerät löschen. */
function takeOldDeviceData() {
  try {
    const raw = localStorage.getItem(OLD_STORE_KEY);
    localStorage.removeItem(OLD_STORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Änderung merken = Adresse neu schreiben */
function saveState() {
  updateHash();
}

const state = defaultState();

// ---------- DOM ----------

const $ = (id) => document.getElementById(id);
const el = {
  shape: $('shape'),
  shapePath: $('shapePath'),
  shapeNames: $('shapeNames'),
  groupTabs: $('groupTabs'),
  kidList: $('kidList'),
  emptyHint: $('emptyHint'),
  groupTitle: $('groupTitle'),
  menu: $('menu'),
  menuBtn: $('menuBtn'),
  menuClose: $('menuClose'),
  menuBackdrop: $('menuBackdrop'),
  animToggle: $('animToggle'),
  editDialog: $('editDialog'),
  editGroupList: $('editGroupList'),
  editFields: $('editFields'),
  groupNameInput: $('groupNameInput'),
  kidsInput: $('kidsInput'),
  addGroupBtn: $('addGroupBtn'),
  deleteGroupBtn: $('deleteGroupBtn'),
  shareDialog: $('shareDialog'),
  qrBox: $('qrBox'),
  shareLink: $('shareLink'),
  copyLinkBtn: $('copyLinkBtn'),
  nativeShareBtn: $('nativeShareBtn'),
  shareWithText: $('shareWithText'),
  shareWithoutText: $('shareWithoutText'),
  clearBtn: $('clearBtn'),
  editBtn: $('editBtn'),
  toast: $('toast'),
  layout: document.querySelector('.layout'),
  sidebarToggle: $('sidebarToggle'),
  sidebarBody: $('sidebarBody'),
  ampel: $('ampel'),
  ampelTabs: $('ampelTabs'),
  ampelBoxes: $('ampelBoxes'),
  ampelResetBtn: $('ampelResetBtn'),
  menuClear: $('menuClear'),
  rad: $('rad'),
  radTabs: $('radTabs'),
  snow: $('snow'),
  wheelWrap: $('wheelWrap'),
  wheelRotor: $('wheelRotor'),
  wheelSvg: $('wheelSvg'),
  wheelFrame: $('wheelFrame'),
  radWinner: $('radWinner'),
  radDeer: $('radDeer'),
  radWinnerLabel: $('radWinnerLabel'),
  radWinnerName: $('radWinnerName'),
  spinBtn: $('spinBtn'),
  radCount: $('radCount'),
  radDrawn: $('radDrawn'),
  radDrawnHint: $('radDrawnHint'),
  radResetBtn: $('radResetBtn'),
};

// ---------- Hilfsfunktionen ----------

const currentGroup = () => state.groups.find((g) => g.name === state.current) || null;
const starNames = () => {
  const g = currentGroup();
  if (!g) return [];
  const list = state.star[g.name] || [];
  // Nur Namen, die es in der Gruppe noch gibt
  return list.filter((n) => g.kids.includes(n));
};
const animationsOn = () => state.settings.animations;
const isAmpel = () => state.settings.mode === 'ampel';
const isRad = () => state.settings.mode === 'rad';

let toastTimer;
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.toast.hidden = true), 2200);
}

const measureCtx = document.createElement('canvas').getContext('2d');
function measure(name) {
  measureCtx.font = `700 100px ${getComputedStyle(document.body).fontFamily}`;
  // Breite bei Schriftgröße 1 plus etwas Innenabstand
  return measureCtx.measureText(name).width / 100 + 0.24;
}

// ---------- URL (Hash) aktuell halten ----------

let hashWrite = Promise.resolve();
let lastCode = null; // zuletzt selbst geschriebener Code
function updateHash() {
  hashWrite = hashWrite
    .then(async () => {
      const code = await encodeState(state);
      if (code === lastCode && readCodeFromHash(location.hash) === code) return;
      lastCode = code;
      const url = new URL(location.href);
      url.hash = `${HASH_KEY}=${code}`;
      history.replaceState(null, '', url);
    })
    .catch(() => {});
  return hashWrite;
}

/** Link mit allen Daten bzw. ganz ohne Daten */
async function shareUrl(withData) {
  await updateHash();
  if (withData) return location.href;
  const url = new URL(location.href);
  url.hash = '';
  return url.href.replace(/#$/, '');
}

// ---------- Rendern ----------

function renderShape() {
  const shape = SHAPES[state.settings.shape] || SHAPES.star;
  el.shapePath.setAttribute('d', roundedPolygonPath(shape.polygon, 3.2));
}

function renderTabs() {
  const tabs = () =>
    state.groups.map((g) => {
      const b = document.createElement('button');
      b.className = 'group-tab';
      b.type = 'button';
      b.role = 'tab';
      b.textContent = g.name;
      b.setAttribute('aria-selected', String(g.name === state.current));
      b.addEventListener('click', () => selectGroup(g.name));
      return b;
    });
  // Die Gruppen-Knöpfe stehen je nach Ansicht rechts (Stern) oder oben (Ampel, Glücksrad)
  el.groupTabs.replaceChildren(...(isAmpel() || isRad() ? [] : tabs()));
  el.ampelTabs.replaceChildren(...(isAmpel() ? tabs() : []));
  el.radTabs.replaceChildren(...(isRad() ? tabs() : []));
  const g = currentGroup();
  el.groupTitle.textContent = g ? g.name : '';
}

function renderList() {
  const g = currentGroup();
  const inStar = new Set(starNames());
  el.kidList.replaceChildren(
    ...(g ? g.kids : []).map((name) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'kid-btn' + (inStar.has(name) ? ' in-star' : '');
      b.dataset.name = name;
      b.setAttribute('aria-pressed', String(inStar.has(name)));
      const label = document.createElement('span');
      label.textContent = name;
      const mark = document.createElement('span');
      mark.className = 'mark';
      mark.textContent = '★';
      mark.setAttribute('aria-hidden', 'true');
      b.append(label, mark);
      b.addEventListener('click', () => toggleKid(name, b));
      li.append(b);
      return li;
    }),
  );
  if (!state.groups.length) {
    el.emptyHint.hidden = false;
    el.emptyHint.textContent = 'Noch keine Gruppe angelegt. Tippe auf „Gruppen bearbeiten“.';
  } else if (g && !g.kids.length) {
    el.emptyHint.hidden = false;
    el.emptyHint.textContent = 'In dieser Gruppe sind noch keine Kinder. Tippe auf „Gruppen bearbeiten“.';
  } else {
    el.emptyHint.hidden = true;
  }
}

/** Ordnet die Namen im Stern an. Gibt die DOM-Elemente nach Namen zurück. */
function renderStar({ arriving } = {}) {
  const shape = SHAPES[state.settings.shape] || SHAPES.star;
  const names = starNames();
  const { fontSize, items } = layoutNames(shape, names, measure);
  const px = el.shape.clientWidth / 100;
  const existing = new Map(
    [...el.shapeNames.children].filter((c) => !c.classList.contains('leaving')).map((c) => [c.dataset.name, c]),
  );
  const result = new Map();
  for (const it of items) {
    let node = existing.get(it.name);
    if (!node) {
      node = document.createElement('button');
      node.type = 'button';
      node.className = 'star-name';
      node.dataset.name = it.name;
      node.textContent = it.name;
      node.title = `${it.name} aus dem Stern nehmen`;
      node.addEventListener('click', () => removeFromStar(it.name));
      // neue Namen ohne Übergang an ihren Platz setzen
      node.style.transition = 'none';
      el.shapeNames.append(node);
    }
    existing.delete(it.name);
    node.style.left = `${it.x}%`;
    node.style.top = `${it.y}%`;
    node.style.fontSize = `${fontSize * px}px`;
    node.classList.toggle('arrive', inFlight.has(it.name) || it.name === arriving);
    result.set(it.name, node);
  }
  for (const node of existing.values()) node.remove();
  // Übergänge nach dem ersten Platzieren wieder erlauben
  requestAnimationFrame(() => {
    for (const node of result.values()) node.style.transition = '';
  });
  return { nodes: result, fontPx: fontSize * px };
}

function renderMode() {
  const ampel = isAmpel();
  const rad = isRad();
  document.body.classList.toggle('mode-ampel', ampel);
  document.body.classList.toggle('mode-rad', rad);
  el.ampel.hidden = !ampel;
  el.rad.hidden = !rad;
  for (const b of el.menu.querySelectorAll('[data-mode]')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === state.settings.mode));
  }
  el.menuClear.textContent = ampel ? 'Alle auf Grün' : rad ? 'Alle wieder aufs Rad' : 'Stern leeren';
}

function renderAll() {
  renderMode();
  renderShape();
  renderTabs();
  renderList();
  renderStar();
  renderAmpel();
  renderRad();
  el.animToggle.checked = animationsOn();
  document.documentElement.classList.toggle('no-anim', !animationsOn());
  applySidebar();
}

// ---------- Aktionen ----------

function selectGroup(name) {
  state.current = name;
  ampelSelected = null;
  radWinner = null;
  saveState();
  renderTabs();
  renderList();
  renderStar();
  renderAmpel();
  renderRad();
}

function setMode(mode) {
  state.settings.mode = ['ampel', 'rad'].includes(mode) ? mode : 'star';
  ampelSelected = null;
  saveState();
  renderMode();
  renderTabs();
  renderAmpel();
  renderRad();
  renderStar();
}

function toggleKid(name, sourceBtn) {
  if (starNames().includes(name)) removeFromStar(name);
  else addToStar(name, sourceBtn);
}

function addToStar(name, sourceBtn) {
  const g = currentGroup();
  if (!g) return;
  // Startpunkt merken, bevor die Liste neu gezeichnet wird
  const label = sourceBtn?.querySelector('span') || sourceBtn;
  const source = label && {
    rect: label.getBoundingClientRect(),
    font: parseFloat(getComputedStyle(label).fontSize) || 24,
  };
  state.star[g.name] = [...starNames(), name];
  saveState();
  renderList();
  const fly = animationsOn() && source && source.rect.width > 0;
  const { nodes, fontPx } = renderStar({ arriving: fly ? name : null });
  const target = nodes.get(name);
  if (fly && target) flyIn(name, source, target, fontPx);
  else bumpStar();
}

function removeFromStar(name) {
  const g = currentGroup();
  if (!g) return;
  const node = el.shapeNames.querySelector(`[data-name="${CSS.escape(name)}"]`);
  state.star[g.name] = starNames().filter((n) => n !== name);
  saveState();
  renderList();
  if (node && animationsOn()) {
    // kurz ausblenden, dann neu anordnen
    node.classList.add('leaving');
    node.animate(
      [
        { opacity: 1, transform: 'translate(-50%, -50%) scale(1)' },
        { opacity: 0, transform: 'translate(-50%, -50%) scale(0.4)' },
      ],
      { duration: 220, easing: 'ease-in' },
    ).onfinish = () => node.remove();
  }
  renderStar();
}

function clearStar() {
  const g = currentGroup();
  if (!g) return;
  state.star[g.name] = [];
  saveState();
  renderList();
  renderStar();
}

// ---------- Ampel ----------

const AMPEL = [
  { color: 'green', label: 'Grün' },
  { color: 'yellow', label: 'Gelb' },
  { color: 'orange', label: 'Orange' },
  { color: 'red', label: 'Rot' },
];
let ampelSelected = null; // angetippter Name, der gleich verschoben wird

function ampelMap() {
  const g = currentGroup();
  if (!g) return {};
  const map = state.ampel[g.name] || {};
  // nur Namen, die es noch gibt, und nur gültige Farben
  const clean = {};
  for (const [name, color] of Object.entries(map)) {
    if (g.kids.includes(name) && AMPEL.some((a) => a.color === color && color !== 'green')) clean[name] = color;
  }
  return clean;
}

/** Namen je Farbe. Grün behält die Reihenfolge der Gruppe, die anderen die Reihenfolge des Hineinlegens. */
function ampelColumns() {
  const g = currentGroup();
  const map = ampelMap();
  const cols = { green: [], yellow: [], orange: [], red: [] };
  for (const name of g ? g.kids : []) if (!map[name]) cols.green.push(name);
  for (const [name, color] of Object.entries(map)) cols[color].push(name);
  return cols;
}

function renderAmpel() {
  if (!isAmpel()) {
    el.ampelBoxes.replaceChildren();
    return new Map();
  }
  const cols = ampelColumns();
  const nodes = new Map();
  el.ampelBoxes.classList.toggle('choosing', !!ampelSelected);
  el.ampelBoxes.replaceChildren(
    ...AMPEL.map(({ color, label }) => {
      const box = document.createElement('div');
      box.className = `ampel-box ampel-${color}`;
      box.dataset.color = color;
      box.setAttribute('role', 'button');
      box.setAttribute('aria-label', `${label}: hierher verschieben`);
      box.addEventListener('click', () => moveSelectedTo(color));
      const list = document.createElement('div');
      list.className = 'ampel-names';
      for (const name of cols[color]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ampel-name' + (name === ampelSelected ? ' selected' : '');
        b.dataset.name = name;
        b.textContent = name;
        b.setAttribute('aria-pressed', String(name === ampelSelected));
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          tapAmpelName(name, color);
        });
        list.append(b);
        nodes.set(name, b);
      }
      box.append(list);
      return box;
    }),
  );
  if (!state.groups.length || !currentGroup()?.kids.length) {
    const hint = document.createElement('p');
    hint.className = 'empty-hint';
    hint.textContent = 'Noch keine Kinder da. Im Menü auf „Gruppen bearbeiten“ tippen.';
    el.ampelBoxes.firstChild.firstChild.append(hint);
  }
  fitAmpel();
  return nodes;
}

/**
 * Schrift in der Ampel so groß wie möglich, aber so klein wie nötig:
 * Alle Namen sollen ohne Scrollen in ihre Kästen passen.
 */
function fitAmpel() {
  if (!isAmpel()) return;
  const boxes = [...el.ampelBoxes.children];
  const setSize = (px) => el.ampelBoxes.style.setProperty('--ampel-font', `${px}px`);
  let size = 27;
  setSize(size);
  const tooFull = () =>
    boxes.some((box) => {
      const last = box.querySelector('.ampel-names')?.lastElementChild;
      if (!last) return false;
      const pad = parseFloat(getComputedStyle(box).paddingBottom) || 0;
      return last.offsetTop + last.offsetHeight + pad > box.clientHeight + 1;
    });
  while (size > 10 && tooFull()) setSize(--size);
}

function tapAmpelName(name, color) {
  if (ampelSelected === name) {
    ampelSelected = null; // nochmal antippen: abwählen
  } else if (ampelSelected && ampelColor(ampelSelected) !== color) {
    moveSelectedTo(color); // Name in einem anderen Kasten angetippt: dorthin verschieben
    return;
  } else {
    ampelSelected = name;
  }
  renderAmpel();
}

const ampelColor = (name) => ampelMap()[name] || 'green';

function moveSelectedTo(color) {
  const g = currentGroup();
  const name = ampelSelected;
  if (!g || !name) return;
  ampelSelected = null;
  if (ampelColor(name) === color) {
    renderAmpel();
    return;
  }
  const oldNode = el.ampelBoxes.querySelector(`.ampel-name[data-name="${CSS.escape(name)}"]`);
  const from = oldNode?.getBoundingClientRect();
  const map = ampelMap();
  delete map[name]; // neu einfügen, damit der Name hinten ankommt
  if (color !== 'green') map[name] = color;
  state.ampel[g.name] = map;
  saveState();
  const nodes = renderAmpel();
  const node = nodes.get(name);
  if (node && from && animationsOn()) {
    const to = node.getBoundingClientRect();
    node.animate(
      [
        { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(1.15)` },
        { transform: 'translate(0, 0) scale(1)' },
      ],
      { duration: 450, easing: 'cubic-bezier(.3,.7,.3,1)' },
    );
  }
}

function resetAmpel() {
  const g = currentGroup();
  if (!g) return;
  state.ampel[g.name] = {};
  ampelSelected = null;
  saveState();
  renderAmpel();
}

// ---------- Glücksrad ----------
//
// Alle Kinder der Gruppe stehen auf dem Rad. Nach dem Drehen wird ein Kind
// gezogen und verschwindet vom Rad, bis alle einmal dran waren.

const WHEEL_COLORS = [
  { fill: '#c62828', ink: '#ffffff' }, // Rot
  { fill: '#2e7d32', ink: '#ffffff' }, // Tannengrün
  { fill: '#f6c343', ink: '#5a3b00' }, // Gold
];
const WHEEL_EXTRA = { fill: '#fdf3dc', ink: '#5a3b00' }; // falls sonst zwei gleiche Farben nebeneinander lägen
const WHEEL_R = 91;
const SVG_NS = 'http://www.w3.org/2000/svg';
let radRotation = 0; // aktuelle Drehung des Rads in Grad
let radSpinning = false;
let radWinner = null; // zuletzt gezogenes Kind (nur Anzeige)
let radTimer = null;

function radDrawn() {
  const g = currentGroup();
  if (!g) return [];
  const list = state.rad[g.name] || [];
  return list.filter((n, i) => g.kids.includes(n) && list.indexOf(n) === i);
}

function radLeft() {
  const g = currentGroup();
  const drawn = new Set(radDrawn());
  return (g ? g.kids : []).filter((n) => !drawn.has(n));
}

function randomBelow(n) {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** Punkt auf dem Kreis; 0 Grad = oben, im Uhrzeigersinn */
const onCircle = (deg, r) => {
  const a = (deg * Math.PI) / 180;
  return [r * Math.sin(a), -r * Math.cos(a)];
};

const fmt = (n) => n.toFixed(2);

/** Rahmen, Lichterkette, Zeiger und Stern in der Mitte (drehen sich nicht mit) */
function drawWheelFrame() {
  const f = el.wheelFrame;
  f.replaceChildren(svg('circle', { r: WHEEL_R + 3, fill: 'none', stroke: '#b8860b', 'stroke-width': 6 }));
  const bulbs = svg('g', { class: 'bulbs' });
  const colors = ['#ffd54f', '#ef5350', '#66bb6a', '#4fc3f7'];
  for (let i = 0; i < 24; i++) {
    const [x, y] = onCircle(i * 15 + 7.5, WHEEL_R + 3);
    bulbs.append(svg('circle', { cx: fmt(x), cy: fmt(y), r: 2.6, fill: colors[i % 4], class: `bulb b${i % 2}` }));
  }
  f.append(bulbs);
  // Zeiger oben
  f.append(
    svg('path', {
      d: `M-11 ${-WHEEL_R - 14} L11 ${-WHEEL_R - 14} L0 ${-WHEEL_R + 12} Z`,
      fill: '#c62828',
      stroke: '#ffffff',
      'stroke-width': 2.5,
      'stroke-linejoin': 'round',
      class: 'pointer',
    }),
  );
  // Mitte mit Rentierkopf
  f.append(svg('circle', { r: 18, fill: '#ffffff', stroke: '#b8860b', 'stroke-width': 3 }));
  const deer = svg('g', { transform: 'translate(0 3) scale(0.78)' });
  deer.innerHTML = REINDEER_SVG;
  f.append(deer);
}

/** Eigener, freundlicher Rentierkopf (Mittelpunkt etwa bei 0 0) */
const REINDEER_SVG = `
  <g fill="none" stroke="#6d4c41" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
    <path d="M-6 -9 C-9 -16 -13 -20 -15 -28" /><path d="M-11 -18 L-19 -20" /><path d="M-13.5 -23 L-10 -30" />
    <path d="M6 -9 C9 -16 13 -20 15 -28" /><path d="M11 -18 L19 -20" /><path d="M13.5 -23 L10 -30" />
  </g>
  <g fill="#2e7d32"><path d="M15 -26 q5 -1 7 3 q-4 1 -7 -3z" /><path d="M15 -26 q2 -5 7 -5 q-1 4 -7 5z" /></g>
  <circle cx="13.5" cy="-25" r="1.8" fill="#c62828" /><circle cx="16.5" cy="-23.5" r="1.6" fill="#c62828" />
  <ellipse cx="-14" cy="-4" rx="7" ry="3.4" transform="rotate(-25 -14 -4)" fill="#a1887f" stroke="#6d4c41" stroke-width="1.3" />
  <ellipse cx="-14" cy="-4" rx="4" ry="1.5" transform="rotate(-25 -14 -4)" fill="#e8c9b9" />
  <ellipse cx="14" cy="-4" rx="7" ry="3.4" transform="rotate(25 14 -4)" fill="#a1887f" stroke="#6d4c41" stroke-width="1.3" />
  <ellipse cx="14" cy="-4" rx="4" ry="1.5" transform="rotate(25 14 -4)" fill="#e8c9b9" />
  <path d="M0 -12 C9 -12 12 -4 11.5 4 C11 13 6 19 0 19 C-6 19 -11 13 -11.5 4 C-12 -4 -9 -12 0 -12Z" fill="#a1887f" stroke="#6d4c41" stroke-width="1.5" />
  <ellipse cx="0" cy="11" rx="8" ry="6.5" fill="#efdccf" />
  <circle cx="-4.8" cy="-1.5" r="2.5" fill="#3e2723" /><circle cx="4.8" cy="-1.5" r="2.5" fill="#3e2723" />
  <circle cx="-4" cy="-2.3" r="0.9" fill="#fff" /><circle cx="5.6" cy="-2.3" r="0.9" fill="#fff" />
  <circle cx="-8" cy="5" r="2" fill="#f48fb1" opacity="0.6" /><circle cx="8" cy="5" r="2" fill="#f48fb1" opacity="0.6" />
  <ellipse cx="0" cy="7.5" rx="3.6" ry="2.7" fill="#4e342e" /><ellipse cx="-1" cy="6.6" rx="1.1" ry="0.7" fill="#fff" opacity="0.7" />
  <path d="M-3 12.5 Q0 15 3 12.5" fill="none" stroke="#6d4c41" stroke-width="1.2" stroke-linecap="round" />`;
el.radDeer.innerHTML = REINDEER_SVG;

function wheelColor(i, n) {
  if (n > 1 && i === n - 1 && i % 3 === 0) return WHEEL_EXTRA;
  return WHEEL_COLORS[i % 3];
}

/** Zeichnet die Felder des Rads mit den Namen */
function drawWheel(names) {
  const n = names.length;
  const root = svg('g');
  if (!n) {
    radRotation = 0;
    setRotation(0, false);
    root.append(svg('circle', { r: WHEEL_R, fill: '#fdf3dc' }));
    const t = svg('text', { class: 'wheel-empty', x: 0, y: -40, 'text-anchor': 'middle' });
    t.textContent = 'Alle waren dran!';
    root.append(t);
    el.wheelSvg.replaceChildren(root);
    return;
  }
  const seg = 360 / n;
  // Eine Schriftgröße für alle Namen: der längste muss passen
  const inner = 22;
  const outer = WHEEL_R - 8;
  const longest = Math.max(...names.map((x) => measure(x)));
  const chord = n >= 3 ? 2 * 52 * Math.sin(Math.PI / n) * 0.85 : 30;
  const font = Math.max(3, Math.min(16, (outer - inner) / longest, chord));
  names.forEach((name, i) => {
    const c = wheelColor(i, n);
    const a0 = i * seg;
    const a1 = (i + 1) * seg;
    const part = svg('g', { class: 'wheel-seg', 'data-name': name });
    if (n === 1) {
      part.append(svg('circle', { r: WHEEL_R, fill: c.fill }));
    } else {
      const [x0, y0] = onCircle(a0, WHEEL_R);
      const [x1, y1] = onCircle(a1, WHEEL_R);
      part.append(
        svg('path', {
          d: `M0 0L${fmt(x0)} ${fmt(y0)}A${WHEEL_R} ${WHEEL_R} 0 ${seg > 180 ? 1 : 0} 1 ${fmt(x1)} ${fmt(y1)}Z`,
          fill: c.fill,
          stroke: '#ffffff',
          'stroke-width': 0.8,
        }),
      );
    }
    const mid = n === 1 ? 0 : a0 + seg / 2;
    // Namen auf der linken Hälfte drehen, damit sie nicht auf dem Kopf stehen
    const left = mid > 180;
    const t = svg('text', {
      x: left ? -outer : outer,
      y: 0,
      transform: `rotate(${fmt(left ? mid + 90 : mid - 90)})`,
      'text-anchor': left ? 'start' : 'end',
      'dominant-baseline': 'central',
      fill: c.ink,
      'font-size': fmt(font),
      class: 'wheel-name',
    });
    t.textContent = name;
    part.append(t);
    root.append(part);
  });
  el.wheelSvg.replaceChildren(root);
}

function setRotation(deg, animate) {
  el.wheelRotor.style.transition = animate ? '' : 'none';
  el.wheelRotor.style.transform = `rotate(${fmt(deg)}deg)`;
}

function renderRadPanel() {
  const g = currentGroup();
  const left = radLeft();
  const drawn = radDrawn();
  el.spinBtn.disabled = radSpinning || !left.length;
  el.spinBtn.textContent = radSpinning ? 'Das Rad dreht sich …' : 'Drehen';
  el.wheelWrap.classList.toggle('spinning', radSpinning);
  el.wheelWrap.classList.toggle('can-spin', !radSpinning && left.length > 0);

  if (radWinner) {
    el.radWinnerLabel.textContent = 'Heute öffnet das Türchen:';
    el.radWinnerName.textContent = radWinner;
    el.radWinnerName.hidden = false;
  } else {
    el.radWinnerLabel.textContent = !g?.kids.length
      ? 'Noch keine Kinder da. Im Menü auf „Gruppen bearbeiten“ tippen.'
      : left.length
        ? 'Wer öffnet heute das Türchen?'
        : 'Alle Kinder waren schon dran!';
    el.radWinnerName.textContent = '';
    el.radWinnerName.hidden = true;
  }
  el.radWinner.classList.toggle('has-winner', !!radWinner);

  el.radCount.textContent = !g?.kids.length
    ? ''
    : !left.length
      ? 'Alle Kinder waren dran!'
      : left.length === 1
        ? 'Noch 1 Kind auf dem Rad'
        : `Noch ${left.length} Kinder auf dem Rad`;

  el.radDrawn.replaceChildren(
    ...drawn.map((name, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rad-chip';
      b.dataset.name = name;
      b.title = `${name} zurück aufs Rad legen`;
      b.innerHTML = '<span class="rad-chip-nr"></span><span class="rad-chip-name"></span>';
      b.firstChild.textContent = `${i + 1}.`;
      b.lastChild.textContent = name;
      b.disabled = radSpinning;
      b.addEventListener('click', () => putBackOnWheel(name));
      return b;
    }),
  );
  el.radDrawnHint.hidden = !drawn.length;
  el.radResetBtn.disabled = radSpinning || !drawn.length;
}

function renderRad() {
  if (!isRad()) {
    el.wheelSvg.replaceChildren();
    return;
  }
  if (!el.wheelFrame.firstChild) drawWheelFrame();
  if (!el.snow.firstChild) makeSnow();
  if (!radSpinning) {
    clearTimeout(radTimer);
    radRotation %= 360;
    setRotation(radRotation, false);
    drawWheel(radLeft());
  }
  renderRadPanel();
}

function spinWheel() {
  if (radSpinning || !isRad()) return;
  const g = currentGroup();
  const names = radLeft();
  if (!g || !names.length) return;
  clearTimeout(radTimer);
  // Das Rad zeigt evtl. noch das zuletzt gezogene Kind: erst neu zeichnen
  drawWheel(names);
  const n = names.length;
  const idx = randomBelow(n);
  const seg = 360 / n;
  // Stelle im Feld des Kindes, die am Ende unter dem Zeiger stehen soll (nicht genau am Rand)
  const target = idx * seg + seg * (0.15 + (randomBelow(1000) / 1000) * 0.7);
  const anim = animationsOn();
  const base = radRotation + (anim ? 360 * 6 : 0);
  const end = base + ((((-target - base) % 360) + 360) % 360);
  radWinner = null;
  radSpinning = true;
  renderRadPanel();
  radRotation = end;
  const winner = names[idx];
  if (anim) {
    // erst ohne Übergang auf die alte Stellung, dann losdrehen
    void el.wheelRotor.offsetWidth;
    setRotation(end, true);
    radTimer = setTimeout(() => finishSpin(g.name, winner), 5700);
  } else {
    setRotation(end, false);
    finishSpin(g.name, winner);
  }
}

function finishSpin(groupName, name) {
  radSpinning = false;
  const g = currentGroup();
  if (!g || g.name !== groupName) {
    renderRad();
    return;
  }
  state.rad[g.name] = [...radDrawn(), name];
  radWinner = name;
  saveState();
  renderRadPanel();
  const anim = animationsOn();
  if (anim) {
    // Gewinnerfeld hervorheben, kurz feiern, dann verschwindet es vom Rad
    for (const part of el.wheelSvg.querySelectorAll('.wheel-seg')) {
      part.classList.toggle(part.dataset.name === name ? 'win' : 'lose', true);
    }
    const r = el.wheelWrap.getBoundingClientRect();
    sparkle(r.left + r.width / 2, r.top + r.height * 0.12);
    const w = el.radWinnerName.getBoundingClientRect();
    if (w.width) sparkle(w.left + w.width / 2, w.top + w.height / 2);
    el.radWinner.classList.remove('pop');
    void el.radWinner.offsetWidth;
    el.radWinner.classList.add('pop');
    radTimer = setTimeout(() => {
      if (isRad() && !radSpinning) drawWheel(radLeft());
    }, 2500);
  } else {
    drawWheel(radLeft());
  }
}

function putBackOnWheel(name) {
  const g = currentGroup();
  if (!g || radSpinning) return;
  state.rad[g.name] = radDrawn().filter((n) => n !== name);
  if (radWinner === name) radWinner = null;
  saveState();
  renderRad();
  toast(`${name} ist wieder auf dem Rad`);
}

function resetRad() {
  const g = currentGroup();
  if (!g || radSpinning || !radDrawn().length) return;
  if (!confirm('Alle Kinder wieder aufs Rad legen? Die Liste „Schon dran gewesen“ wird dann geleert.')) return;
  state.rad[g.name] = [];
  radWinner = null;
  saveState();
  renderRad();
}

function makeSnow() {
  const flakes = [];
  for (let i = 0; i < 18; i++) {
    const s = document.createElement('span');
    s.textContent = i % 3 ? '❄' : '✻';
    s.style.left = `${(i * 37) % 100}%`;
    s.style.fontSize = `${14 + ((i * 7) % 16)}px`;
    s.style.animationDuration = `${9 + ((i * 5) % 8)}s`;
    s.style.animationDelay = `${-((i * 3.7) % 14)}s`;
    flakes.push(s);
  }
  el.snow.replaceChildren(...flakes);
}

el.spinBtn.addEventListener('click', spinWheel);
el.wheelWrap.addEventListener('click', spinWheel);
el.radResetBtn.addEventListener('click', resetRad);

// ---------- Animationen ----------

const inFlight = new Set();

function flyIn(name, source, target, targetFontPx) {
  const from = source.rect;
  const srcFont = source.font;

  const flyer = document.createElement('div');
  flyer.className = 'flyer';
  flyer.textContent = name;
  flyer.style.fontSize = `${srcFont}px`;
  document.body.append(flyer);
  const fr = flyer.getBoundingClientRect();
  const to = target.getBoundingClientRect();

  const x0 = from.left + from.width / 2 - fr.width / 2;
  const y0 = from.top + from.height / 2 - fr.height / 2;
  const x1 = to.left + to.width / 2 - fr.width / 2;
  const y1 = to.top + to.height / 2 - fr.height / 2;
  const s1 = targetFontPx / srcFont;
  // Bogen nach oben
  const lift = Math.min(220, Math.abs(x1 - x0) * 0.35 + 80);
  const pt = (t) => {
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t - Math.sin(Math.PI * t) * lift;
    const s = 1 + (Math.max(s1, 1.4) - 1) * Math.sin(Math.PI * t) * 0.9 + (s1 - 1) * t * t;
    const r = -12 * Math.sin(Math.PI * t * 2) + 360 * t * t;
    const f = (n) => n.toFixed(3);
    return `translate(${f(x)}px, ${f(y)}px) scale(${f(s)}) rotate(${f(r)}deg)`;
  };
  const frames = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) frames.push({ transform: pt(i / steps), offset: i / steps });
  frames[steps].transform = `translate(${x1}px, ${y1}px) scale(${s1}) rotate(360deg)`;

  inFlight.add(name);
  const anim = flyer.animate(frames, { duration: 900, easing: 'cubic-bezier(.45,.05,.35,1)' });
  const done = () => {
    flyer.remove();
    inFlight.delete(name);
    if (target.isConnected) {
      target.classList.remove('arrive');
      target.classList.remove('pop');
      void target.offsetWidth;
      target.classList.add('pop');
      const r = target.getBoundingClientRect();
      sparkle(r.left + r.width / 2, r.top + r.height / 2);
    }
    bumpStar();
  };
  anim.onfinish = done;
  anim.oncancel = done;
}

function sparkle(cx, cy) {
  const chars = ['★', '✦', '✧', '★', '✦', '★', '✧', '✦'];
  chars.forEach((ch, i) => {
    const s = document.createElement('span');
    s.className = 'sparkle';
    s.textContent = ch;
    document.body.append(s);
    const a = (i / chars.length) * Math.PI * 2 + Math.random() * 0.5;
    const d = 50 + Math.random() * 40;
    s.animate(
      [
        { transform: `translate(${cx - 10}px, ${cy - 10}px) scale(0.4)`, opacity: 1 },
        {
          transform: `translate(${(cx - 10 + Math.cos(a) * d).toFixed(2)}px, ${(cy - 10 + Math.sin(a) * d).toFixed(2)}px) scale(1) rotate(90deg)`,
          opacity: 0,
        },
      ],
      { duration: 650 + Math.random() * 200, easing: 'cubic-bezier(.2,.8,.3,1)' },
    ).onfinish = () => s.remove();
  });
}

function bumpStar() {
  if (!animationsOn()) return;
  el.shape.classList.remove('bump');
  void el.shape.offsetWidth;
  el.shape.classList.add('bump');
}

// ---------- Menü ----------

function openMenu() {
  el.menu.hidden = false;
  el.menuBackdrop.hidden = false;
  el.menuBtn.setAttribute('aria-expanded', 'true');
  el.menuClose.focus();
}
function closeMenu() {
  el.menu.hidden = true;
  el.menuBackdrop.hidden = true;
  el.menuBtn.setAttribute('aria-expanded', 'false');
}

el.menuBtn.addEventListener('click', openMenu);
el.menuClose.addEventListener('click', closeMenu);
el.menuBackdrop.addEventListener('click', closeMenu);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !el.menu.hidden) closeMenu();
  else if (e.key === 'Escape' && ampelSelected) {
    ampelSelected = null;
    renderAmpel();
  }
});
el.menu.addEventListener('click', (e) => {
  const mode = e.target.closest('[data-mode]')?.dataset.mode;
  if (mode) {
    setMode(mode);
    closeMenu();
    return;
  }
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  closeMenu();
  if (action === 'edit') openEditor();
  if (action === 'share') openShare();
  if (action === 'clear') (isAmpel() ? resetAmpel : isRad() ? resetRad : clearStar)();
});
el.animToggle.addEventListener('change', () => {
  state.settings.animations = el.animToggle.checked;
  saveState();
  document.documentElement.classList.toggle('no-anim', !animationsOn());
});
el.clearBtn.addEventListener('click', clearStar);

// ---------- Namensleiste ein- und ausklappen ----------

function applySidebar() {
  const open = state.settings.sidebarOpen !== false;
  el.layout.classList.toggle('sidebar-closed', !open);
  el.sidebarBody.hidden = !open;
  el.sidebarToggle.setAttribute('aria-expanded', String(open));
  const label = open ? 'Namen einklappen' : 'Namen aufklappen';
  el.sidebarToggle.setAttribute('aria-label', label);
  el.sidebarToggle.title = label;
}
el.sidebarToggle.addEventListener('click', () => {
  state.settings.sidebarOpen = state.settings.sidebarOpen === false;
  applySidebar();
  saveState();
});
applySidebar();
el.ampelResetBtn.addEventListener('click', resetAmpel);
el.editBtn.addEventListener('click', openEditor);

// ---------- Gruppen bearbeiten ----------

// Im Editor arbeiten wir mit eigenen Objekten, damit Umbenennen sauber klappt.
let draft = [];
let draftIndex = 0;

function openEditor() {
  draft = state.groups.map((g) => ({ name: g.name, kids: g.kids.join('\n'), orig: g.name }));
  draftIndex = Math.max(0, draft.findIndex((g) => g.orig === state.current));
  if (!draft.length) addDraftGroup();
  renderEditor();
  el.editDialog.showModal();
}

function addDraftGroup() {
  let n = draft.length + 1;
  while (draft.some((g) => g.name === `Gruppe ${n}`)) n++;
  draft.push({ name: `Gruppe ${n}`, kids: '', orig: null });
  draftIndex = draft.length - 1;
}

function renderEditor() {
  el.editGroupList.replaceChildren(
    ...draft.map((g, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'group-tab';
      b.role = 'option';
      b.textContent = g.name.trim() || 'Ohne Namen';
      b.setAttribute('aria-selected', String(i === draftIndex));
      b.addEventListener('click', () => {
        draftIndex = i;
        renderEditor();
      });
      return b;
    }),
  );
  const g = draft[draftIndex];
  el.editFields.hidden = !g;
  if (g) {
    el.groupNameInput.value = g.name;
    el.kidsInput.value = g.kids;
  }
}

el.groupNameInput.addEventListener('input', () => {
  const g = draft[draftIndex];
  if (!g) return;
  g.name = el.groupNameInput.value;
  el.editGroupList.children[draftIndex].textContent = g.name.trim() || 'Ohne Namen';
  commitDraft();
});
el.kidsInput.addEventListener('input', () => {
  const g = draft[draftIndex];
  if (!g) return;
  g.kids = el.kidsInput.value;
  commitDraft();
});
el.addGroupBtn.addEventListener('click', () => {
  addDraftGroup();
  renderEditor();
  commitDraft();
  el.groupNameInput.focus();
  el.groupNameInput.select();
});
el.deleteGroupBtn.addEventListener('click', () => {
  const g = draft[draftIndex];
  if (!g) return;
  if (!confirm(`Gruppe „${g.name}“ wirklich löschen?`)) return;
  draft.splice(draftIndex, 1);
  draftIndex = Math.max(0, draftIndex - 1);
  renderEditor();
  commitDraft();
});
el.editDialog.addEventListener('close', () => {
  commitDraft();
});

/** Übernimmt den Entwurf sofort in den Zustand (live speichern). */
function commitDraft() {
  const groups = normalizeGroups(draft.map((g) => ({ name: g.name, kids: g.kids.split('\n') })));
  // Sternzustand bei Umbenennung mitnehmen
  const star = {};
  const ampel = {};
  const rad = {};
  draft.forEach((g, i) => {
    const newName = groups[i].name;
    if (g.orig && state.star[g.orig]) star[newName] = state.star[g.orig];
    if (g.orig && state.ampel[g.orig]) ampel[newName] = state.ampel[g.orig];
    if (g.orig && state.rad[g.orig]) rad[newName] = state.rad[g.orig];
    g.orig = newName;
  });
  const currentIdx = draftIndex;
  state.groups = groups;
  state.star = star;
  state.ampel = ampel;
  state.rad = rad;
  state.current = groups[currentIdx]?.name ?? groups[0]?.name ?? null;
  saveState();
  renderTabs();
  renderList();
  renderStar();
  renderAmpel();
  renderRad();
}

// ---------- Teilen ----------

let shareWithData = true;

async function openShare() {
  await showShareLink();
  el.nativeShareBtn.hidden = !navigator.share;
  el.shareDialog.showModal();
}

async function showShareLink() {
  for (const b of el.shareDialog.querySelectorAll('[data-share]')) {
    b.setAttribute('aria-pressed', String((b.dataset.share === 'with') === shareWithData));
  }
  el.shareWithText.hidden = !shareWithData;
  el.shareWithoutText.hidden = shareWithData;
  const url = await shareUrl(shareWithData);
  el.shareLink.value = url;
  el.qrBox.replaceChildren();
  try {
    const qr = qrcode(0, 'L');
    qr.addData(url, 'Byte');
    qr.make();
    el.qrBox.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
    el.qrBox.querySelector('svg')?.setAttribute('role', 'img');
    el.qrBox.querySelector('svg')?.setAttribute('aria-label', 'QR-Code mit dem Link');
  } catch {
    const p = document.createElement('p');
    p.textContent = 'Zu viele Namen für einen QR-Code. Bitte den Link kopieren.';
    el.qrBox.append(p);
  }
}

el.shareDialog.addEventListener('click', (e) => {
  const choice = e.target.closest('[data-share]')?.dataset.share;
  if (!choice) return;
  shareWithData = choice === 'with';
  showShareLink();
});

el.copyLinkBtn.addEventListener('click', async () => {
  const url = el.shareLink.value;
  try {
    await navigator.clipboard.writeText(url);
    toast('Link kopiert');
  } catch {
    el.shareLink.select();
    document.execCommand?.('copy');
    toast('Link markiert. Jetzt kopieren.');
  }
});
el.nativeShareBtn.addEventListener('click', () => {
  navigator.share({ title: 'Gute-Nudel-Board', url: el.shareLink.value }).catch(() => {});
});

// ---------- Stand aus der Adresse lesen ----------

/** Liest den Stand aus der Adresse. Gibt false zurück, wenn dort keiner steht. */
async function loadFromHash() {
  const code = readCodeFromHash(location.hash);
  if (!code) return false;
  try {
    applyState(await decodeState(code));
    lastCode = code;
  } catch (err) {
    toast(err.message || 'Der Link konnte nicht gelesen werden.');
    return false;
  }
  return true;
}

// ---------- Start ----------

async function start() {
  const old = takeOldDeviceData();
  if (!(await loadFromHash())) {
    // Keine Daten in der Adresse: alte Gerätedaten (falls vorhanden) übernehmen, sonst Beispiel
    if (old?.groups?.length) applyState(old);
    else applyState(defaultState());
  }
  renderAll();
  updateHash();
  // Nach dem Laden der Schrift neu messen
  document.fonts?.ready.then(() => renderStar());
  let rt;
  new ResizeObserver(() => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (!isAmpel() && !isRad()) renderStar();
    }, 60);
  }).observe(el.shape);
  let at;
  new ResizeObserver(() => {
    clearTimeout(at);
    at = setTimeout(fitAmpel, 60);
  }).observe(el.ampelBoxes);
  document.fonts?.ready.then(fitAmpel);
  document.fonts?.ready.then(() => {
    if (isRad() && !radSpinning) drawWheel(radLeft());
  });
}

// Adresse von Hand geändert oder neuen Link eingefügt
window.addEventListener('hashchange', async () => {
  if (readCodeFromHash(location.hash) === lastCode) return;
  if (!(await loadFromHash())) applyState(defaultState());
  renderAll();
  updateHash();
});

start();

// ---------- Offline (Service Worker) ----------

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
