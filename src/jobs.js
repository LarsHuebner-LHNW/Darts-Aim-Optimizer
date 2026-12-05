// SPDX-License-Identifier: MPL-2.0
// The same source runs in an inline Blob worker on file:// and on static hosts.
globalThis.DartsJobs = (() => {
  function dispatch({kind, config, options, rows, remaining, darts}, onProgress) {
    if (kind === 'ranking') return DartsRank.analyze(config, {...options, onProgress});
    if (kind === 'mean-map') return DartsRank.meanMap(config, rows);
    if (kind === 'checkout') return DartsCheckout.plan(config, remaining, darts);
    if (kind === 'visits') {
      const model = DartsModel.make(config);
      if (Math.min(model.sx, model.sy) >= 8) {
        return rows.map(({x, y}) => DartsVisit.integratedAt(model, x, y));
      }
      const offsets = DartsVisit.offsets(model, 32768);
      return rows.map(({x, y}) => DartsVisit.at(offsets, x, y));
    }
    throw new Error('Unknown calculation.');
  }

  function slot() {
    let worker = null;
    let url = null;
    let busy = false;
    function cancel() {
      if (worker) worker.terminate();
      if (url) URL.revokeObjectURL(url);
      worker = url = null;
      busy = false;
    }
    function run(request, success, failure, progress) {
      if (busy) cancel();
      try {
        if (!worker) {
          const sources = ['model-source', 'visit-source', 'rank-source', 'checkout-source']
            .map(id => document.getElementById(id).textContent);
          sources.push('const dispatch = ' + dispatch.toString() + ';',
            'self.onmessage = event => self.postMessage({result: dispatch(event.data, progress => self.postMessage({progress}))});');
          url = URL.createObjectURL(new Blob([sources.join('\n')], {type: 'text/javascript'}));
          worker = new Worker(url);
        }
        const current = worker;
        worker.onmessage = event => {
          if (worker !== current) return;
          if ('progress' in event.data) { progress?.(event.data.progress); return; }
          busy = false;
          success(event.data.result);
        };
        worker.onerror = event => {
          if (worker !== current) return;
          cancel();
          failure(event.message || 'Calculation failed.');
        };
        busy = true;
        worker.postMessage(request);
      } catch (error) {
        cancel();
        failure(error.message);
      }
    }
    return {run, cancel};
  }
  return {slot};
})();
