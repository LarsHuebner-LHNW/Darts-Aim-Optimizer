// SPDX-License-Identifier: MPL-2.0
globalThis.DartsPractice = (() => {
  'use strict';
  const storageKey = 'darts.practice.v1';
  const defaultConfig = {kind: 'circular', radius: 20, ratio: 1, angle: 0, skew: 0, anchor: 'mean'};
  const clone = value => JSON.parse(JSON.stringify(value));
  const mm = value => Number(value.toFixed(2)).toLocaleString();
  const fieldLabel = point => {
    const field = DartsModel.board(point.x, point.y);
    return field.group === 'IB' || field.group === 'OB' ? field.group : field.label;
  };

  function field(token) {
    if (typeof token !== 'string') throw new RangeError('Choose a board field.');
    if (token === 'IB') return {label: token, score: 50};
    if (token === 'OB') return {label: token, score: 25};
    if (token === 'Miss') return {label: token, score: 0};
    const match = /^([SDT])([1-9]|1\d|20)$/.exec(token);
    if (!match) throw new RangeError('Choose a board field.');
    return {label: token, score: Number(match[2]) * ({S: 1, D: 2, T: 3})[match[1]]};
  }

  function target(label) {
    if (label === 'IB') return {label, x: 0, y: 0};
    const number = Number(label.slice(1));
    const index = DartsModel.sectors.indexOf(number);
    const angle = Math.PI / 2 - index * Math.PI / 10;
    const radius = (DartsModel.radii.ti + DartsModel.radii.to) / 2;
    return {label, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius};
  }

  function presets(kind) {
    return (kind === 'seven' ? ['IB', 'T9', 'T20', 'T4', 'T16', 'T3', 'T15'] : ['T20', 'T19']).map(target);
  }

  function resizeTargets(targets, count) {
    const result = targets.slice(0, count);
    for (const point of presets('seven')) {
      if (result.length >= count) break;
      if (!result.some(existing => fieldLabel(existing) === fieldLabel(point))) result.push(point);
    }
    return result;
  }

  function validTargets(targets) {
    return Array.isArray(targets) && targets.length >= 1 && targets.length <= 7 && targets.every(p =>
      p && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.hypot(p.x, p.y) <= 170 && typeof p.label === 'string');
  }

  function createSession(name, targets, config, id, date = new Date().toISOString()) {
    if (!validTargets(targets)) throw new RangeError('Choose one to seven aim points inside the scoring board.');
    DartsModel.make(config);
    return {id, created: date, name: String(name || 'Practice session').slice(0, 80), targets: clone(targets), config: clone(config), entries: []};
  }

  function currentIndex(session) {
    return Math.floor(session.entries.length / 3) % session.targets.length;
  }

  function add(session, landing) {
    const hasPosition = Object.hasOwn(landing, 'x') || Object.hasOwn(landing, 'y');
    if (hasPosition && (!Number.isFinite(landing.x) || !Number.isFinite(landing.y))) {
      throw new RangeError('Landing coordinates must both be finite.');
    }
    const token = landing.label ?? fieldLabel(landing);
    if (hasPosition && token !== fieldLabel(landing)) throw new RangeError('Landing field must match its coordinates.');
    return append(session, token, landing);
  }

  function addDetected(session, detection) {
    const position = detection?.position;
    if (position != null && (!Number.isFinite(position.x) || !Number.isFinite(position.y))) {
      throw new RangeError('Detected coordinates must both be finite.');
    }
    return append(session, detection?.field, position, 'autodarts');
  }

  function append(session, token, position, source) {
    const result = field(token);
    const entry = {target: currentIndex(session), label: token, score: result.score};
    if (source) entry.source = source;
    if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
      entry.x = position.x;
      entry.y = position.y;
    }
    return {...session, entries: [...session.entries, entry]};
  }

  function summarize(session, targetIndex) {
    const aim = session.targets[targetIndex];
    const entries = session.entries.filter(entry => entry.target === targetIndex);
    const points = entries.filter(entry => Number.isFinite(entry.x) && Number.isFinite(entry.y));
    const count = entries.length;
    const intendedField = fieldLabel(aim);
    const total = entries.reduce((sum, entry) => sum + entry.score, 0);
    let meanX = 0, meanY = 0, xx = 0, yy = 0;
    points.forEach((point, index) => {
      const dx = point.x - aim.x - meanX;
      const dy = point.y - aim.y - meanY;
      meanX += dx / (index + 1);
      meanY += dy / (index + 1);
      xx += dx * (point.x - aim.x - meanX);
      yy += dy * (point.y - aim.y - meanY);
    });
    const distances = points.map(p => Math.hypot(p.x - aim.x - meanX, p.y - aim.y - meanY)).sort((a, b) => a - b);
    const middle = Math.floor(points.length / 2);
    const radius = points.length ? (points.length % 2 ? distances[middle] : (distances[middle - 1] + distances[middle]) / 2) : null;
    return {count, total, average: count ? total / count : null,
      hitRate: count ? entries.filter(entry => entry.label === intendedField).length / count : null,
      coordinateCount: points.length, biasX: points.length ? meanX : null, biasY: points.length ? meanY : null,
      sx: points.length > 1 ? Math.sqrt(Math.max(0, xx / (points.length - 1))) : null,
      sy: points.length > 1 ? Math.sqrt(Math.max(0, yy / (points.length - 1))) : null, radius};
  }

  function decode(raw) {
    if (!raw) return {sessions: [], activeId: null};
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.sessions)) throw new Error('Unrecognized practice history.');
    for (const session of data.sessions) {
      if (!session || typeof session.id !== 'string' || typeof session.created !== 'string' || !validTargets(session.targets)
        || !Array.isArray(session.entries)) throw new Error('Unrecognized practice session.');
      DartsModel.make(session.config);
      session.entries.forEach((entry, index) => {
        if (!entry || entry.target !== Math.floor(index / 3) % session.targets.length || field(entry.label).score !== entry.score
          || (entry.source !== undefined && entry.source !== 'autodarts')
          || (Object.hasOwn(entry, 'x') || Object.hasOwn(entry, 'y')) && (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)
            || (entry.source !== 'autodarts' && entry.label !== fieldLabel(entry)))) {
          throw new Error('Unrecognized practice dart.');
        }
      });
    }
    return data;
  }

  function mount({getConfig, getRankings, onChange}) {
    const byId = id => document.getElementById(id);
    let store = {sessions: [], activeId: null};
    let activeId = null;
    let setupTargets = presets('two');
    let setupSelected = 0;
    let settingUp = true;
    let saved = true;
    let predictions = new Map();
    let message = '';
    try { store = decode(localStorage.getItem(storageKey)); activeId = store.activeId; settingUp = !store.sessions.some(s => s.id === activeId); }
    catch { saved = false; message = 'Practice history could not be loaded. This session stays in the current tab.'; }
    const active = () => store.sessions.find(session => session.id === activeId);

    function sync() {
      if (!saved) return;
      try { store = decode(localStorage.getItem(storageKey)); }
      catch { saved = false; }
    }

    function persist() {
      store.activeId = activeId;
      if (saved) {
        try { localStorage.setItem(storageKey, JSON.stringify(store)); }
        catch { saved = false; }
      }
    }

    function notify() {
      update();
      onChange();
    }

    function edit(transform) {
      sync();
      const session = active();
      if (!session) { settingUp = true; notify(); return false; }
      store.sessions = store.sessions.map(item => item.id === activeId ? transform(session) : item);
      message = '';
      persist();
      notify();
      return true;
    }

    function fromRankings(rows) {
      const points = rows.slice(0, 7).map(row => ({x: row.x, y: row.y, label: row.label || fieldLabel(row)}));
      if (!validTargets(points)) { message = 'Find targets first, or place custom aim points.'; update(); return; }
      setupTargets = points;
      setupSelected = 0;
      settingUp = true;
      message = '';
      byId('practice-preset').value = 'ranked';
      byId('practice-setup').open = true;
      rebuildTargets();
      notify();
    }

    function rebuildTargets() {
      byId('practice-target-count').value = setupTargets.length;
      byId('practice-targets').replaceChildren();
      setupTargets.forEach((point, index) => {
        const row = document.createElement('div');
        row.className = 'player-note';
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'secondary-button';
        button.textContent = 'Target ' + (index + 1) + ' · ' + point.label;
        button.setAttribute('aria-pressed', String(index === setupSelected));
        button.onclick = () => { setupSelected = index; message = ''; rebuildTargets(); notify(); };
        const axes = document.createElement('div'); axes.className = 'axes-grid';
        for (const axis of ['x', 'y']) {
          const label = document.createElement('label'); label.textContent = axis.toUpperCase() + ' (mm)';
          const input = document.createElement('input'); input.type = 'number'; input.step = 'any'; input.min = '-170'; input.max = '170'; input.value = Number(point[axis].toFixed(4));
          input.onchange = () => {
            const next = {...point, [axis]: input.valueAsNumber};
            if (!Number.isFinite(next[axis]) || Math.hypot(next.x, next.y) > 170) { input.value = Number(point[axis].toFixed(4)); message = 'Aim points must be inside the scoring board.'; update(); return; }
            next.label = fieldLabel(next); setupTargets[index] = next; setupSelected = index;
            message = '';
            byId('practice-preset').value = 'custom'; rebuildTargets(); notify();
          };
          label.append(input); axes.append(label);
        }
        row.append(button, axes); byId('practice-targets').append(row);
      });
    }

    function prediction(session, index) {
      const key = session.id + ':' + index;
      if (predictions.has(key)) return predictions.get(key);
      const model = DartsModel.make(session.config), point = session.targets[index];
      const value = {score: DartsModel.expected(model, point.x, point.y)};
      if (globalThis.DartsVisit) {
        const offsets = DartsVisit.offsets(model, 8192);
        value.hitRate = DartsVisit.fields(offsets, point.x, point.y).get(fieldLabel(point)) ?? 0;
      }
      predictions.set(key, value);
      return value;
    }

    function update() {
      const session = active();
      byId('practice-live').hidden = settingUp || !session;
      byId('practice-setup').open = settingUp;
      const select = byId('practice-history'); select.replaceChildren();
      const blank = document.createElement('option'); blank.value = ''; blank.textContent = 'Set up a new session'; select.append(blank);
      [...store.sessions].reverse().forEach(item => {
        const option = document.createElement('option'); option.value = item.id;
        option.textContent = new Date(item.created).toLocaleString() + ' · ' + item.name + ' · ' + item.entries.length + ' darts'; select.append(option);
      });
      select.value = settingUp ? '' : activeId;
      byId('practice-status').textContent = message || (saved ? 'Sessions are saved in this browser.' : 'Browser storage is unavailable. This session stays in the current tab.');
      if (settingUp || !session) return;
      const targetIndex = currentIndex(session), aim = session.targets[targetIndex];
      const dart = session.entries.length % 3 + 1;
      byId('practice-current').textContent = aim.label + ' · dart ' + dart + ' of 3 · ' + session.entries.length + ' darts recorded';
      byId('practice-frozen').textContent = 'Saved throw model · 50% radius ' + mm(DartsModel.make(session.config).radius) + ' mm. Scores use this session’s original model.';
      byId('practice-undo').disabled = session.entries.length === 0;
      byId('practice-results').replaceChildren();
      session.targets.forEach((point, index) => {
        const stats = summarize(session, index), predicted = prediction(session, index);
        const row = document.createElement('div'); row.className = 'player-note';
        const title = document.createElement('strong'); title.textContent = point.label + ' · ' + stats.count + ' darts';
        const score = document.createElement('p'); score.className = 'field-help';
        score.textContent = 'Average ' + (stats.average === null ? '—' : mm(stats.average)) + ' · predicted ' + mm(predicted.score) + ' points per dart';
        const hit = document.createElement('p'); hit.className = 'field-help';
        hit.textContent = 'Field hit rate ' + (stats.hitRate === null ? '—' : mm(stats.hitRate * 100) + '%') + (predicted.hitRate === undefined ? '' : ' · model estimate ' + mm(predicted.hitRate * 100) + '%');
        const position = document.createElement('p'); position.className = 'field-help';
        position.textContent = stats.coordinateCount
          ? stats.coordinateCount + ' positions · average offset x ' + mm(stats.biasX) + ', y ' + mm(stats.biasY) + ' mm' : 'No landing positions recorded';
        if (stats.coordinateCount > 1) position.textContent += ' · SD x ' + mm(stats.sx) + ', y ' + mm(stats.sy) + ' mm · median radius ' + mm(stats.radius) + ' mm';
        row.append(title, score, hit, position); byId('practice-results').append(row);
      });
    }

    byId('practice-preset').onchange = event => {
      if (event.target.value === 'ranked') { fromRankings(getRankings().slice(0, 7)); return; }
      if (event.target.value !== 'custom') setupTargets = presets(event.target.value);
      setupSelected = 0; settingUp = true; message = ''; rebuildTargets(); notify();
    };
    byId('practice-target-count').onchange = event => {
      const count = Number(event.target.value);
      if (!Number.isInteger(count) || count < 1 || count > 7) { event.target.value = setupTargets.length; return; }
      setupTargets = resizeTargets(setupTargets, count);
      setupSelected = Math.min(setupSelected, count - 1); settingUp = true;
      message = '';
      byId('practice-preset').value = 'custom'; rebuildTargets(); notify();
    };
    byId('practice-start').onclick = () => {
      const config = clone(getConfig() || defaultConfig);
      const id = globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
      let session;
      try { session = createSession(byId('practice-name').value, setupTargets, config, id); }
      catch (error) { message = error.message; update(); return; }
      sync(); store.sessions.push(session); activeId = id; settingUp = false; message = ''; persist(); notify();
    };
    byId('practice-history').onchange = event => {
      sync(); activeId = event.target.value || activeId; settingUp = !event.target.value;
      if (!settingUp && !active()) settingUp = true;
      message = '';
      persist(); rebuildTargets(); notify();
    };
    byId('practice-new').onclick = () => { settingUp = true; message = ''; rebuildTargets(); notify(); };
    byId('practice-undo').onclick = () => edit(session => ({...session, entries: session.entries.slice(0, -1)}));
    const fieldSelect = byId('practice-field');
    for (const token of ['Miss', 'IB', 'OB', ...Array.from({length: 20}, (_, i) => ['S', 'T', 'D'].map(prefix => prefix + (20 - i))).flat()]) {
      const option = document.createElement('option'); option.value = token; option.textContent = token === 'IB' ? 'Inner bull · 50' : token === 'OB' ? 'Outer bull · 25' : token;
      fieldSelect.append(option);
    }
    byId('practice-field-entry').onsubmit = event => { event.preventDefault(); if (!settingUp) edit(session => add(session, {label: fieldSelect.value})); };
    byId('practice-coordinate-entry').onsubmit = event => {
      event.preventDefault();
      const x = byId('practice-x').valueAsNumber, y = byId('practice-y').valueAsNumber;
      if (!settingUp && Number.isFinite(x) && Number.isFinite(y)) edit(session => add(session, {x, y}));
      event.target.reset();
    };
    window.addEventListener('storage', event => {
      if (event.key !== storageKey && event.key !== null) return;
      sync(); if (!active()) settingUp = true; notify();
    });
    rebuildTargets(); update();
    return {
      fromRankings,
      recordDetected(detection) {
        if (settingUp || !active()) return false;
        try { return edit(session => addDetected(session, detection)); }
        catch (error) {
          if (error instanceof RangeError || error instanceof TypeError) return false;
          throw error;
        }
      },
      model() { return settingUp || !active() ? DartsModel.make(getConfig() || defaultConfig) : DartsModel.make(active().config); },
      board(cameraReady = false) {
        const session = active();
        if (settingUp || !session) return {aim: setupTargets[setupSelected], points: [], hint: 'Tap the board to place target ' + (setupSelected + 1) + '.', summary: setupTargets.length + ' targets · set up a session to record darts'};
        const index = currentIndex(session), aim = session.targets[index];
        const dart = session.entries.length % 3 + 1;
        return {aim, points: session.entries.filter(p => p.target === index && Number.isFinite(p.x) && Number.isFinite(p.y)),
          hint: 'Aim at ' + aim.label + (cameraReady ? '. Autodarts is recording dart ' + dart + ' of 3.' : '. Mark dart ' + dart + ' of 3 where it landed.'),
          summary: session.entries.length + ' darts recorded · ' + aim.label + ' · dart ' + dart + ' of 3'};
      },
      tap(x, y) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (settingUp) {
          if (Math.hypot(x, y) > 170) { message = 'Aim points must be inside the scoring board.'; update(); return; }
          setupTargets[setupSelected] = {x, y, label: fieldLabel({x, y})};
          message = '';
          byId('practice-preset').value = 'custom'; rebuildTargets(); notify();
        } else edit(session => add(session, {x, y}));
      },
    };
  }
  return {mount, presets, resizeTargets, field, createSession, currentIndex, add, addDetected, summarize, decode, storageKey};
})();
