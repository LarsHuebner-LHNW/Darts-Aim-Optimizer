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
      $('checkout-branches').hidden = !playing || !plan.followups?.length;
      onChange();
    }

    function calculate() {
      if (!visit || visit.status !== 'playing') return;
      plan = null;
      pending = true;
      const {remaining, darts} = visit;
      const prefix = remaining + ' left · ' + darts + (darts === 1 ? ' dart' : ' darts');
      update(prefix + ' · Calculating…');
      job.run({kind: 'checkout', config: getConfig(), remaining, darts}, answer => {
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
        pending = false;
        update('Could not calculate this checkout. ' + error);
      });
    }

    function start(remaining, darts) {
      startScore = remaining;
      visit = {remaining, darts, status: 'playing'};
      calculate();
    }

    function record(field) {
      if (pending || !plan || visit?.status !== 'playing') return;
      visit = DartsCheckout.advance(visit.remaining, visit.darts, field, startScore);
      plan = null;
      if (visit.status === 'playing') { calculate(); return; }
      update(visit.status === 'checkout' ? 'Checkout on ' + name(field) + '.'
        : visit.status === 'bust' ? 'Bust. Next visit starts on ' + visit.remaining + '.'
        : 'Visit complete. ' + visit.remaining + ' points left.');
    }

    $('checkout-form').onsubmit = event => {
      event.preventDefault();
      start($('checkout-score').valueAsNumber, Number($('checkout-darts').value));
    };
    $('checkout-record').onclick = () => record($('checkout-field').value);
    $('checkout-next').onclick = () => {
      $('checkout-score').value = visit.remaining;
      $('checkout-darts').value = '3';
      start(visit.remaining, 3);
    };
    return {
      calculate, record,
      leave() { job.cancel(); pending = false; },
      board() {
        return {aim: plan?.aim ?? null, summary: status,
          hint: visit?.status === 'playing' && plan ? 'Mark where your dart landed.' : 'Plan a checkout visit in settings.'};
      },
    };
  }
  return {mount};
})();
