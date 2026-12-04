// SPDX-License-Identifier: MPL-2.0
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/model.js");
const D = globalThis.DartsModel;

function close(actual, expected, tolerance, message) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message || "value"}: ${actual} versus ${expected}`);
}

function radicalInverse(index, base) {
  let result = 0;
  let scale = 1 / base;
  while (index > 0) {
    result += (index % base) * scale;
    index = Math.floor(index / base);
    scale /= base;
  }
  return result;
}

test("board geometry scores each numbered wedge and all bands", () => {
  for (let i = 0; i < D.sectors.length; i++) {
    const theta = Math.PI / 2 - i * Math.PI / 10;
    const number = D.sectors[i];
    for (const [radius, multiplier, prefix] of [[60, 1, "S"], [103.4, 3, "T"], [166, 2, "D"]]) {
      assert.deepEqual(D.board(radius * Math.cos(theta), radius * Math.sin(theta)), {
        score: multiplier * number, group: String(number), label: prefix + number
      });
    }
  }
  assert.equal(D.board(0, 0).group, "IB");
  assert.equal(D.board(0, 10).group, "OB");
  assert.equal(D.board(0, 171).score, 0);
  assert.equal(D.board(0, 107.3).label, "T20");
  assert.equal(D.board(0, 107.5).label, "S20");
});

test("linked Gaussian axes preserve scale and the 50 percent radius", () => {
  close(D.radiusFromAxes(20, 20), 20 * Math.sqrt(2 * Math.log(2)), 1e-12);
  close(D.radiusFromAxes(10, 20), D.radiusFromAxes(20, 10), 1e-10);
  for (const ratio of [0.15, 0.5, 2, 6]) {
    const model = D.make({ kind: "elliptical", radius: 25, ratio, angle: 37 });
    close(D.radiusFromAxes(model.sx, model.sy), 25, 1e-10);
    close(model.sy / model.sx, ratio, 1e-14);
  }
});

test("skew samples have the requested mean, local variances and 50 percent radius", () => {
  const count = 131072;
  for (const [ratio, skew] of [[0.15, 8], [2, 4], [6, 8]]) {
    const model = D.make({ kind: "skew", radius: 30, ratio, skew, angle: 0, anchor: "mean" });
    let sumX = 0;
    let sumY = 0;
    let squareX = 0;
    let squareY = 0;
    let contained = 0;
    for (let i = 1; i <= count; i++) {
      const point = D.sample(model, radicalInverse(i, 2), radicalInverse(i, 3));
      sumX += point.x;
      sumY += point.y;
      squareX += point.x * point.x;
      squareY += point.y * point.y;
      if (Math.hypot(point.x, point.y) <= 30) contained++;
    }
    close(sumX / count / model.sx, 0, 0.0003, "horizontal mean in SD units");
    close(sumY / count / model.sy, 0, 0.0003, "vertical mean in SD units");
    close(squareX / count / model.sx ** 2, 1, 0.0005, "horizontal variance");
    close(squareY / count / model.sy ** 2, 1, 0.0005, "vertical variance");
    close(contained / count, 0.5, 0.0007, "mass in R50 circle");
  }
});

test("mean and mode anchoring translate the same rotated distribution", () => {
  const config = { kind: "skew", radius: 25, ratio: 2, skew: 6, angle: 31 };
  const mean = D.make({ ...config, anchor: "mean" });
  const mode = D.make({ ...config, anchor: "mode" });
  const first = D.sample(mean, 0.37, 0.64);
  const second = D.sample(mode, 0.37, 0.64);
  close(second.x - first.x, mode.meanX, 1e-12);
  close(second.y - first.y, mode.meanY, 1e-12);
  close(D.density(mean, first.x, first.y), D.density(mode, second.x, second.y), 1e-14);
  const peak = D.density(mode, 0, 0);
  for (const [x, y] of [[0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01]]) assert.ok(D.density(mode, x, y) < peak);
  assert.ok(mode.meanY < 0);
});

test("centre-aimed circular expectations agree with analytic radial probabilities", () => {
  for (const radius of [1, 20, 250, 1000]) {
    const model = D.make({ kind: "circular", radius });
    const cdf = r => -Math.expm1(-r * r / (2 * model.sx ** 2));
    const r = D.radii;
    const exact = 50 * cdf(r.ib) + 25 * (cdf(r.ob) - cdf(r.ib)) +
      10.5 * (cdf(r.ti) - cdf(r.ob) + cdf(r.di) - cdf(r.to)) +
      31.5 * (cdf(r.to) - cdf(r.ti)) + 21 * (cdf(r.do) - cdf(r.di));
    close(D.expected(model, 0, 0), exact, 0.00002, `R50 ${radius}`);
  }
});

test("small-spread treble and distant misses resolve without a grid", () => {
  const model = D.make({ kind: "circular", radius: 1 });
  close(D.expected(model, 0, 103.4), 60, 0.0003);
  close(D.expected(model, 1000, 1000), 0, 1e-12);
});

test("direct integration agrees with independently scored quasi-random throws", () => {
  const cases = [
    [{ kind: "elliptical", radius: 10, ratio: 6, angle: 37 }, -20, 101],
    [{ kind: "skew", radius: 35, ratio: 2, skew: 8, angle: -22, anchor: "mode" }, -31, -95],
    [{ kind: "skew", radius: 250, ratio: 0.15, skew: 4, angle: 67, anchor: "mean" }, 20, 0]
  ];
  const count = 262144;
  for (const [config, x, y] of cases) {
    const model = D.make(config);
    let total = 0;
    for (let i = 1; i <= count; i++) {
      const offset = D.sample(model, radicalInverse(i, 2), radicalInverse(i, 3));
      total += D.board(x + offset.x, y + offset.y).score;
    }
    close(D.expected(model, x, y), total / count, 0.025, JSON.stringify(config));
  }
});

test("models are serializable and reject invalid controls", () => {
  const model = D.make({ kind: "skew", radius: 30, ratio: 2, skew: 4, angle: 20 });
  const restored = JSON.parse(JSON.stringify(model));
  close(D.density(restored, 10, -5), D.density(model, 10, -5), 1e-15);
  assert.throws(() => D.make({ kind: "circular", radius: 0 }), RangeError);
  assert.throws(() => D.make({ kind: "elliptical", radius: 20, ratio: -1 }), RangeError);
  assert.throws(() => D.make({ kind: "skew", radius: 20, skew: NaN }), RangeError);
});
