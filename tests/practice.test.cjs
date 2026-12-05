// SPDX-License-Identifier: MPL-2.0
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
require('../src/model.js');
require('../src/practice.js');
const P = globalThis.DartsPractice;
const config = {kind: 'circular', radius: 20, ratio: 1, angle: 0, skew: 0, anchor: 'mean'};

test('practice starts with two targets and board coverage follows the requested upper and lower groups', () => {
  assert.deepEqual(P.presets('two').map(p => p.label), ['T20', 'T19']);
  const targets = P.presets('seven');
  assert.deepEqual(targets.map(p => p.label), ['IB', 'T9', 'T20', 'T4', 'T16', 'T3', 'T15']);
  for (const point of targets) {
    const field = DartsModel.board(point.x, point.y);
    assert.equal(field.group === 'IB' ? field.group : field.label, point.label);
  }
  for (const [upper, lower] of [[1, 6], [2, 5], [3, 4]]) {
    assert.ok(Math.hypot(targets[upper].x + targets[lower].x, targets[upper].y + targets[lower].y) < 1e-10);
  }
});

test('three-dart rotation and undo retain the intended target while scores include field misses', () => {
  let session = P.createSession('Comparison', P.presets('two'), config, 'one');
  session = P.add(session, {label: 'T20'});
  session = P.add(session, {label: 'S1'});
  assert.equal(P.currentIndex(session), 0);
  session = P.add(session, {label: 'Miss'});
  assert.equal(P.currentIndex(session), 1);
  session = P.add(session, {label: 'IB'});
  assert.equal(session.entries[3].target, 1);
  assert.equal(session.entries[3].score, 50);
  assert.equal(P.summarize(session, 0).average, 61 / 3);
  assert.equal(P.summarize(session, 0).hitRate, 1 / 3);
  session.entries = session.entries.slice(0, 2);
  assert.equal(P.currentIndex(session), 0);
});

test('expanding default targets chooses distinct fields while retaining deliberate duplicates', () => {
  const targets = P.resizeTargets(P.presets('two'), 7);
  assert.equal(targets.length, 7);
  assert.equal(new Set(targets.map(point => point.label)).size, 7);
  assert.deepEqual(targets.slice(0, 3).map(point => point.label), ['T20', 'T19', 'IB']);
  const duplicate = P.presets('two')[0];
  const custom = P.resizeTargets([duplicate, duplicate], 3);
  assert.deepEqual(custom.slice(0, 2), [duplicate, duplicate]);
  assert.equal(custom[2].label, 'IB');
});

test('coordinate-tagged entries agree with fields on entry and reload', () => {
  const session = P.createSession('Position integrity', [P.presets('seven')[0]], config, 'one');
  assert.throws(() => P.add(session, {label: 'T20', x: 0, y: 0}), /match/);
  assert.throws(() => P.add(session, {x: 0}), /finite/);
  assert.throws(() => P.add(session, {x: 0, y: Infinity}), /finite/);
  const valid = P.add(session, {label: 'IB', x: 0, y: 0});
  assert.equal(valid.entries[0].score, 50);
  valid.entries[0].label = 'T20';
  valid.entries[0].score = 60;
  assert.throws(() => P.decode(JSON.stringify({sessions: [valid], activeId: 'one'})), /Unrecognized/);
  valid.entries[0] = {target: 0, label: 'IB', score: 50, x: 0};
  assert.throws(() => P.decode(JSON.stringify({sessions: [valid], activeId: 'one'})), /Unrecognized/);
});

test('coordinate bias and scatter use only measured positions and remain centred on their own mean', () => {
  const aim = {x: 0, y: 103.4, label: 'T20'};
  let session = P.createSession('Coordinates', [aim], config, 'one');
  session = P.add(session, {x: 8, y: 91.4});
  session = P.add(session, {label: 'T20'});
  session = P.add(session, {x: 12, y: 95.4});
  const summary = P.summarize(session, 0);
  assert.equal(summary.count, 3);
  assert.equal(summary.coordinateCount, 2);
  assert.ok(Math.abs(summary.biasX - 10) < 1e-12);
  assert.ok(Math.abs(summary.biasY + 10) < 1e-12);
  assert.ok(Math.abs(summary.sx - Math.sqrt(8)) < 1e-12);
  assert.ok(Math.abs(summary.sy - Math.sqrt(8)) < 1e-12);
  assert.ok(Math.abs(summary.radius - Math.sqrt(8)) < 1e-12);
  assert.equal(summary.hitRate, 1 / 3);
});

test('session snapshots preserve exact aim coordinates and throw model across setup changes and reloads', () => {
  const targets = [{x: 0.123456, y: 103.123456, label: 'T20'}];
  const model = {...config, biasX: 8, biasY: -12};
  const session = P.createSession('Fine target', targets, model, 'one', '2026-12-05T12:00:00.000Z');
  targets[0].x = 50;
  model.radius = 80;
  assert.equal(session.targets[0].x, 0.123456);
  assert.equal(session.config.radius, 20);
  assert.equal(session.config.biasY, -12);
  const store = {sessions: [P.add(session, {x: -400, y: 0})], activeId: 'one'};
  assert.deepEqual(P.decode(JSON.stringify(store)), store);
  assert.equal(store.sessions[0].entries[0].score, 0);
});

