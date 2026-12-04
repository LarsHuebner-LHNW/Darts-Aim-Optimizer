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
    return refined.slice(0, options.count || 5);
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

  root.DartsRank = { search };
})(globalThis);
