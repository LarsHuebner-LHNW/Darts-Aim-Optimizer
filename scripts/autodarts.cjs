// SPDX-License-Identifier: MPL-2.0
'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

function boardAddress(address) {
  const url = new URL(address);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || !['', '/'].includes(url.pathname)) {
    throw new Error('Use the Board Manager address, for example http://127.0.0.1:3180.');
  }
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/api/events';
  return url.href;
}

function parseArgs(args) {
  const options = {board: 'http://127.0.0.1:3180', host: '127.0.0.1', port: 8731};
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (option === '--help' || option === '-h') return {...options, help: true};
    if (!['--board', '--host', '--port'].includes(option) || !args[index + 1] || args[index + 1].startsWith('--')) {
      throw new Error('Expected --board ADDRESS, --host ADDRESS, or --port NUMBER. Use --help for examples.');
    }
    options[option.slice(2)] = args[++index];
  }
  options.port = Number(options.port);
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error('Port must be from 1 to 65535.');
  if (!options.host || /[\s/?#]/.test(options.host)) throw new Error('Host must be a local listening address or hostname.');
  boardAddress(options.board);
  return options;
}

function createHelper(options = {}) {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 8731;
  const upstreamUrl = boardAddress(options.board ?? 'http://127.0.0.1:3180');
  const stateUrl = new URL('/api/state', options.board ?? 'http://127.0.0.1:3180').href;
  const WebSocketImpl = options.WebSocketImpl ?? globalThis.WebSocket;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof WebSocketImpl !== 'function') throw new Error('The Autodarts helper needs Node.js 22.4 or newer with its built-in WebSocket.');
  const trackerFactory = options.trackerFactory ?? require('./autodarts-events.cjs').createTracker;
  const indexPath = options.indexPath ?? path.resolve(__dirname, '../index.html');
  const reconnectDelay = options.reconnectDelay ?? 1500;
  const heartbeatMs = options.heartbeatMs ?? 15000;
  const connectTimeoutMs = options.connectTimeoutMs ?? 10000;
  let subscriber = null;
  let socket = null;
  let reconnectTimer = null;
  let connectTimer = null;
  let heartbeat = null;
  let baselineController = null;
  let closing = false;
  let status = {state: 'disconnected', message: 'Connect in the app to receive board throws.'};

  function writeEvent(response, event, data) {
    if (response.destroyed || response.writableEnded) return;
    if (!response.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n')) response.destroy();
  }

  function setStatus(state, message) {
    status = {state, message};
    if (subscriber) writeEvent(subscriber, 'status', status);
  }

  function clearConnection() {
    clearTimeout(reconnectTimer);
    clearTimeout(connectTimer);
    baselineController?.abort();
    baselineController = null;
    reconnectTimer = connectTimer = null;
    const previous = socket;
    socket = null;
    if (previous) previous.close();
  }

  function connect() {
    if (closing || !subscriber || socket) return;
    setStatus('connecting', 'Connecting to the Autodarts board…');
    let current;
    try { current = new WebSocketImpl(upstreamUrl); }
    catch { scheduleReconnect(); return; }
    socket = current;
    const tracker = trackerFactory();
    let receivedState = false;
    let startupBaseline = null;
    let startupFenceUntil = 0;
    function receive(packet) {
      const darts = tracker.ingest(packet);
      const state = tracker.state;
      if (state?.ready) setStatus('connected', state.message);
      else setStatus('disconnected', state?.message ?? 'Waiting for a compatible Autodarts board state.');
      for (const dart of darts) writeEvent(subscriber, 'dart', dart);
    }
    function failed() {
      if (socket !== current) return;
      socket = null;
      clearTimeout(connectTimer);
      connectTimer = null;
      baselineController?.abort();
      baselineController = null;
      current.close();
      scheduleReconnect();
    }
    connectTimer = setTimeout(failed, connectTimeoutMs);
    current.addEventListener('open', () => {
      if (socket !== current) return;
      clearTimeout(connectTimer);
      connectTimer = null;
      setStatus('connecting', 'Reading the board state. Existing darts will be skipped.');
      const controller = new AbortController();
      baselineController = controller;
      const timeout = setTimeout(() => controller.abort(), connectTimeoutMs);
      Promise.resolve().then(() => fetchImpl(stateUrl, {signal: controller.signal, redirect: 'error'}))
        .then(response => {
          if (!response.ok) throw new Error('Board state unavailable');
          return response.json();
        }).then(data => {
          if (socket !== current || receivedState) return;
          receive({type: 'state', data});
          if (tracker.state?.ready && data.throws.length) {
            startupBaseline = data.throws;
            startupFenceUntil = Date.now() + connectTimeoutMs;
          }
        }).catch(() => {
          if (socket === current && !receivedState) {
            setStatus('disconnected', 'Waiting for a board state. Clear the board and check that detection is running.');
          }
        }).finally(() => {
          clearTimeout(timeout);
          if (baselineController === controller) baselineController = null;
        });
    });
    current.addEventListener('message', event => {
      if (socket !== current || !subscriber || typeof event.data !== 'string') return;
      let packet;
      try { packet = JSON.parse(event.data); } catch { return; }
      if (packet?.type !== 'state') return;
      receivedState = true;
      baselineController?.abort();
      baselineController = null;
      if (startupBaseline) {
        const state = packet.data;
        const throws = state?.throws;
        const boundary = state?.running === false || /takeout|reset/i.test(state?.event ?? '') ||
          state?.status === 'takeoutInProgress' || throws?.length === 0;
        const keys = ['segmentName', 'segmentNumber', 'multiplier', 'coordsX', 'coordsY', 'failed', 'bouncer'];
        // The socket may have queued an older prefix while /api/state was read.
        // Ignore that startup prefix, while explicit removals remain boundaries.
        const oldPrefix = !boundary && Date.now() <= startupFenceUntil && Array.isArray(throws) &&
          throws.length < startupBaseline.length && throws.every((dart, index) =>
            dart && keys.every(key => dart[key] === startupBaseline[index]?.[key]));
        if (oldPrefix) return;
        startupBaseline = null;
      }
      receive(packet);
    });
    current.addEventListener('error', failed);
    current.addEventListener('close', failed);
  }

  function scheduleReconnect() {
    if (closing || !subscriber) return;
    setStatus('disconnected', 'The board is unavailable. Reconnecting…');
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, reconnectDelay);
  }

  function allowedRequest(request) {
    const address = server.address();
    const requestHost = request.headers.host;
    if (!requestHost || !address) return false;
    let origin;
    try { origin = new URL('http://' + requestHost); } catch { return false; }
    const allowed = new Set([host, host === '127.0.0.1' || host === '::1' ? 'localhost' : host]);
    if (host === '0.0.0.0' || host === '::') {
      allowed.add('127.0.0.1'); allowed.add('localhost'); allowed.add('[::1]');
      allowed.add(os.hostname());
      for (const entries of Object.values(os.networkInterfaces())) {
        for (const entry of entries ?? []) allowed.add(entry.address.includes(':') ? '[' + entry.address + ']' : entry.address);
      }
    }
    if (host === '::1') allowed.add('[::1]');
    if (!allowed.has(origin.hostname) || Number(origin.port || 80) !== address.port) return false;
    if (request.headers.origin && request.headers.origin !== origin.origin) return false;
    return request.headers['sec-fetch-site'] !== 'cross-site';
  }

  const server = http.createServer(async (request, response) => {
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    if (!allowedRequest(request)) { response.writeHead(403); response.end('Open the helper using its local address.'); return; }
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, {Allow: 'GET, HEAD'}); response.end(); return; }
    let pathname;
    try { pathname = new URL(request.url, 'http://' + request.headers.host).pathname; }
    catch { response.writeHead(400); response.end(); return; }
    if (pathname === '/autodarts/status') {
      response.writeHead(200, {'Content-Type': 'application/json'});
      response.end(request.method === 'HEAD' ? undefined : JSON.stringify({service: 'darts-autodarts', ...status, busy: Boolean(subscriber)}));
      return;
    }
    if (pathname === '/autodarts/events' && request.method === 'GET') {
      response.writeHead(200, {'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no'});
      if (subscriber) {
        writeEvent(response, 'busy', {message: 'Another tab or device is receiving this board. Disconnect it first.'});
        response.end();
        return;
      }
      subscriber = response;
      response.flushHeaders();
      writeEvent(response, 'status', status);
      heartbeat = setInterval(() => { if (!response.write(': keep-alive\n\n')) response.destroy(); }, heartbeatMs);
      response.on('close', () => {
        if (subscriber !== response) return;
        subscriber = null;
        clearInterval(heartbeat);
        heartbeat = null;
        clearConnection();
        status = {state: 'disconnected', message: 'Connect in the app to receive board throws.'};
      });
      connect();
      return;
    }
    if (pathname === '/' || pathname === '/index.html') {
      try {
        const html = await fs.readFile(indexPath, 'utf8');
        response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
        response.end(request.method === 'HEAD' ? undefined : html.replace('</head>', '<meta name="darts-autodarts" content="1">\n</head>'));
      } catch { response.writeHead(503, {'Content-Type': 'text/plain'}); response.end('Build index.html with node scripts/build.cjs, then reload.'); }
      return;
    }
    response.writeHead(404); response.end();
  });

  return {
    server,
    address: () => server.address(),
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => { server.off('error', reject); resolve(server.address()); });
    }),
    close: () => new Promise(resolve => {
      closing = true;
      clearInterval(heartbeat);
      heartbeat = null;
      clearConnection();
      if (subscriber) subscriber.end();
      subscriber = null;
      server.close(resolve);
      server.closeIdleConnections();
    }),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Autodarts input for Darts Aim Optimizer\n\n' +
      'Requires Node.js 22.4 or newer.\n' +
      'Run on the board computer: node scripts/autodarts.cjs\n' +
      'Use another board: node scripts/autodarts.cjs --board http://192.168.1.20:3180\n' +
      'Use a phone on Wi-Fi: node scripts/autodarts.cjs --host 0.0.0.0\n' +
      'Options: --board ADDRESS --host LISTEN_ADDRESS --port NUMBER\n' +
      'Defaults: board http://127.0.0.1:3180, host 127.0.0.1, port 8731');
    return;
  }
  const helper = createHelper(options);
  const address = await helper.listen();
  const hosts = options.host === '0.0.0.0' || options.host === '::'
    ? ['localhost', ...Object.values(os.networkInterfaces()).flat().filter(entry => entry && entry.family === 'IPv4' && !entry.internal).map(entry => entry.address)]
    : [options.host.includes(':') ? '[' + options.host + ']' : options.host];
  for (const hostname of new Set(hosts)) console.log('Open http://' + hostname + ':' + address.port + '/');
  console.log('Choose Connect under Autodarts in the app.');
  process.once('SIGINT', () => helper.close().catch(error => { console.error(error.message); process.exitCode = 1; }));
  process.once('SIGTERM', () => helper.close().catch(error => { console.error(error.message); process.exitCode = 1; }));
}

module.exports = {createHelper, parseArgs};
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
