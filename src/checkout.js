// SPDX-License-Identifier: MPL-2.0
(function (root) {
  "use strict";

  const SAMPLE_COUNT = 8192;
  const GRID_STEP_MM = 30;
  const BOARD_RADIUS_MM = 170;
  const AIM_RADIUS_MM = 185;
  const FOLLOWUP_LIMIT = 12;
  const attainableScores = [...new Set([0, ...Array.from({ length: 20 }, (_, index) => index + 1),
    ...Array.from({ length: 20 }, (_, index) => 2 * (index + 1)),
    ...Array.from({ length: 20 }, (_, index) => 3 * (index + 1)), 25, 50])];
  // A visit ends on a double. Prepend any legal scoring dart to a shorter
  // finish; including zero covers finishes in fewer than the available darts.
  const finishable = [new Set(), new Set([50, ...Array.from({length: 20}, (_, i) => 2 * (i + 1))])];
  for (let darts = 2; darts <= 3; darts++) {
    const scores = new Set();
    for (const left of finishable[darts - 1]) for (const hit of attainableScores) scores.add(left + hit);
    finishable.push(scores);
  }

  function parseField(field) {
    if (typeof field !== "string") throw new TypeError("Field must be a string token");
    const token = field.trim().toUpperCase();
    if (token === "MISS") return { score: 0, isDouble: false, token: "Miss" };
    if (token === "IB" || token === "INNER BULL") return { score: 50, isDouble: true, token: "IB" };
    if (token === "OB" || token === "OUTER BULL") return { score: 25, isDouble: false, token: "OB" };
    const match = /^([SDT])(\d{1,2})$/.exec(token);
    if (!match) throw new RangeError("Unknown field token: " + field);
    const number = Number(match[2]);
    if (number < 1 || number > 20) throw new RangeError("Field number must be from 1 to 20");
    const multiplier = match[1] === "D" ? 2 : match[1] === "T" ? 3 : 1;
    return { score: multiplier * number, isDouble: match[1] === "D", token: token };
  }

  function advance(remaining, darts, field, startOfVisit) {
    if (!Number.isInteger(remaining) || remaining < 0 || !Number.isInteger(darts) || darts < 1 || darts > 3) {
      throw new RangeError("Remaining score and darts must be valid integers");
    }
    if (!Number.isInteger(startOfVisit) || startOfVisit < 0) {
      throw new RangeError("Start of visit must be a non-negative integer");
    }

    return afterHit(remaining, darts, parseField(field), startOfVisit);
  }

  function afterHit(remaining, darts, hit, startOfVisit) {
    const left = remaining - hit.score;
    if (hit.isDouble && left === 0) return { remaining: 0, darts: darts - 1, status: "checkout" };
    if (left < 0 || left === 1 || left === 0) return { remaining: startOfVisit, darts: 0, status: "bust" };
    const dartsLeft = darts - 1;
    return { remaining: left, darts: dartsLeft, status: dartsLeft === 0 ? "end" : "playing" };
  }

  function makeCandidates(meanX = 0, meanY = 0) {
    const points = new Map();
    function add(x, y) {
      if (Math.hypot(x, y) > AIM_RADIUS_MM) return;
      const key = Math.round(x * 10) + ":" + Math.round(y * 10);
      if (!points.has(key)) points.set(key, { x, y });
    }
    for (let y = -AIM_RADIUS_MM; y <= AIM_RADIUS_MM; y += GRID_STEP_MM) {
      for (let x = -AIM_RADIUS_MM; x <= AIM_RADIUS_MM; x += GRID_STEP_MM) add(x, y);
    }
    const radii = [0, 11, 40, 60, 95, 103.4, 107.4, 120, 134.7, 150, 166, 170, 180];
    for (let sector = 0; sector < 20; sector++) {
      const center = Math.PI / 2 - sector * Math.PI / 10;
      for (const radius of radii) {
        add(radius * Math.cos(center), radius * Math.sin(center));
      }
      for (const offset of [-0.045, 0.045]) {
        const angle = center + offset;
        add(166 * Math.cos(angle), 166 * Math.sin(angle));
        add(103.4 * Math.cos(angle), 103.4 * Math.sin(angle));
      }
    }
    if (meanX !== 0 || meanY !== 0) {
      for (const point of [...points.values()]) add(point.x - meanX, point.y - meanY);
    }
    return [...points.values()];
  }

  function distribution(aim, samples) {
    const counts = new Map();
    const fields = root.DartsVisit.fields(samples, aim.x, aim.y);
    counts.method = fields.method;
    counts.estimatedError = fields.estimatedError ?? null;
    for (const [field, probability] of fields) {
      if (probability <= 0) continue;
      const hit = parseField(field);
      counts.set(field, { probability, score: hit.score, isDouble: hit.isDouble });
    }
    return counts;
  }

  function labelAim(point, model) {
    const physicalField = root.DartsModel.board(point.x, point.y);
    const targetX = point.x + (model.meanX || 0);
    const targetY = point.y + (model.meanY || 0);
    const landingField = root.DartsModel.board(targetX, targetY);
    return {
      label: Math.hypot(point.x, point.y) > BOARD_RADIUS_MM ? "Outside board" : physicalField.label,
      landingLabel: Math.hypot(targetX, targetY) > BOARD_RADIUS_MM ? "Outside board" : landingField.label
    };
  }

  function plan(config, remaining, darts) {
    if (!root.DartsModel || !root.DartsVisit) throw new Error("DartsModel and DartsVisit must be loaded before DartsCheckout");
    if (!Number.isInteger(remaining) || remaining < 2) throw new RangeError("Checkout score must be at least 2");
    if (!Number.isInteger(darts) || darts < 1 || darts > 3) throw new RangeError("Darts must be from 1 to 3");
    const model = root.DartsModel.make(config || { kind: "circular", radius: 25 });
    const candidates = makeCandidates(model.meanX || 0, model.meanY || 0);
    if (!finishable[darts].has(remaining)) {
      return { aim: null, probability: 0, followups: [],
        approximation: { method: "No probability evaluation for mathematically impossible totals",
          samplesPerAim: null, candidateAims: candidates.length,
          nominalGridSpacingMm: GRID_STEP_MM, aimSearchRadiusMm: AIM_RADIUS_MM,
          probabilityResolution: null,
          note: "No legal double-out checkout sequence exists within the requested darts." } };
    }
    const actionCache = new Map();
    const memo = new Map();
    const initialRemaining = remaining;
    const samples = root.DartsVisit.offsets(model, SAMPLE_COUNT);

    function outcomesFor(point) {
      const key = point.x.toFixed(1) + ":" + point.y.toFixed(1);
      if (!actionCache.has(key)) actionCache.set(key, distribution(point, samples));
      return actionCache.get(key);
    }

    function solve(score, dartsLeft) {
      if (!finishable[dartsLeft].has(score)) {
        return { probability: 0, aim: null, branches: [] };
      }
      const key = score + ":" + dartsLeft;
      if (memo.has(key)) return memo.get(key);
      let best = { probability: -1, aim: null, branches: [] };
      for (const point of candidates) {
        const outcomes = outcomesFor(point);
        let probability = 0;
        for (const outcome of outcomes.values()) {
          const next = afterHit(score, dartsLeft, outcome, initialRemaining);
          if (next.status === "checkout") probability += outcome.probability;
          else if (next.status === "playing") probability += outcome.probability * solve(next.remaining, next.darts).probability;
        }
        if (probability > best.probability) best = { probability, aim: point, branches: outcomes };
      }
      memo.set(key, best);
      return best;
    }

    const best = solve(remaining, darts);
    if (!best.aim || best.probability <= 0) {
      return { aim: null, probability: 0, followups: [], approximation: {
        method: "Halton quasi-Monte Carlo with empirical field probabilities",
        samplesPerAim: SAMPLE_COUNT, candidateAims: candidates.length,
        nominalGridSpacingMm: GRID_STEP_MM, aimSearchRadiusMm: AIM_RADIUS_MM,
        probabilityResolution: 1 / SAMPLE_COUNT,
        note: "No legal checkout outcome appeared in the sampled aim candidates. Increase sampling for very low-probability spreads."
      } };
    }
    const followups = [];
    for (const [field, outcome] of best.branches) {
      const next = advance(remaining, darts, field, initialRemaining);
      if (next.status === "checkout" || next.status === "bust" || next.status === "end") {
        followups.push({ field, probability: outcome.probability, remaining: next.remaining, status: next.status });
      } else {
        const continuation = solve(next.remaining, next.darts);
        followups.push({ field, probability: outcome.probability, remaining: next.remaining,
          status: next.status, aim: continuation.probability > 0 && continuation.aim
            ? { ...continuation.aim, ...labelAim(continuation.aim, model) } : null,
          checkoutProbability: continuation.probability });
      }
    }
    followups.sort((a, b) => b.probability - a.probability || a.field.localeCompare(b.field));
    return {
      aim: { ...best.aim, ...labelAim(best.aim, model) },
      probability: best.probability,
      followups: followups.slice(0, FOLLOWUP_LIMIT),
      approximation: {
        method: best.branches.method,
        samplesPerAim: best.branches.method === "halton" ? SAMPLE_COUNT : null,
        candidateAims: candidates.length,
        nominalGridSpacingMm: GRID_STEP_MM,
        aimSearchRadiusMm: AIM_RADIUS_MM,
        maximumAimRadiusMm: AIM_RADIUS_MM,
        outsideSearchLimit: "Aims beyond 185 mm from the board center are excluded.",
        probabilityResolution: best.branches.method === "halton" ? 1 / SAMPLE_COUNT : null,
        estimatedFieldIntegrationError: best.branches.estimatedError,
        note: "Aim search uses a 30 mm grid and scoring-field centers, with additional points near triple and double targets. Halton field probabilities have finite sample error. Quadrature error estimates are not rigorous bounds."
      }
    };
  }

  root.DartsCheckout = { plan, advance };
})(globalThis);
