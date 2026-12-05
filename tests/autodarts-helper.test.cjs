// SPDX-License-Identifier: MPL-2.0
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {createHash} = require('node:crypto');
const {createHelper, parseArgs} = require('../scripts/autodarts.cjs');

class FakeSocket extends EventTarget {
  static instances = [];
  constructor(url) { super(); this.url = url; this.closed = false; FakeSocket.instances.push(this); }
  open() { this.dispatchEvent(new Event('open')); }
  frame(data) { this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(data)})); }
  close() { this.closed = true; this.dispatchEvent(new Event('close')); }
}

function request(address, route, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const request = http.request({host: '127.0.0.1', port: address.port, path: route, headers, method, agent: false}, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({status: response.statusCode, headers: response.headers, body}));
    });
    request.on('error', reject); request.end();
  });
}

function stream(address) {
  return new Promise((resolve, reject) => {
    const request = http.get({host: '127.0.0.1', port: address.port, path: '/autodarts/events', agent: false}, response => {
      const events = [];
      let buffer = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        buffer += chunk;
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const entry = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          const name = /^event: (.+)$/m.exec(entry)?.[1];
          const data = /^data: (.+)$/m.exec(entry)?.[1];
          if (name && data) events.push({name, data: JSON.parse(data)});
        }
      });
      resolve({events, response, close() { response.destroy(); request.destroy(); }});
    });
    request.on('error', reject);
  });
}

async function until(predicate) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() > deadline) assert.fail('Timed out waiting for the helper');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

async function fixture(t, options = {}) {
  FakeSocket.instances = [];
  const requests = [];
  const helper = createHelper({port: 0, WebSocketImpl: FakeSocket,
    fetchImpl: async (url, opts) => { requests.push({url, opts}); return {ok: true, json: async () => ({connected: true, running: true, status: 'throw', throws: []})}; },
    reconnectDelay: 10, heartbeatMs: 10000, connectTimeoutMs: 1000, ...options});
  await helper.listen();
  t.after(() => helper.close());
  return {helper, address: helper.address(), requests};
}

function state(throws = []) {
  return {type: 'state', data: {connected: true, running: true, event: 'throwDetected', status: 'throw', throws}};
}

const single = {segmentName: 'S20', segmentNumber: 20, multiplier: 1, coordsX: 0, coordsY: 0.5};

test('helper serves the standalone app with its in-memory marker and exposes only same-origin read routes', async t => {
  const {address} = await fixture(t);
  const html = await request(address, '/');
  assert.equal(html.status, 200);
  assert.match(html.body, /<meta name="darts-autodarts" content="1">/);
  assert.equal(html.headers['access-control-allow-origin'], undefined);
  assert.equal(FakeSocket.instances.length, 0, 'loading the page does not connect to hardware');
  const status = await request(address, '/autodarts/status');
  assert.equal(JSON.parse(status.body).service, 'darts-autodarts');
  assert.equal(JSON.parse(status.body).busy, false);
  assert.equal((await request(address, '/autodarts/status', {Origin: 'https://example.com'})).status, 403);
  assert.equal((await request(address, '/autodarts/events', {'Sec-Fetch-Site': 'cross-site'})).status, 403);
  assert.equal((await request(address, '/', {Host: 'external.example:' + address.port})).status, 403);
  assert.equal((await request(address, '/api/reset', {}, 'POST')).status, 405);
  assert.equal((await request(address, '/src/app.js')).status, 404);
});

test('one subscriber receives new darts, occupied baselines and duplicate snapshots are skipped, and another gets busy', async t => {
  const {address, requests} = await fixture(t, {
    fetchImpl: async url => { requests.push({url}); return {ok: true, json: async () => state([single]).data}; },
  });
  const first = await stream(address); t.after(() => first.close());
  const socket = FakeSocket.instances[0];
  assert.equal(socket.url, 'ws://127.0.0.1:3180/api/events');
  socket.open();
  await until(() => first.events.some(e => e.name === 'status' && e.data.state === 'connected'));
  assert.equal(requests[0].url, 'http://127.0.0.1:3180/api/state');
  socket.frame(state([single]));
  socket.frame(state([single, {...single, segmentName: 'T20', multiplier: 3, coordsY: 0.6}]));
  socket.frame(state([single, {...single, segmentName: 'T20', multiplier: 3, coordsY: 0.6}]));
  await until(() => first.events.filter(e => e.name === 'dart').length === 1);
  assert.deepEqual(first.events.filter(e => e.name === 'dart')[0].data, {field: 'T20', position: {x: 0, y: 102}});
  const second = await stream(address); t.after(() => second.close());
  await until(() => second.events.some(e => e.name === 'busy'));
  assert.equal(FakeSocket.instances.length, 1);
  first.close();
  await until(() => socket.closed);
  assert.equal(JSON.parse((await request(address, '/autodarts/status')).body).busy, false);
});

