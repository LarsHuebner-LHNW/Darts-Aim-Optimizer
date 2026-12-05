// SPDX-License-Identifier: MPL-2.0
/* Expected-score maps use a zero-padded cross-correlation in millimetres. */
(function (root) {
  "use strict";

  const cache = new Map();

  function fft(real, imaginary, inverse) {
    const length = real.length;
    for (let index = 1, reversed = 0; index < length; index++) {
      let bit = length >> 1;
      for (; reversed & bit; bit >>= 1) reversed ^= bit;
      reversed ^= bit;
      if (index < reversed) {
        [real[index], real[reversed]] = [real[reversed], real[index]];
        [imaginary[index], imaginary[reversed]] = [imaginary[reversed], imaginary[index]];
      }
    }
    for (let width = 2; width <= length; width *= 2) {
      const phase = (inverse ? 2 : -2) * Math.PI / width;
      const phaseReal = Math.cos(phase);
      const phaseImaginary = Math.sin(phase);
      for (let start = 0; start < length; start += width) {
        let weightReal = 1;
        let weightImaginary = 0;
        for (let offset = 0; offset < width / 2; offset++) {
          const even = start + offset;
          const odd = even + width / 2;
          const oddReal = real[odd] * weightReal - imaginary[odd] * weightImaginary;
          const oddImaginary = real[odd] * weightImaginary + imaginary[odd] * weightReal;
          real[odd] = real[even] - oddReal;
          imaginary[odd] = imaginary[even] - oddImaginary;
          real[even] += oddReal;
          imaginary[even] += oddImaginary;
          const nextReal = weightReal * phaseReal - weightImaginary * phaseImaginary;
          weightImaginary = weightReal * phaseImaginary + weightImaginary * phaseReal;
          weightReal = nextReal;
        }
      }
    }
    if (inverse) {
      for (let index = 0; index < length; index++) {
        real[index] /= length;
        imaginary[index] /= length;
      }
    }
  }

  function fft2(real, imaginary, length, inverse) {
    const rowReal = new Float64Array(length);
    const rowImaginary = new Float64Array(length);
    for (let row = 0; row < length; row++) {
      const start = row * length;
      rowReal.set(real.subarray(start, start + length));
      rowImaginary.set(imaginary.subarray(start, start + length));
      fft(rowReal, rowImaginary, inverse);
      real.set(rowReal, start);
      imaginary.set(rowImaginary, start);
    }
    for (let column = 0; column < length; column++) {
      for (let row = 0; row < length; row++) {
        rowReal[row] = real[row * length + column];
        rowImaginary[row] = imaginary[row * length + column];
      }
      fft(rowReal, rowImaginary, inverse);
      for (let row = 0; row < length; row++) {
        real[row * length + column] = rowReal[row];
        imaginary[row * length + column] = rowImaginary[row];
      }
    }
  }

  function boardTransform(step) {
    if (cache.has(step)) return cache.get(step);
    const model = root.DartsModel;
    const extent = Math.ceil(171 / step);
    let length = 1;
    while (length < extent * 4 + 1) length *= 2;
    const real = new Float64Array(length * length);
    const imaginary = new Float64Array(length * length);
    const samples = 6;
    for (let y = -extent; y <= extent; y++) {
      for (let x = -extent; x <= extent; x++) {
        let total = 0;
        for (let sy = 0; sy < samples; sy++) {
          for (let sx = 0; sx < samples; sx++) {
            total += model.board(
              (x + (sx + 0.5) / samples - 0.5) * step,
              (y + (sy + 0.5) / samples - 0.5) * step
            ).score;
          }
        }
        real[((y + length) % length) * length + (x + length) % length] = total / (samples * samples);
      }
    }
    fft2(real, imaginary, length, false);
    const transform = { real, imaginary, length, extent };
    cache.set(step, transform);
    return transform;
  }

  function scoreMap(model, step) {
    const board = boardTransform(step);
    const { length, extent } = board;
    const real = new Float64Array(length * length);
    const imaginary = new Float64Array(length * length);
    const supportRadius = 16 * Math.max(model.sx, model.sy) / step;
    const biasX = (model.biasX ?? 0) / step;
    const biasY = (model.biasY ?? 0) / step;
    const minimumX = Math.max(-extent * 2, Math.floor(biasX - supportRadius));
    const maximumX = Math.min(extent * 2, Math.ceil(biasX + supportRadius));
    const minimumY = Math.max(-extent * 2, Math.floor(biasY - supportRadius));
    const maximumY = Math.min(extent * 2, Math.ceil(biasY + supportRadius));
    const kernelSamples = Math.min(model.sx, model.sy) < step * 0.8 ? 6 : 1;
    // Only offsets joining two points on the board can contribute. Padding prevents wraparound.
    for (let y = minimumY; y <= maximumY; y++) {
      for (let x = minimumX; x <= maximumX; x++) {
        let probability = 0;
        for (let sy = 0; sy < kernelSamples; sy++) {
          for (let sx = 0; sx < kernelSamples; sx++) {
            probability += root.DartsModel.density(model,
              (x + (sx + 0.5) / kernelSamples - 0.5) * step,
              (y + (sy + 0.5) / kernelSamples - 0.5) * step);
          }
        }
        real[((y + length) % length) * length + (x + length) % length] =
          probability * step * step / (kernelSamples * kernelSamples);
      }
    }
    fft2(real, imaginary, length, false);
    for (let index = 0; index < real.length; index++) {
      const kernelReal = real[index];
      const kernelImaginary = imaginary[index];
      real[index] = board.real[index] * kernelReal + board.imaginary[index] * kernelImaginary;
      imaginary[index] = board.imaginary[index] * kernelReal - board.real[index] * kernelImaginary;
    }
    fft2(real, imaginary, length, true);
    return { real, length, extent };
  }

  function search(config, options = {}) {
    const model = root.DartsModel.make(config);
    const step = options.step || 1;
    const map = scoreMap(model, step);
    return meanResults(model, map, step, options.count || 5);
  }

  function meanResults(model, map, step, count) {
    const best = new Map();
    for (let y = -map.extent; y <= map.extent; y++) {
      for (let x = -map.extent; x <= map.extent; x++) {
        const point = root.DartsModel.board(x * step, y * step);
        if (point.group === "miss") continue;
        const value = map.real[((y + map.length) % map.length) * map.length + (x + map.length) % map.length];
        const previous = best.get(point.group);
        if (!previous || value > previous.expected) {
          best.set(point.group, { x: x * step, y: y * step, group: point.group, label: point.label, expected: value });
        }
      }
    }
    const candidates = Array.from(best.values()).sort((a, b) => b.expected - a.expected);
    // The full map locates each group's optimum. Direct integration removes cell averaging bias
    // for every group and permits submillimetre aim coordinates. Tight spreads also
    // start from each bed's center to avoid raster phase choosing an arbitrary ridge point.
    const refined = candidates.map((candidate) => {
      let center = bedCenter(candidate);
      if (model.radius <= 10 && (model.biasX || model.biasY)) {
        const landingX = candidate.x + model.biasX;
        const landingY = candidate.y + model.biasY;
        const landing = root.DartsModel.board(landingX, landingY);
        if (landing.group !== "miss") {
          const landingCenter = bedCenter({ ...landing, x: landingX, y: landingY });
          const x = landingCenter.x - model.biasX;
          const y = landingCenter.y - model.biasY;
          if (root.DartsModel.board(x, y).group === candidate.group) center = { ...candidate, x, y };
        }
      }
      let winner = refine(model, candidate, step, center);
      if (model.radius <= 10) {
        const centered = refine(model, center, step, center);
        if (centered.expected > winner.expected + 0.000001 ||
            (Math.abs(centered.expected - winner.expected) <= 0.000001 &&
             Math.hypot(centered.x - center.x, centered.y - center.y) <
             Math.hypot(winner.x - center.x, winner.y - center.y))) {
          winner = centered;
        }
      }
      return winner;
    });
    refined.sort((a, b) => b.expected - a.expected);
    return refined.slice(0, count);
  }

  function bedCenter(candidate) {
    const model = root.DartsModel;
    const rings = model.radii;
    let radius;
    if (candidate.group === "IB") return { ...candidate, x: 0, y: 0 };
    if (candidate.group === "OB") return { ...candidate, x: 0, y: (rings.ib + rings.ob) / 2 };
    const distance = Math.hypot(candidate.x, candidate.y);
    if (candidate.label.startsWith("T")) radius = (rings.ti + rings.to) / 2;
    else if (candidate.label.startsWith("D")) radius = (rings.di + rings.do) / 2;
    else radius = distance < rings.ti ? (rings.ob + rings.ti) / 2 : (rings.to + rings.di) / 2;
    const index = model.sectors.indexOf(Number(candidate.group));
    const angle = Math.PI / 2 - index * Math.PI / 10;
    return { ...candidate, x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
  }

  function refine(model, candidate, step, center) {
    const evaluated = new Map();
    function evaluate(x, y) {
      const key = `${x},${y}`;
      if (!evaluated.has(key)) evaluated.set(key, root.DartsModel.expected(model, x, y, 0.0001));
      return evaluated.get(key);
    }
    let best = { ...candidate, expected: evaluate(candidate.x, candidate.y) };
    const minimumStep = model.radius <= 10 ? 1 / 128 : 0.125;
    const tieTolerance = model.radius <= 10 ? 1e-7 : 1e-10;
    for (let distance = step; distance >= minimumStep; distance /= 2) {
      let changed = true;
      let iterations = 0;
      while (changed && iterations++ < 8) {
        changed = false;
        const origin = best;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
          const x = origin.x + dx * distance;
          const y = origin.y + dy * distance;
          const point = root.DartsModel.board(x, y);
          if (point.group !== candidate.group) continue;
          const expected = evaluate(x, y);
          const closerToCenter = Math.hypot(x - center.x, y - center.y) <
            Math.hypot(best.x - center.x, best.y - center.y);
          if (expected > best.expected + tieTolerance ||
              (model.radius <= 10 && Math.abs(expected - best.expected) <= tieTolerance && closerToCenter)) {
            best = { x, y, group: point.group, label: point.label, expected };
            changed = true;
          }
        }
      }
    }
    best.expected = root.DartsModel.expected(model, best.x, best.y);
    return best;
  }

  function meanMap(config, results) {
    const model = root.DartsModel.make(config);
    return visitMeanMap(scoreMap(model, 1), results);
  }

  function visitMeanMap(grid, results) {
    const width = grid.extent * 2 + 1;
    const values = new Float32Array(width * width).fill(NaN);
    let maximum = 0;
    for (let y = -grid.extent; y <= grid.extent; y++) {
      for (let x = -grid.extent; x <= grid.extent; x++) {
        if (root.DartsModel.board(x, y).group === "miss") continue;
        const index = ((y + grid.length) % grid.length) * grid.length + (x + grid.length) % grid.length;
        const value = Math.max(0, Math.min(180, 3 * grid.real[index]));
        values[(y + grid.extent) * width + x + grid.extent] = value;
        maximum = Math.max(maximum, value);
      }
    }
    return { step: 1, extent: grid.extent, values,
      best: results?.length ? 3 * results[0].expected : maximum };
  }

  function objectiveValue(visit, objective, threshold) {
    if (objective === "median") return visit.median;
    if (threshold <= 0) return 1;
    let probability = 0;
    for (let score = Math.ceil(threshold); score <= 180; score++) probability += visit.pmf[score];
    return Math.max(0, Math.min(1, probability));
  }

  function uncertainty(visit, objective, threshold) {
    if (objective === "threshold" && threshold <= 0) return { error: 0, uncertain: false };
    const integrated = visit.method === "quadrature";
    const fieldError = visit.estimatedFieldError || 0;
    const count = visit.sampleCount || 1;
    const cdfError = Math.min(0.5, integrated ? 3 * fieldError : 3 / Math.sqrt(count));
    if (objective === "median") {
      let cumulative = 0;
      let lower = null;
      let upper = 180;
      for (let score = 0; score <= 180; score++) {
        cumulative += visit.pmf[score];
        if (lower === null && cumulative >= 0.5 - cdfError) lower = score;
        if (cumulative >= 0.5 + cdfError) { upper = score; break; }
      }
      const error = Math.max(visit.median - (lower ?? 0), upper - visit.median);
      return { error, uncertain: error > 0 };
    }
    const probability = objectiveValue(visit, objective, threshold);
    if (!integrated) {
      return { error: Math.min(1, 3 * Math.sqrt((probability * (1 - probability) + 1 / count) / count)), uncertain: false };
    }
    // At 180, only three treble20s contribute. Propagate field error through
    // that cube so an absolute probability floor does not erase rare events.
    if (threshold > 179) {
      const single = Math.cbrt(probability);
      return { error: Math.min(1, (single + fieldError) ** 3 - probability), uncertain: false };
    }
    return { error: Math.min(1, 3 * fieldError), uncertain: false };
  }

  function prefer(candidate, previous) {
    if (!previous) return true;
    const tolerance = Math.max(Math.abs(candidate.value), Math.abs(previous.value)) * 1e-10;
    if (Math.abs(candidate.value - previous.value) > tolerance) return candidate.value > previous.value;
    return candidate.expected > previous.expected;
  }

  function analyze(config, options = {}) {
    const objective = options.objective || "mean";
    if (!["mean", "median", "threshold"].includes(objective)) throw new RangeError("Unknown visit objective");
    const threshold = Number(options.threshold ?? 100);
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 180) throw new RangeError("Visit threshold must be between 0 and 180");
    const model = root.DartsModel.make(config);
    const integrated = Math.min(model.sx, model.sy) >= 8;
    options.onProgress?.(0);
    if (objective === "mean") {
      const grid = scoreMap(model, 1);
      options.onProgress?.(0.2);
      const results = meanResults(model, grid, 1, 5).map((point) => ({ ...point, value: 3 * point.expected }));
      const offsets = integrated ? null : root.DartsVisit.offsets(model, 32768);
      for (const point of results) point.visit = integrated ? root.DartsVisit.integratedAt(model, point.x, point.y) : root.DartsVisit.at(offsets, point.x, point.y);
      const map = visitMeanMap(grid, results);
      options.onProgress?.(1);
      return { results, map, best: map.best };
    }

    const step = options.mapStep ?? 4;
    if (!Number.isFinite(step) || step < 1 || step > 12) throw new RangeError("Visit map spacing must be between 1 and 12 mm");
    const coarseCount = Math.max(8192, options.mapSamples ?? options.coarseSamples ?? 8192);
    const fineCount = Math.max(coarseCount, options.refineSamples ?? 16384);
    const verifyCount = Math.max(fineCount, options.verifySamples ?? 32768);
    for (const count of [coarseCount, fineCount, verifyCount]) {
      if (!Number.isInteger(count) || count < 64 || count > 262144) throw new RangeError("Invalid visit sample count");
    }
    const coarse = integrated ? null : root.DartsVisit.offsets(model, coarseCount);
    const fine = integrated ? null : root.DartsVisit.offsets(model, fineCount);
    const verification = integrated ? null : root.DartsVisit.offsets(model, verifyCount);
    const extent = Math.ceil(170 / step);
    const width = extent * 2 + 1;
    const values = new Float32Array(width * width).fill(NaN);
    const errors = new Float32Array(width * width).fill(NaN);
    const uncertain = new Uint8Array(width * width);
    const seeds = new Map();
    const evaluated = new Map();

    function evaluate(offsets, x, y, precise) {
      const field = root.DartsModel.board(x, y);
      if (field.group === "miss") return null;
      const key = `${integrated ? "q" : offsets.count}:${x},${y}`;
      let visit = evaluated.get(key);
      if (!visit) {
        visit = integrated ? root.DartsVisit.integratedAt(model, x, y) : root.DartsVisit.at(offsets, x, y);
        evaluated.set(key, visit);
      }
      return { x, y, group: field.group, label: field.label, visit,
        value: objectiveValue(visit, objective, threshold),
        expected: precise ? root.DartsModel.expected(model, x, y) : visit.mean / 3 };
    }

    function remember(point) {
      const list = seeds.get(point.group) || [];
      const nearby = list.findIndex((previous) => Math.hypot(previous.x - point.x, previous.y - point.y) < 2 * step);
      if (nearby >= 0) {
        if (prefer(point, list[nearby])) list[nearby] = point;
      } else list.push(point);
      list.sort((a, b) => prefer(a, b) ? -1 : prefer(b, a) ? 1 : 0);
      seeds.set(point.group, list.slice(0, 3));
    }

    // Scan every board group independently of the expected-score recommendations.
    for (let y = -extent; y <= extent; y++) {
      for (let x = -extent; x <= extent; x++) {
        let point = evaluate(coarse, x * step, y * step, false);
        if (!point) continue;
        let estimate = uncertainty(point.visit, objective, threshold);
        if (!integrated && (estimate.uncertain || (objective === "threshold" && estimate.error > 0.01 && point.value > 0.05 && point.value < 0.95))) {
          point = evaluate(verification, x * step, y * step, false);
          estimate = uncertainty(point.visit, objective, threshold);
        }
        const index = (y + extent) * width + x + extent;
        values[index] = point.value;
        errors[index] = estimate.error;
        uncertain[index] = estimate.uncertain ? 1 : 0;
        remember(point);
      }
      if ((y + extent) % 4 === 0 || y === extent) options.onProgress?.(0.65 * (y + extent + 1) / width);
    }
    const rings = root.DartsModel.radii;
    for (const number of root.DartsModel.sectors) {
      const angle = Math.PI / 2 - root.DartsModel.sectors.indexOf(number) * Math.PI / 10;
      for (const radius of [(rings.ob + rings.ti) / 2, (rings.ti + rings.to) / 2,
        (rings.to + rings.di) / 2, (rings.di + rings.do) / 2]) {
        remember(evaluate(coarse, radius * Math.cos(angle), radius * Math.sin(angle), false));
      }
    }
    remember(evaluate(coarse, 0, 0, false));
    remember(evaluate(coarse, 0, (rings.ib + rings.ob) / 2, false));

    function refineObjective(candidate, offsets, distances, precise) {
      let winner = evaluate(offsets, candidate.x, candidate.y, precise);
      for (const distance of distances) {
        for (let iteration = 0; iteration < 4; iteration++) {
          const origin = winner;
          for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
            const x = origin.x + dx * distance;
            const y = origin.y + dy * distance;
            if (root.DartsModel.board(x, y).group !== candidate.group) continue;
            const point = evaluate(offsets, x, y, precise);
            if (prefer(point, winner)) winner = point;
          }
          if (winner === origin) break;
        }
      }
      return winner;
    }

    const results = [];
    let completed = 0;
    for (const list of seeds.values()) {
      const initial = list.map((point) => evaluate(fine, point.x, point.y, false));
      initial.sort((a, b) => prefer(a, b) ? -1 : prefer(b, a) ? 1 : 0);
      const refined = refineObjective(initial[0], fine, [step / 2, step / 4, step / 8], false);
      const candidates = [...initial, refined].map((point) => evaluate(verification, point.x, point.y, true));
      candidates.sort((a, b) => prefer(a, b) ? -1 : prefer(b, a) ? 1 : 0);
      results.push(refineObjective(candidates[0], verification, [0.5], true));
      options.onProgress?.(0.65 + 0.35 * ++completed / seeds.size);
    }
    results.sort((a, b) => prefer(a, b) ? -1 : prefer(b, a) ? 1 : 0);
    const leaders = results.slice(0, 5);
    const best = leaders[0].value;
    for (const point of leaders) point.uncertainty = uncertainty(point.visit, objective, threshold);
    return { results: leaders, map: { step, extent, values, best, errors, uncertain,
      method: integrated ? "quadrature" : "halton-replay", samples: integrated ? null : coarseCount,
      verificationSamples: integrated ? null : verifyCount, bestError: leaders[0].uncertainty.error,
      uncertaintyMethod: integrated ? "Propagated adaptive quadrature error estimates; not rigorous bounds." :
        "Estimated QMC sensitivity band; cells near a median CDF step use higher replay counts. Not a confidence bound." }, best };
  }

  root.DartsRank = { search, analyze, meanMap };
})(globalThis);
