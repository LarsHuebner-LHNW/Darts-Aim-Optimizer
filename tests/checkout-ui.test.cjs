// SPDX-License-Identifier: MPL-2.0
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeUI() {
  const elements = new Map();
  function element() {
    return {options: [], children: [], value: '', hidden: false, textContent: '',
      add(option) { this.options.push(option); },
      append(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      get valueAsNumber() { return Number(this.value); }};
  }
  const byId = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  byId('checkout-score').value = '32';
  byId('checkout-darts').value = '2';
  const requests = [];
  let cancels = 0;
  const context = vm.createContext({document: {getElementById: byId, createElement: element},
    Option: function(text, value) { this.text = text; this.value = value; },
    DartsJobs: {slot: () => ({cancel() { cancels++; }, run(request, success, failure) {
      requests.push({request, success, failure});
    }})}});
  for (const source of ['checkout.js', 'checkout-ui.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', source), 'utf8'), context);
  }
  const ui = context.DartsCheckoutUI.mount(() => ({kind: 'circular', radius: 20}), () => {});
  const start = (score = 32, darts = 2) => {
    byId('checkout-score').value = String(score);
    byId('checkout-darts').value = String(darts);
    byId('checkout-form').onsubmit({preventDefault() {}});
  };
  const resolve = (request = requests.at(-1), label = 'D8') => request.success({
    aim: {x: 0, y: 166, label}, probability: 0.25, followups: []});
  return {ui, byId, requests, start, resolve, cancels: () => cancels};
}

test('camera darts advance a live checkout while calculations are pending and stale results stay discarded', () => {
  const {ui, byId, requests, start, resolve} = makeUI();
  assert.equal(ui.recordDetected({field: 'S16', position: null}), false);
  start();
  const first = requests[0];
  assert.equal(ui.record('S16'), false, 'manual input remains gated while the aim is being calculated');
  assert.equal(ui.recordDetected({field: 'S16', position: null}), true);
  const second = requests.at(-1);
  assert.equal(second.request.remaining, 16);
  assert.equal(second.request.darts, 1);
  assert.equal(ui.recordDetected({field: 'D8', position: {x: 0, y: 166}}), true);
  const finished = ui.board().summary;
  assert.match(finished, /Checkout on D8/);
  assert.equal(byId('checkout-play').hidden, true);
  assert.equal(ui.recordDetected({field: 'Miss', position: null}), false);
  resolve(first, 'D16');
  second.failure('late worker error');
  resolve(second);
  assert.equal(ui.board().summary, finished);
  assert.equal(ui.board().aim, null);
});

test('a camera checkout can be undone and its corrected outcome recalculates the true visit state', () => {
  const {ui, byId, requests, start, resolve} = makeUI();
  start();
  ui.recordDetected({field: 'S16', position: null});
  ui.recordDetected({field: 'D8', position: null});
  assert.equal(byId('checkout-undo').hidden, false);
  byId('checkout-undo').onclick();
  assert.equal(requests.at(-1).request.remaining, 16);
  assert.equal(requests.at(-1).request.darts, 1);
  resolve();
  assert.equal(ui.record('S8'), true);
  assert.match(ui.board().summary, /8 points left/);
  byId('checkout-undo').onclick();
  assert.equal(requests.at(-1).request.remaining, 16);
  assert.equal(ui.recordDetected({field: 'D8', position: null}), true);
  assert.match(ui.board().summary, /Checkout on D8/);
});

test('undo after a bust restores the previous score and starting a new visit clears undo history', () => {
  const {ui, byId, requests, start} = makeUI();
  start();
  ui.recordDetected({field: 'S16', position: null});
  ui.recordDetected({field: 'T20', position: null});
  assert.match(ui.board().summary, /Bust.*32/);
  assert.equal(ui.recordDetected({field: 'D16', position: null}), false);
  byId('checkout-undo').onclick();
  assert.equal(requests.at(-1).request.remaining, 16);
  assert.equal(requests.at(-1).request.darts, 1);
  ui.recordDetected({field: 'S16', position: null});
  assert.match(ui.board().summary, /Bust.*32/);
  byId('checkout-next').onclick();
  assert.equal(requests.at(-1).request.remaining, 32);
  assert.equal(requests.at(-1).request.darts, 3);
  assert.equal(byId('checkout-undo').hidden, true);
  start(40, 1);
  assert.equal(byId('checkout-undo').hidden, true);
});

test('invalid input consumes no dart and leaving cancels pending callbacks', () => {
  const {ui, byId, requests, start, resolve, cancels} = makeUI();
  start(40, 3);
  const request = requests.at(-1);
  assert.equal(ui.recordDetected(null), false);
  assert.equal(ui.recordDetected({field: 'T21', position: null}), false);
  assert.equal(requests.length, 1);
  assert.equal(byId('checkout-undo').hidden, true);
  ui.leave();
  assert.ok(cancels() > 0);
  resolve(request, 'D20');
  assert.equal(ui.board().aim, null);
  ui.calculate();
  const newest = requests.at(-1);
  request.failure('stale failure');
  resolve(newest, 'D20');
  assert.equal(ui.board().aim.label, 'D20');
  assert.equal(ui.record('Miss'), true);
  assert.equal(requests.at(-1).request.remaining, 40);
  assert.equal(requests.at(-1).request.darts, 2);
});
