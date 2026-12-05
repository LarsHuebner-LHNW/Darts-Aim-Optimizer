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
  let recommendations = [];
  let selected = -1;
  const searchJob = DartsJobs.slot();
  const visitJob = DartsJobs.slot();
  const mapJob = DartsJobs.slot();
  let toleranceMap = null;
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
  const getConfig = () => usePlayer ? recording.fit.config : config;
  const objective = () => $('rank-objective').value;
  const isExercise = () => mode === 'practice' || mode === 'checkout';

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
    if (isExercise()) {
      const state = mode === 'practice' ? practice.board(camera.ready) : checkout.board(camera.ready);
      $('board-hint').textContent = state.hint;
      $('play-summary').textContent = state.summary;
      boardView.draw({mode, aim: state.aim, model: null, density: false, hits: true,
        points: state.points ?? [], rankings: [], selected: -1, tolerance: null});
      return;
    }
    if (mode === 'calibrate') {
      $('board-hint').textContent = camera.ready ? 'Aim at the inner bull. Autodarts records each landing.'
        : 'Aim at the bull. Mark each dart where it landed.';
      boardView.draw({mode, aim: recordingCursor, model: recording.model, density: $('cal-density').checked,
        hits: true, points: recording.points, rankings: [], selected: -1, tolerance: null});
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
    const loss = $('tolerance-loss').valueAsNumber;
    const tolerance = mode === 'rank' && $('tolerance').checked && toleranceMap &&
      Number.isFinite(loss) && $('tolerance-loss').validity.valid
      ? {map: toleranceMap, loss: objective() === 'threshold' ? loss / 100 : loss} : null;
    const distances = tolerance && DartsBoard.toleranceDistances(tolerance.map, tolerance.loss, aim);
    $('tolerance-distances').textContent = distances
      ? 'From this aim, about ' + ['left', 'right', 'up', 'down'].map(dir =>
        format(distances[dir], 0) + ' mm ' + dir).join(' · ') + ' before leaving the region.'
      : tolerance ? 'The nearest grid cell to this aim is outside the estimated tolerance region.' : '';
    boardView.draw({model, aim, mode, rankings, selected, density: $('density').checked, tolerance,
      hits: $('hits').checked, points: sample?.points ?? []});
  }

  function recalculate() {
    sample = null;
    cancelAnimationFrame(pendingFrame);
    if (mode === 'calibrate' || isExercise()) { render(); return; }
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
    if (results.length) recommendations = results;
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
      score.textContent = objective() === 'mean' ? (3 * result.expected).toFixed(2) + ' pts/visit'
        : objective() === 'median' ? result.value + ' pts/visit'
          : result.value > 0 && result.value < 0.0001 ? (100 * result.value).toPrecision(2) + '%' : (100 * result.value).toFixed(2) + '%';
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
    const rounded = [...$('rank-list').querySelectorAll('.rank-score')].map(el => el.textContent);
    const tiedAtDisplayPrecision = new Set(rounded).size < rounded.length;
    $('rank-status').textContent = message + (tiedAtDisplayPrecision
      ? ' Some targets tie at the displayed precision.' : '');
    if (mode === 'rank') {
      $('board-hint').textContent = results.length
        ? 'Select a ranked target to inspect its throws.'
        : 'The marker shows your last aim point until a target is found.';
    }
    $('visit-panel').hidden = true;
    if (results.length) {
      showResult(0);
      function showVisits(visits) {
        $('visit-panel').hidden = false;
        // The expectation can be integrated directly with higher precision than
        // the sampled histogram. Use it for display and the comparison sort.
        comparison.set(results, visits.map((v, i) => ({...v, mean: 3 * results[i].expected})));
      }
      if (results.every(r => r.visit)) showVisits(results.map(r => r.visit));
      else visitJob.run({kind: 'visits', config: getConfig(), rows: results}, showVisits,
        error => { $('rank-status').textContent += ' Visit comparison unavailable. ' + error; });
      updateTolerance();
    }
  }

  function stopSearch() {
    searchJob.cancel();
    visitJob.cancel();
    mapJob.cancel();
    $('cancel-search').hidden = true;
  }

  function refreshRanking() {
    stopSearch();
    toleranceMap = null;
    $('tolerance-status').textContent = '';
    const key = mode === 'rank' && objective() === 'mean' ? presetKey() : null;
    $('search').disabled = Boolean(key);
    if (key) displayRankings(presets[key], 'Precomputed for this spread.');
    else displayRankings([], 'Choose Find best targets to rank this spread.');
  }

  function runSearch() {
    if (objective() === 'threshold' && !$('rank-threshold').reportValidity()) return;
    stopSearch();
    toleranceMap = null;
    $('search').disabled = true;
    $('cancel-search').hidden = false;
    displayRankings([], 'Searching the board…');
    render();
    const options = {objective: objective(), threshold: $('rank-threshold').valueAsNumber};
    searchJob.run({kind: 'ranking', config: getConfig(), options}, analysis => {
      $('cancel-search').hidden = true;
      $('search').disabled = false;
      toleranceMap = analysis.map;
      displayRankings(analysis.results, 'Calculated for this spread.');
    }, error => {
      $('cancel-search').hidden = true;
      $('search').disabled = false;
      $('rank-status').textContent = 'Search failed. ' + error;
    }, fraction => { $('rank-status').textContent = 'Searching the board… ' + Math.round(100 * fraction) + '%'; });
  }

  function updateTolerance() {
    const enabled = $('tolerance').checked;
    $('tolerance-options').hidden = !enabled;
    $('tolerance-status').textContent = '';
    if (mode !== 'rank') return;
    if (enabled && !toleranceMap && rankings.length && objective() === 'mean') {
      $('tolerance-status').textContent = 'Calculating aim tolerance…';
      mapJob.run({kind: 'mean-map', config: getConfig(), rows: rankings}, map => {
        toleranceMap = map;
        $('tolerance-status').textContent = '';
        render();
      }, error => { $('tolerance-status').textContent = 'Tolerance map unavailable. ' + error; });
    } else if (enabled && !rankings.length) {
      $('tolerance-status').textContent = 'The region appears after the target search.';
    } else if (!enabled) mapJob.cancel();
    render();
  }

  function changeConfig(patch) {
    recommendations = [];
    usePlayer = false;
    config = {...config, ...patch};
    model = physics.make(config);
    updateInputs();
    refreshRanking();
    recalculate();
    if (mode === 'checkout') checkout.calculate();
  }

  function setMode(next) {
    if (mode === 'checkout' && next !== 'checkout') checkout.leave();
    if (next === 'aim') aim = manualAim;
    mode = next;
    camera.setMode(next);
    panelScroll.settings = 0;
    panelScroll.board = 0;
    $('mobile-mode').value = next;
    $('mobile-record-summary').hidden = next !== 'calibrate';
    for (const id of ['aim', 'rank', 'calibrate', 'practice', 'checkout']) {
      $('mode-' + id).setAttribute('aria-pressed', String(next === id));
    }
    const calibrating = mode === 'calibrate';
    $('board').setAttribute('aria-label', calibrating || isExercise()
      ? 'Record a dart landing. Click, or move the cursor with the arrow keys and press Enter to record.'
      : mode === 'rank' ? 'Ranked aim points. Use the arrow keys to select a result.'
        : 'Choose an aim point. Click the board or use the arrow keys to move.');
    $('rank-panel').hidden = next !== 'rank';
    $('calibration-panel').hidden = !calibrating;
    $('practice-panel').hidden = next !== 'practice';
    $('checkout-panel').hidden = next !== 'checkout';
    $('play-summary').hidden = !isExercise();
    $('simulation-controls').hidden = isExercise();
    $('settings-title').textContent = isExercise() ? 'Throw model' : 'Spread & simulation';
    document.querySelector('.settings-panel').hidden = calibrating;
    document.querySelector('.result-card').hidden = calibrating || isExercise();
    document.querySelector('.overlay-controls').hidden = calibrating || isExercise();
    $('board-hint').textContent = next === 'aim'
      ? 'Select a spot on the board to aim there.'
      : calibrating ? 'Aim at the bull. Mark each dart where it landed.'
        : 'Select a ranked target to inspect its throws.';
    refreshRanking();
    recalculate();
    if (mode === 'checkout') checkout.calculate();
  }

  const boardView = DartsBoard.mount($('board'), (x, y, action) => {
    if (mode === 'practice') practice.tap(x, y);
    else if (mode === 'checkout') {
      const field = physics.board(x, y);
      checkout.record(field.group === 'IB' || field.group === 'OB' ? field.group : field.label);
    } else if (mode === 'calibrate') {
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
    recommendations = [];
    usePlayer = true;
    model = recording.model;
    updateInputs();
    setMode(next);
  }
  const recording = DartsRecording.mount(() => {
    const previouslyMeasured = usePlayer;
    if (previouslyMeasured) recommendations = [];
    if (usePlayer) {
      usePlayer = Boolean(recording.fit);
      model = recording.model ?? physics.make(config);
    }
    updateInputs();
    if (previouslyMeasured && mode !== 'calibrate') refreshRanking();
    if (mode === 'calibrate' || previouslyMeasured) recalculate();
    if (previouslyMeasured && mode === 'checkout') checkout.calculate();
  }, next => {
    applyRecording(next);
    if (page.dataset.layout === 'mobile') {
      showPanel('board');
      $('board').focus({preventScroll: true});
    }
    if (next === 'rank') runSearch();
  });
  const practice = DartsPractice.mount({getConfig, getRankings: () => recommendations,
    onChange: () => { if (mode === 'practice') render(); }});
  const checkout = DartsCheckoutUI.mount(getConfig, () => { if (mode === 'checkout') render(); });
  const camera = DartsAutodarts.mount(dart => {
    if (mode === 'calibrate') {
      if (!dart.position) return 'No landing position for this dart. Spread measurement skipped.';
      recording.add(dart.position.x, dart.position.y);
    } else if (mode === 'practice') {
      if (!practice.recordDetected(dart)) return 'Start or resume a practice session to record throws.';
    } else if (mode === 'checkout') {
      if (!checkout.recordDetected(dart)) return 'Plan an active checkout visit to record throws.';
    }
    return 'Recorded ' + label(dart.field) + (dart.position
      ? ' · x ' + format(dart.position.x, 1) + ', y ' + format(dart.position.y, 1) + ' mm.'
      : ' · no measured position.');
  }, () => { if (isExercise() || mode === 'calibrate') render(); });
  const comparison = DartsComparison.mount(rows => {
    practice.fromRankings(rows);
    setMode('practice');
    if (page.dataset.layout === 'mobile') showPanel('settings');
  });
  $('mobile-mode').onchange = e => {
    setMode(e.target.value);
    showPanel(isExercise() ? 'settings' : 'board');
  };
  $('cal-density').onchange = render;
  for (const id of ['aim', 'rank', 'calibrate', 'practice', 'checkout']) {
    $('mode-' + id).onclick = () => setMode(id);
  }
  $('rank-objective').onchange = () => {
    const probability = objective() === 'threshold';
    $('threshold-controls').hidden = !probability;
    $('tolerance-label').textContent = probability ? 'Maximum loss (percentage points)' : 'Maximum loss (points per visit)';
    $('tolerance-loss').max = probability ? '100' : '180';
    $('tolerance-loss').value = '1';
    recommendations = [];
    refreshRanking();
    recalculate();
  };
  $('rank-threshold').oninput = () => { recommendations = []; refreshRanking(); recalculate(); };
  $('tolerance').onchange = updateTolerance;
  $('tolerance-loss').oninput = render;
  $('search').onclick = runSearch;
  $('cancel-search').onclick = () => {
    stopSearch();
    $('search').disabled = false;
    $('rank-status').textContent = 'Search cancelled.';
  };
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
  window.addEventListener('pagehide', () => { camera.disconnect(); stopSearch(); checkout.leave(); });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    if (mode === 'rank') {
      if (rankings.length) displayRankings(rankings, 'Restored for this spread.');
      else refreshRanking();
      recalculate();
    }
    if (mode === 'checkout') checkout.calculate();
  });
  updateInputs();
  setMode('aim');
  updateCount();
})();
