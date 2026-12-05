// SPDX-License-Identifier: MPL-2.0
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/model.js");
require("../src/visit.js");
require("../src/checkout.js");

const C = globalThis.DartsCheckout;

test("double-out ends only on a double or inner bull", () => {
  assert.deepEqual(C.advance(32, 2, "D16", 32), { remaining: 0, darts: 1, status: "checkout" });
  assert.deepEqual(C.advance(50, 1, "IB", 50), { remaining: 0, darts: 0, status: "checkout" });
  assert.deepEqual(C.advance(25, 1, "OB", 25), { remaining: 25, darts: 0, status: "bust" });
  assert.deepEqual(C.advance(32, 1, "S16", 32), { remaining: 16, darts: 0, status: "end" });
});

test("busts restore the visit start for overscores, leaves of one, and non-double zero", () => {
  for (const field of ["T20", "S1", "S16"]) {
    const remaining = field === "S16" ? 16 : field === "S1" ? 2 : 40;
    const start = 170;
    assert.deepEqual(C.advance(remaining, 2, field, start), { remaining: start, darts: 0, status: "bust" });
  }
  assert.deepEqual(C.advance(40, 3, "S20", 40), { remaining: 20, darts: 2, status: "playing" });
  assert.deepEqual(C.advance(40, 3, "Miss", 40), { remaining: 40, darts: 2, status: "playing" });
});

test("impossible double-out totals have no recommended aim", () => {
  for (const [remaining, darts] of [[169, 3], [168, 3], [3, 1]]) {
    const result = C.plan({ kind: "circular", radius: 25 }, remaining, darts);
    assert.equal(result.aim, null, `${remaining} in ${darts} darts`);
    assert.equal(result.probability, 0);
  }
  assert.throws(() => C.plan({ kind: "circular", radius: 25 }, 32, 0), RangeError);
});

test("planner returns a legal aim, a bounded probability, and likely follow-ups", () => {
  const result = C.plan({ kind: "circular", radius: 8 }, 32, 2);
  assert.ok(result.aim);
  assert.ok(result.probability > 0 && result.probability <= 1);
  assert.ok(result.followups.length > 0);
  assert.ok(result.followups.length <= 12);
  assert.ok(result.followups.every(row => row.probability > 0));
  assert.ok(result.followups.filter(row => row.checkoutProbability === 0)
    .every(row => row.aim === null), "zero-probability continuations have no recommended aim");
  assert.ok(result.approximation.samplesPerAim >= 1000);
});

test("biased models search translated bed centers for narrow measured spreads", () => {
  const biasX = 15;
  const result = C.plan({ kind: "circular", radius: 2, biasX }, 32, 1);
  const compensatedTarget = { x: result.aim.x + biasX, y: result.aim.y };
  assert.equal(globalThis.DartsModel.board(compensatedTarget.x, compensatedTarget.y).label, "D16");
  assert.equal(result.aim.label, "Outside board");
  assert.equal(result.aim.landingLabel, "D16");
  assert.ok(result.aim.x < -145, "the aim shifts left to compensate for positive horizontal bias");
  assert.ok(Math.abs(Math.hypot(compensatedTarget.x, compensatedTarget.y) - 166) < 2);
  assert.ok(result.approximation.candidateAims > 438, "bias compensation adds translated candidate points");
});

test("board singles use the prefixed field tokens expected by the checkout engine", () => {
  assert.equal(globalThis.DartsModel.board(0, 60).label, "S20");
  assert.equal(globalThis.DartsModel.board(0, 130).label, "S20");
});

test("a 170 finish accounts for both remaining darts and loses the finish on a single", () => {
  const plan = C.plan({kind: "circular", radius: 2}, 170, 3);
  assert.equal(plan.aim.label, "T20");
  const treble = plan.followups.find(outcome => outcome.field === "T20");
  const single = plan.followups.find(outcome => outcome.field === "S20");
  assert.equal(treble.remaining, 110);
  assert.equal(treble.aim.label, "T20");
  assert.ok(treble.checkoutProbability > 0.9);
  assert.equal(single.remaining, 150);
  assert.equal(single.aim, null);
  assert.equal(single.checkoutProbability, 0);
  assert.ok(Math.abs(plan.probability - treble.probability * treble.checkoutProbability) < 1e-12);
});

test("broad spreads use field quadrature to retain rare double outcomes", () => {
  const result = C.plan({ kind: "circular", radius: 200 }, 32, 2);
  assert.ok(result.aim);
  assert.equal(result.approximation.method, "quadrature");
  assert.ok(result.probability > 0);
  assert.ok(result.approximation.estimatedFieldIntegrationError < 1e-6);
});

