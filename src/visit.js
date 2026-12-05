// SPDX-License-Identifier: MPL-2.0
(function (root) {
  "use strict";

  const FIELD_LABELS = ["Miss", "IB", "OB"];
  for (let number = 1; number <= 20; number++) FIELD_LABELS.push("S" + number, "D" + number, "T" + number);
  const GL4 = {
    nodes: [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526],
    weights: [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538]
  };
  const GL8 = {
    nodes: [-0.9602898564975363, -0.7966664774136267, -0.5255324099163290, -0.1834346424956498,
      0.1834346424956498, 0.5255324099163290, 0.7966664774136267, 0.9602898564975363],
    weights: [0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.3626837833783620,
      0.3626837833783620, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763]
  };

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

  function offsets(model, count = 8192) {
    if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("Sample count must be a positive integer");
    const snapshot = Object.freeze({ ...model });
    const result = Array.from({ length: count }, (_, i) => root.DartsModel.sample(snapshot, radicalInverse(i + 1, 2), radicalInverse(i + 1, 3)));
    Object.defineProperties(result, { model: { value: snapshot }, count: { value: count } });
    return result;
  }

  function labelOf(field) {
    if (field.group === "IB" || field.group === "OB") return field.group;
    if (field.group === "miss" || field.score === 0) return "Miss";
    return field.label;
  }

  function emptyFields() {
    return new Map(FIELD_LABELS.map(label => [label, 0]));
  }

  function regionIntegral(model, x, y, inner, outer, start, end, rule) {
    const radialHalf = (outer - inner) / 2;
    const radialMiddle = (outer + inner) / 2;
    const angularHalf = (end - start) / 2;
    const angularMiddle = (end + start) / 2;
    let probability = 0;
    for (let i = 0; i < rule.nodes.length; i++) {
      const theta = angularMiddle + angularHalf * rule.nodes[i];
      const cosine = Math.cos(theta);
      const sine = Math.sin(theta);
      let radialProbability = 0;
      for (let j = 0; j < rule.nodes.length; j++) {
        const radius = radialMiddle + radialHalf * rule.nodes[j];
        radialProbability += rule.weights[j] * radius * root.DartsModel.density(model, radius * cosine - x, radius * sine - y);
      }
      probability += rule.weights[i] * radialProbability;
    }
    return probability * radialHalf * angularHalf;
  }

  function axisBounds(inner, outer, start, end) {
    const values = [inner * Math.cos(start), outer * Math.cos(start), inner * Math.cos(end), outer * Math.cos(end)];
    for (let multiple = Math.ceil(start / Math.PI); multiple <= Math.floor(end / Math.PI); multiple++) {
      values.push(inner * Math.cos(multiple * Math.PI), outer * Math.cos(multiple * Math.PI));
    }
    return { low: Math.min(...values), high: Math.max(...values) };
  }

  function integrateRegion(model, x, y, inner, outer, start, end, tolerance, depth, context) {
    const localStart = start - model.angle * Math.PI / 180;
    const localEnd = end - model.angle * Math.PI / 180;
    const horizontal = axisBounds(inner, outer, localStart, localEnd);
    const vertical = axisBounds(inner, outer, localStart - Math.PI / 2, localEnd - Math.PI / 2);
    if (horizontal.high < context.left || horizontal.low > context.right || vertical.high < context.bottom || vertical.low > context.top) {
      return { probability: 0, error: 0 };
    }
    // A wide scoring zone can contain a narrow density peak between all the
    // quadrature nodes. Split by physical size before relying on an error test.
    const cellTooLarge = Math.max(outer - inner, outer * (end - start)) > context.maxCell;
    let fine;
    let error;
    if (!cellTooLarge || depth === 0) {
      fine = regionIntegral(model, x, y, inner, outer, start, end, GL8);
      const coarse = regionIntegral(model, x, y, inner, outer, start, end, GL4);
      error = Math.abs(fine - coarse);
      if (error <= tolerance || depth === 0) return { probability: fine, error };
    }
    const splitRadius = outer - inner > (end - start) * outer;
    let first;
    let second;
    if (splitRadius) {
      const middle = (inner + outer) / 2;
      first = integrateRegion(model, x, y, inner, middle, start, end, tolerance / 2, depth - 1, context);
      second = integrateRegion(model, x, y, middle, outer, start, end, tolerance / 2, depth - 1, context);
    } else {
      const middle = (start + end) / 2;
      first = integrateRegion(model, x, y, inner, outer, start, middle, tolerance / 2, depth - 1, context);
      second = integrateRegion(model, x, y, inner, outer, middle, end, tolerance / 2, depth - 1, context);
    }
    return { probability: first.probability + second.probability, error: first.error + second.error };
  }

  function integratedFields(model, x, y) {
    const result = emptyFields();
    const r = root.DartsModel.radii;
    const centreX = model.cos * (x + model.meanX) + model.sin * (y + model.meanY);
    const centreY = -model.sin * (x + model.meanX) + model.cos * (y + model.meanY);
    const context = { maxCell: 4 * Math.min(model.sx, model.sy),
      left: centreX - 10 * model.sx, right: centreX + 10 * model.sx,
      bottom: centreY - 14 * model.sy, top: centreY + 14 * model.sy };
    let total = 0;
    let estimatedError = 0;
    function add(label, inner, outer, start, end) {
      const integral = integrateRegion(model, x, y, inner, outer, start, end, 2e-9, 16, context);
      result.set(label, result.get(label) + integral.probability);
      total += integral.probability;
      estimatedError += integral.error;
    }
    add("IB", 0, r.ib, 0, 2 * Math.PI);
    add("OB", r.ib, r.ob, 0, 2 * Math.PI);
    root.DartsModel.sectors.forEach((number, i) => {
      const middle = Math.PI / 2 - i * Math.PI / 10;
      const start = middle - Math.PI / 20;
      const end = middle + Math.PI / 20;
      add("S" + number, r.ob, r.ti, start, end);
      add("T" + number, r.ti, r.to, start, end);
      add("S" + number, r.to, r.di, start, end);
      add("D" + number, r.di, r.do, start, end);
    });
    // Broad-spread integration leaves the remaining probability outside the
    // scoring board. It never conditions the distribution on hitting the board.
    result.set("Miss", Math.max(0, 1 - total));
    if (total > 1) for (const [label, probability] of result) result.set(label, probability / total);
    result.method = "quadrature";
    result.estimatedError = estimatedError;
    return result;
  }

  function fields(samples, x, y, options = {}) {
    if (!samples || !samples.length) throw new RangeError("At least one sample offset is required");
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError("Aim coordinates must be finite");
    const model = samples.model;
    if (model && (options.quadrature || model.radius >= 170 && Math.min(model.sx, model.sy) >= 15)) {
      return integratedFields(model, x, y);
    }
    const result = emptyFields();
    for (const point of samples) {
      const label = labelOf(root.DartsModel.board(x + point.x, y + point.y));
      result.set(label, result.get(label) + 1 / samples.length);
    }
    result.method = "halton";
    result.sampleCount = samples.length;
    result.estimatedError = null;
    return result;
  }

  function scoreOf(label) {
    if (label === "IB") return 50;
    if (label === "OB") return 25;
    if (label === "Miss") return 0;
    return Number(label.slice(1)) * (label[0] === "T" ? 3 : label[0] === "D" ? 2 : 1);
  }

  function visitFromFields(probabilities) {
    const one = new Float64Array(61);
    for (const [label, probability] of probabilities) one[scoreOf(label)] += probability;
    const support = [];
    for (let score = 0; score <= 60; score++) if (one[score] > 0) support.push(score);
    const two = new Float64Array(121);
    for (const first of support) for (const second of support) two[first + second] += one[first] * one[second];
    const pmf = new Float64Array(181);
    for (let subtotal = 0; subtotal <= 120; subtotal++) {
      if (two[subtotal] === 0) continue;
      for (const score of support) pmf[subtotal + score] += two[subtotal] * one[score];
    }
    let cumulative = 0;
    let median = null;
    let mean = 0;
    let ton = 0;
    let ton40 = 0;
    for (let score = 0; score <= 180; score++) {
      cumulative += pmf[score];
      if (median === null && cumulative >= 0.5 - 1e-14) median = score;
      mean += score * pmf[score];
      if (score >= 100) ton += pmf[score];
      if (score >= 140) ton40 += pmf[score];
    }
    return { pmf, median, mean, ton, ton40, p180: pmf[180], method: probabilities.method,
      sampleCount: probabilities.sampleCount ?? null, estimatedFieldError: probabilities.estimatedError };
  }

  function at(samples, x, y, options = {}) {
    return visitFromFields(fields(samples, x, y, options));
  }

  function integratedAt(model, x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError("Aim coordinates must be finite");
    return visitFromFields(integratedFields(model, x, y));
  }

  root.DartsVisit = { offsets, fields, at, integratedAt,
    method: "Halton bases 2 and 3 estimate one-dart field probabilities from reusable landing offsets. Three independent darts use the exact discrete convolution of that estimated distribution. For R50 of at least 170 mm and both axis SDs of at least 15 mm, adaptive polar Gauss quadrature estimates field probabilities directly, preserving rare scoring events. integratedAt(model,x,y), or at/fields with {quadrature:true}, requests integration for other spreads. Regions split by physical size before error testing to resolve localized density peaks. Integration omits remote cells beyond 10 horizontal and 14 vertical local-axis SDs about the mean. Quadrature error estimates compare orders 4 and 8 and are not rigorous bounds. QMC zero frequencies do not prove zero probability, and repeated darts are assumed independent with unchanged aim and spread." };
})(globalThis);