test('practice rejects invalid targets and corrupt history instead of mixing scores or target assignments', () => {
  assert.throws(() => P.createSession('Bad', [], config, 'one'));
  assert.throws(() => P.createSession('Bad', Array(8).fill({x: 0, y: 0, label: 'IB'}), config, 'one'));
  assert.throws(() => P.createSession('Bad', [{x: 171, y: 0, label: 'Miss'}], config, 'one'));
  assert.throws(() => P.field('T21'));
  const session = P.createSession('Bad data', P.presets('two'), config, 'one');
  session.entries.push({target: 1, label: 'T20', score: 60});
  assert.throws(() => P.decode(JSON.stringify({sessions: [session], activeId: 'one'})));
});

test('camera entries preserve the detected field and measured point even across a scoring wire', () => {
  let session = P.createSession('Camera', [{x: 0, y: 103.4, label: 'T20'}], config, 'camera');
  session = P.addDetected(session, {field: 'S20', position: {x: 0, y: 103.4}});
  assert.deepEqual(session.entries[0], {target: 0, label: 'S20', score: 20, source: 'autodarts', x: 0, y: 103.4});
  const statistics = P.summarize(session, 0);
  assert.equal(statistics.average, 20);
  assert.equal(statistics.coordinateCount, 1);
  assert.equal(statistics.biasX, 0);
  assert.equal(statistics.biasY, 0);
  assert.equal(statistics.hitRate, 0);
  const store = {sessions: [session], activeId: 'camera'};
  assert.deepEqual(P.decode(JSON.stringify(store)), store);
});

test('unplaced camera misses count as zero and never create a bull position', () => {
  let session = P.createSession('Camera misses', [{x: 0, y: 0, label: 'IB'}], config, 'camera');
  session = P.addDetected(session, {field: 'Miss', position: null});
  session = P.addDetected(session, {field: 'IB', position: {x: 0, y: 0}});
  const stats = P.summarize(session, 0);
  assert.equal(stats.count, 2);
  assert.equal(stats.coordinateCount, 1);
  assert.equal(stats.average, 25);
  assert.equal(stats.hitRate, 0.5);
  assert.ok(!Object.hasOwn(session.entries[0], 'x'));
  assert.throws(() => P.addDetected(session, {field: 'T21', position: null}));
  assert.throws(() => P.addDetected(session, {field: 'T20', position: {x: 3}}), /finite/);
  session.entries[0].source = 'unknown';
  assert.throws(() => P.decode(JSON.stringify({sessions: [session], activeId: 'camera'})), /Unrecognized/);
});

test('camera persistence validates score and coordinates independently while retaining old recordings', () => {
  const session = P.addDetected(P.createSession('Camera integrity', P.presets('two'), config, 'camera'),
    {field: 'D20', position: {x: 0, y: 0}});
  const store = {sessions: [session], activeId: 'camera'};
  session.entries[0].score = 50;
  assert.throws(() => P.decode(JSON.stringify(store)), /Unrecognized/);
  session.entries[0].score = 40;
  delete session.entries[0].y;
  assert.throws(() => P.decode(JSON.stringify(store)), /Unrecognized/);
  const previous = P.add(P.createSession('Previous', P.presets('two'), config, 'old'), {label: 'S20'});
  assert.deepEqual(P.decode(JSON.stringify({sessions: [previous], activeId: 'old'})).sessions[0], previous);
});

test('mounted practice records camera darts only into a started session and resumes them from storage', () => {
  const elements = new Map();
  let stored = null;
  function element() {
    return {value: '', children: [], options: [],
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; }, setAttribute() {}};
  }
  const byId = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const context = vm.createContext({document: {getElementById: byId, createElement: element},
    localStorage: {getItem: () => stored, setItem(key, value) { stored = value; }},
    window: {addEventListener() {}}, crypto: {randomUUID: () => 'camera-session'}});
  for (const source of ['model.js', 'practice.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', source), 'utf8'), context);
  }
  const mount = () => context.DartsPractice.mount({getConfig: () => config, getRankings: () => [], onChange() {}});
  let practice = mount();
  assert.equal(practice.recordDetected({field: 'T20', position: {x: 0, y: 103.4}}), false);
  byId('practice-start').onclick();
  assert.equal(practice.recordDetected({field: 'S20', position: {x: 0, y: 103.4}}), true);
  assert.equal(practice.recordDetected({field: 'Miss', position: null}), true);
  assert.equal(practice.recordDetected({field: 'T20', position: {x: 1, y: 103.4}}), true);
  assert.equal(practice.board().aim.label, 'T19');
  assert.equal(practice.recordDetected({field: 'T21', position: null}), false);
  practice = mount();
  assert.match(practice.board().summary, /3 darts recorded/);
  assert.equal(practice.board().aim.label, 'T19');
  const entries = JSON.parse(stored).sessions[0].entries;
  assert.equal(entries.length, 3);
  assert.equal(entries[0].label, 'S20');
  assert.equal(entries[0].source, 'autodarts');
  assert.ok(!Object.hasOwn(entries[1], 'x'));
  byId('practice-new').onclick();
  assert.equal(practice.recordDetected({field: 'T19', position: null}), false);
  assert.equal(JSON.parse(stored).sessions[0].entries.length, 3);
});
