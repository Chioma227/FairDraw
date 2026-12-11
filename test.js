// Tests for the pure draw functions in app.js.
// Run with:  node test.js
// The functions are read from the block between the "DRAW CORE" markers in app.js,
// so the tests always exercise exactly the code the page uses.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const m = /\/\/ ===== DRAW CORE START =====([\s\S]*?)\/\/ ===== DRAW CORE END =====/.exec(source);
if (!m) { console.error('Could not find the DRAW CORE block in app.js'); process.exit(1); }

// Count crypto calls so we can prove Math.random is not used.
let cryptoCalls = 0;
const sandbox = {
  crypto: { getRandomValues: a => { cryptoCalls++; return globalThis.crypto.getRandomValues(a); } },
  Math: Object.create(Math, { random: { value: () => { throw new Error('Math.random must not be used'); } } })
};
vm.createContext(sandbox);
vm.runInContext(m[1], sandbox);
const { drawPeopleMatches, drawItemMatches, shuffle, randomInt, parseEntries, parseCSVFirstColumn,
  findDuplicates, formatEntry, toYouForm, safeFilename, buildResultsCSV, buildResultsText } = sandbox;

let passed = 0;
function test(name, fn) {
  const t0 = Date.now();
  try {
    const info = fn();
    passed++;
    console.log('  ✓ ' + name + (info ? '  (' + info + ')' : '') + '  [' + (Date.now() - t0) + ' ms]');
  } catch (e) {
    console.log('  ✗ ' + name);
    console.log('    ' + (e && e.stack || e));
    process.exitCode = 1;
  }
}
const names = n => Array.from({ length: n }, (_, i) => 'P' + (i + 1));
const sameMembers = (a, b) => a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');

console.log('\nRandomness');
test('randomInt stays in range and uses crypto.getRandomValues', () => {
  const before = cryptoCalls;
  for (let n = 1; n <= 50; n++) for (let k = 0; k < 200; k++) {
    const x = randomInt(n);
    assert(Number.isInteger(x) && x >= 0 && x < n);
  }
  assert(cryptoCalls > before);
  return (cryptoCalls - before) + ' crypto calls';
});
test('shuffle returns a permutation and does not modify its input', () => {
  const src = names(12); const copy = src.slice();
  for (let i = 0; i < 2000; i++) assert(sameMembers(shuffle(src), src));
  assert.deepStrictEqual(src, copy);
});
test('shuffle is roughly uniform (all 24 orders of 4 items, 48,000 runs)', () => {
  const counts = new Map(); const RUNS = 48000;
  for (let i = 0; i < RUNS; i++) { const k = shuffle(['a', 'b', 'c', 'd']).join(''); counts.set(k, (counts.get(k) || 0) + 1); }
  assert.strictEqual(counts.size, 24);
  const exp = RUNS / 24; let worst = 0;
  for (const c of counts.values()) worst = Math.max(worst, Math.abs(c - exp) / exp);
  assert(worst < 0.1, 'deviation ' + worst);
  return 'max deviation ' + (worst * 100).toFixed(1) + '%';
});

console.log('\nType 1 — drawPeopleMatches');
test('10,000 runs for every group size 3–20: valid one-to-one matches, no self, no two-way swaps', () => {
  let runs = 0;
  for (let n = 3; n <= 20; n++) {
    const group = names(n);
    for (let r = 0; r < 10000; r++) {
      const res = drawPeopleMatches(group);
      assert.strictEqual(res.length, n);
      const persons = res.map(x => x.person), matches = res.map(x => x.match);
      assert(sameMembers(persons, group), 'every person appears exactly once as person');
      assert(sameMembers(matches, group), 'every person appears exactly once as match');
      const to = new Map(res.map(x => [x.person, x.match]));
      for (const { person, match } of res) {
        assert.notStrictEqual(person, match, 'nobody matched to themselves');
        assert.notStrictEqual(to.get(match), person, 'no two-way swap ' + person + '<->' + match);
      }
      runs++;
    }
  }
  return runs.toLocaleString('en') + ' draws';
});
test('forms one single circle (following matches visits everyone)', () => {
  for (let n = 3; n <= 20; n++) {
    const res = drawPeopleMatches(names(n)); const to = new Map(res.map(x => [x.person, x.match]));
    let cur = 'P1', steps = 0; do { cur = to.get(cur); steps++; } while (cur !== 'P1' && steps <= n);
    assert.strictEqual(steps, n);
  }
});
test('each possible match is equally likely (5 people, 40,000 runs)', () => {
  const counts = {}; const RUNS = 40000;
  for (let i = 0; i < RUNS; i++) { const m = drawPeopleMatches(names(5))[0].match; counts[m] = (counts[m] || 0) + 1; }
  assert.deepStrictEqual(Object.keys(counts).sort(), ['P2', 'P3', 'P4', 'P5']);
  const exp = RUNS / 4; const worst = Math.max(...Object.values(counts).map(c => Math.abs(c - exp) / exp));
  assert(worst < 0.05, 'deviation ' + worst);
  return 'P1 got ' + JSON.stringify(counts);
});
test('rejects fewer than 3 people', () => {
  assert.throws(() => drawPeopleMatches(['A', 'B']));
  assert.throws(() => drawPeopleMatches([]));
});