test('a WebSocket baseline takes precedence over a delayed HTTP state and reconnect establishes a fresh baseline', async t => {
  let releaseState;
  const {address} = await fixture(t, {fetchImpl: () => new Promise(resolve => { releaseState = resolve; })});
  const feed = await stream(address); t.after(() => feed.close());
  const first = FakeSocket.instances[0]; first.open();
  await until(() => typeof releaseState === 'function');
  first.frame(state([]));
  first.frame(state([single]));
  await until(() => feed.events.filter(e => e.name === 'dart').length === 1);
  releaseState({ok: true, json: async () => state([]).data});
  await new Promise(resolve => setTimeout(resolve, 10));
  first.frame(state([single]));
  first.close();
  await until(() => FakeSocket.instances.length === 2);
  const second = FakeSocket.instances[1]; second.open();
  second.frame(state([single]));
  second.frame(state([single, {...single, segmentName: 'D20', multiplier: 2, coordsY: 0.98}]));
  await until(() => feed.events.filter(e => e.name === 'dart').length === 2);
  assert.deepEqual(feed.events.filter(e => e.name === 'dart').map(e => e.data.field), ['S20', 'D20']);
});

test('HTTP startup baseline fences a queued older socket prefix without suppressing the next dart', async t => {
  const secondDart = {...single, segmentName: 'T20', multiplier: 3, coordsY: 0.6};
  const thirdDart = {...single, segmentName: 'D20', multiplier: 2, coordsY: 0.98};
  const {address} = await fixture(t, {fetchImpl: async () => ({ok: true, json: async () => state([single, secondDart]).data})});
  const feed = await stream(address); t.after(() => feed.close());
  const socket = FakeSocket.instances[0]; socket.open();
  await until(() => feed.events.some(e => e.data.state === 'connected'));
  socket.frame(state([single]));
  socket.frame(state([single]));
  socket.frame(state([single, secondDart, thirdDart]));
  await until(() => feed.events.some(e => e.name === 'dart'));
  assert.deepEqual(feed.events.filter(e => e.name === 'dart').map(e => e.data.field), ['D20']);
});

test('a takeout boundary overrides the startup prefix fence and starts a fresh visit', async t => {
  const secondDart = {...single, segmentName: 'T20', multiplier: 3, coordsY: 0.6};
  const {address} = await fixture(t, {fetchImpl: async () => ({ok: true, json: async () => state([single, secondDart]).data})});
  const feed = await stream(address); t.after(() => feed.close());
  const socket = FakeSocket.instances[0]; socket.open();
  await until(() => feed.events.some(e => e.data.state === 'connected'));
  const removal = state([single]); removal.data.event = 'takeoutStarted'; socket.frame(removal);
  socket.frame(state([]));
  socket.frame(state([single]));
  await until(() => feed.events.some(e => e.name === 'dart'));
  assert.deepEqual(feed.events.filter(e => e.name === 'dart').map(e => e.data.field), ['S20']);
});

test('an unavailable startup state stays unready until a compatible frame and closing cancels reconnection', async t => {
  const {helper, address} = await fixture(t, {fetchImpl: async () => { throw new Error('offline'); }});
  const feed = await stream(address); t.after(() => feed.close());
  const socket = FakeSocket.instances[0]; socket.open();
  await until(() => feed.events.some(e => e.data.message?.includes('Clear the board')));
  assert.ok(!feed.events.some(e => e.data.state === 'connected'));
  socket.frame(state([]));
  await until(() => feed.events.some(e => e.data.state === 'connected'));
  socket.dispatchEvent(new Event('error'));
  await helper.close();
  const count = FakeSocket.instances.length;
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(FakeSocket.instances.length, count);
});

test('CLI validates its fixed upstream endpoint and reports explicit network options', () => {
  assert.deepEqual(parseArgs([]), {board: 'http://127.0.0.1:3180', host: '127.0.0.1', port: 8731});
  assert.equal(parseArgs(['--host', '0.0.0.0', '--port', '9000']).port, 9000);
  assert.equal(parseArgs(['--help']).help, true);
  for (const board of ['file:///tmp/board', 'http://user:password@localhost:3180', 'http://localhost:3180/api/reset']) {
    assert.throws(() => parseArgs(['--board', board]));
  }
  for (const args of [['--port', '0'], ['--port', 'abc'], ['--board'], ['--oops']]) assert.throws(() => parseArgs(args));
});

test('built-in WebSocket and fetch receive throws from a local Board Manager mock', async t => {
  let boardSocket;
  const paths = [];
  const board = http.createServer((request, response) => {
    paths.push(request.url);
    response.writeHead(200, {'Content-Type': 'application/json'});
    response.end(JSON.stringify(state([]).data));
  });
  board.on('upgrade', (request, socket) => {
    paths.push(request.url);
    boardSocket = socket;
    socket.on('error', () => {});
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  });
  await new Promise(resolve => board.listen(0, '127.0.0.1', resolve));
  const helper = createHelper({port: 0, board: 'http://127.0.0.1:' + board.address().port});
  t.after(async () => {
    await helper.close();
    boardSocket?.destroy();
    await new Promise(resolve => board.close(resolve));
  });
  await helper.listen();
  const feed = await stream(helper.address()); t.after(() => feed.close());
  await until(() => feed.events.some(e => e.data.state === 'connected'));
  const payload = Buffer.from(JSON.stringify(state([single])));
  const header = payload.length < 126 ? Buffer.from([0x81, payload.length]) : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255]);
  boardSocket.write(Buffer.concat([header, payload]));
  await until(() => feed.events.some(e => e.name === 'dart'));
  assert.deepEqual(feed.events.find(e => e.name === 'dart').data, {field: 'S20', position: {x: 0, y: 85}});
  assert.deepEqual(paths.sort(), ['/api/events', '/api/state']);
});
