// Fair Draw: app logic.
// The block between the DRAW CORE markers holds pure functions (no DOM); test.js loads it in Node.

// ===== DRAW CORE START =====

/** Uniform random integer in [0, n) from crypto.getRandomValues, without modulo bias. */
function randomInt(n) {
  if (!Number.isInteger(n) || n <= 0 || n > 0x100000000) throw new RangeError('randomInt: n must be an integer in 1..2^32');
  const range = 0x100000000;
  const limit = range - (range % n); // values >= limit would bias the result, so they are re-drawn
  const buf = new Uint32Array(1);
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return x % n;
}

/** Fisher–Yates shuffle. Returns a new array; the input is not changed. */
function shuffle(list) {
  const a = Array.from(list);
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

/**
 * Type 1: shuffle everyone into one circle; each person is matched with the next one round.
 * Nobody gets themselves, everyone is a person once and a match once, and with 3+ people
 * there are no two-way swaps. Results come back in the order the names were given.
 */
function drawPeopleMatches(names) {
  if (!Array.isArray(names) || names.length < 3) throw new Error('drawPeopleMatches needs at least 3 people');
  const circle = shuffle(names);
  const next = new Map();
  circle.forEach((person, i) => next.set(person, circle[(i + 1) % circle.length]));
  return names.map(person => ({ person, match: next.get(person) }));
}

/**
 * Type 2: shuffle both lists, then deal items round-robin.
 *  - items >= people: items are dealt one at a time around the people (counts differ by at most 1)
 *  - people > items: each person gets one item, items cycle so each goes to a similar number of people
 *  - options.onePerPerson: pair one-to-one and report the extras as unassigned
 * Returns { assignments: [{person, items: [...]}] (in input order), unassignedItems, unassignedPeople }.
 */
function drawItemMatches(people, items, options) {
  const onePerPerson = !!(options && options.onePerPerson);
  if (!Array.isArray(people) || !people.length) throw new Error('drawItemMatches needs at least 1 person');
  if (!Array.isArray(items) || !items.length) throw new Error('drawItemMatches needs at least 1 item');
  const p = shuffle(people);
  const it = shuffle(items);
  const given = new Map(people.map(person => [person, []]));
  const leftItems = new Set();
  const leftPeople = new Set();

  if (onePerPerson) {
    const n = Math.min(p.length, it.length);
    for (let i = 0; i < n; i++) given.get(p[i]).push(it[i]);
    it.slice(n).forEach(x => leftItems.add(x));
    p.slice(n).forEach(x => leftPeople.add(x));
  } else if (it.length >= p.length) {
    it.forEach((item, i) => given.get(p[i % p.length]).push(item));
  } else {
    p.forEach((person, i) => given.get(person).push(it[i % it.length]));
  }

  return {
    assignments: people.map(person => ({ person, items: given.get(person) })),
    unassignedItems: items.filter(x => leftItems.has(x)),
    unassignedPeople: people.filter(x => leftPeople.has(x))
  };
}

/** Collapse whitespace and trim. */
function cleanEntry(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

/** CSV/delimited text to rows of fields. Handles "quoted, fields" and "" escapes. */
function parseDelimited(text, delim) {
  delim = delim || ',';
  text = String(text == null ? '' : text);
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.trim() === '') {
      inQuotes = true; field = '';
    } else if (ch === delim) {
      row.push(field); field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Text area contents to a clean list: one entry per line, commas also separate ("quote, to keep" a comma). */
function parseEntries(text) {
  const out = [];
  String(text == null ? '' : text).split(/\r\n|\r|\n/).forEach(line => {
    parseDelimited(line, ',').forEach(row => row.forEach(cell => {
      const v = cleanEntry(cell);
      if (v) out.push(v);
    }));
  });
  return out;
}

/** How to write one entry back into the text area so parseEntries reads it unchanged. */
function formatEntry(v) {
  v = cleanEntry(v);
  return (v.includes(',') || v.startsWith('"')) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

const HEADER_WORDS = ['name', 'names', 'item', 'items', 'task', 'tasks'];

/** CSV file contents to the first column, skipping a header row and blank rows. */
function parseCSVFirstColumn(text) {
  text = String(text == null ? '' : text).replace(/^﻿/, '');
  // Excel in some regions saves with ";" — pick the delimiter from the first few lines.
  const sample = text.split(/\r\n|\r|\n/).filter(l => l.trim()).slice(0, 5).join('\n');
  let delim = ',';
  if (!sample.includes(',')) {
    if (sample.includes(';')) delim = ';';
    else if (sample.includes('\t')) delim = '\t';
  }
  const out = [];
  let first = true;
  for (const row of parseDelimited(text, delim)) {
    if (row.every(cell => !cell.trim())) continue; // blank row
    const v = cleanEntry(row[0]);
    if (first) {
      first = false;
      if (HEADER_WORDS.includes(v.toLowerCase())) continue;
    }
    if (v) out.push(v);
  }
  return out;
}

/** Case-insensitive duplicates: [{ name, count }] using the first spelling seen. */
function findDuplicates(list) {
  const seen = new Map();
  list.forEach(v => {
    const k = cleanEntry(v).toLowerCase();
    if (!seen.has(k)) seen.set(k, { name: cleanEntry(v), count: 0 });
    seen.get(k).count++;
  });
  return Array.from(seen.values()).filter(x => x.count > 1);
}

/** Turn third-person wording into second person: "is Secret Santa for" -> "are Secret Santa for", "gets" -> "get". */
function toYouForm(wording) {
  const m = /^(\s*)(\S+)([\s\S]*)$/.exec(String(wording || ''));
  if (!m) return wording;
  const word = m[2];
  const lower = word.toLowerCase();
  const irregular = { is: 'are', has: 'have', does: 'do', goes: 'go', was: 'were' };
  let out = word;
  if (irregular[lower]) out = irregular[lower];
  else if (word.length > 2 && /[a-z]s$/i.test(word) && !/(ss|us|is)$/i.test(word) && !/^(always|perhaps|sometimes|afterwards|towards)$/i.test(word)) {
    out = /(ch|sh|x|z)es$/i.test(word) ? word.slice(0, -2) : word.slice(0, -1);
  }
  return m[1] + out + m[3];
}

/** File name made of letters, digits, spaces and hyphens only. */
function safeFilename(title, ext) {
  const base = String(title || '').replace(/[^\p{L}\p{N} \-]/gu, '').replace(/\s+/g, ' ').trim() || 'draw';
  return base + (ext || '');
}

function csvCell(v) {
  let s = String(v == null ? '' : v);
  if (/^[=+@]/.test(s)) s = "'" + s; // stop spreadsheets treating entries as formulas
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** CSV export: type 1 -> Person, Matched with; type 2 -> Person, Item (one row per assignment). */
function buildResultsCSV(result) {
  const rows = [];
  if (result.type === 'people') {
    rows.push(['Person', 'Matched with']);
    result.pairs.forEach(p => rows.push([p.person, p.match]));
  } else {
    rows.push(['Person', 'Item']);
    result.assignments.forEach(a => a.items.forEach(item => rows.push([a.person, item])));
  }
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** Plain-text results, including the title. */
function buildResultsText(title, description, result) {
  const lines = [title];
  if (description) lines.push(description);
  lines.push('');
  if (result.type === 'people') {
    result.pairs.forEach(p => lines.push(p.person + ' → ' + result.wording + ' → ' + p.match));
  } else {
    result.assignments.forEach(a => lines.push(a.person + ' → ' + result.wording + ' → ' + (a.items.length ? a.items.join(', ') : '(nothing)')));
    if (result.unassignedItems.length) lines.push('', 'Unassigned items: ' + result.unassignedItems.join(', '));
    if (result.unassignedPeople.length) lines.push('', 'People without an item: ' + result.unassignedPeople.join(', '));
  }
  return lines.join('\n');
}
// ===== DRAW CORE END =====


(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  const STORAGE_KEY = 'fair-draw-state-v1';
  const CUSTOM = '__custom__';
  const PRESETS = {
    people: ['is matched with', 'is Secret Santa for', 'reviews the work of', 'is buddy to'],
    items: ['gets', 'is assigned', 'will present on']
  };
  const SCREENS = ['1', '2', '3', 'drawing', 'results', 'history', 'past'];
  const HISTORY_KEY = 'fair-draw-history-v1';
  const HISTORY_LIMIT = 60;
  const EASE = 'cubic-bezier(.22,.61,.36,1)';
  const reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const motionOK = () => !reduceMotion.matches && typeof Element.prototype.animate === 'function';
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const $ = id => document.getElementById(id);

  function el(tag, props) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'style') node.style.cssText = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : v);
      }
    }
    for (let i = 2; i < arguments.length; i++) {
      [].concat(arguments[i]).forEach(c => {
        if (c == null || c === false) return;
        node.append(c instanceof Node ? c : String(c));
      });
    }
    return node;
  }
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));

  /** Run a Web Animation and resolve when it ends (instantly when motion is off). */
  function animate(node, frames, opts) {
    if (!node || !motionOK()) return Promise.resolve();
    const a = node.animate(frames, Object.assign({ easing: EASE, fill: 'none' }, opts));
    return a.finished.catch(() => {});
  }

  // ---------- State + storage ----------
  function defaultState() {
    return {
      step: 1, title: '', description: '', type: null, wordingChoice: '', customWording: '',
      peopleText: '', itemsText: '', onePerPerson: false, revealMode: null, result: null, revealed: [], showFull: false
    };
  }
  function loadState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const s = Object.assign(defaultState(), JSON.parse(raw));
        if (!Array.isArray(s.revealed)) s.revealed = [];
        if (s.step === 'results' && !s.result) s.step = 1;
        if (![1, 2, 3, 'results'].includes(s.step)) s.step = 1;
        return s;
      }
    } catch (e) { /* storage unavailable or corrupt: start fresh */ }
    return defaultState();
  }
  function saveState() {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }
  function clearSaved() {
    try { window.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
  }
  let state = loadState();
  let drawing = false;
  let confettiRun = 0;
  let view = null; // null, { name: 'history' } or { name: 'past', id }

  // ---------- Past draws ----------
  function loadPast() {
    try {
      const h = JSON.parse(window.localStorage.getItem(HISTORY_KEY) || '[]');
      return Array.isArray(h) ? h.filter(d => d && d.result) : [];
    } catch (e) { return []; }
  }
  function savePast() {
    try { window.localStorage.setItem(HISTORY_KEY, JSON.stringify(pastDraws)); } catch (e) { /* ignore */ }
  }
  let pastDraws = loadPast();
  const newId = () => Date.now().toString(36) + '-' + randomInt(0x7fffffff).toString(36);

  /** Save the current draw to Past draws once it is finished (no-op if already saved). */
  function recordDraw() {
    const r = state.result;
    if (!r) return;
    if (!r.id) r.id = newId();
    if (pastDraws.some(d => d.id === r.id)) return;
    pastDraws.unshift({
      id: r.id, title: cleanEntry(state.title), description: state.description.trim(),
      revealMode: state.revealMode, finishedAt: new Date().toISOString(), replaced: false,
      result: JSON.parse(JSON.stringify(r))
    });
    pastDraws = pastDraws.slice(0, HISTORY_LIMIT);
    savePast();
    saveState();
    updateHistoryLink();
  }
  function markReplaced() {
    const d = state.result && pastDraws.find(x => x.id === state.result.id);
    if (d) { d.replaced = true; savePast(); }
  }
  function updateHistoryLink() {
    const c = $('history-count');
    c.textContent = pastDraws.length;
    c.hidden = !pastDraws.length;
  }
  function fmtDate(iso) {
    try {
      return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch (e) { return String(iso || '').slice(0, 16).replace('T', ' '); }
  }
  function resultRows(result) {
    return result.type === 'people'
      ? result.pairs.map(p => [p.person, p.match])
      : result.assignments.map(a => [a.person, a.items.length ? a.items.join(', ') : null]);
  }

  /** The summary table (plus unassigned notes) used by show-all, the end of a private reveal and Past draws. */
  function buildSummary(result, animateIn) {
    const frag = document.createDocumentFragment();
    const tbody = el('tbody');
    resultRows(result).forEach(([who, what], i) => {
      tbody.append(el('tr', { class: animateIn ? 'anim-row' : null, style: '--i:' + i },
        el('td', { class: 'who', text: who }),
        el('td', { class: 'verb', text: result.wording }),
        el('td', { class: 'what' + (what == null ? ' none' : ''), text: what == null ? 'nothing this time' : what })));
    });
    frag.append(el('div', { class: 'panel flush' }, el('table', { class: 'results-table' },
      el('thead', null, el('tr', null,
        el('th', { scope: 'col', text: 'Person' }),
        el('th', { scope: 'col' }, el('span', { class: 'sr-only', text: 'Wording' })),
        el('th', { scope: 'col', text: result.type === 'people' ? 'Matched with' : 'Item' }))),
      tbody)));
    if (result.type === 'items') {
      if (result.unassignedItems.length) frag.append(el('div', { class: 'note warn' }, el('p', null, el('strong', { text: 'Unassigned items: ' }), result.unassignedItems.join(', '))));
      if (result.unassignedPeople.length) frag.append(el('div', { class: 'note warn' }, el('p', null, el('strong', { text: 'People without an item: ' }), result.unassignedPeople.join(', '))));
    }
    return frag;
  }

  // ---------- Derived values ----------
  function wording() {
    return state.wordingChoice === CUSTOM ? cleanEntry(state.customWording) : state.wordingChoice;
  }
  function lists() {
    const people = parseEntries(state.peopleText);
    const items = state.type === 'items' ? parseEntries(state.itemsText) : [];
    return { people, items, peopleDups: findDuplicates(people), itemDups: findDuplicates(items) };
  }
  function setupErrors() {
    const e = {};
    if (!cleanEntry(state.title)) e.title = true;
    if (!state.type) e.type = true;
    else if (!wording()) e.wording = true;
    return e;
  }
  function listProblems() {
    const L = lists();
    const msgs = [];
    if (state.type === 'people') {
      if (L.people.length < 3) {
        msgs.push('Add at least 3 people (you have ' + L.people.length + '). ' +
          'With only two, each would simply get the other, so there would be nothing random or secret about it.');
      }
    } else {
      if (L.people.length < 1) msgs.push('Add at least one person.');
      if (L.items.length < 1) msgs.push('Add at least one item.');
    }
    if (L.peopleDups.length || L.itemDups.length) {
      msgs.push('A few entries appear twice (marked in red). Make each one unique, for example with a surname or initial, so nobody gets mixed up.');
    }
    return msgs;
  }
  function canDraw() {
    return !Object.keys(setupErrors()).length && !listProblems().length && !!state.revealMode;
  }

  // ---------- Screens & transitions ----------
  let shownScreen = null;
  let screenToken = 0;

  function showScreen(key, instant) {
    if (shownScreen === key) return Promise.resolve();
    const prev = shownScreen ? $('screen-' + shownScreen) : null;
    const next = $('screen-' + key);
    const token = ++screenToken;
    shownScreen = key;
    confettiRun++; // stop any confetti still falling from the previous screen
    const enter = () => {
      if (token !== screenToken) return;
      SCREENS.forEach(k => { $('screen-' + k).hidden = k !== key; });
      window.scrollTo(0, 0);
      if (!instant) return animate(next, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 420 });
    };
    if (!prev || instant || !motionOK()) return Promise.resolve(enter());
    return animate(prev, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-8px)' }], { duration: 170, easing: 'ease-in', fill: 'forwards' })
      .then(() => { const r = enter(); if (prev.getAnimations) prev.getAnimations().forEach(a => a.cancel()); return r; });
  }

  function currentScreen() {
    if (drawing) return 'drawing';
    if (view) return view.name;
    return state.step === 'results' ? 'results' : String(state.step);
  }

  function renderStepper() {
    const steps = [['1', 'Setup'], ['2', 'Lists'], ['3', 'Reveal mode'], ['results', 'Draw']];
    const cur = Math.min(['1', '2', '3', 'results'].indexOf(currentScreen() === 'drawing' ? 'results' : currentScreen()), 3);
    const ol = $('stepper');
    ol.textContent = '';
    steps.forEach(([key, label], i) => {
      const done = i < cur;
      const clickable = done && cur < 3;
      const btn = el('button', {
        type: 'button',
        class: 'step' + (i === cur ? ' current' : '') + (done ? ' done' : '') + (clickable ? ' clickable' : ''),
        'aria-current': i === cur ? 'step' : null,
        tabindex: clickable ? null : '-1',
        onclick: clickable ? () => go(Number(key)) : null
      }, el('span', { class: 'num', 'aria-hidden': 'true', text: done ? '✓' : (key === 'results' ? '4' : key) }),
         el('span', { class: 'label', text: label }));
      ol.append(el('li', { class: done ? 'done' : null }, btn));
    });
  }

  function render(instant) {
    document.querySelectorAll('.js-title').forEach(h => { h.textContent = cleanEntry(state.title); });
    renderStepper();
    $('stepper-nav').hidden = !!view;
    $('history-link').setAttribute('aria-current', view ? 'page' : 'false');
    if (view && view.name === 'history') renderHistory();
    if (view && view.name === 'past') renderPast(view.id);
    if (state.step === 1) renderSetup();
    if (state.step === 2) renderLists();
    if (state.step === 3) renderReveal();
    if (state.step === 'results' && !drawing && !view) renderResults(false);
    return showScreen(currentScreen(), instant);
  }

  function go(step) {
    state.step = step;
    saveState();
    return render();
  }

  // ---------- Step 1 ----------
  function hydrateInputs() {
    $('title').value = state.title;
    $('description').value = state.description;
    $('wording-custom').value = state.customWording;
    $('people-text').value = state.peopleText;
    $('items-text').value = state.itemsText;
    $('one-per-person').checked = !!state.onePerPerson;
    document.querySelectorAll('input[name="drawType"]').forEach(r => { r.checked = r.value === state.type; });
    document.querySelectorAll('input[name="revealMode"]').forEach(r => { r.checked = r.value === state.revealMode; });
    lastChips = { people: null, items: null };
  }

  function renderSetup(showErrors) {
    document.querySelectorAll('#type-choices .choice').forEach(c => c.classList.toggle('selected', c.dataset.value === state.type));
    const wf = $('wording-field');
    wf.hidden = !state.type;
    if (state.type) {
      const sel = $('wording-select');
      const presets = PRESETS[state.type];
      const wanted = state.wordingChoice === CUSTOM || presets.includes(state.wordingChoice) ? state.wordingChoice : presets[0];
      state.wordingChoice = wanted;
      if (sel.dataset.type !== state.type) {
        sel.textContent = '';
        presets.forEach(p => sel.append(el('option', { value: p, text: p })));
        sel.append(el('option', { value: CUSTOM, text: 'Something else…' }));
        sel.dataset.type = state.type;
      }
      sel.value = wanted;
      $('wording-custom').hidden = wanted !== CUSTOM;
      const w = wording() || '…';
      const pv = $('wording-preview');
      pv.textContent = '';
      pv.append('Results will read: ', el('span', { class: 'who', text: 'Alex' }), ' ', el('span', { class: 'verb', text: w }), ' ',
        el('span', { class: 'what', text: state.type === 'people' ? 'Sam' : 'the first item' }));
    }
    if (showErrors) {
      const e = setupErrors();
      $('title-error').hidden = !e.title;
      $('title').classList.toggle('invalid', !!e.title);
      $('type-error').hidden = !e.type;
      $('wording-error').hidden = !e.wording;
      $('wording-custom').classList.toggle('invalid', !!e.wording);
      return e;
    }
  }

  // ---------- Step 2 ----------
  let lastChips = { people: null, items: null };
  const statusCache = new WeakMap();

  /** Replace a container's content only when it actually changed, so notes don't re-animate on every keystroke. */
  function setContent(container, signature, build) {
    if (statusCache.get(container) === signature) return;
    statusCache.set(container, signature);
    container.textContent = '';
    if (build) container.append(build());
  }

  function renderListCard(key, entries, dups) {
    const card = document.querySelector('.list-card[data-list="' + key + '"]');
    const n = card.querySelector('[data-role="count-n"]');
    if (n.textContent !== String(entries.length)) {
      n.textContent = entries.length;
      n.classList.remove('bump'); void n.offsetWidth; n.classList.add('bump');
    }
    card.querySelector('[data-role="count-word"]').textContent = key === 'people'
      ? (entries.length === 1 ? 'person' : 'people') : (entries.length === 1 ? 'item' : 'items');

    const dupKeys = new Set(dups.map(d => d.name.toLowerCase()));
    const prev = lastChips[key];
    const prevSet = new Set(prev || []);
    const chips = card.querySelector('[data-role="chips"]');
    chips.textContent = '';
    entries.forEach((name, i) => {
      const isNew = prev !== null && !prevSet.has(name);
      chips.append(el('span', { class: 'chip' + (dupKeys.has(name.toLowerCase()) ? ' dup' : '') + (isNew ? ' in' : '') },
        el('span', { text: name }),
        el('button', { type: 'button', 'aria-label': 'Remove ' + name, title: 'Remove', text: '×', onclick: e => removeEntry(key, i, e.currentTarget.parentNode) })));
    });
    lastChips[key] = entries.slice();

    setContent(card.querySelector('[data-role="dups"]'), JSON.stringify(dups), dups.length ? () =>
      el('div', { class: 'note error', role: 'alert' },
        el('p', null, el('strong', { text: 'Listed more than once: ' }), dups.map(d => d.name + ' (×' + d.count + ')').join(', ')),
        el('p', { text: 'Please make these unique (e.g. "Ada O." and "Ada B.") rather than repeating them.' })) : null);
  }

  function removeEntry(key, index, chip) {
    const commit = () => {
      const entries = parseEntries(state[key + 'Text']);
      entries.splice(index, 1);
      state[key + 'Text'] = entries.map(formatEntry).join('\n');
      $(key + '-text').value = state[key + 'Text'];
      saveState();
      renderLists();
    };
    if (chip && motionOK()) { chip.classList.add('out'); setTimeout(commit, 190); }
    else commit();
  }

  function distributionText(nPeople, nItems, onePerPerson) {
    if (nPeople === nItems || !nPeople || !nItems) return null;
    if (onePerPerson) {
      return nItems > nPeople
        ? 'Each person gets exactly one item. ' + plural(nItems - nPeople, 'item') + ' will be left unassigned and listed with the results.'
        : 'Each item goes to one person only. ' + plural(nPeople - nItems, 'person', 'people') + ' will get no item and be listed with the results.';
    }
    if (nItems > nPeople) {
      const base = Math.floor(nItems / nPeople), extra = nItems % nPeople;
      return 'Items will be dealt out evenly: ' + (extra
        ? plural(extra, 'person', 'people') + ' will get ' + (base + 1) + ' and ' + plural(nPeople - extra, 'person', 'people') + ' will get ' + base + '.'
        : 'everyone gets ' + plural(base, 'item') + '.') + ' Who gets more is decided at random.';
    }
    const base = Math.floor(nPeople / nItems), extra = nPeople % nItems;
    return 'Everyone gets one item, and items are shared: ' + (extra
      ? plural(extra, 'item') + ' will go to ' + (base + 1) + ' people and ' + plural(nItems - extra, 'item') + ' to ' + base + '.'
      : 'each item goes to ' + plural(base, 'person', 'people') + '.') + ' Which items are shared more is decided at random.';
  }

  function renderLists() {
    const L = lists();
    document.querySelector('.list-card[data-list="items"]').hidden = state.type !== 'items';
    document.querySelector('.list-card[data-list="people"] [data-role="hint"]').textContent =
      state.type === 'people' ? 'Everyone taking part, at least three. Each will be matched with someone else on this list.' : 'Everyone who should receive something.';
    renderListCard('people', L.people, L.peopleDups);
    if (state.type === 'items') renderListCard('items', L.items, L.itemDups);

    const mm = $('mismatch');
    const n = L.people.length, m = L.items.length;
    if (state.type === 'items' && n && m && n !== m) {
      mm.hidden = false;
      $('mismatch-text').textContent = m > n
        ? 'There are more items (' + m + ') than people (' + n + ').'
        : 'There are more people (' + n + ') than items (' + m + ').';
      $('mismatch-effect').textContent = distributionText(n, m, state.onePerPerson);
    } else {
      mm.hidden = true;
    }

    const problems = listProblems();
    setContent($('lists-status'), JSON.stringify(problems), () => problems.length
      ? el('div', { class: 'note info' }, problems.map(p => el('p', { text: p })))
      : el('div', { class: 'note ok' }, el('p', { text: 'Lists look good.' })));
    $('to-step-3').disabled = problems.length > 0;
  }

  function handleCSV(key, input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const added = parseCSVFirstColumn(reader.result);
      input.value = '';
      if (!added.length) { toast('No entries found in ' + file.name); return; }
      const merged = parseEntries(state[key + 'Text']).concat(added);
      state[key + 'Text'] = merged.map(formatEntry).join('\n');
      $(key + '-text').value = state[key + 'Text'];
      saveState();
      renderLists();
      toast('Added ' + plural(added.length, 'entry', 'entries') + ' from ' + file.name);
    };
    reader.onerror = () => { input.value = ''; toast('Sorry, that file could not be read.'); };
    reader.readAsText(file);
  }

  // ---------- Step 3 ----------
  function renderReveal() {
    document.querySelectorAll('#reveal-choices .choice').forEach(c => c.classList.toggle('selected', c.dataset.value === state.revealMode));
    const L = lists();
    const bits = [plural(L.people.length, 'person', 'people')];
    if (state.type === 'items') bits.push(plural(L.items.length, 'item'));
    let text = bits.join(' and ') + ', where each person “' + wording() + '”';
    text += state.type === 'people' ? ' someone else.' : ' something.';
    if (state.type === 'items' && L.people.length !== L.items.length && state.onePerPerson) text += ' One item per person.';
    $('summary').textContent = text;
    $('draw-btn').disabled = !canDraw();
    $('draw-hint').hidden = !!state.revealMode;
  }

  // ---------- The draw ----------
  function performDraw() {
    const L = lists();
    const w = wording();
    if (state.type === 'people') {
      state.result = { type: 'people', wording: w, pairs: drawPeopleMatches(L.people) };
    } else {
      const r = drawItemMatches(L.people, L.items, { onePerPerson: state.onePerPerson });
      state.result = { type: 'items', wording: w, assignments: r.assignments, unassignedItems: r.unassignedItems, unassignedPeople: r.unassignedPeople };
    }
    state.result.drawnAt = new Date().toISOString();
    state.result.id = newId();
    state.revealed = [];
    state.showFull = false;
  }

  function resultPeople() {
    const r = state.result;
    return r.type === 'people' ? r.pairs.map(p => p.person) : r.assignments.map(a => a.person);
  }

  /** The "making matches" screen: a small deck of name cards being shuffled while the status line ticks along. */
  async function playDrawing() {
    const people = resultPeople();
    const names = shuffle(people).slice(0, 7);
    const deck = $('deck');
    deck.textContent = '';
    const tilt = i => ((i * 37) % 9) - 4;
    const cards = names.map((n, i) => {
      const c = el('div', { class: 'deck-card', text: n });
      c.style.zIndex = i;
      c.style.transform = 'rotate(' + tilt(i) + 'deg) translateY(' + (-i) + 'px)';
      deck.append(c);
      return c;
    });

    const lines = state.result.type === 'people'
      ? ['Shuffling the names', 'Arranging everyone in a circle', 'Checking nobody drew themselves', 'Sealing the results']
      : ['Shuffling the names', 'Shuffling the items', 'Dealing them out evenly', 'Sealing the results'];
    const total = motionOK() ? 3000 : 1200;
    const status = $('drawing-status');
    status.textContent = lines[0];

    drawing = true;
    document.querySelectorAll('.js-title').forEach(h => { h.textContent = cleanEntry(state.title); });
    renderStepper();
    await showScreen('drawing');

    const bar = $('drawing-bar');
    bar.style.transition = 'none';
    bar.style.width = '0';
    void bar.offsetWidth;
    bar.style.transition = 'width ' + total + 'ms cubic-bezier(.4,.1,.3,1)';
    bar.style.width = '100%';

    const timers = [];
    const per = total / lines.length;
    lines.slice(1).forEach((line, i) => timers.push(setTimeout(async () => {
      await animate(status, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 160, fill: 'forwards' });
      status.textContent = line;
      status.getAnimations && status.getAnimations().forEach(a => a.cancel());
      animate(status, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 240 });
    }, per * (i + 1))));

    if (motionOK() && cards.length > 1) {
      let z = cards.length;
      const riffle = () => {
        const c = cards[randomInt(cards.length)];
        const dir = randomInt(2) ? 1 : -1;
        const from = c.style.transform;
        const end = 'rotate(' + (randomInt(9) - 4) + 'deg)';
        c.animate([
          { transform: from },
          { transform: 'translateX(' + (dir * 130) + 'px) translateY(-14px) rotate(' + (dir * 14) + 'deg)', offset: 0.45 },
          { transform: end }
        ], { duration: 520, easing: EASE });
        setTimeout(() => { c.style.zIndex = ++z; }, 240);
        c.style.transform = end;
      };
      timers.push(setInterval(riffle, 260));
    }

    await sleep(total + 200);
    timers.forEach(t => { clearTimeout(t); clearInterval(t); });
    drawing = false;
  }

  async function runDraw() {
    if (drawing) return;
    performDraw();
    await playDrawing();
    state.step = 'results';
    saveState();
    renderStepper();
    renderResults(true);
    await showScreen('results');
    if (state.revealMode === 'all') {
      recordDraw();
      setTimeout(confetti, resultPeople().length * 130 + 250);
    }
  }

  // ---------- Results ----------
  function renderResults(animateIn) {
    $('mode-badge').textContent = state.revealMode === 'private' ? 'Private reveal' : 'All results';
    const desc = cleanEntry(state.description) ? state.description.trim() : '';
    $('results-desc').hidden = !desc;
    $('results-desc').textContent = desc;
    $('private-view').hidden = state.revealMode !== 'private';
    $('all-view').hidden = state.revealMode !== 'all';
    if (state.revealMode === 'private') renderPrivate(null, animateIn);
    else renderAll(animateIn);
  }

  function renderPrivate(justRevealed, animateIn) {
    const people = resultPeople();
    const revealed = new Set(state.revealed);
    const done = people.filter(p => revealed.has(p)).length;
    $('progress-text').textContent = done + ' of ' + people.length + ' have seen their result';
    $('progress-bar').style.width = (people.length ? (100 * done / people.length) : 0) + '%';
    const allDone = done === people.length;
    $('all-done').hidden = !allDone;
    $('private-hint').hidden = allDone;
    const grid = $('name-grid');
    grid.textContent = '';
    people.forEach((name, i) => {
      const isDone = revealed.has(name);
      const b = el('button', {
        type: 'button', class: 'name-btn', disabled: isDone, style: animateIn ? '--i:' + i : 'animation:none',
        'aria-label': isDone ? name + ', already revealed' : 'I am ' + name,
        onclick: isDone ? null : () => openConfirm(name)
      }, el('span', { text: name }), el('span', { class: 'sub', text: 'Tap to open' }));
      if (isDone) b.append(el('span', { class: 'stamp' + (name === justRevealed ? ' just' : ''), text: '✓ Revealed' }));
      grid.append(b);
    });
    const extra = $('private-extra');
    extra.textContent = '';
    const r = state.result;
    if (r.type === 'items' && r.unassignedItems.length && !(allDone && state.showFull)) {
      extra.append(el('div', { class: 'note warn' }, el('p', null, el('strong', { text: 'Not given to anyone: ' }), r.unassignedItems.join(', '))));
    }

    // Once everyone has looked, the organiser can open the full list to note it down.
    $('private-summary').hidden = !allDone;
    $('private-summary-gate').hidden = !!state.showFull;
    $('private-summary-body').hidden = !state.showFull;
    const box = $('private-summary-table');
    box.textContent = '';
    if (allDone && state.showFull) box.append(buildSummary(r, !!justRevealed));
  }

  function renderAll(animateIn) {
    const box = $('all-summary');
    box.textContent = '';
    box.append(buildSummary(state.result, animateIn));
  }

  // ---------- Past draws screens ----------
  function renderHistory() {
    const grid = $('history-grid');
    grid.textContent = '';
    $('history-empty').hidden = pastDraws.length > 0;
    $('history-controls').hidden = !pastDraws.length;
    $('history-back-label').textContent = state.step === 'results' ? 'Back to the draw' : 'Back to setup';
    pastDraws.forEach((d, i) => {
      const rows = resultRows(d.result);
      const n = rows.length;
      const meta = (d.result.type === 'people' ? 'People with each other' : 'People to items') + ' · ' + plural(n, 'person', 'people') +
        ' · ' + (d.revealMode === 'private' ? 'private reveal' : 'shown all at once');
      const peek = rows.slice(0, 3).map(([who, what]) => el('li', null, el('span', { class: 'peek-who', text: who }), ' → ', el('span', { text: what == null ? '–' : what })));
      grid.append(el('button', { type: 'button', class: 'past-card' + (d.replaced ? ' replaced' : ''), style: '--i:' + i, onclick: () => openPast(d.id) },
        el('span', { class: 'past-date', text: fmtDate(d.finishedAt) }),
        el('span', { class: 'past-title', text: d.title || 'Untitled draw' }),
        el('span', { class: 'past-meta', text: meta }),
        el('ul', { class: 'past-peek' }, peek, n > 3 ? el('li', { class: 'more', text: '+ ' + (n - 3) + ' more' }) : null),
        d.replaced ? el('span', { class: 'past-flag', text: 'Replaced by a redraw' }) : null,
        el('span', { class: 'past-open' }, 'Open full list ', el('span', { class: 'btn-arrow', 'aria-hidden': 'true', text: '→' }))));
    });
  }

  function renderPast(id) {
    const d = pastDraws.find(x => x.id === id);
    if (!d) { view = { name: 'history' }; return renderHistory(); }
    $('past-kicker').textContent = fmtDate(d.finishedAt) + ' · ' + (d.revealMode === 'private' ? 'Private reveal' : 'Shown all at once');
    $('past-title').textContent = d.title || 'Untitled draw';
    $('past-desc').hidden = !d.description;
    $('past-desc').textContent = d.description || '';
    $('past-replaced').hidden = !d.replaced;
    const box = $('past-summary');
    box.textContent = '';
    box.append(buildSummary(d.result, true));
  }

  function openHistory() {
    if (drawing) return;
    if (!$('overlay').hidden) return;
    view = { name: 'history' };
    render();
  }
  function openPast(id) { view = { name: 'past', id }; render(); }
  function closeHistory() { view = null; render(); }
  function currentPast() { return view && view.name === 'past' ? pastDraws.find(x => x.id === view.id) : null; }
  function pastFilename(d) { return safeFilename((d.title || 'draw') + ' ' + String(d.finishedAt || '').slice(0, 10), '.csv'); }

  // ---------- Private reveal overlay ----------
  let lastFocus = null;
  function showOverlay(content) {
    const ov = $('overlay');
    const wasHidden = ov.hidden;
    if (wasHidden) lastFocus = document.activeElement;
    ov.textContent = '';
    ov.append(content);
    ov.hidden = false;
    $('app').setAttribute('inert', '');
    $('app').setAttribute('aria-hidden', 'true');
    document.body.style.overflow = 'hidden';
    if (wasHidden) animate(ov, [{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
    animate(content, [{ opacity: 0, transform: 'translateY(18px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: wasHidden ? 80 : 0, fill: 'backwards' });
    const first = ov.querySelector('[data-autofocus]') || ov.querySelector('button:not([disabled])');
    if (first) first.focus({ preventScroll: true });
  }
  async function closeOverlay() {
    const ov = $('overlay');
    await animate(ov, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
    ov.hidden = true;
    ov.textContent = '';
    if (ov.getAnimations) ov.getAnimations().forEach(a => a.cancel());
    $('app').removeAttribute('inert');
    $('app').removeAttribute('aria-hidden');
    document.body.style.overflow = '';
  }

  function openConfirm(name) {
    showOverlay(el('div', { class: 'sheet-card' },
      el('p', { class: 'small-title', text: cleanEntry(state.title) }),
      el('h2', { class: 'q', id: 'overlay-heading' }, 'Are you ', el('span', { text: name }), '?'),
      el('p', { class: 'sub', text: 'Only ' + name + ' should look at the next screen. It opens once.' }),
      el('div', { class: 'stack' },
        el('button', { type: 'button', class: 'btn primary big', 'data-autofocus': true, text: 'Yes, I’m ' + name, onclick: () => reveal(name) }),
        el('button', { type: 'button', class: 'btn quiet big', 'data-action': 'back', text: 'Back', onclick: async () => {
          await closeOverlay();
          const b = [...document.querySelectorAll('.name-btn')].find(x => x.textContent.startsWith(name));
          if (b) b.focus();
        } }))));
  }

  function reveal(name) {
    // Mark as revealed before showing, so a refresh can't reopen it.
    if (!state.revealed.includes(name)) state.revealed.push(name);
    saveState();
    if (resultPeople().every(p => state.revealed.includes(p))) recordDraw();
    const r = state.result;
    const title = cleanEntry(state.title);

    const front = el('div', { class: 'slip-face slip-front' },
      el('p', { class: 'for', text: 'Sealed for' }),
      el('p', { class: 'name', text: name }),
      el('div', { class: 'seal', text: name.charAt(0).toUpperCase() }));

    const back = el('div', { class: 'slip-face slip-back sheet-card', inert: true },
      el('p', { class: 'small-title', text: title }),
      el('p', { class: 'reveal-lead', id: 'overlay-heading', text: name + ', you ' + toYouForm(r.wording) + '…' }));
    if (r.type === 'people') {
      back.append(el('p', { class: 'reveal-match', text: r.pairs.find(p => p.person === name).match }));
    } else {
      const a = r.assignments.find(x => x.person === name);
      if (a.items.length) back.append(el('ul', { class: 'reveal-items' }, a.items.map(it => el('li', { text: it }))));
      else back.append(el('p', { class: 'reveal-none', text: 'Nothing this time. There weren’t enough items to go round.' }));
    }
    const desc = state.description.trim();
    if (desc) back.append(el('div', { class: 'reveal-desc', text: desc }));
    back.append(el('button', { type: 'button', class: 'btn primary big', 'data-action': 'hide', style: 'width:100%', text: 'Hide & pass on',
      onclick: async () => {
        await closeOverlay();
        renderPrivate(name);
        const b = document.querySelector('.name-btn:not(:disabled)');
        if (b) b.focus();
      } }));

    const slip = el('div', { class: 'slip' }, el('div', { class: 'slip-inner' }, front, back));
    showOverlay(slip);

    const open = () => {
      slip.classList.add('open');
      back.removeAttribute('inert');
      front.setAttribute('inert', '');
      const hide = back.querySelector('[data-action="hide"]');
      setTimeout(() => hide.focus({ preventScroll: true }), motionOK() ? 700 : 0);
    };
    if (motionOK()) {
      setTimeout(open, 900);
      setTimeout(confetti, 1350);
    } else {
      open();
    }
  }

  // ---------- Confirm modal ----------
  let modalResolve = null;
  function confirmDialog(opts) {
    return new Promise(resolve => {
      const prev = document.activeElement;
      $('modal-title').textContent = opts.title;
      $('modal-text').textContent = opts.text;
      const ok = $('modal-ok');
      ok.textContent = opts.ok || 'OK';
      ok.className = 'btn ' + (opts.danger ? 'danger-fill' : 'primary');
      $('modal-cancel').textContent = opts.cancel || 'Cancel';
      const m = $('modal');
      m.hidden = false;
      animate(m, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
      animate(m.firstElementChild, [{ opacity: 0, transform: 'translateY(12px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 300 });
      $('modal-cancel').focus();
      modalResolve = async val => {
        modalResolve = null;
        await animate(m, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' });
        m.hidden = true;
        if (m.getAnimations) m.getAnimations().forEach(a => a.cancel());
        if (prev && prev.focus && document.contains(prev)) prev.focus();
        resolve(val);
      };
    });
  }
  $('modal-ok').addEventListener('click', () => modalResolve && modalResolve(true));
  $('modal-cancel').addEventListener('click', () => modalResolve && modalResolve(false));
  $('modal').addEventListener('click', e => { if (e.target === $('modal') && modalResolve) modalResolve(false); });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (modalResolve) { modalResolve(false); return; }
      const ov = $('overlay');
      if (!ov.hidden) {
        const b = ov.querySelector('[data-action="back"], .slip.open [data-action="hide"]');
        if (b) b.click();
      }
    }
    if (e.key === 'Tab' && !$('modal').hidden) trapFocus(e, $('modal'));
    else if (e.key === 'Tab' && !$('overlay').hidden) trapFocus(e, $('overlay'));
  });
  function trapFocus(e, root) {
    const f = Array.from(root.querySelectorAll('button:not(:disabled)')).filter(b => !b.closest('[inert]'));
    if (!f.length) { e.preventDefault(); return; }
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!root.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }

  // ---------- Toast, clipboard, download ----------
  let toastTimer = null;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function copyText(text) {
    const fallback = () => {
      const ta = el('textarea', { style: 'position:fixed;top:0;left:0;opacity:0', readonly: true });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    };
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(() => true, () => fallback());
    }
    return Promise.resolve(fallback());
  }
  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- Confetti (paper scraps in the page's own colours) ----------
  function confetti() {
    if (!motionOK()) return;
    const run = ++confettiRun;
    const canvas = $('confetti');
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const W = window.innerWidth, H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ['#1f4d3a', '#b8862b', '#1b1b18', '#7fa58c', '#d9c9a3', '#8e2b1f'];
    const rnd = (a, b) => a + (randomInt(10000) / 10000) * (b - a);
    const parts = Array.from({ length: 110 }, () => ({
      x: W / 2 + rnd(-80, 80), y: H * 0.38, vx: rnd(-7, 7), vy: rnd(-13, -4),
      w: rnd(5, 9), h: rnd(9, 15), rot: rnd(0, Math.PI), vr: rnd(-0.18, 0.18), sway: rnd(0, Math.PI * 2),
      color: colors[randomInt(colors.length)]
    }));
    const start = performance.now();
    const DURATION = 2600;
    function frame(now) {
      const t = now - start;
      ctx.clearRect(0, 0, W, H);
      if (t > DURATION || run !== confettiRun) return;
      const fade = t > DURATION - 700 ? (DURATION - t) / 700 : 1;
      parts.forEach(p => {
        p.vy = Math.min(p.vy + 0.32, 3.2); // paper floats: low terminal velocity
        p.vx *= 0.97;
        p.sway += 0.08;
        p.x += p.vx + Math.sin(p.sway) * 0.8; p.y += p.vy; p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 1.5)) + 1.5);
        ctx.restore();
      });
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  // ---------- Event wiring ----------
  $('home-link').addEventListener('click', e => { e.preventDefault(); if (view) closeHistory(); });

  $('title').addEventListener('input', e => {
    state.title = e.target.value;
    saveState();
    if (cleanEntry(state.title)) { $('title-error').hidden = true; $('title').classList.remove('invalid'); }
  });
  $('description').addEventListener('input', e => { state.description = e.target.value; saveState(); });

  document.querySelectorAll('input[name="drawType"]').forEach(r => r.addEventListener('change', () => {
    if (state.type !== r.value) {
      state.type = r.value;
      state.wordingChoice = PRESETS[r.value][0];
    }
    $('type-error').hidden = true;
    saveState();
    renderSetup();
  }));
  $('wording-select').addEventListener('change', e => {
    state.wordingChoice = e.target.value;
    saveState();
    renderSetup();
    if (state.wordingChoice === CUSTOM) $('wording-custom').focus();
  });
  $('wording-custom').addEventListener('input', e => {
    state.customWording = e.target.value;
    saveState();
    if (wording()) { $('wording-error').hidden = true; $('wording-custom').classList.remove('invalid'); }
    renderSetup();
  });
  $('to-step-2').addEventListener('click', () => {
    const errs = renderSetup(true);
    if (Object.keys(errs).length) {
      const firstBad = errs.title ? $('title') : errs.type ? document.querySelector('input[name="drawType"]') : $('wording-custom');
      firstBad.focus({ preventScroll: true });
      const box = firstBad.closest('.panel, .block');
      if (box) box.scrollIntoView({ behavior: motionOK() ? 'smooth' : 'auto', block: 'center' });
      animate(box, [{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(0)' }], { duration: 380 });
      return;
    }
    go(2);
  });

  document.querySelectorAll('.list-card').forEach(card => {
    const key = card.dataset.list;
    card.querySelector('[data-role="text"]').addEventListener('input', e => {
      state[key + 'Text'] = e.target.value;
      saveState();
      renderLists();
    });
    card.querySelector('[data-role="file"]').addEventListener('change', e => handleCSV(key, e.target));
    card.querySelector('[data-role="clear"]').addEventListener('click', async () => {
      if (!parseEntries(state[key + 'Text']).length) return;
      const ok = await confirmDialog({ title: 'Clear this list?', text: 'Every entry in this list will be removed.', ok: 'Clear list', danger: true });
      if (!ok) return;
      state[key + 'Text'] = '';
      $(key + '-text').value = '';
      saveState();
      renderLists();
    });
  });
  $('one-per-person').addEventListener('change', e => { state.onePerPerson = e.target.checked; saveState(); renderLists(); });
  $('back-to-1').addEventListener('click', () => go(1));
  $('to-step-3').addEventListener('click', () => { if (!listProblems().length) go(3); });

  document.querySelectorAll('input[name="revealMode"]').forEach(r => r.addEventListener('change', () => {
    state.revealMode = r.value;
    saveState();
    renderReveal();
  }));
  $('back-to-2').addEventListener('click', () => go(2));
  $('draw-btn').addEventListener('click', () => { if (canDraw()) runDraw(); });

  $('copy-btn').addEventListener('click', () => {
    const text = buildResultsText(cleanEntry(state.title), state.description.trim(), state.result);
    copyText(text).then(ok => toast(ok ? 'Results copied to the clipboard' : 'Copy didn’t work. Try selecting the table instead.'));
  });
  $('csv-btn').addEventListener('click', () => {
    download(safeFilename(state.title, '.csv'), '﻿' + buildResultsCSV(state.result), 'text/csv;charset=utf-8');
  });

  $('redraw-btn').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Redraw?',
      text: state.revealMode === 'private'
        ? 'A completely new draw will replace this one. Anyone who has already looked will need to look again.'
        : 'A completely new draw will replace these results.',
      ok: 'Yes, redraw'
    });
    if (!ok) return;
    markReplaced();
    runDraw();
  });
  $('edit-btn').addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Edit the setup?', text: 'The current results will be discarded. You can draw again once you’re done.', ok: 'Discard and edit', danger: true });
    if (!ok) return;
    state.result = null;
    state.revealed = [];
    go(1);
  });
  $('new-btn').addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Start a new draw?', text: 'The title, lists, options and results will all be cleared.', ok: 'Clear everything', danger: true });
    if (!ok) return;
    clearSaved();
    state = defaultState();
    hydrateInputs();
    go(1);
  });

  $('show-full-btn').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Show every match?',
      text: 'The full list will be on screen for anyone who can see it. Check the last person has handed the device back.',
      ok: 'Show the list'
    });
    if (!ok) return;
    state.showFull = true;
    saveState();
    renderPrivate('__none__');
    const body = $('private-summary-body');
    animate(body, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 400 });
    body.scrollIntoView({ behavior: motionOK() ? 'smooth' : 'auto', block: 'start' });
  });
  $('private-copy-btn').addEventListener('click', () => $('copy-btn').click());
  $('private-csv-btn').addEventListener('click', () => $('csv-btn').click());

  $('history-link').addEventListener('click', () => { if (view && view.name === 'history') closeHistory(); else openHistory(); });
  document.querySelectorAll('[data-open-history]').forEach(b => b.addEventListener('click', openHistory));
  $('history-back').addEventListener('click', closeHistory);
  $('past-back').addEventListener('click', () => { view = { name: 'history' }; render(); });
  $('past-copy-btn').addEventListener('click', () => {
    const d = currentPast();
    if (!d) return;
    copyText(buildResultsText(d.title, d.description, d.result)).then(ok => toast(ok ? 'Results copied to the clipboard' : 'Copy didn’t work. Try selecting the table instead.'));
  });
  $('past-csv-btn').addEventListener('click', () => {
    const d = currentPast();
    if (d) download(pastFilename(d), '\uFEFF' + buildResultsCSV(d.result), 'text/csv;charset=utf-8');
  });
  $('past-delete').addEventListener('click', async () => {
    const d = currentPast();
    if (!d) return;
    const ok = await confirmDialog({ title: 'Delete this draw?', text: '“' + (d.title || 'Untitled draw') + '” will be removed from Past draws on this device.', ok: 'Delete', danger: true });
    if (!ok) return;
    pastDraws = pastDraws.filter(x => x.id !== d.id);
    savePast();
    updateHistoryLink();
    view = { name: 'history' };
    render();
    toast('Draw deleted');
  });
  $('history-clear').addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Clear all past draws?', text: 'Every saved draw on this device will be removed. This can’t be undone.', ok: 'Clear all', danger: true });
    if (!ok) return;
    pastDraws = [];
    savePast();
    updateHistoryLink();
    render();
  });

  // ---------- Start ----------
  hydrateInputs();
  updateHistoryLink();
  render(true);
})();
