// SPDX-License-Identifier: MPL-2.0
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/model.js");
require("../src/visit.js");
const D = globalThis.DartsModel;
const V = globalThis.DartsVisit;

function close(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} versus ${expected}`);
}

function total(probabilities) {
  return Array.from(probabilities.values()).reduce((sum, probability) => sum + probability, 0);
}

test("Halton offsets are deterministic, reusable and snapshot the model", () => {
  const model = D.make({ kind: "skew", radius: 25, ratio: 2, skew: 4, angle: 17, biasX: 3 });
  const first = V.offsets(model, 64);
  const second = V.offsets(model, 64);
  assert.deepEqual(first, second);
  assert.equal(first.count, 64);
  model.biasX = 100;
  assert.equal(first.model.biasX, 3);
  const before = JSON.stringify(first);
  V.at(first, 0, 100);
  V.fields(first, -10, -95);
  assert.equal(JSON.stringify(first), before);
  assert.throws(() => V.offsets(model, 0), RangeError);
  assert.throws(() => V.offsets(model, 1.5), RangeError);
});

test("fields distinguish each scoring region and preserve misses", () => {
  const fields = V.fields([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 0, y: 103.4 }, { x: 0, y: 166 }, { x: 0, y: 60 }, { x: 500, y: 500 }], 0, 0);
  assert.equal(fields.size, 63);
  for (const label of ["IB", "OB", "T20", "D20", "S20", "Miss"]) close(fields.get(label), 1 / 6);
  assert.equal(fields.get("T1"), 0);
  close(total(fields), 1);
});

test("certain trebles and certain misses produce exact visits", () => {
  const treble = V.at([{ x: 0, y: 103.4 }], 0, 0);
  assert.equal(treble.pmf.length, 181);
  assert.equal(treble.pmf[180], 1);
  assert.equal(treble.mean, 180);
  assert.equal(treble.median, 180);
  assert.equal(treble.ton, 1);
  assert.equal(treble.ton40, 1);
  const miss = V.at([{ x: 1000, y: 1000 }], 0, 0);
  assert.equal(miss.pmf[0], 1);
  assert.equal(miss.mean, 0);
  assert.equal(miss.median, 0);
  assert.equal(miss.ton, 0);
  assert.equal(miss.p180, 0);
});

test("visit convolution uses three independent darts and a lower discrete median", () => {
  const visit = V.at([{ x: 0, y: 103.4 }, { x: 500, y: 500 }], 0, 0);
  close(visit.pmf[0], 1 / 8);
  close(visit.pmf[60], 3 / 8);
  close(visit.pmf[120], 3 / 8);
  close(visit.pmf[180], 1 / 8);
  close(visit.mean, 90);
  assert.equal(visit.median, 60);
  close(visit.ton, 0.5);
  close(visit.ton40, 0.125);
  close(visit.p180, 0.125);
  close(visit.pmf.reduce((sum, probability) => sum + probability, 0), 1);
});

test("ton thresholds include scores exactly at 100 and 140", () => {
  const bullAndMiss = V.at([{ x: 0, y: 0 }, { x: 500, y: 500 }], 0, 0);
  close(bullAndMiss.pmf[100], 3 / 8);
  close(bullAndMiss.ton, 0.5);
  close(bullAndMiss.ton40, 0.125);
  const bullAndDouble20 = V.at([{ x: 0, y: 0 }, { x: 0, y: 166 }], 0, 0);
  close(bullAndDouble20.pmf[140], 3 / 8);
  close(bullAndDouble20.ton40, 0.5);
});

test("broad circular field probabilities agree with analytic ring probabilities", () => {
  const model = D.make({ kind: "circular", radius: 1000 });
  const samples = V.offsets(model, 16);
  const fields = V.fields(samples, 0, 0);
  const cdf = radius => -Math.expm1(-radius * radius / (2 * model.sx * model.sx));
  const r = D.radii;
  assert.equal(fields.method, "quadrature");
  close(fields.get("IB"), cdf(r.ib), 1e-12);
  close(fields.get("OB"), cdf(r.ob) - cdf(r.ib), 1e-12);
  close(fields.get("T20"), (cdf(r.to) - cdf(r.ti)) / 20, 1e-12);
  close(fields.get("D1"), (cdf(r.do) - cdf(r.di)) / 20, 1e-12);
  close(fields.get("Miss"), 1 - cdf(r.do), 1e-12);
  close(total(fields), 1, 1e-12);
  assert.ok(fields.get("T20") > 0);
  assert.ok(V.at(samples, 0, 0).p180 > 0);
});

test("rotated broad skew fields agree with independent expected-score integration", () => {
  const model = D.make({ kind: "skew", radius: 170, ratio: 0.15, skew: 8, angle: 37, anchor: "mode", biasX: 5, biasY: -10 });
  const samples = V.offsets(model, 64);
  const visit = V.at(samples, -20, 101);
  close(visit.mean, 3 * D.expected(model, -20, 101), 3e-6);
  close(visit.pmf.reduce((sum, probability) => sum + probability, 0), 1, 1e-12);
  assert.ok(visit.estimatedFieldError < 1e-6);
  assert.equal(visit.sampleCount, null);
});

test("field and visit requests reject missing samples and nonfinite aim", () => {
  assert.throws(() => V.fields([], 0, 0), RangeError);
  assert.throws(() => V.at([{ x: 0, y: 0 }], NaN, 0), RangeError);
});

test("integrated medium-spread visits resolve the median independently of sample count", () => {
  const model = D.make({ kind: "circular", radius: 20 });
  const samples = V.offsets(model, 16);
  const direct = V.integratedAt(model, 0, 112);
  const requested = V.at(samples, 0, 112, { quadrature: true });
  assert.equal(direct.median, 55);
  assert.equal(requested.median, 55);
  assert.equal(requested.method, "quadrature");
  close(direct.mean, 3 * D.expected(model, 0, 112), 1e-6);
  close(direct.ton, requested.ton, 1e-14);
  close(direct.pmf.slice(0, 55).reduce((sum, p) => sum + p, 0), 0.4758675343947893, 1e-8);
  assert.ok(direct.pmf.slice(0, 56).reduce((sum, p) => sum + p, 0) > 0.502);
  assert.equal(V.at(samples, 0, 112).method, "halton");
});

test("medium anisotropy and skew integration agree with independent scoring integration", () => {
  const configs = [
    { kind: "elliptical", radius: 40, ratio: 6, angle: 73, biasX: 4, biasY: -3 },
    { kind: "skew", radius: 40, ratio: 0.15, skew: 8, angle: 45, anchor: "mode" }
  ];
  for (const config of configs) {
    const model = D.make(config);
    assert.ok(Math.min(model.sx, model.sy) >= 8);
    for (const [x, y] of [[0, 0], [6.35, 0], [0, 112]]) {
      const visit = V.integratedAt(model, x, y);
      close(visit.mean, 3 * D.expected(model, x, y), 2e-6);
      close(visit.pmf.reduce((sum, p) => sum + p, 0), 1, 1e-12);
      assert.ok(visit.estimatedFieldError < 2e-7);
    }
  }
});

test("localized narrow densities remain resolved inside bulls and across sector boundaries", () => {
  const model = D.make({ kind: "circular", radius: 1 });
  const boundaryAngle = Math.PI / 20;
  const aims = [[0, 0], [6.35, 0], [1, 1], [0, 60], [60 * Math.sin(boundaryAngle), 60 * Math.cos(boundaryAngle)]];
  for (const [x, y] of aims) {
    const visit = V.integratedAt(model, x, y);
    close(visit.mean, 3 * D.expected(model, x, y), 2e-6);
    assert.ok(visit.estimatedFieldError < 1e-7);
  }
  const bull = V.integratedAt(model, 0, 0);
  assert.equal(bull.median, 150);
  assert.ok(bull.pmf[150] > 0.99999999999);
});
