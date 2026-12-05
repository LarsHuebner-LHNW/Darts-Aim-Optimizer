// SPDX-License-Identifier: MPL-2.0
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/model.js");
require("../src/visit.js");
require("../src/rank.js");

const M = globalThis.DartsModel;
const R = globalThis.DartsRank;
const fast = { mapStep: 6, coarseSamples: 512, refineSamples: 2048, verifySamples: 16384 };

function valueAt(map, x, y) {
  const width = map.extent * 2 + 1;
  return map.values[(y / map.step + map.extent) * width + x / map.step + map.extent];
}

test("mean tolerance map uses visit points and reuses supplied rankings without direct refinement", () => {
  const config = { kind: "circular", radius: 20 };
  const results = require("../src/presets.json")["circular:mean:20"];
  const original = M.expected;
  let map;
  try {
    M.expected = () => { throw new Error("meanMap must only construct the FFT map"); };
    map = R.meanMap(config, results);
  } finally {
    M.expected = original;
  }
  assert.ok(map.values instanceof Float32Array);
  assert.equal(map.step, 1);
  assert.equal(map.best, 3 * results[0].expected);
  assert.ok(Number.isNaN(valueAt(map, 170, 170)));
  assert.ok(Math.abs(valueAt(map, 0, 100) - 3 * M.expected(M.make(config), 0, 100)) < 0.1);
  assert.ok(valueAt(map, 0, 100) > valueAt(map, 0, -100), "row indexing must preserve board y direction");
});

test("median objective searches the board and reports its verified visit distribution", () => {
  const config = { kind: "circular", radius: 20 };
  const analysis = R.analyze(config, { ...fast, mapStep: 4, objective: "median" });
  assert.equal(analysis.results.length, 5);
  assert.equal(new Set(analysis.results.map((point) => point.group)).size, 5);
  assert.equal(analysis.results[0].label, "S20");
  assert.equal(analysis.results[0].value, 60);
  assert.equal(analysis.map.best, analysis.results[0].value);
  assert.ok(Number.isNaN(valueAt(analysis.map, 172, 172)));
  assert.equal(analysis.map.method, "quadrature");
  assert.equal(valueAt(analysis.map, 0, 112), 55,
    "the median map must not misclassify the near-50% CDF step as60 points");
  for (const [index, point] of analysis.results.entries()) {
    assert.equal(point.value, point.visit.median);
    assert.equal(point.expected, M.expected(M.make(config), point.x, point.y));
    let below = 0;
    for (let score = 0; score < point.value; score++) below += point.visit.pmf[score];
    assert.ok(below < 0.5 + 1e-12);
    assert.ok(below + point.visit.pmf[point.value] >= 0.5 - 1e-12);
    if (index && point.value === analysis.results[index - 1].value) {
      assert.ok(point.expected <= analysis.results[index - 1].expected);
    }
  }
});

test("threshold search includes targets outside the mean winners and matches its PMF", () => {
  const config = { kind: "circular", radius: 20 };
  const mean = require("../src/presets.json")["circular:mean:20"];
  const analysis = R.analyze(config, { ...fast, objective: "threshold", threshold: 100 });
  assert.equal(analysis.results.length, 5);
  const meanGroups = new Set(mean.map((point) => point.group));
  assert.ok(analysis.results.some((point) => !meanGroups.has(point.group)),
    "objective search must scan the board independently of the five mean winners");
  for (const point of analysis.results) {
    const probability = point.visit.pmf.slice(100).reduce((sum, value) => sum + value, 0);
    assert.ok(Math.abs(point.value - probability) < 1e-14);
    assert.ok(point.value >= 0 && point.value <= 1);
  }
  for (const value of analysis.map.values) if (Number.isFinite(value)) assert.ok(value >= 0 && value <= 1);
});

test("rare threshold probabilities remain distinguishable for a spread much wider than the board", () => {
  const analysis = R.analyze({ kind: "circular", radius: 1000 },
    { ...fast, objective: "threshold", threshold: 180 });
  assert.equal(analysis.results[0].group, "20");
  assert.ok(analysis.results[0].value > 0 && analysis.results[0].value < 1e-10);
  assert.equal(analysis.results[0].value, analysis.results[0].visit.p180);
  assert.ok(analysis.results[0].value > analysis.results[1].value,
    "an absolute tie tolerance must not erase a small positive objective");
});

test("moderate-spread 180 search uses integrated probabilities across the full board", () => {
  const config = { kind: "circular", radius: 120 };
  const analysis = R.analyze(config, { ...fast, objective: "threshold", threshold: 180 });
  const centerProbability = DartsVisit.integratedAt(M.make(config), 0, 103.4).p180;
  assert.equal(analysis.map.method, "quadrature");
  assert.equal(analysis.results[0].group, "20");
  assert.ok(analysis.results[0].value >= centerProbability * 0.9999,
    "replayed count noise must not beat the actual treble20 probability peak");
});

test("tight median maps replay sensitive cells and expose uncertainty without omitting stable cells", () => {
  const progress = [];
  const analysis = R.analyze({ kind: "circular", radius: 2 },
    { ...fast, objective: "median", onProgress: (fraction) => progress.push(fraction) });
  assert.equal(analysis.map.samples, 8192);
  assert.equal(analysis.map.method, "halton-replay");
  assert.ok(analysis.map.errors instanceof Float32Array);
  assert.ok(analysis.map.uncertain instanceof Uint8Array);
  let stable = 0;
  let uncertain = 0;
  analysis.map.values.forEach((value, index) => {
    if (!Number.isFinite(value)) return;
    if (analysis.map.uncertain[index]) uncertain++;
    else stable++;
  });
  assert.ok(stable > 0);
  assert.ok(uncertain > 0);
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  assert.ok(progress.every((fraction, index) => !index || fraction >= progress[index - 1]));
});

test("equal objective values use unrounded integrated mean as the tie-break", () => {
  const analysis = R.analyze({ kind: "circular", radius: 20 },
    { ...fast, objective: "threshold", threshold: 0 });
  assert.ok(analysis.results.every((point) => point.value === 1));
  const [first, second] = analysis.results;
  assert.equal(first.group, "19");
  assert.equal(second.group, "20");
  assert.equal(first.expected.toFixed(2), second.expected.toFixed(2));
  assert.ok(first.expected > second.expected);
});
