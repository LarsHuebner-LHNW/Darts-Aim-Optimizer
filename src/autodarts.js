// SPDX-License-Identifier: MPL-2.0
globalThis.DartsAutodarts = (() => {
  const modes = new Set(['calibrate', 'practice', 'checkout']);

  function mount(onDart, onReadyChange) {
    const panel = document.getElementById('autodarts-panel');
    const button = document.getElementById('autodarts-toggle');
    const status = document.getElementById('autodarts-status');
    const hosted = Boolean(document.querySelector('meta[name="darts-autodarts"][content="1"]'));
    let mode;
    let stream = null;
    let ready = false;
    button.hidden = !hosted;
    status.hidden = !hosted;
    document.getElementById('autodarts-setup').hidden = hosted;
    panel.open = hosted;

    function setReady(next) {
      if (ready === next) return;
      ready = next;
      onReadyChange();
    }

    function disconnect(message = 'Camera input is off.') {
      stream?.close();
      stream = null;
      setReady(false);
      button.textContent = 'Connect board';
      status.textContent = message;
    }

    button.onclick = () => {
      if (stream) { disconnect(); return; }
      if (!hosted || !modes.has(mode)) return;
      if (!window.EventSource) { disconnect('This browser does not support live board events.'); return; }
      const current = new EventSource('/autodarts/events');
      stream = current;
      status.textContent = 'Connecting to the board…';
      button.textContent = 'Disconnect board';
      current.addEventListener('busy', () => {
        if (stream === current) disconnect('Another tab or device is recording. Disconnect it, then try again.');
      });
      current.addEventListener('status', event => {
        if (stream !== current) return;
        const update = JSON.parse(event.data);
        setReady(update.state === 'connected');
        const instructions = {
          calibrate: 'Aim at the inner bull. Each measured landing updates your recording.',
          practice: 'Throws record during your active practice session.',
          checkout: 'Throws record during your active checkout visit.',
        };
        status.textContent = ready ? 'Connected. ' + instructions[mode] : update.message || 'Waiting for the board…';
      });
      current.addEventListener('dart', event => {
        if (stream !== current || !ready) return;
        const dart = JSON.parse(event.data);
        status.textContent = onDart(dart);
      });
      current.onerror = () => {
        if (stream !== current) return;
        setReady(false);
        if (current.readyState === EventSource.CLOSED) disconnect('The helper closed the connection. Connect again to resume.');
        else status.textContent = 'Connection lost. Waiting for the helper to reconnect…';
      };
    };

    return {
      get ready() { return ready; },
      setMode(next) {
        if (mode !== next) disconnect();
        mode = next;
        panel.hidden = !modes.has(mode);
      },
      disconnect,
    };
  }
  return {mount};
})();
