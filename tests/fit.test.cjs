// SPDX-License-Identifier: MPL-2.0
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/model.js");
require("../src/fit.js");
const D = globalThis.DartsModel;
const F = globalThis.DartsFit;

function close(actual, expected, tolerance) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} versus ${expected}`);
}

function radicalInverse(index, base) {
  let value = 0;
  let fraction = 1 / base;
  while (index > 0) {
    value += index % base * fraction;
    index = Math.floor(index / base);
    fraction /= base;
  }
  return value;
}

function throws(config, count = 512, biasX = 0, biasY = 0) {
  const model = D.make(config);
  return Array.from({ length: count }, (_, i) => {
    const offset = D.sample(model, radicalInverse(i + 1, 2), radicalInverse(i + 1, 3));
    return { x: offset.x + biasX, y: offset.y + biasY };
  });
}

test("minimum count, identical records and invalid records stay unfitted", () => {
  assert.equal(F.fit(throws({ kind: "circular", radius: 20 }, 9)), null);
  assert.equal(F.fit(Array.from({ length: 10 }, () => ({ x: 7, y: -3 }))), null);
  const points = throws({ kind: "circular", radius: 20 }, 20);
  points[8] = { x: NaN, y: 0 };
  assert.equal(F.fit(points), null);
  points[8] = null;
  assert.equal(F.fit(points), null);
});

test("circular records retain the simpler model with an unconstrained mean", () => {
  const result = F.fit(throws({ kind: "circular", radius: 25 }, 512, 7, -11));
  assert.equal(result.config.kind, "circular");
  close(result.config.radius, 25, 1);
  close(result.config.biasX, 7, 0.4);
  close(result.config.biasY, -11, 0.4);
  assert.equal(result.count, 512);
  assert.equal(result.config.anchor, "mean");
  assert.equal(result.floorApplied, false);
});

test("a rotated ellipse recovers principal axes and updates linked radius", () => {
  const result = F.fit(throws({ kind: "elliptical", radius: 30, ratio: 3, angle: 28 }, 512, -4, 9));
  assert.equal(result.config.kind, "elliptical");
  close(result.config.ratio, 3, 0.12);
  close(result.config.angle, 28, 1);
  close(result.config.radius, 30, 1);
  const restored = D.make(result.config);
  close(restored.sx, result.sx, 1e-9);
  close(restored.sy, result.sy, 1e-9);
  close(result.config.biasX, -4, 0.4);
  close(result.config.biasY, 9, 0.6);
});

test("likelihood and BIC identify a strong downward skew", () => {
  const result = F.fit(throws({ kind: "skew", radius: 25, ratio: 2, skew: 8, angle: 0 }, 512, 5, -8));
  assert.equal(result.config.kind, "skew");
  assert.ok(result.config.skew >= 4);
  close(result.config.ratio, 2, 0.15);
  close(result.config.radius, 25, 1);
  close(result.config.biasX, 5, 0.4);
  close(result.config.biasY, -8, 0.6);
  const restored = D.make(result.config);
  close(restored.sx, result.sx, 1e-9);
  close(restored.sy, result.sy, 1e-9);
  assert.ok(result.candidates.every(candidate => candidate.bic >= result.bic));
});

test("progressive fitting uses every recorded point and can change model", () => {
  const initial = Array.from({ length: 12 }, (_, i) => ({ x: 20 * Math.cos(i * Math.PI / 6), y: 20 * Math.sin(i * Math.PI / 6) }));
  const first = F.fit(initial);
  assert.equal(first.config.kind, "circular");
  const later = initial.concat(throws({ kind: "elliptical", radius: 30, ratio: 4, angle: 20 }, 256, 8, -5));
  const updated = F.fit(later);
  assert.equal(updated.config.kind, "elliptical");
  assert.equal(updated.count, later.length);
  const meanX = later.reduce((total, point) => total + point.x, 0) / later.length;
  const meanY = later.reduce((total, point) => total + point.y, 0) / later.length;
  close(updated.config.biasX, meanX, 1e-12);
  close(updated.config.biasY, meanY, 1e-12);
});

test("singular, tiny and extreme groups produce finite bounded confidence", () => {
  const line = Array.from({ length: 40 }, (_, i) => ({ x: i - 20, y: 2 * (i - 20) }));
  const singular = F.fit(line);
  assert.equal(singular.config.kind, "elliptical");
  assert.ok(singular.sx >= 0.5);
  assert.equal(singular.floorApplied, true);
  assert.equal(singular.resolutionFloor, 0.5);
  const tiny = F.fit(line.map(point => ({ x: point.x * 1e-10, y: point.y * 1e-10 })));
  assert.equal(tiny.floorApplied, true);
  assert.ok(tiny.sx >= 0.5);
  const extreme = F.fit(line.map(point => ({ x: 1e150 + point.x * 1e140, y: -1e150 + point.y * 1e140 })));
  assert.ok(Number.isFinite(extreme.config.radius));
  assert.ok(Number.isFinite(extreme.bic));
  assert.ok(extreme.sx >= extreme.effectiveFloor);
});
