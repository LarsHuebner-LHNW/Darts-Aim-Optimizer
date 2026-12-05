// SPDX-License-Identifier: MPL-2.0
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createTracker} = require('../scripts/autodarts-events.cjs');

const dart = (segmentName, coordsX, coordsY, extra = {}) => ({segmentName, coordsX, coordsY,
  multiplier: segmentName[0] === 'T' ? 3 : segmentName[0] === 'D' ? 2 : 1,
  failed: false, bouncer: false, ...extra});
const state = (throws, extra = {}) => ({type: 'state', data: {
  connected: true, running: true, status: 'throw', event: 'throwDetected', throws, ...extra}});

test('the first snapshot is a baseline and only appended slots emit, including identical hits', () => {
  const tracker = createTracker();
  const first = dart('T20', 0, 0.6);
  assert.deepEqual(tracker.ingest(state([first], {event: 'started'})), []);
  assert.deepEqual(tracker.ingest(state([first])), []);
  assert.deepEqual(tracker.ingest(state([first, first])), [{field: 'T20', position: {x: 0, y: 102}}]);
  assert.deepEqual(tracker.ingest(state([first, first])), []);
  assert.equal(tracker.ingest(state([first, first, first], {status: 'takeout'})).length, 1);
});

test('an empty board starts a visit and takeoutFinished plus throwDetected emits a first dart once', () => {
  const tracker = createTracker();
  tracker.ingest(state([]));
  const first = dart('S19', -0.1, -0.4);
  assert.equal(tracker.ingest(state([first])).length, 1);
  tracker.ingest(state([first], {event: 'takeoutStarted', status: 'takeoutInProgress'}));
  tracker.ingest(state([], {event: 'takeoutFinished'}));
  const second = dart('D11', -0.98, 0.1);
  assert.equal(tracker.ingest(state([second], {event: 'takeoutFinished'})).length, 1);
  assert.deepEqual(tracker.ingest(state([second])), []);
});

test('coordinate changes and partial removals cannot duplicate a consumed dart', () => {
  const tracker = createTracker();
  const a = dart('S20', 0, 0.3), b = dart('S1', 0.1, 0.3), c = dart('S5', -0.1, 0.3);
  tracker.ingest(state([]));
  assert.equal(tracker.ingest(state([a, b, c])).length, 3);
  assert.deepEqual(tracker.ingest(state([dart('D20', 0, 0.98), b, c])), []);
  assert.deepEqual(tracker.ingest(state([a])), []);
  assert.deepEqual(tracker.ingest(state([a, b])), []);
  assert.deepEqual(tracker.ingest(state([a, b, c])), []);
  tracker.ingest(state([a, b, c], {event: 'takeoutStarted'}));
  assert.deepEqual(tracker.ingest(state([a])), []);
  assert.deepEqual(tracker.ingest(state([a, b, c])), []);
  tracker.ingest(state([], {event: 'takeoutFinished'}));
  assert.equal(tracker.ingest(state([a])).length, 1);
});

test('a stopped detector, restart and a fresh tracker establish a baseline without replaying occupied slots', () => {
  const tracker = createTracker(), a = dart('S20', 0, 0.3), b = dart('D20', 0, 0.98);
  tracker.ingest(state([]));
  tracker.ingest(state([a]));
  tracker.ingest(state([a], {running: false}));
  assert.deepEqual(tracker.ingest(state([a])), []);
  assert.equal(tracker.ingest(state([a, b])).length, 1);
  assert.deepEqual(tracker.ingest(state([a, b], {event: 'started'})), []);
  tracker.ingest(state([a, b], {running: false}));
  assert.deepEqual(tracker.ingest(state([a, b])), []);
  assert.deepEqual(createTracker().ingest(state([a, b])), []);
});

test('readiness requires compatible local detection and remains available when the cloud disconnects', () => {
  const tracker = createTracker(), a = dart('S20', 0, 0.3);
  assert.equal(tracker.state.ready, false);
  tracker.ingest(state([]));
  assert.equal(tracker.state.ready, true);
  assert.equal(tracker.ingest(state([a], {connected: false})).length, 1);
  assert.equal(tracker.state.ready, true);
  tracker.ingest({type: 'config', data: {}});
  assert.equal(tracker.state.ready, true);
  tracker.ingest(state([a], {running: false}));
  assert.equal(tracker.state.ready, false);
  tracker.ingest(state([a]));
  assert.equal(tracker.state.ready, true);
  tracker.ingest(state(null));
  assert.equal(tracker.state.ready, false);
  assert.match(tracker.state.message, /Board Manager 2.1/);
  assert.deepEqual(tracker.ingest(state([a])), []);
  tracker.ingest(state([{segment: {name: 'S20'}, coords: {x: 0, y: 0.3}}]));
  assert.equal(tracker.state.ready, false);
});

test('a count decrease conservatively waits for an empty board before accepting more darts', () => {
  const tracker = createTracker(), a = dart('S20', 0, 0.3), b = dart('S1', 0.1, 0.3);
  tracker.ingest(state([]));
  tracker.ingest(state([a, b]));
  assert.deepEqual(tracker.ingest(state([a])), []);
  assert.deepEqual(tracker.ingest(state([a, b, a])), []);
  tracker.ingest(state([]));
  assert.equal(tracker.ingest(state([a])).length, 1);
});

test('bulls, outside misses and failed detections retain the appropriate position data', () => {
  const tracker = createTracker();
  tracker.ingest(state([]));
  const bull = dart('Bull', 0, 0, {segmentNumber: 25, multiplier: 2});
  const outer = dart('Bull', 0.05, 0, {segmentNumber: 25, multiplier: 1});
  const miss = dart('M14', -1.2, 0.5, {multiplier: 0});
  assert.deepEqual(tracker.ingest(state([bull, outer, miss])), [
    {field: 'IB', position: {x: 0, y: 0}}, {field: 'OB', position: {x: 8.5, y: 0}},
    {field: 'Miss', position: {x: -204, y: 85}}
  ]);
  tracker.ingest(state([]));
  const bounced = dart('Miss', 0, 0, {failed: true, bouncer: true});
  const failed = dart('Bull', 0, 0, {failed: true});
  const fieldOnly = {segmentName: 'T19'};
  assert.deepEqual(tracker.ingest(state([bounced, failed, fieldOnly])), [
    {field: 'Miss', position: null}, {field: 'Miss', position: null}, {field: 'T19', position: null}
  ]);
});

test('unknown events and malformed states are ignored, and invalid throw slots are consumed safely', () => {
  const tracker = createTracker(), a = dart('S20', 0, 0.3);
  for (const packet of [null, {}, {type: 'config', data: {}}, state(null), state([a, a, a, a])]) {
    assert.deepEqual(tracker.ingest(packet), []);
  }
  tracker.ingest(state([]));
  assert.deepEqual(tracker.ingest(state([null])), []);
  assert.deepEqual(tracker.ingest(state([a])), []);
  assert.deepEqual(tracker.ingest(state([a, dart('S1', '0.1', 0.3)])), [{field: 'S1', position: null}]);
  tracker.ingest(state([]));
  assert.deepEqual(tracker.ingest(state([dart('Unknown', 0, 0)])), []);
});
