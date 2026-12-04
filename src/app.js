// SPDX-License-Identifier: MPL-2.0
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const physics = globalThis.DartsModel;
  const presets = JSON.parse($('preset-data').textContent);
  const presetShape = {
    circular: {ratio: 1, angle: 0, skew: 0},
    elliptical: {ratio: 2, angle: 0, skew: 0},
    skew: {ratio: 2, angle: 0, skew: 4}
  };
  let config = {kind: 'circular', radius: 20, ...presetShape.circular, anchor: 'mean'};
  let model = physics.make(config);
  let usePlayer = false;
  let mode = 'aim';
  let manualAim = {x: 0, y: (physics.radii.ti + physics.radii.to) / 2};
  let recordingCursor = {x: 0, y: 0};
  let aim = manualAim;
  let rankings = [];
  let selected = -1;
  let worker = null;
  let workerUrl = null;
  let finiteCount = 100;
  let sample = null;
  let haltonStart = 1;
  let expected = 0;
  let pendingFrame = 0;

  const page = document.documentElement;
  const phoneSize = window.matchMedia('(max-width: 760px), (max-width: 960px) and (pointer: coarse)');
  const layoutKey = 'darts.layout.v1';
  const workspace = document.querySelector('.workspace');
  const panelScroll = {board: 0, settings: 0};
  let preferredLayout = null;
  try {
    const saved = localStorage.getItem(layoutKey);
    if (saved === 'mobile' || saved === 'desktop') preferredLayout = saved;
  } catch { /* The switch also works for the lifetime of this tab. */ }

  function showPanel(panel, restoreScroll = false) {
    if (restoreScroll) panelScroll[page.dataset.panel] = workspace.scrollTop;
    page.dataset.panel = panel;
    const inSettings = panel === 'settings';
    $('mobile-panel-label').textContent = inSettings ? 'Back to board' : 'Settings';
    $('mobile-panel-switch').setAttribute('aria-expanded', String(inSettings));
    if (page.dataset.layout === 'mobile') workspace.scrollTop = restoreScroll ? panelScroll[panel] : 0;
  }

  function updateLayout() {
    const layout = preferredLayout ?? (phoneSize.matches ? 'mobile' : 'desktop');
    page.dataset.layout = layout;
    const action = layout === 'mobile' ? 'Switch to desktop layout' : 'Switch to mobile layout';
    $('layout-switch').setAttribute('aria-label', action);
    $('layout-switch').title = action;
    showPanel('board');
  }

  $('layout-switch').onclick = () => {
    const next = page.dataset.layout === 'mobile' ? 'desktop' : 'mobile';
    const automatic = phoneSize.matches ? 'mobile' : 'desktop';
    preferredLayout = next === automatic ? null : next;
    try {
      if (preferredLayout) localStorage.setItem(layoutKey, preferredLayout);
      else localStorage.removeItem(layoutKey);
    } catch { /* Keep the choice in memory when storage is unavailable. */ }
    updateLayout();
  };
  phoneSize.addEventListener('change', () => { if (!preferredLayout) updateLayout(); });
  $('mobile-panel-switch').onclick = () => {
    const openingSettings = page.dataset.panel === 'board';
    showPanel(openingSettings ? 'settings' : 'board', true);
    $(openingSettings ? 'settings-column' : 'board').focus({preventScroll: true});
  };
  updateLayout();

  const previewSize = 512;
  const format = (number, places = 3) => Number(number.toFixed(places)).toString();
  const signed = value => (value > 0 ? '+' : '') + format(value, 1);
  const inRange = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
  const label = value => ({IB: 'Inner bull', OB: 'Outer bull', Miss: 'Miss'})[value] || value;

  function presetKey() {
    if (usePlayer) return null;
    const shape = presetShape[config.kind];
    if (config.ratio !== shape.ratio || config.angle !== shape.angle || config.skew !== shape.skew) return null;
    const key = [config.kind, config.kind === 'skew' ? config.anchor : 'mean', config.radius].join(':');
    return Object.hasOwn(presets, key) ? key : null;
  }

  function updateInputs() {
    $('player-option').disabled = !recording.fit;
    $('model-kind').value = usePlayer ? 'player' : config.kind;
    $('manual-spread').hidden = usePlayer;
    $('player-note').hidden = !usePlayer;
    if (usePlayer) {
      $('player-note').textContent = recording.summary();
      return;
    }
    $('radius').value = format(config.radius, 5);
    $('radius-slider').value = Math.round(Math.log10(config.radius) * 1000 / 3);
    $('radius-slider').setAttribute('aria-valuetext', format(config.radius) + ' millimetres');
    const hasStop = [...$('radius-stops').options].some(opt => opt.value === String(config.radius));
    $('radius-stops').value = hasStop ? String(config.radius) : '';
    $('ratio').value = format(config.ratio, 5);
    $('angle').value = format(config.angle);
    $('sx').value = format(model.sx, 5);
    $('sy').value = format(model.sy, 5);
    $('skew').value = format(config.skew);
    $('anchor').value = config.anchor;
    $('sigma-note').hidden = config.kind !== 'circular';
    $('sigma-note').textContent = 'Gaussian σ = ' + format(model.sx, 2) + ' mm on each axis.';
    $('shape-controls').hidden = config.kind === 'circular';
    const shapePanel = $('shape-controls').closest('details');
    shapePanel.hidden = config.kind === 'circular';
    $('axes-controls').hidden = config.kind !== 'elliptical';
    $('skew-controls').hidden = config.kind !== 'skew';
    $('anchor-controls').hidden = config.kind !== 'skew';
  }

  function halton(index, base) {
    let value = 0;
    let weight = 1 / base;
    while (index > 0) {
      value += (index % base) * weight;
      index = Math.floor(index / base);
      weight /= base;
    }
    return value;
  }

  function throwSample(count) {
    const points = [];
    let total = 0;
    let misses = 0;
    const random = $('sampler').value === 'random';
    const bits = random ? new Uint32Array(2 * Math.min(count, 8192)) : null;
    for (let i = 0; i < count; i++) {
      let u, v;
      if (random) {
        const offset = (2 * i) % bits.length;
        if (offset === 0) crypto.getRandomValues(bits);
        u = (bits[offset] + 0.5) / 4294967296;
        v = (bits[offset + 1] + 0.5) / 4294967296;
      } else {
        u = halton(haltonStart + i, 2);
        v = halton(haltonStart + i, 3);
      }
      const error = physics.sample(model, u, v);
      const point = {x: aim.x + error.x, y: aim.y + error.y};
      const score = physics.board(point.x, point.y).score;
      points.push(point);
      total += score;
      if (score === 0) misses++;
    }
    return {points, total, misses};
  }

  function render() {
    if (mode === 'calibrate') {
      boardView.draw({mode, aim: recordingCursor, model: recording.model, density: $('cal-density').checked,
        hits: true, points: recording.points, rankings: [], selected: -1});
      return;
    }
    if (!sample && (finiteCount !== null || $('hits').checked)) {
      sample = throwSample(finiteCount ?? previewSize);
    }
    const field = physics.board(aim.x, aim.y);
    $('aim-label').textContent = label(field.label);
    $('coord-value').textContent = 'x ' + signed(aim.x) + ' · y ' + signed(aim.y) + ' mm';
    $('score-value').textContent = (finiteCount === null ? expected : sample.total / finiteCount).toFixed(2);
    $('score-caption').textContent = finiteCount === null ? 'Expected points per dart' : 'Simulated points per dart';
    $('expected-value').textContent = expected.toFixed(2);
    $('expected-label').hidden = finiteCount === null;
    $('expected-value').hidden = finiteCount === null;
    const details = [];
    if (finiteCount !== null) details.push(finiteCount.toLocaleString() + (finiteCount === 1 ? ' throw' : ' throws'));
    else if ($('hits').checked) details.push('Sample preview · ' + previewSize + ' throws');
    else details.push('Infinite throws · integrated score');
    if (sample && (finiteCount !== null || $('hits').checked)) {
      details.push(sample.misses.toLocaleString() + (sample.misses === 1 ? ' miss' : ' misses'));
    }
    $('sample-info').textContent = details.join(' · ');
    $('reroll').disabled = finiteCount === null && !$('hits').checked;
    $('sampler').disabled = $('reroll').disabled;
    boardView.draw({model, aim, mode, rankings, selected, density: $('density').checked,
      hits: $('hits').checked, points: sample?.points ?? []});
  }

  function recalculate() {
    sample = null;
    cancelAnimationFrame(pendingFrame);
    if (mode === 'calibrate') { render(); return; }
    pendingFrame = requestAnimationFrame(() => {
      expected = physics.expected(model, aim.x, aim.y);
      render();
      pendingFrame = 0;
    });
  }

  function showResult(index) {
    const result = rankings[index];
    if (!result) return;
    selected = index;
    aim = {x: result.x, y: result.y};
    [...$('rank-list').children].forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    recalculate();
  }

  function displayRankings(results, message) {
    rankings = results;
    selected = -1;
    $('rank-list').replaceChildren();
    results.forEach((result, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rank-result';
      button.setAttribute('aria-pressed', 'false');
      const number = document.createElement('span');
      number.className = 'rank-number';
      number.textContent = String(index + 1);
      const target = document.createElement('strong');
      target.textContent = label(result.label);
      const score = document.createElement('span');
      score.className = 'rank-score';
      score.textContent = result.expected.toFixed(2) + ' pts';
      button.append(number, target, score);
      button.addEventListener('click', () => {
        showResult(index);
        if (page.dataset.layout === 'mobile') {
          showPanel('board');
          $('board').focus({preventScroll: true});
        }
      });
      $('rank-list').append(button);
    });
    const rounded = results.map(row => row.expected.toFixed(2));
    const tiedAtDisplayPrecision = new Set(rounded).size < rounded.length;
    $('rank-status').textContent = message + (tiedAtDisplayPrecision
      ? ' Some targets tie to two decimal places.' : '');
    if (mode === 'rank') {
      $('board-hint').textContent = results.length
        ? 'Select a ranked target to inspect its throws.'
        : 'The marker shows your last aim point until a target is found.';
    }
    if (results.length) showResult(0);
  }

  function stopSearch() {
    if (worker) worker.terminate();
    worker = null;
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    workerUrl = null;
  }

  function refreshRanking() {
    stopSearch();
    const key = mode === 'rank' ? presetKey() : null;
    $('search').disabled = Boolean(key);
    if (key) displayRankings(presets[key], 'Precomputed for this spread.');
    else displayRankings([], 'Choose Find best targets to rank this spread.');
  }

  function runSearch() {
    stopSearch();
    $('search').disabled = true;
    displayRankings([], 'Searching the board…');
    render();
    function finish(message) {
      stopSearch();
      $('search').disabled = false;
      $('rank-status').textContent = message;
    }
    try {
      const source = [$('model-source').textContent, $('rank-source').textContent,
        'self.onmessage = event => self.postMessage(DartsRank.search(event.data));'].join('\n');
      workerUrl = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
      const active = new Worker(workerUrl);
      worker = active;
      active.onmessage = event => {
        if (worker !== active) return;
        finish('');
        displayRankings(event.data, 'Calculated for this spread.');
      };
      active.onerror = event => {
        if (worker === active) finish('Search failed. ' + (event.message || 'Please try again.'));
      };
      active.postMessage(usePlayer ? recording.fit.config : config);
    } catch (error) {
      finish('Search unavailable. ' + error.message);
    }
  }

  function changeConfig(patch) {
    usePlayer = false;
    config = {...config, ...patch};
    model = physics.make(config);
    updateInputs();
    refreshRanking();
    recalculate();
  }

  function setMode(next) {
    if (next === 'aim') aim = manualAim;
    mode = next;
    panelScroll.settings = 0;
    panelScroll.board = 0;
    $('mobile-mode').value = next;
    $('mobile-record-summary').hidden = next !== 'calibrate';
    for (const id of ['aim', 'rank', 'calibrate']) {
      $('mode-' + id).setAttribute('aria-pressed', String(next === id));
    }
    const calibrating = mode === 'calibrate';
    $('board').setAttribute('aria-label', calibrating
      ? 'Record a dart landing. Click, or move the cursor with the arrow keys and press Enter to record.'
      : mode === 'rank' ? 'Ranked aim points. Use the arrow keys to select a result.'
        : 'Choose an aim point. Click the board or use the arrow keys to move.');
    $('rank-panel').hidden = next !== 'rank';
    $('calibration-panel').hidden = !calibrating;
    for (const selector of ['.settings-panel', '.result-card', '.overlay-controls']) {
      document.querySelector(selector).hidden = calibrating;
    }
    $('board-hint').textContent = next === 'aim'
      ? 'Select a spot on the board to aim there.'
      : calibrating ? 'Aim at the bull. Mark each dart where it landed.'
        : 'Select a ranked target to inspect its throws.';
    refreshRanking();
    recalculate();
  }

  const boardView = DartsBoard.mount($('board'), (x, y, action) => {
    if (mode === 'calibrate') {
      if (action?.type === 'cursor') {
        recordingCursor = {x, y};
        render();
      } else {
        if (!action) recordingCursor = {x: 0, y: 0};
        recording.add(x, y);
      }
    } else if (mode === 'rank') {
      if (Number.isInteger(action)) showResult(action);
    } else {
      manualAim = {x, y};
      aim = manualAim;
      recalculate();
    }
  });
  $('board-zoom').onclick = () => {
    const button = $('board-zoom');
    const enabled = button.getAttribute('aria-pressed') !== 'true';
    boardView.setZoom(enabled);
    button.setAttribute('aria-pressed', String(enabled));
    $('zoom-hint').hidden = !enabled;
    button.title = enabled ? 'Show the full board' : 'Zoom in four times';
  };
  function applyRecording(next) {
    if (!recording.fit) return;
    usePlayer = true;
    model = recording.model;
    updateInputs();
    setMode(next);
  }
  const recording = DartsRecording.mount(() => {
    const previouslyMeasured = usePlayer;
    if (usePlayer) {
      usePlayer = Boolean(recording.fit);
      model = recording.model ?? physics.make(config);
    }
    updateInputs();
    if (previouslyMeasured && mode !== 'calibrate') refreshRanking();
    if (mode === 'calibrate' || previouslyMeasured) recalculate();
  }, next => {
    applyRecording(next);
    if (page.dataset.layout === 'mobile') {
      showPanel('board');
      $('board').focus({preventScroll: true});
    }
    if (next === 'rank') runSearch();
  });
  $('mobile-mode').onchange = e => {
    showPanel('board');
    setMode(e.target.value);
  };
  $('cal-density').onchange = render;
  $('mode-aim').onclick = () => setMode('aim');
  $('mode-rank').onclick = () => setMode('rank');
  $('mode-calibrate').onclick = () => setMode('calibrate');
  $('search').onclick = runSearch;
  $('model-kind').onchange = e => {
    const kind = e.target.value;
    if (kind === 'player') { applyRecording(mode); return; }
    changeConfig({kind, ...presetShape[kind], anchor: 'mean'});
  };
  $('radius-stops').onchange = e => {
    if (e.target.value) changeConfig({radius: Number(e.target.value)});
  };
  $('radius-slider').oninput = e => {
    const radius = 10 ** (Number(e.target.value) * 3 / 1000);
    changeConfig({radius: Number(radius.toPrecision(3))});
  };
  for (const id of ['radius', 'angle', 'ratio', 'skew']) {
    $(id).onchange = () => {
      const field = $(id);
      if (field.value === '' || !field.reportValidity()) { updateInputs(); return; }
      changeConfig({[id]: Number(field.value)});
    };
  }
  for (const id of ['sx', 'sy']) {
    $(id).onchange = () => {
      const field = $(id);
      if (field.value === '' || !field.reportValidity()) { updateInputs(); return; }
      const sx = id === 'sx' ? Number(field.value) : model.sx;
      const sy = id === 'sy' ? Number(field.value) : model.sy;
      const ratio = sy / sx;
      const radius = physics.radiusFromAxes(sx, sy);
      if (!inRange(ratio, 0.15, 6) || !inRange(radius, 1, 1000)) {
        field.setCustomValidity('Choose axes with a Y/X ratio of 0.15–6 and a 50% radius of 1–1,000 mm.');
        field.reportValidity();
        field.setCustomValidity('');
        updateInputs();
        return;
      }
      changeConfig({ratio, radius});
    };
  }
  $('anchor').onchange = e => changeConfig({anchor: e.target.value});
  function updateCount() {
    const choice = $('count').value;
    $('custom-count-wrap').hidden = choice !== 'custom';
    if (choice === 'custom') {
      const field = $('custom-count');
      if (!field.value || !field.reportValidity()) return;
      finiteCount = Number(field.value);
    } else {
      finiteCount = choice === 'infinity' ? null : Number(choice);
    }
    haltonStart = 1;
    sample = null;
    render();
  }
  $('count').onchange = updateCount;
  $('custom-count').onchange = updateCount;
  $('sampler').onchange = () => { haltonStart = 1; sample = null; render(); };
  $('reroll').onclick = () => {
    haltonStart += finiteCount ?? previewSize;
    sample = null;
    render();
  };
  $('density').onchange = render;
  $('hits').onchange = render;
  window.addEventListener('pagehide', stopSearch);
  window.addEventListener('pageshow', event => {
    if (event.persisted && mode === 'rank' && rankings.length === 0) {
      refreshRanking();
      recalculate();
    }
  });
  updateInputs();
  setMode('aim');
  updateCount();
})();