console.log('\nType 2 — drawItemMatches');
function checkItems(nPeople, nItems, onePerPerson, runs) {
  const people = names(nPeople), items = Array.from({ length: nItems }, (_, i) => 'Item ' + (i + 1));
  for (let r = 0; r < runs; r++) {
    const res = drawItemMatches(people, items, { onePerPerson });
    assert.deepStrictEqual(res.assignments.map(a => a.person), people, 'every person listed once, in input order');
    const given = res.assignments.flatMap(a => a.items);
    const counts = res.assignments.map(a => a.items.length);
    if (onePerPerson) {
      const k = Math.min(nPeople, nItems);
      assert(counts.every(c => c <= 1), 'at most one item each');
      assert.strictEqual(given.length, k);
      assert.strictEqual(new Set(given).size, given.length, 'no item given twice');
      assert(sameMembers(given.concat(res.unassignedItems), items), 'every item is assigned or listed as unassigned');
      assert.deepStrictEqual(res.unassignedPeople, res.assignments.filter(a => !a.items.length).map(a => a.person));
      assert.strictEqual(res.unassignedItems.length, nItems - k);
      assert.strictEqual(res.unassignedPeople.length, nPeople - k);
    } else {
      assert.strictEqual(res.unassignedItems.length, 0);
      assert.strictEqual(res.unassignedPeople.length, 0);
      assert(Math.max(...counts) - Math.min(...counts) <= 1, 'per-person counts differ by at most 1: ' + counts);
      if (nItems >= nPeople) {
        assert(sameMembers(given, items), 'every item assigned exactly once');
      } else {
        assert(counts.every(c => c === 1), 'everyone gets exactly one item');
        const perItem = items.map(it => given.filter(g => g === it).length);
        assert(perItem.every(c => c >= 1), 'every item assigned');
        assert(Math.max(...perItem) - Math.min(...perItem) <= 1, 'per-item counts differ by at most 1: ' + perItem);
      }
      for (const a of res.assignments) assert.strictEqual(new Set(a.items).size, a.items.length, 'no duplicate item for one person');
    }
  }
}
const cases = [
  ['equal counts', [[1, 1], [5, 5], [12, 12]]],
  ['more items than people', [[1, 4], [5, 7], [3, 10], [4, 8], [6, 25]]],
  ['more people than items', [[4, 1], [7, 5], [10, 3], [8, 4], [25, 6]]]
];
for (const [label, sizes] of cases) {
  for (const one of [false, true]) {
    test(label + (one ? ' — one item per person' : '') + ': ' + sizes.map(s => s.join('p/') + 'i').join(', '), () => {
      sizes.forEach(([p, i]) => checkItems(p, i, one, 2000));
      return (sizes.length * 2000).toLocaleString('en') + ' draws';
    });
  }
}
test('which person gets the extra item is random (5 people, 7 items)', () => {
  const extra = {};
  for (let r = 0; r < 20000; r++) {
    drawItemMatches(names(5), names(7).map(x => 'I' + x), {}).assignments.forEach(a => { if (a.items.length === 2) extra[a.person] = (extra[a.person] || 0) + 1; });
  }
  const vals = Object.values(extra); const exp = 20000 * 2 / 5;
  assert.strictEqual(vals.length, 5);
  assert(vals.every(v => Math.abs(v - exp) / exp < 0.05));
  return JSON.stringify(extra);
});
test('rejects empty lists', () => {
  assert.throws(() => drawItemMatches([], ['x']));
  assert.throws(() => drawItemMatches(['a'], []));
});

