// SPDX-License-Identifier: MPL-2.0
(function (root) {
  "use strict";

  // Coordinates use millimetres, with x pointing right and y pointing up.
  const sectors = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const radii = { ib: 6.35, ob: 15.9, ti: 99.4, to: 107.4, di: 162, do: 170 };
  const TAU = 2 * Math.PI;
  const ROOT_TWO_PI = Math.sqrt(TAU);
  const skewTables = new Map();
  const radiusCache = new Map();

  function sectorAt(x, y) {
    const clockwise = ((Math.PI / 2 - Math.atan2(y, x)) % TAU + TAU) % TAU;
    return sectors[Math.floor((clockwise + Math.PI / 20) / (Math.PI / 10)) % 20];
  }

  function board(x, y) {
    const radius = Math.hypot(x, y);
    if (!Number.isFinite(radius) || radius > radii.do) return { score: 0, group: "miss", label: "Miss" };
    if (radius <= radii.ib) return { score: 50, group: "IB", label: "Inner bull" };
    if (radius <= radii.ob) return { score: 25, group: "OB", label: "Outer bull" };
    const number = sectorAt(x, y);
    const multiplier = radius >= radii.di ? 2 : radius >= radii.ti && radius <= radii.to ? 3 : 1;
    return { score: number * multiplier, group: String(number), label: (multiplier === 1 ? "S" : multiplier === 2 ? "D" : "T") + number };
  }

  function scoreAt(x, y) {
    const radius = Math.hypot(x, y);
    if (radius > radii.do) return 0;
    if (radius <= radii.ib) return 50;
    if (radius <= radii.ob) return 25;
    return sectorAt(x, y) * (radius >= radii.di ? 2 : radius >= radii.ti && radius <= radii.to ? 3 : 1);
  }

  function phi(x) {
    return Math.exp(-x * x / 2) / ROOT_TWO_PI;
  }

  // Hart's rational approximation with the tail calculation in Graeme West,
  // Better Approximations to Cumulative Normal Functions, Figure 2.
  // Evaluated on the smaller tail to avoid
  // losing precision when integrating intervals far from the centre.
  function normalCDF(value) {
    const x = Math.abs(value);
    if (x > 38) return value > 0 ? 1 : 0;
    const exponential = Math.exp(-x * x / 2);
    let tail;
    if (x < 7.07106781186547) {
      const numerator = ((((((0.0352624965998911 * x + 0.700383064443688) * x + 6.37396220353165) * x + 33.912866078383) * x + 112.079291497871) * x + 221.213596169931) * x + 220.206867912376);
      const denominator = (((((((0.0883883476483184 * x + 1.75566716318264) * x + 16.064177579207) * x + 86.7807322029461) * x + 296.564248779674) * x + 637.333633378831) * x + 793.826512519948) * x + 440.413735824752);
      tail = exponential * numerator / denominator;
    } else {
      tail = exponential / (x + 1 / (x + 2 / (x + 3 / (x + 4 / (x + 0.65))))) / ROOT_TWO_PI;
    }
    return value > 0 ? 1 - tail : tail;
  }

  // Peter J. Acklam's central and tail rational approximations to the inverse
  // standard normal CDF, followed by a Newton correction where feasible.
  function normalQuantile(probability) {
    const p = Math.min(1 - Number.EPSILON, Math.max(Number.MIN_VALUE, probability));
    let q;
    let value;
    if (p < 0.02425 || p > 0.97575) {
      q = Math.sqrt(-2 * Math.log(p < 0.5 ? p : 1 - p));
      value = (((((-0.007784894002430293 * q - 0.3223964580411365) * q - 2.400758277161838) * q - 2.549732539343734) * q + 4.374664141464968) * q + 2.938163982698783) /
        ((((0.007784695709041462 * q + 0.3224671290700398) * q + 2.445134137142996) * q + 3.754408661907416) * q + 1);
      if (p > 0.5) value = -value;
    } else {
      q = p - 0.5;
      const r = q * q;
      value = (((((-39.69683028665376 * r + 220.9460984245205) * r - 275.9285104469687) * r + 138.357751867269) * r - 30.66479806614716) * r + 2.506628277459239) * q /
        (((((-54.47609879822406 * r + 161.5858368580409) * r - 155.6989798598866) * r + 66.80131188771972) * r - 13.28068155288572) * r + 1);
    }
    // At probabilities near the smallest floating-point number, the density
    // underflows and a Newton correction would turn a finite quantile into NaN.
    if (p < 1e-300) return value;
    return value - (normalCDF(value) - p) / phi(value);
  }

  function skewPDF(z, alpha) {
    return 2 * phi(z) * normalCDF(alpha * z);
  }

  function skewTable(alpha) {
    if (skewTables.has(alpha)) return skewTables.get(alpha);
    const count = 8192;
    const low = -12;
    const step = 24 / count;
    const cdf = new Float64Array(count + 1);
    const pdf = new Float64Array(count + 1);
    pdf[0] = skewPDF(low, alpha);
    for (let i = 1; i <= count; i++) {
      const z = low + i * step;
      pdf[i] = skewPDF(z, alpha);
      cdf[i] = cdf[i - 1] + step * (pdf[i - 1] + 4 * skewPDF(z - step / 2, alpha) + pdf[i]) / 6;
    }
    const total = cdf[count];
    for (let i = 0; i <= count; i++) {
      cdf[i] /= total;
      pdf[i] /= total;
    }
    const table = { low, step, count, cdf, pdf };
    skewTables.set(alpha, table);
    return table;
  }

  function skewCDF(z, alpha) {
    if (alpha === 0) return normalCDF(z);
    const table = skewTable(alpha);
    const index = (z - table.low) / table.step;
    if (index <= 0) return 0;
    if (index >= table.count) return 1;
    const i = Math.floor(index);
    const t = index - i;
    const t2 = t * t;
    const t3 = t2 * t;
    // Hermite interpolation uses the exact density as the CDF derivative.
    return Math.max(table.cdf[i], Math.min(table.cdf[i + 1],
      (2 * t3 - 3 * t2 + 1) * table.cdf[i] + (t3 - 2 * t2 + t) * table.step * table.pdf[i] +
      (-2 * t3 + 3 * t2) * table.cdf[i + 1] + (t3 - t2) * table.step * table.pdf[i + 1]));
  }

  function skewQuantile(p, alpha) {
    if (alpha === 0) return normalQuantile(p);
    const table = skewTable(alpha);
    let low = 0;
    let high = table.count;
    while (high - low > 1) {
      const middle = (low + high) >>> 1;
      if (table.cdf[middle] < p) low = middle;
      else high = middle;
    }
    let z = table.low + table.step * (low + (p - table.cdf[low]) / (table.cdf[high] - table.cdf[low]));
    for (let iteration = 0; iteration < 2; iteration++) {
      const correction = (skewCDF(z, alpha) - p) / skewPDF(z, alpha);
      if (Number.isFinite(correction)) z -= correction;
    }
    return Math.max(table.low + low * table.step, Math.min(table.low + high * table.step, z));
  }

  function gaussLegendre(order) {
    const nodes = [];
    const weights = [];
    for (let i = 0; i < order; i++) {
      let z = Math.cos(Math.PI * (i + 0.75) / (order + 0.5));
      let derivative;
      for (let iteration = 0; iteration < 20; iteration++) {
        let previous = 1;
        let current = z;
        for (let degree = 2; degree <= order; degree++) {
          const next = ((2 * degree - 1) * z * current - (degree - 1) * previous) / degree;
          previous = current;
          current = next;
        }
        derivative = order * (z * current - previous) / (z * z - 1);
        const change = current / derivative;
        z -= change;
        if (Math.abs(change) < 2e-15) break;
      }
      nodes.push(z);
      weights.push(2 / ((1 - z * z) * derivative * derivative));
    }
    return { nodes, weights };
  }

  const GL8 = gaussLegendre(8);
  const GL16 = gaussLegendre(16);
  const GL128 = gaussLegendre(128);

  function quadrature(f, low, high, rule) {
    const half = (high - low) / 2;
    const middle = (high + low) / 2;
    let result = 0;
    for (let i = 0; i < rule.nodes.length; i++) result += rule.weights[i] * f(middle + half * rule.nodes[i]);
    return half * result;
  }

  function adaptive(f, low, high, tolerance, depth) {
    const fine = quadrature(f, low, high, GL16);
    const coarse = quadrature(f, low, high, GL8);
    if (depth === 0 || Math.abs(fine - coarse) < tolerance) return fine;
    const middle = (low + high) / 2;
    return adaptive(f, low, middle, tolerance / 2, depth - 1) + adaptive(f, middle, high, tolerance / 2, depth - 1);
  }

  function shapeParameters(skew) {
    const alpha = -skew;
    const delta = alpha / Math.sqrt(1 + alpha * alpha);
    const meanRaw = delta * Math.sqrt(2 / Math.PI);
    const sdRaw = Math.sqrt(1 - 2 * delta * delta / Math.PI);
    let low = -2;
    let high = 0;
    if (alpha !== 0) {
      for (let i = 0; i < 50; i++) {
        const z = (low + high) / 2;
        const derivative = -z + alpha * phi(alpha * z) / normalCDF(alpha * z);
        if (derivative > 0) low = z;
        else high = z;
      }
    }
    return { alpha, meanRaw, sdRaw, modeRaw: alpha === 0 ? 0 : (low + high) / 2 };
  }

  function unitRadius(ratio, shape) {
    if (ratio === 1 && shape.alpha === 0) return Math.sqrt(2 * Math.log(2));
    const key = ratio + ":" + shape.alpha;
    if (radiusCache.has(key)) return radiusCache.get(key);
    function circleProbability(radius) {
      return quadrature(theta => {
        const cosine = Math.cos(theta);
        const y = radius * Math.sin(theta) / ratio;
        const z = y * shape.sdRaw + shape.meanRaw;
        return skewPDF(z, shape.alpha) * shape.sdRaw * (2 * normalCDF(radius * cosine) - 1) * radius * cosine / ratio;
      }, -Math.PI / 2, Math.PI / 2, GL128);
    }
    let low = 0;
    let high = 2 * Math.max(1, ratio);
    for (let i = 0; i < 45; i++) {
      const middle = (low + high) / 2;
      if (circleProbability(middle) < 0.5) low = middle;
      else high = middle;
    }
    const result = (low + high) / 2;
    radiusCache.set(key, result);
    return result;
  }

  function positive(value, name) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(name + " must be a positive finite number");
    return value;
  }

  function radiusFromAxes(sx, sy) {
    return positive(sx, "First axis spread") * unitRadius(positive(sy, "Second axis spread") / sx, shapeParameters(0));
  }

  function make(config) {
    const kind = config.kind || "circular";
    if (!["circular", "elliptical", "skew"].includes(kind)) throw new RangeError("Unknown spread model");
    const radius = positive(Number(config.radius), "50% radius");
    const ratio = kind === "circular" ? 1 : positive(Number(config.ratio ?? 2), "Axis ratio");
    const skew = kind === "skew" ? Number(config.skew ?? 4) : 0;
    const angle = kind === "circular" ? 0 : Number(config.angle ?? 0);
    if (!Number.isFinite(skew) || skew < 0 || skew > 20 || !Number.isFinite(angle)) throw new RangeError("Invalid spread shape");
    const biasX = Number(config.biasX ?? 0);
    const biasY = Number(config.biasY ?? 0);
    if (!Number.isFinite(biasX) || !Number.isFinite(biasY)) throw new RangeError("Aim bias must be finite");
    const anchor = config.anchor === "mode" ? "mode" : "mean";
    const shape = shapeParameters(skew);
    const sx = radius / unitRadius(ratio, shape);
    const sy = sx * ratio;
    const radians = angle * Math.PI / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const centerRaw = anchor === "mean" ? shape.meanRaw : shape.modeRaw;
    const meanLocal = sy / shape.sdRaw * (shape.meanRaw - centerRaw);
    const modeLocal = sy / shape.sdRaw * (shape.modeRaw - centerRaw);
    return { kind, radius, ratio, angle, skew, anchor, sx, sy, cos, sin, ...shape, centerRaw, biasX, biasY,
      meanX: -sin * meanLocal + biasX, meanY: cos * meanLocal + biasY,
      modeX: -sin * modeLocal + biasX, modeY: cos * modeLocal + biasY };
  }

  function density(model, dx, dy) {
    dx -= model.biasX ?? 0;
    dy -= model.biasY ?? 0;
    const x = (model.cos * dx + model.sin * dy) / model.sx;
    const z = (-model.sin * dx + model.cos * dy) * model.sdRaw / model.sy + model.centerRaw;
    return phi(x) / model.sx * skewPDF(z, model.alpha) * model.sdRaw / model.sy;
  }

  function sample(model, u, v) {
    const x = model.sx * normalQuantile(u);
    const y = model.sy / model.sdRaw * (skewQuantile(Math.max(Number.EPSILON, Math.min(1 - Number.EPSILON, v)), model.alpha) - model.centerRaw);
    return { x: model.cos * x - model.sin * y + (model.biasX ?? 0),
      y: model.sin * x + model.cos * y + (model.biasY ?? 0) };
  }

  // Along a line parallel to the model's second axis, score changes only where
  // it crosses a ring or a sector boundary. Integrate each constant-score
  // interval using the distribution's CDF, then integrate the first axis.
  function expected(model, aimX, aimY, tolerance = 1e-5) {
    if (!Number.isFinite(aimX) || !Number.isFinite(aimY)) throw new RangeError("Aim coordinates must be finite");
    aimX += model.biasX ?? 0;
    aimY += model.biasY ?? 0;
    const aimLocalX = model.cos * aimX + model.sin * aimY;
    const aimLocalY = -model.sin * aimX + model.cos * aimY;
    const low = Math.max(-9 * model.sx, -radii.do - aimLocalX);
    const high = Math.min(9 * model.sx, radii.do - aimLocalX);
    if (low >= high) return 0;
    const circles = Object.values(radii);
    const rays = sectors.map((_, i) => {
      const angle = Math.PI / 2 + Math.PI / 20 - i * Math.PI / 10 - model.angle * Math.PI / 180;
      return { x: Math.cos(angle), y: Math.sin(angle) };
    });
    const breaks = [low, high];
    function addBreak(x) {
      const value = x - aimLocalX;
      if (value > low && value < high) breaks.push(value);
    }
    for (const radius of circles) {
      addBreak(-radius);
      addBreak(radius);
      for (const ray of rays) addBreak(radius * ray.x);
    }
    addBreak(0);
    // Splitting the normal's central region also prevents missing its narrow
    // peak when the board is much wider than the spread.
    for (let i = -8; i <= 8; i++) {
      const x = i * model.sx;
      if (x > low && x < high) breaks.push(x);
    }
    breaks.sort((a, b) => a - b);
    const unique = breaks.filter((x, i) => i === 0 || x - breaks[i - 1] > 1e-9);
    const yScale = model.sdRaw / model.sy;
    function yCDF(y) {
      return skewCDF(y * yScale + model.centerRaw, model.alpha);
    }
    function slice(localX) {
      const u = aimLocalX + localX;
      const edges = [];
      for (const radius of circles) {
        if (Math.abs(u) < radius) {
          const v = Math.sqrt(Math.max(0, radius * radius - u * u));
          edges.push(-v - aimLocalY, v - aimLocalY);
        }
      }
      for (const ray of rays) {
        if (Math.abs(ray.x) > 1e-12 && u / ray.x >= 0) {
          const v = u * ray.y / ray.x;
          if (u * u + v * v < radii.do * radii.do) edges.push(v - aimLocalY);
        }
      }
      edges.sort((a, b) => a - b);
      let score = 0;
      let lastCDF = yCDF(edges[0]);
      for (let i = 1; i < edges.length; i++) {
        const nextCDF = yCDF(edges[i]);
        if (nextCDF - lastCDF > 1e-16) {
          const v = aimLocalY + (edges[i] + edges[i - 1]) / 2;
          const x = model.cos * u - model.sin * v;
          const y = model.sin * u + model.cos * v;
          score += scoreAt(x, y) * (nextCDF - lastCDF);
        }
        lastCDF = nextCDF;
      }
      return phi(localX / model.sx) / model.sx * score;
    }
    let result = 0;
    const intervalTolerance = Math.max(1e-10, tolerance) / (unique.length - 1);
    for (let i = 1; i < unique.length; i++) result += adaptive(slice, unique[i - 1], unique[i], intervalTolerance, 8);
    return Math.min(60, Math.max(0, result));
  }

  root.DartsModel = { sectors, radii, board, make, density, sample, expected, radiusFromAxes };
})(globalThis);
