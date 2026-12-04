// SPDX-License-Identifier: MPL-2.0
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/model.js");
require("../src/rank.js");

const M = globalThis.DartsModel;
const R = globalThis.DartsRank;

test("precise circular throws select distinct numbered wedges and prefer T20", () => {
  const config = { kind: "circular", radius: 2, ratio: 1, angle: 0, anchor: "mean" };
  const results = R.search(config);
  assert.equal(results.length, 5);
  assert.equal(new Set(results.map((result) => result.group)).size, 5);
  assert.deepEqual(results.slice(0, 3).map((result) => result.group), ["20", "19", "18"]);
  assert.equal(results[0].label, "T20");
  assert.ok(results[0].expected > 50);
  assert.ok(Math.abs(results[0].x) < 0.02, "a circular tight spread should use the middle of T20's nearly flat ridge");
  assert.ok(results[0].expected >= M.expected(M.make(config), 0, 103.375),
    "bed-center refinement should beat the raster-phase candidate");
  for (const result of results) {
    assert.equal(M.board(result.x, result.y).group, result.group);
    assert.ok(Math.abs(M.expected(M.make(config), result.x, result.y) - result.expected) < 1e-8);
  }
});

test("very broad circular throws retain misses and rank both bull groups independently", () => {
  const config = { kind: "circular", radius: 800, ratio: 1, angle: 0, anchor: "mean" };
  const results = R.search(config, { count: 22 });
  assert.equal(new Set(results.map((result) => result.group)).size, 22);
  assert.ok(results.slice(0, 3).some((result) => result.group === "IB"));
  assert.ok(results.slice(0, 3).some((result) => result.group === "OB"));
  assert.ok(results[0].expected < 1, "off-board probability must stay in the denominator");
  assert.ok(results.every((result, index) => !index || result.expected <= results[index - 1].expected));
});

test("asymmetric cross-correlation matches direct integration at refined targets", () => {
  const config = { kind: "skew", radius: 35, ratio: 2, angle: 23, skew: 4, anchor: "mode" };
  const model = M.make(config);
  const results = R.search(config);
  // An incorrect convolution sign often yields candidates that improve greatly when translated.
  for (const result of results) {
    const direct = M.expected(model, result.x, result.y);
    assert.ok(Math.abs(direct - result.expected) < 1e-8);
    for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2]]) {
      const x = result.x + dx;
      const y = result.y + dy;
      if (M.board(x, y).group === result.group) {
        assert.ok(M.expected(model, x, y) <= direct + 0.02, "refined aim should be locally optimal");
      }
    }
  }
});

test("leading rankings converge when the board grid spacing is halved", () => {
  const config = { kind: "elliptical", radius: 40, ratio: 2, angle: 0, anchor: "mean" };
  const standard = R.search(config);
  const fine = R.search(config, { step: 0.5 });
  assert.deepEqual(standard.map((result) => result.group), fine.map((result) => result.group));
  for (let index = 0; index < standard.length; index++) {
    assert.ok(Math.abs(standard[index].expected - fine[index].expected) < 0.02);
    assert.ok(Math.hypot(standard[index].x - fine[index].x, standard[index].y - fine[index].y) <= 1);
  }
});