console.log('\nList parsing and output helpers');
test('parseEntries: lines and commas, trims, drops blanks, keeps "quoted, commas"', () => {
  assert.deepStrictEqual(Array.from(parseEntries('  Ada \n\nTunde, Chioma ,, \r\n Emeka   Obi ')), ['Ada', 'Tunde', 'Chioma', 'Emeka Obi']);
  assert.deepStrictEqual(Array.from(parseEntries('"Smith, J", Bisi')), ['Smith, J', 'Bisi']);
  const tricky = ['Smith, J', 'Ada "Lovely" O', '"Quoted"'];
  assert.deepStrictEqual(Array.from(parseEntries(tricky.map(formatEntry).join('\n'))), tricky, 'formatEntry round-trips');
});
test('parseCSVFirstColumn: header skip (case-insensitive), blank rows, quotes, BOM, semicolons', () => {
  assert.deepStrictEqual(Array.from(parseCSVFirstColumn('﻿Name,Email\r\nAda,a@x\r\n\r\n,,\r\n"Obi, Emeka",e@x\r\nTunde\r\n')), ['Ada', 'Obi, Emeka', 'Tunde']);
  for (const h of ['name', 'NAMES', 'Item', 'items', 'TASK', 'Tasks']) assert.deepStrictEqual(Array.from(parseCSVFirstColumn(h + '\nx\ny')), ['x', 'y']);
  assert.deepStrictEqual(Array.from(parseCSVFirstColumn('Person\nAda')), ['Person', 'Ada'], 'other headers are kept');
  assert.deepStrictEqual(Array.from(parseCSVFirstColumn('\n\ntasks\nSweep;Monday\nMop;Tuesday')), ['Sweep', 'Mop']);
});
test('findDuplicates is case-insensitive', () => {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(findDuplicates(['Ada', 'ada ', 'Tunde', 'ADA', 'Bisi', 'bisi']))), [{ name: 'Ada', count: 3 }, { name: 'Bisi', count: 2 }]);
  assert.strictEqual(findDuplicates(['A', 'B']).length, 0);
});
test('toYouForm turns wording into "you …" form', () => {
  const cases = { 'is matched with': 'are matched with', 'is Secret Santa for': 'are Secret Santa for', 'reviews the work of': 'review the work of',
    'is buddy to': 'are buddy to', 'gets': 'get', 'is assigned': 'are assigned', 'will present on': 'will present on', 'teaches': 'teach', 'buys a gift for': 'buy a gift for' };
  for (const [k, v] of Object.entries(cases)) assert.strictEqual(toYouForm(k), v);
});
test('safeFilename keeps letters, digits, spaces and hyphens only', () => {
  assert.strictEqual(safeFilename('Office Secret Santa 2026!', '.csv'), 'Office Secret Santa 2026.csv');
  assert.strictEqual(safeFilename('Sprint #14: code-review / partners', '.csv'), 'Sprint 14 code-review partners.csv');
  assert.strictEqual(safeFilename('***', '.csv'), 'draw.csv');
});
test('CSV and text output', () => {
  const r1 = { type: 'people', wording: 'is Secret Santa for', pairs: [{ person: 'Ada', match: 'Obi, E' }, { person: 'Obi, E', match: '=cmd' }] };
  assert.strictEqual(buildResultsCSV(r1), 'Person,Matched with\r\nAda,"Obi, E"\r\n"Obi, E",\'=cmd\r\n');
  const r2 = { type: 'items', wording: 'gets', assignments: [{ person: 'Ada', items: ['Sweep', 'Mop'] }, { person: 'Bisi', items: [] }], unassignedItems: ['Dust'], unassignedPeople: ['Bisi'] };
  assert.strictEqual(buildResultsCSV(r2), 'Person,Item\r\nAda,Sweep\r\nAda,Mop\r\n');
  const txt = buildResultsText('Rota', '', r2);
  assert(txt.startsWith('Rota\n\nAda → gets → Sweep, Mop\nBisi → gets → (nothing)'));
  assert(txt.includes('Unassigned items: Dust'));
});

console.log('\n' + passed + ' tests passed' + (process.exitCode ? ', SOME FAILED' : ', 0 failed'));
