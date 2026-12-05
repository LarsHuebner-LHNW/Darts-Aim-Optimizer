// SPDX-License-Identifier: MPL-2.0
globalThis.DartsCheckoutUI = (() => {
  const $ = id => document.getElementById(id);
  const name = field => ({IB: 'Inner bull', OB: 'Outer bull'})[field] ?? field;
  const fieldToken = label => ({'Inner bull': 'IB', 'Outer bull': 'OB', 'Outside board': 'Miss'})[label] ?? label;
  const percent = p => p > 0 && p < 0.0001 ? '<0.01%' : (p * 100).toFixed(p < 0.01 ? 2 : 1) + '%';

  function mount(getConfig, onChange) {
    const job = DartsJobs.slot();
    let visit = null;
    let startScore = 0;
    let plan = null;
    let pending = false;
    let revision = 0;
    let history = [];
    let status = 'Enter your score and darts in hand.';

    for (const token of ['Miss', 'IB', 'OB', ...['S','D','T'].flatMap(prefix =>
      Array.from({length: 20}, (_, i) => prefix + (i + 1)))]) {
      $('checkout-field').add(new Option(name(token), token));
    }

    function update(message) {
      status = message;
      $('checkout-status').textContent = message;
      const playing = visit?.status === 'playing' && !pending && !!plan;
      $('checkout-play').hidden = !playing;
      $('checkout-next').hidden = !visit || !['bust','end'].includes(visit.status);
      $('checkout-undo').hidden = history.length === 0;
      $('checkout-branches').hidden = !playing || !plan.followups?.length;
      onChange();
    }

    function calculate() {
      if (!visit || visit.status !== 'playing') return;
      const currentRevision = ++revision;
      plan = null;
      pending = true;
      const {remaining, darts} = visit;
      const prefix = remaining + ' left · ' + darts + (darts === 1 ? ' dart' : ' darts');
      update(prefix + ' · Calculating…');
      job.run({kind: 'checkout', config: getConfig(), remaining, darts}, answer => {
        if (currentRevision !== revision) return;
        plan = answer;
        pending = false;
        $('checkout-followups').replaceChildren();
        for (const branch of answer.followups || []) {
          const item = document.createElement('li');
          const action = branch.status === 'checkout' ? 'checkout'
            : branch.status === 'bust' ? 'bust, back to ' + startScore
            : branch.status === 'end' ? branch.remaining + ' left at visit end'
            : branch.remaining + ' left' + (branch.aim ? ', aim at ' + name(branch.aim.label) : '');
          item.textContent = name(branch.field) + ' (' + percent(branch.probability) + ') → ' + action;
          $('checkout-followups').append(item);
        }
        const target = answer.aim;
        const landing = target ? fieldToken(target.landingLabel ?? target.label) : 'Miss';
        $('checkout-field').value = landing;
        const biasNote = target?.landingLabel && target.landingLabel !== target.label
          ? ' · mean landing in ' + name(target.landingLabel) : '';
        update(target && answer.probability > 0
          ? prefix + ' · Aim at ' + name(target.label) + ' (x ' + target.x.toFixed(1) + ', y ' +
            target.y.toFixed(1) + ' mm)' + biasNote + ' · ' + percent(answer.probability) + ' to finish'
          : prefix + ' · No finish found in this visit. Record the landing to continue.');
      }, error => {
        if (currentRevision !== revision) return;
        pending = false;
        update('Could not calculate this checkout. ' + error);
      });
    }

    function start(remaining, darts) {
      startScore = remaining;
      visit = {remaining, darts, status: 'playing'};
      history = [];
      calculate();
    }

    function consume(field) {
      if (visit?.status !== 'playing') return false;
      let next;
      try { next = DartsCheckout.advance(visit.remaining, visit.darts, field, startScore); }
      catch (error) {
        if (error instanceof RangeError || error instanceof TypeError) return false;
        throw error;
      }
      revision++;
      job.cancel();
      pending = false;
      history.push(visit);
      visit = next;
      plan = null;
      if (visit.status === 'playing') { calculate(); return true; }
      update(visit.status === 'checkout' ? 'Checkout on ' + name(field) + '.'
        : visit.status === 'bust' ? 'Bust. Next visit starts on ' + visit.remaining + '.'
        : 'Visit complete. ' + visit.remaining + ' points left.');
      return true;
    }

    function record(field) {
      if (pending || !plan) return false;
      return consume(field);
    }

    $('checkout-form').onsubmit = event => {
      event.preventDefault();
      start($('checkout-score').valueAsNumber, Number($('checkout-darts').value));
    };
    $('checkout-record').onclick = () => record($('checkout-field').value);
    $('checkout-undo').onclick = () => {
      if (!history.length) return;
      revision++;
      job.cancel();
      pending = false;
      visit = history.pop();
      plan = null;
      calculate();
    };
    $('checkout-next').onclick = () => {
      $('checkout-score').value = visit.remaining;
      $('checkout-darts').value = '3';
      start(visit.remaining, 3);
    };
    return {
      calculate, record,
      recordDetected(detection) { return consume(detection?.field); },
      leave() { revision++; job.cancel(); pending = false; },
      board(cameraReady = false) {
        const hint = cameraReady && visit?.status === 'playing' ? 'Autodarts is recording the next throw.'
          : visit?.status === 'playing' && plan ? 'Mark where your dart landed.' : 'Plan a checkout visit in settings.';
        return {aim: plan?.aim ?? null, summary: status,
          hint};
      },
    };
  }
  return {mount};
})();
