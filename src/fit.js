// SPDX-License-Identifier: MPL-2.0
(function (root) {
  "use strict";

  const RESOLUTION_SD = 0.5;
  const RELATIVE_SD_FLOOR = 0.001;
  const SHAPE_CANDIDATES = [0.5, 1, 2, 4, 8];
  const LOG_TWO_PI = Math.log(2 * Math.PI);
  const ROOT_TWO_PI = Math.sqrt(2 * Math.PI);

  // BIC includes the two fitted mean coordinates. A skew candidate estimates
  // horizontal mean/SD, vertical location/scale, and its selected shape.
  const parameterCounts = { circular: 3, elliptical: 5, skew: 5 };

  function logNormalCDF(value) {
    const x = Math.abs(value);
    const logDensity = -x * x / 2 - Math.log(ROOT_TWO_PI);
    let tail;
    if (x > 10) {
      const inverseSquare = 1 / (x * x);
      const series = 1 - inverseSquare + 3 * inverseSquare ** 2 - 15 * inverseSquare ** 3 + 105 * inverseSquare ** 4;
      const logTail = logDensity - Math.log(x) + Math.log(series);
      return value < 0 ? logTail : Math.log1p(-Math.exp(logTail));
    }
    if (x < 7.07106781186547) {
      const numerator = ((((((0.0352624965998911 * x + 0.700383064443688) * x + 6.37396220353165) * x + 33.912866078383) * x + 112.079291497871) * x + 221.213596169931) * x + 220.206867912376);
      const denominator = (((((((0.0883883476483184 * x + 1.75566716318264) * x + 16.064177579207) * x + 86.7807322029461) * x + 296.564248779674) * x + 637.333633378831) * x + 793.826512519948) * x + 440.413735824752);
      tail = Math.exp(-x * x / 2) * numerator / denominator;
    } else {
      tail = Math.exp(logDensity) / (x + 1 / (x + 2 / (x + 3 / (x + 4 / (x + 0.65)))));
    }
    return value < 0 ? Math.log(tail) : Math.log1p(-tail);
  }

  function statistics(points) {
    let scale = 1;
    for (const point of points) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      scale = Math.max(scale, Math.abs(point.x), Math.abs(point.y));
    }
    let meanX = 0;
    let meanY = 0;
    let xx = 0;
    let xy = 0;
    let yy = 0;
    for (let i = 0; i < points.length; i++) {
      const x = points[i].x / scale;
      const y = points[i].y / scale;
      const dx = x - meanX;
      const dy = y - meanY;
      meanX += dx / (i + 1);
      meanY += dy / (i + 1);
      xx += dx * (x - meanX);
      xy += dx * (y - meanY);
      yy += dy * (y - meanY);
    }
    return { scale, meanX, meanY, xx: Math.max(0, xx / points.length), xy: xy / points.length, yy: Math.max(0, yy / points.length) };
  }

  function circularCandidate(stats, count, sdFloor) {
    const measuredVariance = (stats.xx + stats.yy) / 2;
    const sd = Math.max(Math.sqrt(measuredVariance), sdFloor);
    const logLikelihood = -count * (LOG_TWO_PI + 2 * Math.log(sd * stats.scale) + measuredVariance / (sd * sd));
    return { kind: "circular", sx: sd * stats.scale, sy: sd * stats.scale, angle: 0, skew: 0,
      biasX: stats.meanX * stats.scale, biasY: stats.meanY * stats.scale, logLikelihood,
      floorApplied: Math.sqrt(measuredVariance) < sdFloor };
  }

  function ellipticalCandidate(stats, count, sdFloor) {
    const trace = stats.xx + stats.yy;
    const difference = Math.hypot(stats.xx - stats.yy, 2 * stats.xy);
    const measuredMajor = Math.sqrt(Math.max(0, (trace + difference) / 2));
    const measuredMinor = Math.sqrt(Math.max(0, (trace - difference) / 2));
    const minor = Math.max(measuredMinor, sdFloor);
    const major = Math.max(measuredMajor, sdFloor);
    const majorAngle = Math.atan2(2 * stats.xy, stats.xx - stats.yy) / 2;
    let angle = majorAngle * 180 / Math.PI - 90;
    if (angle < -90) angle += 180;
    const logLikelihood = -count * (LOG_TWO_PI + Math.log(minor * stats.scale) + Math.log(major * stats.scale) +
      (measuredMinor * measuredMinor / (minor * minor) + measuredMajor * measuredMajor / (major * major)) / 2);
    return { kind: "elliptical", sx: minor * stats.scale, sy: major * stats.scale, angle, skew: 0,
      biasX: stats.meanX * stats.scale, biasY: stats.meanY * stats.scale, logLikelihood,
      floorApplied: measuredMinor < sdFloor || measuredMajor < sdFloor };
  }

  // Two-dimensional Nelder–Mead optimization for vertical location and log scale.
  // Working in standardized sample coordinates keeps the search well scaled.
  function optimizeVertical(objective, location, logScale) {
    let vertices = [[location, logScale], [location + 0.12, logScale], [location, logScale + 0.12]]
      .map(point => ({ point, value: objective(point) }));
    for (let iteration = 0; iteration < 90; iteration++) {
      vertices.sort((a, b) => a.value - b.value);
      const best = vertices[0];
      const second = vertices[1];
      const worst = vertices[2];
      if (Math.max(Math.abs(best.point[0] - worst.point[0]), Math.abs(best.point[1] - worst.point[1])) < 2e-6 &&
          worst.value - best.value < 1e-6) break;
      const centre = [(best.point[0] + second.point[0]) / 2, (best.point[1] + second.point[1]) / 2];
      function trial(factor) {
        const point = [centre[0] + factor * (centre[0] - worst.point[0]), centre[1] + factor * (centre[1] - worst.point[1])];
        return { point, value: objective(point) };
      }
      const reflected = trial(1);
      if (reflected.value < best.value) {
        const expanded = trial(2);
        vertices[2] = expanded.value < reflected.value ? expanded : reflected;
      } else if (reflected.value < second.value) {
        vertices[2] = reflected;
      } else {
        const contracted = trial(reflected.value < worst.value ? 0.5 : -0.5);
        if (contracted.value < Math.min(reflected.value, worst.value)) vertices[2] = contracted;
        else {
          vertices = [best, second, worst].map(vertex => {
            const point = [(best.point[0] + vertex.point[0]) / 2, (best.point[1] + vertex.point[1]) / 2];
            return { point, value: objective(point) };
          });
        }
      }
    }
    vertices.sort((a, b) => a.value - b.value);
    return vertices[0];
  }

  function skewCandidate(points, stats, sdFloor) {
    const count = points.length;
    const sampleSD = Math.sqrt(stats.yy);
    if (sampleSD <= sdFloor) return null;
    const normalizedY = points.map(point => (point.y / stats.scale - stats.meanY) / sampleSD);
    const horizontalSD = Math.max(Math.sqrt(stats.xx), sdFloor);
    const horizontalLogLikelihood = -count * (Math.log(horizontalSD * stats.scale) + LOG_TWO_PI / 2 + stats.xx / (2 * horizontalSD * horizontalSD));
    let best = null;
    for (const shape of SHAPE_CANDIDATES) {
      const delta = -shape / Math.sqrt(1 + shape * shape);
      const rawMean = delta * Math.sqrt(2 / Math.PI);
      const rawSD = Math.sqrt(1 - rawMean * rawMean);
      const minScale = sdFloor / sampleSD / rawSD;
      function objective(parameters) {
        const location = parameters[0];
        const scale = Math.exp(parameters[1]);
        if (scale < minScale || scale > 100 || Math.abs(location) > 100) return Infinity;
        let value = count * (parameters[1] + LOG_TWO_PI / 2 - Math.log(2));
        for (const y of normalizedY) {
          const z = (y - location) / scale;
          value += z * z / 2 - logNormalCDF(-shape * z);
        }
        return value;
      }
      const optimum = optimizeVertical(objective, -rawMean / rawSD, Math.log(1 / rawSD));
      if (!Number.isFinite(optimum.value)) continue;
      const verticalScale = Math.exp(optimum.point[1]);
      const sy = verticalScale * sampleSD * rawSD * stats.scale;
      // The distribution engine validates skew R50 normalization down to this
      // ratio. A very flat group can still use the rotated Gaussian candidate.
      if (sy / (horizontalSD * stats.scale) < 0.15) continue;
      const biasY = (stats.meanY + sampleSD * (optimum.point[0] + verticalScale * rawMean)) * stats.scale;
      const logLikelihood = horizontalLogLikelihood - optimum.value - count * Math.log(sampleSD * stats.scale);
      if (!best || logLikelihood > best.logLikelihood) {
        best = { kind: "skew", sx: horizontalSD * stats.scale, sy, angle: 0, skew: shape,
          biasX: stats.meanX * stats.scale, biasY, logLikelihood,
          floorApplied: horizontalSD === sdFloor || sy / stats.scale <= sdFloor * (1 + 1e-5) };
      }
    }
    return best;
  }

  function fit(points) {
    if (!Array.isArray(points) || points.length < 10) return null;
    const stats = statistics(points);
    if (!stats || stats.xx + stats.yy === 0) return null;
    const count = points.length;
    const largestSD = Math.sqrt(Math.max(stats.xx, stats.yy));
    const sdFloor = Math.max(RESOLUTION_SD / stats.scale, RELATIVE_SD_FLOOR * largestSD);
    const candidates = [circularCandidate(stats, count, sdFloor), ellipticalCandidate(stats, count, sdFloor)];
    const skew = skewCandidate(points, stats, sdFloor);
    if (skew) candidates.push(skew);
    for (const candidate of candidates) candidate.bic = parameterCounts[candidate.kind] * Math.log(count) - 2 * candidate.logLikelihood;
    candidates.sort((a, b) => a.bic - b.bic);
    const best = candidates[0];
    const ratio = best.sy / best.sx;
    const config = { kind: best.kind, ratio, angle: best.angle, skew: best.skew, anchor: "mean", biasX: best.biasX, biasY: best.biasY };
    if (best.kind === "skew") {
      const unit = root.DartsModel.make({ ...config, radius: 1 });
      config.radius = best.sx / unit.sx;
    } else config.radius = root.DartsModel.radiusFromAxes(best.sx, best.sy);
    if (!Number.isFinite(config.radius) || !Number.isFinite(config.biasX) || !Number.isFinite(config.biasY)) return null;
    return { config, sx: best.sx, sy: best.sy, count, bic: best.bic,
      resolutionFloor: RESOLUTION_SD, effectiveFloor: sdFloor * stats.scale, floorApplied: best.floorApplied,
      candidates: candidates.map(candidate => ({ kind: candidate.kind, bic: candidate.bic })) };
  }

  root.DartsFit = { fit, resolutionFloor: RESOLUTION_SD,
    method: "BIC compares circular and rotated elliptical Gaussian maximum-likelihood fits with a vertical independent skew-normal candidate. The skew candidate profiles shape magnitudes 0.5, 1, 2, 4 and 8 and optimizes its vertical location and scale by a two-dimensional simplex search. All candidates fit the mean. BIC counts 3 parameters for circular and 5 for elliptical or skew. Axis standard deviations have a 0.5 mm floor and a relative floor of 0.1% of the largest marginal sample SD. Skew candidates require vertical/horizontal SD of at least 0.15, the validated R50 normalization range. At least 10 finite records are required. Fits describe the recorded throws and do not estimate changing accuracy, dependence between throws, or a rotated skew tail." };
})(globalThis);
