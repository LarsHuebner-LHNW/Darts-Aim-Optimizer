// SPDX-License-Identifier: MPL-2.0
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/model.js");
require("../src/rank.js");

const M = globalThis.DartsModel;
const R = globalThis.DartsRank;

test("board-axis bias translates density, samples and summary positions without changing spread", () => {
  const config = { kind: "skew", radius: 25, ratio: 2, angle: 37, skew: 4, anchor: "mode" };
  const original = M.make(config);
  const shifted = M.make({ ...config, biasX: 17, biasY: -28 });
  assert.equal(shifted.radius, original.radius);
  assert.equal(shifted.sx, original.sx);
  assert.equal(shifted.sy, original.sy);
  assert.equal(shifted.meanX, original.meanX + 17);
  assert.equal(shifted.meanY, original.meanY - 28);
  assert.equal(shifted.modeX, original.modeX + 17);
  assert.equal(shifted.modeY, original.modeY - 28);
  for (const [u, v] of [[0.1, 0.3], [0.5, 0.5], [0.83, 0.92]]) {
    const a = M.sample(original, u, v);
    const b = M.sample(shifted, u, v);
    assert.equal(b.x, a.x + 17);
    assert.equal(b.y, a.y - 28);
    assert.ok(Math.abs(M.density(shifted, a.x + 17, a.y - 28) - M.density(original, a.x, a.y)) < 1e-14);
  }
  assert.equal(M.expected(shifted, -20, 90), M.expected(original, -3, 62));
});

test("omitted and explicit zero biases preserve existing scores and preset rankings", () => {
  const config = { kind: "elliptical", radius: 40, ratio: 2, angle: 0, anchor: "mean" };
  const original = M.make(config);
  const zero = M.make({ ...config, biasX: 0, biasY: 0 });
  assert.equal(M.density(zero, 10, -20), M.density(original, 10, -20));
  assert.deepEqual(M.sample(zero, 0.23, 0.71), M.sample(original, 0.23, 0.71));
  assert.equal(M.expected(zero, -40, 100), M.expected(original, -40, 100));
  assert.deepEqual(R.search({ ...config, biasX: 0, biasY: 0 }), require("../src/presets.json")["elliptical:mean:40"]);
});

test("search compensates a large persistent offset even when the spread is tight", () => {
  const config = { kind: "circular", radius: 2, biasX: 80, biasY: -25 };
  const shifted = M.make(config);
  const original = M.make({ kind: "circular", radius: 2 });
  const results = R.search(config);
  assert.equal(new Set(results.map((result) => result.group)).size, 5);
  assert.equal(results[0].group, M.board(results[0].x, results[0].y).group);
  assert.ok(results[0].expected > 59.25, "FFT bounds must include the translated density peak");
  assert.ok(Math.abs(results[0].x + 80) < 0.02, "tight-spread center seeds should compensate the bias too");
  assert.ok(Math.abs(results[0].y - 25 - 103.386) < 2);
  for (const result of results) {
    assert.equal(result.expected, M.expected(shifted, result.x, result.y));
    assert.equal(result.expected, M.expected(original, result.x + 80, result.y - 25));
    assert.notEqual(M.board(result.x, result.y).group, "miss", "nominal aim stays on the board");
  }
});

test("invalid persistent offsets are rejected", () => {
  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.throws(() => M.make({ kind: "circular", radius: 20, biasX: bad }), /bias/);
    assert.throws(() => M.make({ kind: "circular", radius: 20, biasY: bad }), /bias/);
  }
});
