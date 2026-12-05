// SPDX-License-Identifier: MPL-2.0
(function (root) {
  "use strict";

  function mount(onPractice) {
    const panel = document.getElementById("visit-panel");
    const targets = document.getElementById("visit-targets");
    const charts = document.getElementById("visit-charts");
    const metrics = document.getElementById("visit-metrics");
    const inspector = document.getElementById("visit-inspector");
    const selectionCount = document.getElementById("visit-selection-count");
    const practice = document.getElementById("visit-practice");
    const sort = document.getElementById("visit-sort");
    const pairView = document.getElementById("visit-pair-view");
    const pairLegend = document.getElementById("visit-pair-legend");
    const pairChart = document.getElementById("visit-pair-chart");
    const pairInspector = document.getElementById("visit-pair-inspector");
    const pairScaleLabel = document.getElementById("visit-pair-y-label");
    let rows = [];
    let selected = new Set();
    let activeScore = 0;
    let maxProbability = 0;
    const pairColors = ["#bd674d", "#376f9f"];

    const display = value => Number.isFinite(Number(value)) ? Number(value).toFixed(1) : "—";
    const probability = value => {
      const amount = Number(value);
      if (!Number.isFinite(amount)) return "—";
      if (amount > 0 && amount < 0.0001) return "<0.01%";
      return (100 * amount).toFixed(2) + "%";
    };
    const targetName = row => row.result.label || row.result.group || "Target";

    function orderedRows() {
      const sorted = rows.slice();
      if (sort.value === "mean") sorted.sort((a, b) => numeric(b.visit.mean) - numeric(a.visit.mean));
      if (sort.value === "median") sorted.sort((a, b) =>
        numeric(b.visit.median) - numeric(a.visit.median) || numeric(b.visit.mean) - numeric(a.visit.mean));
      return sorted;
    }

    function numeric(value) {
      return Number.isFinite(Number(value)) ? Number(value) : -Infinity;
    }

    function inspect(row, score) {
      activeScore = Math.max(0, Math.min(180, Math.round(score)));
      inspector.textContent = `${targetName(row)} · ${activeScore} points · ${probability(row.visit.pmf[activeScore])} chance per visit`;
      const compared = [...selected].map(index => rows.find(candidate => candidate.index === index)).filter(Boolean);
      if (compared.length === 2) {
        pairInspector.textContent = `${activeScore} points per visit · ${targetName(compared[0])}: ${probability(compared[0].visit.pmf[activeScore])} · ${targetName(compared[1])}: ${probability(compared[1].visit.pmf[activeScore])}`;
      }
      for (const canvas of charts.querySelectorAll("canvas")) canvas.dataset.score = String(activeScore);
      drawAll();
    }

    function selectScore(score) {
      const active = [...selected].map(index => rows.find(candidate => candidate.index === index)).filter(Boolean);
      if (active.length) inspect(active[0], score);
      else if (rows.length) inspect(rows[0], score);
    }

    function scoreAtPointer(event, canvas) {
      const bounds = canvas.getBoundingClientRect();
      if (!bounds.width) return activeScore;
      return Math.max(0, Math.min(180, Math.floor(181 * (event.clientX - bounds.left) / bounds.width)));
    }

    function drawRow(row, canvas) {
      const bounds = canvas.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const ratio = Math.max(1, window.devicePixelRatio || 1);
      const width = Math.round(bounds.width * ratio);
      const height = Math.round(bounds.height * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const context = canvas.getContext("2d");
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const cssWidth = bounds.width;
      const cssHeight = bounds.height;
      const left = 0;
      const right = cssWidth;
      const top = 4;
      const bottom = cssHeight - 4;
      const barWidth = (right - left) / 181;
      const isSelected = selected.has(row.index);
      context.clearRect(0, 0, cssWidth, cssHeight);
      context.fillStyle = "#f6f7f2";
      context.fillRect(left, top, right - left, bottom - top);
      context.strokeStyle = "#e4e9e1";
      context.lineWidth = 1;
      for (const tick of [0, 30, 60, 90, 120, 150, 180]) {
        const x = left + (tick / 180) * right;
        context.beginPath();
        context.moveTo(x, top);
        context.lineTo(x, bottom);
        context.stroke();
      }
      for (const fraction of [0.25, 0.5, 0.75]) {
        const y = bottom - fraction * (bottom - top);
        context.beginPath();
        context.moveTo(left, y);
        context.lineTo(right, y);
        context.stroke();
      }
      const scale = Math.max(maxProbability, 1e-12);
      const active = Number(canvas.dataset.score || activeScore);
      for (let score = 0; score <= 180; score++) {
        const value = Number(row.visit.pmf[score]) || 0;
        if (value <= 0) continue;
        const x = left + score * barWidth;
        const barHeight = (value / scale) * (bottom - top);
        context.fillStyle = score === active ? "#c4513f" : isSelected ? "#2e7354" : "#8eaa95";
        context.fillRect(x, bottom - barHeight, Math.max(1, barWidth - 0.6), barHeight);
      }
      context.strokeStyle = "#708477";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(left, bottom + 0.5);
      context.lineTo(right, bottom + 0.5);
      context.stroke();
    }

    function drawAll() {
      for (const canvas of charts.querySelectorAll("canvas[data-index]")) {
        const row = rows.find(candidate => candidate.index === Number(canvas.dataset.index));
        if (row) drawRow(row, canvas);
      }
      drawPair();
    }

    function drawPair() {
      const activeRows = [...selected].map(index => rows.find(row => row.index === index)).filter(Boolean);
      pairView.hidden = activeRows.length !== 2;
      if (activeRows.length !== 2) {
        pairLegend.replaceChildren();
        pairInspector.textContent = "Select two targets to see their distributions overlaid.";
        return;
      }
      pairScaleLabel.textContent = `Probability per visit · shared scale to ${probability(maxProbability)}`;
      const bounds = pairChart.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const ratio = Math.max(1, window.devicePixelRatio || 1);
      const width = Math.round(bounds.width * ratio);
      const height = Math.round(bounds.height * ratio);
      if (pairChart.width !== width || pairChart.height !== height) {
        pairChart.width = width;
        pairChart.height = height;
      }
      const context = pairChart.getContext("2d");
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const cssWidth = bounds.width;
      const cssHeight = bounds.height;
      const top = 7;
      const bottom = cssHeight - 8;
      const scale = Math.max(maxProbability, 1e-12);
      context.clearRect(0, 0, cssWidth, cssHeight);
      context.fillStyle = "#f6f7f2";
      context.fillRect(0, top, cssWidth, bottom - top);
      context.strokeStyle = "#e4e9e1";
      context.lineWidth = 1;
      for (const tick of [0, 30, 60, 90, 120, 150, 180]) {
        const x = tick / 180 * cssWidth;
        context.beginPath();
        context.moveTo(x, top);
        context.lineTo(x, bottom);
        context.stroke();
      }
      for (const fraction of [0.25, 0.5, 0.75]) {
        const y = bottom - fraction * (bottom - top);
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(cssWidth, y);
        context.stroke();
      }
      activeRows.forEach((row, rowIndex) => {
        const color = pairColors[rowIndex];
        const barWidth = cssWidth / 181;
        for (let score = 0; score <= 180; score++) {
          const value = Number(row.visit.pmf[score]) || 0;
          if (value <= 0) continue;
          const barHeight = value / scale * (bottom - top);
          const x = score * barWidth;
          context.globalAlpha = rowIndex === 0 ? 0.56 : 0.62;
          context.fillStyle = color;
          context.fillRect(x, bottom - barHeight, Math.max(1, barWidth - 0.3), barHeight);
          context.globalAlpha = 1;
        }
      });
      const activeX = (activeScore + 0.5) / 181 * cssWidth;
      context.strokeStyle = "#b94035";
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(activeX, top);
      context.lineTo(activeX, bottom);
      context.stroke();
      context.strokeStyle = "#708477";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(0, bottom + 0.5);
      context.lineTo(cssWidth, bottom + 0.5);
      context.stroke();

      pairLegend.replaceChildren();
      activeRows.forEach((row, rowIndex) => {
        const item = document.createElement("span");
        item.className = "visit-pair-legend-item";
        const swatch = document.createElement("i");
        swatch.style.backgroundColor = pairColors[rowIndex];
        const label = document.createElement("span");
        label.textContent = targetName(row);
        item.append(swatch, label);
        pairLegend.append(item);
      });
    }

    function updateSelection() {
      for (const button of targets.querySelectorAll("button[data-index]")) {
        const index = Number(button.dataset.index);
        button.setAttribute("aria-pressed", String(selected.has(index)));
      }
      const count = selected.size;
      selectionCount.textContent = count
        ? `${count} distribution${count === 1 ? "" : "s"} selected for comparison and practice.`
        : "Choose up to two distributions to compare or practice.";
      practice.disabled = count === 0 || !rows.length;
      practice.textContent = count === 1 ? "Practice selected target" : "Practice selected targets";
      drawAll();
    }

    function render() {
      targets.replaceChildren();
      charts.replaceChildren();
      metrics.replaceChildren();
      if (!rows.length) {
        pairView.hidden = true;
        pairLegend.replaceChildren();
        inspector.textContent = "Target score distributions will appear here.";
        pairInspector.textContent = "Select two targets to see their distributions overlaid.";
        selectionCount.textContent = "Run a target search to compare distributions.";
        practice.disabled = true;
        return;
      }

      const ordered = orderedRows();
      for (const row of ordered) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "visit-target";
        button.dataset.index = String(row.index);
        button.setAttribute("aria-pressed", String(selected.has(row.index)));
        button.setAttribute("aria-label", `Select ${targetName(row)} distribution for comparison and practice`);
        button.textContent = `${row.index + 1}. ${targetName(row)}`;
        button.addEventListener("click", () => {
          if (selected.has(row.index)) selected.delete(row.index);
          else if (selected.size < 2) selected.add(row.index);
          else {
            const first = selected.values().next().value;
            selected.delete(first);
            selected.add(row.index);
          }
          updateSelection();
          selectScore(activeScore);
        });
        targets.append(button);

        const line = document.createElement("div");
        line.className = "visit-chart-row";
        line.dataset.index = String(row.index);
        const name = document.createElement("span");
        name.className = "visit-chart-name";
        name.textContent = targetName(row);
        const canvas = document.createElement("canvas");
        canvas.className = "visit-chart";
        canvas.dataset.index = String(row.index);
        canvas.dataset.score = String(activeScore);
        canvas.tabIndex = 0;
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${targetName(row)} visit score probability distribution. Use left and right arrow keys to inspect score probabilities.`);
        canvas.addEventListener("pointermove", event => {
          inspect(row, scoreAtPointer(event, canvas));
        });
        canvas.addEventListener("click", event => inspect(row, scoreAtPointer(event, canvas)));
        canvas.addEventListener("focus", () => inspect(row, activeScore));
        canvas.addEventListener("keydown", event => {
          let score = activeScore;
          if (event.key === "ArrowLeft") score--;
          else if (event.key === "ArrowRight") score++;
          else if (event.key === "Home") score = 0;
          else if (event.key === "End") score = 180;
          else return;
          event.preventDefault();
          inspect(row, score);
        });
        line.append(name, canvas);
        charts.append(line);
      }

      const metricTitles = [
        ["mean", "Average"], ["median", "Median"], ["ton", "100+"], ["ton40", "140+"], ["p180", "180"]
      ];
      for (const row of ordered) {
        const item = document.createElement("div");
        item.className = "visit-metric-row";
        const name = document.createElement("strong");
        name.textContent = targetName(row);
        item.append(name);
        for (const [key, title] of metricTitles) {
          const cell = document.createElement("span");
          cell.className = "visit-metric-cell";
          cell.setAttribute("aria-label", `${title} ${key === "mean" || key === "median" ? "score" : "visits"}`);
          const label = document.createElement("small");
          label.textContent = title;
          const value = document.createElement("b");
          value.textContent = key === "mean" || key === "median" ? display(row.visit[key]) : probability(row.visit[key]);
          cell.append(label, value);
          item.append(cell);
        }
        metrics.append(item);
      }
      updateSelection();
      const first = rows[0];
      inspect(first, 0);
    }

    sort.addEventListener("change", render);
    practice.addEventListener("click", () => {
      let chosen = [...selected].map(index => rows.find(row => row.index === index)?.result).filter(Boolean);
      if (!chosen.length) chosen = rows.slice(0, 2).map(row => row.result);
      onPractice?.(chosen);
    });
    window.addEventListener("resize", drawAll);
    const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(drawAll) : null;
    if (resizeObserver) {
      resizeObserver.observe(panel);
      resizeObserver.observe(charts);
      resizeObserver.observe(pairView);
    }
    pairChart.addEventListener("pointermove", event => {
      selectScore(scoreAtPointer(event, pairChart));
    });
    pairChart.addEventListener("click", event => selectScore(scoreAtPointer(event, pairChart)));
    pairChart.addEventListener("focus", () => selectScore(activeScore));
    pairChart.addEventListener("keydown", event => {
      let score = activeScore;
      if (event.key === "ArrowLeft") score--;
      else if (event.key === "ArrowRight") score++;
      else if (event.key === "Home") score = 0;
      else if (event.key === "End") score = 180;
      else return;
      event.preventDefault();
      selectScore(score);
    });

    return {
      set(results = [], visits = []) {
        const inputs = results.slice(0, 5).map((result, index) => ({result, visit: visits[index], index}))
          .filter(row => (Array.isArray(row.visit?.pmf) || (ArrayBuffer.isView(row.visit?.pmf) && !(row.visit.pmf instanceof DataView))) && row.visit.pmf.length >= 181)
          .map(row => ({...row, visit: {...row.visit, pmf: Array.from(row.visit.pmf).slice(0, 181)}}));
        rows = inputs;
        selected = new Set(rows.slice(0, 2).map(row => row.index));
        maxProbability = rows.reduce((maximum, row) => Math.max(maximum, ...row.visit.pmf.map(value => Number(value) || 0)), 0);
        document.getElementById("visit-y-label").textContent = `Probability per visit · shared scale to ${probability(maxProbability)}`;
        render();
      }
    };
  }

  root.DartsComparison = {mount};
})(globalThis);
