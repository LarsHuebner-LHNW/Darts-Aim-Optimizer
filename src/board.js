// SPDX-License-Identifier: MPL-2.0
(function () {
  "use strict";

  const SECTOR_COLORS = ["#252928", "#f0e5c9"];
  const RING_COLORS = ["#c43b34", "#22734e"];
  const BOARD_RADIUS = 225.5;
  const ANGLE_STEP = Math.PI / 10;

  function sectorStart(index) {
    return -Math.PI / 2 - ANGLE_STEP / 2 + index * ANGLE_STEP;
  }

  function sectorPath(context, centerX, centerY, innerRadius, outerRadius, start, end) {
    context.beginPath();
    context.arc(centerX, centerY, outerRadius, start, end);
    context.arc(centerX, centerY, innerRadius, end, start, true);
    context.closePath();
  }

  function toleranceDistances(map, loss, aim) {
    if (!map || !Number.isFinite(map.step) || map.step <= 0
      || !Number.isInteger(map.extent) || map.extent < 0
      || !Number.isFinite(map.best) || !Number.isFinite(loss)
      || !aim || !Number.isFinite(aim.x) || !Number.isFinite(aim.y)
      || Math.hypot(aim.x, aim.y) > 170 || !map.values || typeof map.values.length !== "number") return null;

    const side = map.extent * 2 + 1;
    const threshold = map.best - loss;
    const valuesAt = (row, column) => {
      if (row < 0 || row >= side || column < 0 || column >= side) return undefined;
      const values = map.values[row] && typeof map.values[row].length === "number"
        ? map.values[row] : map.values;
      return Number(values.length === side ? values[column] : values[row * side + column]);
    };
    const qualifies = (row, column) => {
      const value = valuesAt(row, column);
      return Number.isFinite(value) && value >= threshold;
    };
    const column = Math.round(aim.x / map.step + map.extent);
    const row = Math.round(aim.y / map.step + map.extent);
    if (!qualifies(row, column)) return null;

    function runDistance(axis, direction) {
      let currentRow = row;
      let currentColumn = column;
      let currentCoordinate = axis === "x" ? (column - map.extent) * map.step : (row - map.extent) * map.step;
      const origin = axis === "x" ? aim.x : aim.y;
      const fixed = axis === "x" ? aim.y : aim.x;
      const circleEdge = Math.sqrt(Math.max(0, 170 * 170 - fixed * fixed));
      const boardDistance = Math.max(0, direction * (direction * circleEdge - origin));

      while (true) {
        const nextRow = currentRow + (axis === "y" ? direction : 0);
        const nextColumn = currentColumn + (axis === "x" ? direction : 0);
        const boundary = currentCoordinate + direction * map.step / 2;
        if (!qualifies(nextRow, nextColumn)) {
          const gapDistance = Math.max(0, direction * (boundary - origin));
          return Math.min(gapDistance, boardDistance);
        }
        currentRow = nextRow;
        currentColumn = nextColumn;
        currentCoordinate += direction * map.step;
      }
    }

    return {
      left: runDistance("x", -1),
      right: runDistance("x", 1),
      down: runDistance("y", -1),
      up: runDistance("y", 1),
    };
  }

  function makeDensityCanvas(model, aim, width, height, unit) {
    // Limit fine sampling to the visible part of the distribution. A very
    // narrow grouping then occupies a small image even on a large display.
    const sigma = Math.min(model.sx, model.sy);
    const reach = 9 * Math.max(model.sx, model.sy / model.sdRaw);
    const cx = aim.centerX + (aim.x + model.modeX) * unit;
    const cy = aim.centerY - (aim.y + model.modeY) * unit;
    const left = Math.max(0, cx - reach * unit);
    const right = Math.min(width, cx + reach * unit);
    const top = Math.max(0, cy - reach * unit);
    const bottom = Math.min(height, cy + reach * unit);
    if (left >= right || top >= bottom) return null;
    const canvas = document.createElement("canvas");
    const spacing = Math.max(0.1, Math.min(3, sigma * unit / 4));
    canvas.width = Math.max(1, Math.min(1024, Math.ceil((right - left) / spacing)));
    canvas.height = Math.max(1, Math.min(1024, Math.ceil((bottom - top) / spacing)));
    const context = canvas.getContext("2d");
    const image = context.createImageData(canvas.width, canvas.height);
    const peak = DartsModel.density(model, model.modeX, model.modeY);
    for (let row = 0; row < canvas.height; row++) {
      const y = top + (row + 0.5) * (bottom - top) / canvas.height;
      const dy = (aim.centerY - y) / unit - aim.y;
      for (let col = 0; col < canvas.width; col++) {
        const x = left + (col + 0.5) * (right - left) / canvas.width;
        const dx = (x - aim.centerX) / unit - aim.x;
        const relative = DartsModel.density(model, dx, dy) / peak;
        if (relative < 0.004) continue;
        const intensity = Math.min(1, Math.sqrt(relative));
        const i = (row * canvas.width + col) * 4;
        image.data[i] = 241;
        image.data[i + 1] = 105 + Math.round(78 * intensity);
        image.data[i + 2] = 34;
        image.data[i + 3] = Math.round(156 * intensity);
      }
    }
    context.putImageData(image, 0, 0);
    return {canvas, left, top, width: right - left, height: bottom - top};
  }

  function mount(canvas, onAim) {
    const context = canvas.getContext("2d");
    const state = {
      aim: { x: 0, y: 0 },
      density: false,
      hits: false,
      mode: "aim",
      model: null,
      points: [],
      rankings: [],
      selected: 0,
    };
    let width = 0;
    let height = 0;
    let pixelRatio = 1;
    let baseUnit = 1;
    let densityCanvas = null;
    let densityKey = "";
    let zoomEnabled = false;
    const zoomFactor = 4;
    let cameraX = 0;
    let cameraY = 0;
    const pointers = new Map();
    let multiplePointers = false;
    let practiceCursor = null;
    let practiceCursorVisible = false;

    canvas.tabIndex = canvas.tabIndex < 0 ? 0 : canvas.tabIndex;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Interactive standard dartboard. Click to choose an aim point. Use arrow keys to move it.");
    canvas.style.touchAction = "manipulation";

    function resize() {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nextWidth = Math.max(1, rect.width);
      const nextHeight = Math.max(1, rect.height);
      const nextRatio = Math.min(3, window.devicePixelRatio || 1);
      if (nextWidth === width && nextHeight === height && nextRatio === pixelRatio) return;

      width = nextWidth;
      height = nextHeight;
      pixelRatio = nextRatio;
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      baseUnit = Math.min(width, height) * 0.475 / BOARD_RADIUS;
      clampCamera();
      densityCanvas = null;
      densityKey = "";
    }

    function clampCamera() {
      // The magnified viewport can reach every location visible at full size.
      const maxX = width * (1 - 1 / zoomFactor) / (2 * baseUnit);
      const maxY = height * (1 - 1 / zoomFactor) / (2 * baseUnit);
      cameraX = Math.max(-maxX, Math.min(maxX, cameraX));
      cameraY = Math.max(-maxY, Math.min(maxY, cameraY));
    }

    function viewGeometry() {
      const unit = baseUnit * (zoomEnabled ? zoomFactor : 1);
      return {
        centerX: width / 2 - (zoomEnabled ? cameraX * unit : 0),
        centerY: height / 2 + (zoomEnabled ? cameraY * unit : 0),
        unit,
      };
    }

    function focusCamera(point) {
      cameraX = point?.x ?? 0;
      cameraY = point?.y ?? 0;
      clampCamera();
    }

    function fillCircle(radius, color) {
      context.beginPath();
      context.arc(0, 0, radius, 0, Math.PI * 2);
      context.fillStyle = color;
      context.fill();
    }

    function drawBoard(centerX, centerY, unit) {
      const radii = globalThis.DartsModel.radii;
      context.save();
      context.translate(centerX, centerY);
      context.scale(unit, unit);

      context.save();
      context.shadowColor = "rgba(18, 19, 17, 0.35)";
      context.shadowBlur = 3;
      context.shadowOffsetY = 2;
      fillCircle(BOARD_RADIUS, "#111513");
      context.restore();
      fillCircle(221.7, "#302f2b");
      fillCircle(217, "#191d1b");
      fillCircle(207, "#252927");
      fillCircle(radii.do, "#77776c");

      for (let index = 0; index < 20; index += 1) {
        const start = sectorStart(index);
        const end = start + ANGLE_STEP;
        const baseColor = SECTOR_COLORS[index % 2];

        sectorPath(context, 0, 0, radii.ti, radii.to, start, end);
        context.fillStyle = RING_COLORS[index % 2];
        context.fill();

        sectorPath(context, 0, 0, radii.to, radii.di, start, end);
        context.fillStyle = baseColor;
        context.fill();

        sectorPath(context, 0, 0, radii.di, radii.do, start, end);
        context.fillStyle = RING_COLORS[index % 2];
        context.fill();

        sectorPath(context, 0, 0, radii.ob, radii.ti, start, end);
        context.fillStyle = baseColor;
        context.fill();
      }

      fillCircle(radii.ob, RING_COLORS[1]);
      fillCircle(radii.ib, RING_COLORS[0]);

      context.lineWidth = 0.85;
      context.strokeStyle = "rgba(18, 22, 19, 0.78)";
      for (let index = 0; index < 20; index += 1) {
        const angle = -Math.PI / 2 - ANGLE_STEP / 2 + index * ANGLE_STEP;
        context.beginPath();
        context.moveTo(Math.cos(angle) * radii.ob, Math.sin(angle) * radii.ob);
        context.lineTo(Math.cos(angle) * radii.do, Math.sin(angle) * radii.do);
        context.stroke();
      }

      for (const radius of [radii.ib, radii.ob, radii.ti, radii.to, radii.di, radii.do]) {
        context.beginPath();
        context.arc(0, 0, radius, 0, Math.PI * 2);
        context.stroke();
      }

      context.font = "500 18px Roboto, system-ui, sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      const sectors = globalThis.DartsModel.sectors;
      for (let index = 0; index < sectors.length; index += 1) {
        const angle = -Math.PI / 2 + index * ANGLE_STEP;
        const radius = 195;
        context.fillStyle = "#f5f0e2";
        context.fillText(String(sectors[index]), Math.cos(angle) * radius, Math.sin(angle) * radius + 0.3);
      }

      context.beginPath();
      context.arc(0, 0, BOARD_RADIUS, 0, Math.PI * 2);
      context.lineWidth = 0.8;
      context.strokeStyle = "#77766d";
      context.stroke();

      context.restore();
    }

    function drawDensity(model, aim, unit) {
      if (!state.density) return;
      const view = viewGeometry();
      const key = [model.sx, model.sy, model.angle, model.alpha, model.centerRaw,
        model.biasX, model.biasY, model.meanX, model.meanY, model.modeX, model.modeY,
        aim.x, aim.y, width, height, view.centerX, view.centerY, unit].join(",");
      if (densityKey !== key) {
        densityCanvas = makeDensityCanvas(model, {...aim, centerX: view.centerX, centerY: view.centerY}, width, height, unit);
        densityKey = key;
      }
      if (densityCanvas) {
        const layer = densityCanvas;
        context.drawImage(layer.canvas, layer.left, layer.top, layer.width, layer.height);
      }
    }

    function drawTolerance(tolerance, centerX, centerY, unit) {
      const map = tolerance?.map;
      if (!map || !Number.isFinite(map.step) || map.step <= 0
        || !Number.isInteger(map.extent) || map.extent < 0
        || !Number.isFinite(map.best) || !Number.isFinite(tolerance.loss)
        || !map.values || typeof map.values.length !== "number") return;

      const side = map.extent * 2 + 1;
      const minimum = map.best - tolerance.loss;
      const hasErrors = map.errors && typeof map.errors.length === "number";
      const bestError = Number.isFinite(map.bestError) && map.bestError >= 0 ? map.bestError : 0;
      const normalRuns = [];
      const uncertainRuns = [];

      function valueAt(values, row, column) {
        if (row < 0 || row >= side || column < 0 || column >= side) return undefined;
        const rowValues = values[row] && typeof values[row].length === "number" ? values[row] : values;
        return Number(rowValues.length === side ? rowValues[column] : rowValues[row * side + column]);
      }

      function cellType(row, column) {
        const value = valueAt(map.values, row, column);
        if (!Number.isFinite(value)) return 0;
        const error = hasErrors ? valueAt(map.errors, row, column) : 0;
        if (!Number.isFinite(error) || error < 0) return 0;
        const overlapsCutoff = hasErrors
          && error + bestError > 0
          && value - error <= minimum + bestError
          && value + error >= minimum - bestError;
        if (overlapsCutoff) return 2;
        // The nominal threshold remains the source of the distance estimate.
        return value >= minimum ? 1 : 0;
      }

      for (let row = 0; row < side; row += 1) {
        let runType = cellType(row, 0);
        let runStart = 0;
        for (let column = 1; column <= side; column += 1) {
          const nextType = column < side ? cellType(row, column) : 0;
          if (nextType === runType) continue;
          if (runType !== 0) {
            const x = (runStart - map.extent) * map.step - map.step / 2;
            const y = (row - map.extent) * map.step - map.step / 2;
            const run = runType === 1 ? normalRuns : uncertainRuns;
            run.push(centerX + x * unit, centerY - (y + map.step) * unit,
              (column - runStart) * map.step * unit, map.step * unit);
          }
          runType = nextType;
          runStart = column;
        }
      }

      if (normalRuns.length === 0 && uncertainRuns.length === 0) return;
      context.save();
      context.beginPath();
      context.arc(centerX, centerY, globalThis.DartsModel.radii.do * unit, 0, Math.PI * 2);
      context.clip();
      for (const [runs, color] of [
        [normalRuns, "rgba(74, 123, 205, 0.31)"],
        [uncertainRuns, "rgba(164, 196, 239, 0.48)"],
      ]) {
        if (runs.length === 0) continue;
        context.beginPath();
        for (let index = 0; index < runs.length; index += 4) {
          context.rect(runs[index], runs[index + 1], runs[index + 2], runs[index + 3]);
        }
        context.fillStyle = color;
        context.fill();
      }
      context.restore();
    }

    function drawHits(points, centerX, centerY, unit) {
      if (!state.hits || !Array.isArray(points)) return;
      context.save();
      context.fillStyle = "rgba(24, 76, 126, 0.66)";
      context.strokeStyle = "rgba(255, 255, 255, 0.9)";
      context.lineWidth = 1;
      if (points.length <= 12000) {
        context.beginPath();
        for (let index = 0; index < points.length; index += 1) {
          const point = points[index];
          const x = centerX + point.x * unit;
          const y = centerY - point.y * unit;
          context.moveTo(x + 2.8, y);
          context.arc(x, y, 2.8, 0, Math.PI * 2);
        }
        context.fill();
        context.stroke();
      } else {
        const pointsCanvas = document.createElement("canvas");
        pointsCanvas.width = canvas.width;
        pointsCanvas.height = canvas.height;
        const pointsContext = pointsCanvas.getContext("2d");
        const image = pointsContext.createImageData(pointsCanvas.width, pointsCanvas.height);
        const radius = Math.max(1, Math.ceil(2.8 * pixelRatio));
        const centerXDevice = centerX * pixelRatio;
        const centerYDevice = centerY * pixelRatio;
        for (const point of points) {
          const x = Math.round(centerXDevice + point.x * unit * pixelRatio);
          const y = Math.round(centerYDevice - point.y * unit * pixelRatio);
          for (let dy = -radius; dy <= radius; dy += 1) {
            for (let dx = -radius; dx <= radius; dx += 1) {
              if (dx * dx + dy * dy > radius * radius) continue;
              const px = x + dx;
              const py = y + dy;
              if (px < 0 || px >= pointsCanvas.width || py < 0 || py >= pointsCanvas.height) continue;
              const offset = (py * pointsCanvas.width + px) * 4;
              image.data[offset] = 24;
              image.data[offset + 1] = 76;
              image.data[offset + 2] = 126;
              image.data[offset + 3] = 196;
            }
          }
        }
        pointsContext.putImageData(image, 0, 0);
        context.drawImage(pointsCanvas, 0, 0, width, height);
      }
      context.restore();
    }

    function drawObservations(points, centerX, centerY, unit) {
      if (!Array.isArray(points) || points.length === 0) return;
      const groups = new Map();
      for (const point of points) {
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
        const key = `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
        const group = groups.get(key);
        if (group) group.count += 1;
        else groups.set(key, {x: point.x, y: point.y, count: 1});
      }

      context.save();
      for (const point of groups.values()) {
        const x = centerX + point.x * unit;
        const y = centerY - point.y * unit;
        const radius = point.count > 1 ? 7 : 4.2;
        context.beginPath();
        context.arc(x, y, radius + 1.5, 0, Math.PI * 2);
        context.fillStyle = "#fff";
        context.fill();
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fillStyle = "#1768a1";
        context.fill();
        context.lineWidth = 1.4;
        context.strokeStyle = "#102433";
        context.stroke();
        if (point.count > 1) {
          context.font = "bold 9px system-ui, sans-serif";
          context.textAlign = "center";
          context.textBaseline = "middle";
          context.fillStyle = "#fff";
          context.fillText(String(point.count), x, y + 0.4);
        }
      }
      context.restore();
    }

    function rankMarkers() {
      const {centerX, centerY, unit} = viewGeometry();
      const targets = state.rankings.map((item, index) => ({
        tx: centerX + item.x * unit, ty: centerY - item.y * unit, item, index,
      })).filter(({tx, ty}) => tx >= 0 && tx <= width && ty >= 0 && ty <= height);
      const markers = [];
      for (const target of targets) {
        // Prefer a badge above the aim. Fan crowded badges around their points
        // in rank order, reserving room for any target's selection circle.
        let best;
        for (const radius of [28, 48, 68]) {
          for (let k = 0; k < 10; k++) {
            const angle = k * Math.PI / 5;
            const x = target.tx + radius * Math.sin(angle);
            const y = target.ty - radius * Math.cos(angle);
            const room = Math.min(x - 13, width - x - 13, y - 13, height - y - 13,
              ...targets.map(p => Math.hypot(x - p.tx, y - p.ty) - 24),
              ...markers.map(p => Math.hypot(x - p.x, y - p.y) - 29));
            if (!best || room > best.room) best = {x, y, room};
            if (room >= 0) break;
          }
          if (best.room >= 0) break;
        }
        markers.push({...target, x: best.x, y: best.y});
      }
      return markers;
    }

    function drawRankings(centerX, centerY, unit) {
      const marks = rankMarkers();
      context.save();
      for (const {tx, ty, x, y} of marks) {
        context.beginPath();
        context.moveTo(tx, ty);
        context.lineTo(x, y);
        context.strokeStyle = "#26342b";
        context.lineWidth = 3;
        context.stroke();
        context.strokeStyle = "#fffaf0";
        context.lineWidth = 1.3;
        context.stroke();
        context.beginPath();
        context.arc(tx, ty, 2.5, 0, Math.PI * 2);
        context.fillStyle = "#26342b";
        context.fill();
        context.stroke();
      }
      drawAim(state.aim, centerX, centerY, unit);
      for (const {x, y, index} of marks) {
        const isSelected = index === state.selected;
        context.beginPath();
        context.arc(x, y, 10.5, 0, Math.PI * 2);
        context.fillStyle = isSelected ? "#ad2922" : "#23372d";
        context.fill();
        context.lineWidth = isSelected ? 3 : 1.5;
        context.strokeStyle = "#fffaf0";
        context.stroke();
        context.font = "bold 12px system-ui, sans-serif";
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillStyle = "#fff";
        context.fillText(String(index + 1), x, y + 0.4);
      }
      context.restore();
    }

    function drawAim(aim, centerX, centerY, unit) {
      if (!aim || !Number.isFinite(aim.x) || !Number.isFinite(aim.y)) return;
      const x = centerX + aim.x * unit;
      const y = centerY - aim.y * unit;
      context.save();
      context.beginPath();
      context.arc(x, y, 9.2, 0, Math.PI * 2);
      context.fillStyle = "#fff";
      context.fill();
      context.lineWidth = 2.7;
      context.strokeStyle = "#171b19";
      context.stroke();
      context.beginPath();
      context.arc(x, y, 5.4, 0, Math.PI * 2);
      context.fillStyle = "#e52321";
      context.fill();
      context.lineWidth = 1;
      context.strokeStyle = "#fff";
      context.stroke();
      context.restore();
    }

    function drawCalibrationReticle(centerX, centerY) {
      context.save();
      context.beginPath();
      context.arc(centerX, centerY, 8, 0, Math.PI * 2);
      context.strokeStyle = "#fff";
      context.lineWidth = 3.2;
      context.stroke();
      context.beginPath();
      context.arc(centerX, centerY, 8, 0, Math.PI * 2);
      context.strokeStyle = "#27312c";
      context.lineWidth = 1.1;
      context.stroke();
      context.beginPath();
      context.moveTo(centerX - 11, centerY);
      context.lineTo(centerX - 4.2, centerY);
      context.moveTo(centerX + 4.2, centerY);
      context.lineTo(centerX + 11, centerY);
      context.moveTo(centerX, centerY - 11);
      context.lineTo(centerX, centerY - 4.2);
      context.moveTo(centerX, centerY + 4.2);
      context.lineTo(centerX, centerY + 11);
      context.strokeStyle = "#27312c";
      context.lineWidth = 1.1;
      context.stroke();
      context.restore();
    }

    function drawCalibrationCursor(aim, centerX, centerY, unit) {
      if (!aim || Math.hypot(aim.x, aim.y) < 0.1) return;
      const x = centerX + aim.x * unit;
      const y = centerY - aim.y * unit;
      context.save();
      context.beginPath();
      context.arc(x, y, 7, 0, Math.PI * 2);
      context.strokeStyle = "#fff";
      context.lineWidth = 3;
      context.stroke();
      context.beginPath();
      context.arc(x, y, 7, 0, Math.PI * 2);
      context.strokeStyle = "#1768a1";
      context.lineWidth = 1.5;
      context.stroke();
      context.beginPath();
      context.moveTo(x - 10, y);
      context.lineTo(x + 10, y);
      context.moveTo(x, y - 10);
      context.lineTo(x, y + 10);
      context.strokeStyle = "#1768a1";
      context.lineWidth = 1.2;
      context.stroke();
      context.restore();
    }

    function draw(nextState) {
      const oldMode = state.mode;
      const oldAim = state.aim && Number.isFinite(state.aim.x) && Number.isFinite(state.aim.y)
        ? {x: state.aim.x, y: state.aim.y} : null;
      const previousRank = oldMode === "rank" ? state.rankings[state.selected] : null;
      const oldRankAim = previousRank ? {x: previousRank.x, y: previousRank.y} : null;
      if (nextState && typeof nextState === "object") Object.assign(state, nextState);
      resize();
      const newAim = state.aim && Number.isFinite(state.aim.x) && Number.isFinite(state.aim.y)
        ? {x: state.aim.x, y: state.aim.y} : null;
      const playAimChanged = (state.mode === "practice" || state.mode === "checkout")
        && (oldAim?.x !== newAim?.x || oldAim?.y !== newAim?.y);
      if (state.mode === "practice" || state.mode === "checkout") {
        if (playAimChanged) {
          practiceCursor = state.aim ?? {x: 0, y: 0};
          practiceCursorVisible = false;
        } else if (oldMode !== state.mode || !practiceCursor) {
          practiceCursor = state.cursor ?? state.aim ?? {x: 0, y: 0};
          practiceCursorVisible = Boolean(state.cursor);
        } else if (state.cursor) {
          practiceCursor = state.cursor;
          practiceCursorVisible = true;
        }
      } else {
        practiceCursor = null;
        practiceCursorVisible = false;
      }
      if (zoomEnabled && oldMode !== state.mode) {
        focusCamera(state.mode === "calibrate" ? {x: 0, y: 0} : state.aim);
      } else if (zoomEnabled && playAimChanged && newAim) {
        // Practice rotations and completed checkout calculations change the
        // active target. Keep it centered while preserving pan on redraws.
        focusCamera(newAim);
      } else if (zoomEnabled && state.mode === "rank") {
        const selected = state.rankings[state.selected];
        const changed = selected && (!oldRankAim || selected.x !== oldRankAim.x || selected.y !== oldRankAim.y);
        if (changed) {
          const {centerX, centerY, unit} = viewGeometry();
          const x = centerX + selected.x * unit, y = centerY - selected.y * unit;
          if (x < 0 || x > width || y < 0 || y > height) focusCamera(selected);
        }
      }
      const { centerX, centerY, unit } = viewGeometry();
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, width, height);

      if (!globalThis.DartsModel || !globalThis.DartsModel.radii) return;
      drawBoard(centerX, centerY, unit);

      if (state.mode === "calibrate") {
        drawTolerance(state.tolerance, centerX, centerY, unit);
        if (state.model) drawDensity(state.model, {x: 0, y: 0}, unit);
        drawObservations(state.observations ?? state.points, centerX, centerY, unit);
        drawCalibrationReticle(centerX, centerY);
        drawCalibrationCursor(state.aim, centerX, centerY, unit);
      } else {
        drawTolerance(state.tolerance, centerX, centerY, unit);
        if (state.aim && state.model) drawDensity(state.model, state.aim, unit);
        if (state.mode === "practice") drawObservations(state.points, centerX, centerY, unit);
        else drawHits(state.points, centerX, centerY, unit);
        if (state.mode === "rank") drawRankings(centerX, centerY, unit);
        else drawAim(state.aim, centerX, centerY, unit);
        if ((state.mode === "practice" || state.mode === "checkout") && practiceCursorVisible) {
          drawCalibrationCursor(practiceCursor, centerX, centerY, unit);
        }
      }
    }

    function pointFromEvent(event) {
      const rect = canvas.getBoundingClientRect();
      const { centerX, centerY, unit } = viewGeometry();
      return {
        x: (event.clientX - rect.left - centerX) / unit,
        y: (centerY - (event.clientY - rect.top)) / unit,
      };
    }

    function pointerDown(event) {
      if (event.button !== 0 || pointers.has(event.pointerId)) return;
      if (pointers.size === 0) multiplePointers = false;
      if (pointers.size > 0) {
        multiplePointers = true;
        for (const pointer of pointers.values()) pointer.suppressed = true;
      }
      pointers.set(event.pointerId, {
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        dragged: false,
        suppressed: multiplePointers,
      });
      if (typeof canvas.setPointerCapture === "function") {
        canvas.setPointerCapture(event.pointerId);
      }
    }

    function pointerMove(event) {
      const pointer = pointers.get(event.pointerId);
      if (!pointer) return;
      let dx = event.clientX - pointer.lastX;
      let dy = event.clientY - pointer.lastY;
      pointer.lastX = event.clientX;
      pointer.lastY = event.clientY;
      if (!pointer.dragged && Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) >= 6) {
        pointer.dragged = true;
        dx = event.clientX - pointer.startX;
        dy = event.clientY - pointer.startY;
      }
      if (!zoomEnabled || !pointer.dragged || multiplePointers) return;
      if (!dx && !dy) return;
      const {unit} = viewGeometry();
      cameraX -= dx / unit;
      cameraY += dy / unit;
      clampCamera();
      draw();
    }

    function handleTap(event) {
      const point = pointFromEvent(event);
      if (state.mode === "calibrate") {
        if (typeof onAim === "function") onAim(point.x, point.y);
        return;
      }
      if (state.mode === "practice" || state.mode === "checkout") {
        practiceCursor = point;
        practiceCursorVisible = false;
        if (typeof onAim === "function") onAim(point.x, point.y);
        return;
      }
      if (state.mode === "rank") {
        const {centerX, centerY, unit} = viewGeometry();
        const x = centerX + point.x * unit;
        const y = centerY - point.y * unit;
        const marks = rankMarkers();
        // Give the numbered controls first choice; nearby aim points can be almost identical.
        const nearest = nearestMarker(marks, x, y, "x", "y", 17)
          ?? nearestMarker(marks, x, y, "tx", "ty", 11);
        if (nearest) onAim(nearest.item.x, nearest.item.y, nearest.index);
        return;
      }
      if (Math.hypot(point.x, point.y) > BOARD_RADIUS) return;
      if (typeof onAim === "function") onAim(point.x, point.y);
    }

    function nearestMarker(marks, x, y, xKey, yKey, distance) {
      let nearest;
      for (const mark of marks) {
        const d = Math.hypot(x - mark[xKey], y - mark[yKey]);
        if (d < distance) { nearest = mark; distance = d; }
      }
      return nearest;
    }

    function pointerUp(event) {
      const pointer = pointers.get(event.pointerId);
      if (!pointer) return;
      // A short, fast swipe may deliver its final displacement only on release.
      pointerMove(event);
      pointers.delete(event.pointerId);
      const suppress = pointer.dragged || pointer.suppressed || multiplePointers;
      if (pointers.size === 0) multiplePointers = false;
      if (!suppress) handleTap(event);
    }

    function pointerCancel(event) {
      if (!pointers.delete(event.pointerId)) return;
      for (const pointer of pointers.values()) pointer.suppressed = true;
      if (pointers.size === 0) multiplePointers = false;
    }

    function keyDown(event) {
      if (state.mode === "practice" || state.mode === "checkout") {
        if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
          event.preventDefault();
          const current = practiceCursor ?? state.cursor ?? state.aim ?? {x: 0, y: 0};
          const increment = event.shiftKey ? 5 : 1;
          const next = {x: current.x, y: current.y};
          if (event.key === "ArrowUp") next.y += increment;
          if (event.key === "ArrowDown") next.y -= increment;
          if (event.key === "ArrowLeft") next.x -= increment;
          if (event.key === "ArrowRight") next.x += increment;
          const view = viewGeometry();
          next.x = Math.max(-view.centerX / view.unit, Math.min((width - view.centerX) / view.unit, next.x));
          next.y = Math.max((view.centerY - height) / view.unit, Math.min(view.centerY / view.unit, next.y));
          practiceCursor = next;
          practiceCursorVisible = true;
          draw();
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (!event.repeat && typeof onAim === "function") {
            const point = practiceCursor ?? state.cursor ?? state.aim ?? {x: 0, y: 0};
            practiceCursorVisible = false;
            onAim(point.x, point.y);
          }
        }
        return;
      }
      if (state.mode === "calibrate") {
        if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
          event.preventDefault();
          const current = state.aim || {x: 0, y: 0};
          const increment = event.shiftKey ? 5 : 1;
          const next = {x: current.x, y: current.y};
          if (event.key === "ArrowUp") next.y += increment;
          if (event.key === "ArrowDown") next.y -= increment;
          if (event.key === "ArrowLeft") next.x -= increment;
          if (event.key === "ArrowRight") next.x += increment;
          const view = viewGeometry();
          const minX = -view.centerX / view.unit;
          const maxX = (width - view.centerX) / view.unit;
          const minY = (view.centerY - height) / view.unit;
          const maxY = view.centerY / view.unit;
          next.x = Math.max(minX, Math.min(maxX, next.x));
          next.y = Math.max(minY, Math.min(maxY, next.y));
          if (typeof onAim === "function") onAim(next.x, next.y, {type: "cursor"});
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (!event.repeat && typeof onAim === "function") {
            const aim = state.aim || {x: 0, y: 0};
            onAim(aim.x, aim.y, {type: "record"});
          }
        }
        return;
      }
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      if (state.mode === "rank") {
        const n = state.rankings.length;
        if (n) {
          const delta = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
          const i = (state.selected + n + delta) % n;
          onAim(state.rankings[i].x, state.rankings[i].y, i);
        }
        return;
      }
      const current = state.aim || { x: 0, y: 0 };
      const increment = event.shiftKey ? 5 : 1;
      const next = { x: current.x, y: current.y };
      if (event.key === "ArrowUp") next.y += increment;
      if (event.key === "ArrowDown") next.y -= increment;
      if (event.key === "ArrowLeft") next.x -= increment;
      if (event.key === "ArrowRight") next.x += increment;
      const distance = Math.hypot(next.x, next.y);
      if (distance > BOARD_RADIUS) {
        next.x *= BOARD_RADIUS / distance;
        next.y *= BOARD_RADIUS / distance;
      }
      if (typeof onAim === "function") onAim(next.x, next.y);
    }

    canvas.addEventListener("pointerdown", pointerDown);
    canvas.addEventListener("pointermove", pointerMove);
    canvas.addEventListener("pointerup", pointerUp);
    canvas.addEventListener("pointercancel", pointerCancel);
    canvas.addEventListener("lostpointercapture", pointerCancel);
    canvas.addEventListener("keydown", keyDown);
    resize();
    const observer = new ResizeObserver(() => {
      resize();
      draw();
    });
    observer.observe(canvas);
    function handleWindowResize() {
      resize();
      draw();
    }
    window.addEventListener("resize", handleWindowResize);

    return {
      draw,
      setZoom(enabled) {
        const nextEnabled = Boolean(enabled);
        if (nextEnabled === zoomEnabled) return;
        resize();
        zoomEnabled = nextEnabled;
        canvas.classList?.toggle("zoomed", zoomEnabled);
        canvas.style.touchAction = zoomEnabled ? "none" : "manipulation";
        if (zoomEnabled) {
          focusCamera(state.mode === "calibrate" ? {x: 0, y: 0} : state.aim);
        } else {
          cameraX = 0;
          cameraY = 0;
        }
        draw();
      },
      destroy() {
        observer.disconnect();
        window.removeEventListener("resize", handleWindowResize);
        canvas.removeEventListener("pointerdown", pointerDown);
        canvas.removeEventListener("pointermove", pointerMove);
        canvas.removeEventListener("pointerup", pointerUp);
        canvas.removeEventListener("pointercancel", pointerCancel);
        canvas.removeEventListener("lostpointercapture", pointerCancel);
        canvas.removeEventListener("keydown", keyDown);
      },
    };
  }

  globalThis.DartsBoard = { mount, toleranceDistances };
})();
