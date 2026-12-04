// SPDX-License-Identifier: MPL-2.0
// One local recording of impacts made while aiming at the bull.
globalThis.DartsRecording = (() => {
  const key = 'darts.bull-recording.v1';
  const names = {circular: 'Circular Gaussian', elliptical: 'Rotated elliptical Gaussian', skew: 'Downward-tailed'};
  const byId = id => document.getElementById(id);
  const mm = n => Number(n.toFixed(2)).toLocaleString();
  const offsetText = (x, y) => [mm(Math.abs(x)) + ' mm ' + (x < 0 ? 'left' : 'right'),
    mm(Math.abs(y)) + ' mm ' + (y < 0 ? 'down' : 'up')].join(', ');

  function decode(raw) {
    if (raw === null) return [];
    const data = JSON.parse(raw);
    if (!Array.isArray(data) || !data.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) {
      throw new Error('Unrecognized recording');
    }
    return data;
  }

  function mount(onChange, onUse) {
    let points = [];
    let fit = null;
    let model = null;
    let saved = true;
    let lastStored = null;
    try {
      lastStored = localStorage.getItem(key);
      points = decode(lastStored);
    } catch { saved = false; }

    function update() {
      fit = DartsFit.fit(points);
      model = fit ? DartsModel.make(fit.config) : null;
      const count = points.length;
      byId('cal-count').textContent = count.toLocaleString();
      byId('cal-undo').disabled = byId('cal-reset').disabled = count === 0;
      byId('cal-simulate').disabled = byId('cal-rank').disabled = !fit;
      byId('cal-density').disabled = !fit;
      byId('cal-fit').hidden = !fit;
      if (count < 10) {
        const remaining = 10 - count;
        byId('cal-status').textContent = remaining + ' more ' + (remaining === 1 ? 'dart' : 'darts') + ' for the first estimate.';
      } else {
        byId('cal-status').textContent = fit ? (count === 10 ? 'First estimate ready.' : 'Estimate up to date.')
          : 'Record landings at different positions to estimate your spread.';
      }
      const progress = count.toLocaleString() + (count === 1 ? ' dart recorded' : ' darts recorded');
      const estimate = fit
        ? names[fit.config.kind] + ' · 50% radius ' + mm(fit.config.radius) + ' mm'
        : byId('cal-status').textContent;
      byId('mobile-record-summary').textContent = progress + ' · ' + estimate;
      if (fit) {
        const c = fit.config;
        byId('cal-model').textContent = names[c.kind];
        byId('cal-radius').textContent = mm(c.radius) + ' mm';
        byId('cal-offset').textContent = offsetText(c.biasX, c.biasY);
        byId('cal-axes').textContent = [mm(model.sx), mm(model.sy)].join(' × ') + ' mm' +
          (c.kind === 'elliptical' ? ' at ' + mm(c.angle) + '°' : '');
        byId('cal-fit-summary').textContent = 'The fit compares circular, elliptical and downward-tailed patterns. ' +
          'Both other modes use this spread and offset at your chosen aim point.' +
          (fit.floorApplied ? ' The fit uses a minimum spread on a tightly grouped axis.' : '');
      }
      byId('cal-storage').textContent = saved ? 'Recorded darts are saved in this browser.'
        : 'Browser storage is unavailable. Your current recording is held in this tab.';
    }

    function edit(transform) {
      // Pick up intervening entries before modifying the shared recording.
      if (saved) {
        try {
          const current = localStorage.getItem(key);
          if (current !== lastStored) points = decode(current);
        } catch { saved = false; }
      }
      points = transform(points);
      if (saved) {
        try {
          const raw = JSON.stringify(points);
          localStorage.setItem(key, raw);
          lastStored = raw;
        } catch { saved = false; }
      }
      update();
      onChange();
    }

    function add(x, y) {
      if (Number.isFinite(x) && Number.isFinite(y)) edit(list => [...list, {x, y}]);
    }

    byId('cal-undo').onclick = () => edit(list => list.slice(0, -1));
    byId('cal-reset').onclick = () => {
      if (confirm('Clear all recorded darts and the measured throw profile?')) edit(() => []);
    };
    byId('cal-simulate').onclick = () => { if (fit) onUse('aim'); };
    byId('cal-rank').onclick = () => { if (fit) onUse('rank'); };
    byId('cal-entry').onsubmit = event => {
      event.preventDefault();
      const x = byId('cal-x'), y = byId('cal-y');
      add(x.valueAsNumber, y.valueAsNumber);
      event.target.reset();
      x.focus();
    };
    window.addEventListener('storage', event => {
      if (!saved || (event.key !== key && event.key !== null)) return;
      try {
        const raw = localStorage.getItem(key);
        if (raw === lastStored) return;
        points = decode(raw);
        lastStored = raw;
      } catch { return; }
      update();
      onChange();
    });
    update();
    return {add, get points() { return points; }, get model() { return model; }, get fit() { return fit; },
      summary() {
        if (!fit) return '';
        const c = fit.config;
        return names[c.kind] + ' from ' + points.length.toLocaleString() + ' darts · 50% radius ' +
          mm(c.radius) + ' mm · average offset ' + offsetText(c.biasX, c.biasY) + '.';
      }};
  }
  return {mount};
})();
