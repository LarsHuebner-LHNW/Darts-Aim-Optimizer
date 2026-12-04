// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../src/board.js"), "utf8");

function makeBoard() {
  const listeners = new Map();
  const draws = [];
  const badges = [];
  let resizeCallback;
  let bounds = {left: 0, top: 0, width: 500, height: 500};
  const context = {
    beginPath() {}, arc() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
    save() {}, restore() {}, translate() {}, scale() {}, setTransform() {}, clearRect() {},
    fillText(text, x, y) {
      if (this.font === "bold 12px system-ui, sans-serif") badges.push({text, x, y});
    },
    createImageData(width, height) { return {data: new Uint8ClampedArray(width * height * 4)}; },
    putImageData() {}, drawImage(...args) { draws.push(args); },
  };
  const canvas = {
    width: 0, height: 0, tabIndex: -1, style: {},
    classList: {toggle() {}},
    getContext() { return context; },
    getBoundingClientRect() { return bounds; },
    setAttribute() {},
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name) { listeners.delete(name); },
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture() { return true; },
  };
  const window = {devicePixelRatio: 2, addEventListener() {}, removeEventListener() {}};
  class ResizeObserver {
    constructor(callback) { resizeCallback = callback; }
    observe() {}
    disconnect() {}
  }
  const document = {createElement() {
    return {width: 0, height: 0, getContext() { return context; }};
  }};
  const DartsModel = {
    sectors: [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5],
    radii: {ib: 6.35, ob: 15.9, ti: 99.4, to: 107.4, di: 162, do: 170},
    density() { return 1; },
  };
  const root = {window, document, ResizeObserver, DartsModel, Map, Math, Number, Float32Array, Uint8ClampedArray, globalThis: null};
  root.globalThis = root;
  vm.runInNewContext(source, root);
  const aimCalls = [];
  const view = root.DartsBoard.mount(canvas, (...args) => aimCalls.push(args));
  function pointer(name, id, x, y, extra = {}) {
    listeners.get(name)({pointerId: id, clientX: x, clientY: y, button: 0, ...extra});
  }
  return {
    canvas, view, aimCalls, draws, badges, pointer,
    resize(nextBounds) { bounds = nextBounds; resizeCallback(); },
  };
}

test("zoom focuses the active aim and taps invert the four-times view", () => {
  const {view, aimCalls, pointer} = makeBoard();
  const aim = {x: 30, y: -15};
  view.draw({model: {}, mode: "aim", aim});
  view.setZoom(true);
  pointer("pointerdown", 1, 250, 250);
  pointer("pointerup", 1, 250, 250);
  assert.ok(Math.abs(aimCalls.at(-1)[0] - aim.x) < 1e-8);
  assert.ok(Math.abs(aimCalls.at(-1)[1] - aim.y) < 1e-8);

  const baseUnit = 500 * 0.475 / 225.5;
  const tenMillimetres = 10 * baseUnit * 4;
  pointer("pointerdown", 2, 250 + tenMillimetres, 250);
  pointer("pointerup", 2, 250 + tenMillimetres, 250);
  assert.ok(Math.abs(aimCalls.at(-1)[0] - 40) < 1e-8);
  assert.ok(Math.abs(aimCalls.at(-1)[1] - aim.y) < 1e-8);

  view.setZoom(false);
  pointer("pointerdown", 3, 250, 250);
  pointer("pointerup", 3, 250, 250);
  assert.ok(Math.abs(aimCalls.at(-1)[0]) < 1e-8);
  assert.ok(Math.abs(aimCalls.at(-1)[1]) < 1e-8);
});

test("zoomed drag pans without generating a tap", () => {
  const {view, aimCalls, pointer} = makeBoard();
  view.draw({model: {}, mode: "aim", aim: {x: 0, y: 0}});
  view.setZoom(true);
  pointer("pointerdown", 1, 250, 250);
  pointer("pointermove", 1, 300, 250);
  pointer("pointerup", 1, 300, 250);
  assert.equal(aimCalls.length, 0);

  pointer("pointerdown", 2, 250, 250);
  pointer("pointerup", 2, 250, 250);
  const expectedX = -50 / (500 * 0.475 / 225.5 * 4);
  assert.ok(Math.abs(aimCalls[0][0] - expectedX) < 1e-8);
});

test("small drag movements accumulate before pan begins", () => {
  const {view, aimCalls, pointer} = makeBoard();
  view.draw({model: {}, mode: "aim", aim: {x: 0, y: 0}});
  view.setZoom(true);
  pointer("pointerdown", 1, 250, 250);
  pointer("pointermove", 1, 252, 250);
  pointer("pointermove", 1, 254, 250);
  pointer("pointermove", 1, 256, 250);
  pointer("pointerup", 1, 256, 250);
  assert.equal(aimCalls.length, 0);
  pointer("pointerdown", 2, 250, 250);
  pointer("pointerup", 2, 250, 250);
  const expectedX = -6 / (500 * 0.475 / 225.5 * 4);
  assert.ok(Math.abs(aimCalls[0][0] - expectedX) < 1e-8);
});

test("pan reaches the edge of the board and the same surrounding misses as the full view", () => {
  const {view, aimCalls, pointer} = makeBoard();
  view.draw({mode: "calibrate", aim: {x: 0, y: 0}});
  view.setZoom(true);
  pointer("pointerdown", 1, 250, 250);
  pointer("pointermove", 1, -10000, 250);
  pointer("pointerup", 1, -10000, 250);
  pointer("pointerdown", 2, 499, 250);
  pointer("pointerup", 2, 499, 250);
  const baseUnit = 500 * 0.475 / 225.5;
  assert.ok(Math.abs(aimCalls.at(-1)[0] - (250 - 0.25) / baseUnit) < 1e-8);
  const boardEdge = 500 - (250 - 225.5 * baseUnit) * 4;
  pointer("pointerdown", 3, boardEdge, 250);
  pointer("pointerup", 3, boardEdge, 250);
  assert.ok(Math.abs(aimCalls.at(-1)[0] - 225.5) < 1e-8);
});

test("a swipe reported only on release never records a dart", () => {
  const {view, aimCalls, pointer} = makeBoard();
  view.draw({mode: "calibrate"});
  view.setZoom(true);
  pointer("pointerdown", 1, 250, 250);
  pointer("pointerup", 1, 290, 250);
  assert.equal(aimCalls.length, 0);
});

test("cancelled and multiple pointers do not create taps", () => {
  const {view, aimCalls, pointer} = makeBoard();
  view.draw({model: {}, mode: "aim", aim: {x: 0, y: 0}});
  view.setZoom(true);
  pointer("pointerdown", 1, 250, 250);
  pointer("pointercancel", 1, 250, 250);
  assert.equal(aimCalls.length, 0);

  pointer("pointerdown", 2, 250, 250);
  pointer("pointerdown", 3, 252, 252);
  pointer("pointerup", 2, 250, 250);
  pointer("pointerup", 3, 252, 252);
  assert.equal(aimCalls.length, 0);
});

test("changing mode or selecting an offscreen recommendation recenters the zoom camera", () => {
  const {view, aimCalls, pointer} = makeBoard();
  const rankings = [
    {x: 10, y: 20, group: "20", label: "T20", expected: 60},
    {x: -90, y: 40, group: "19", label: "T19", expected: 55},
  ];
  view.draw({model: {}, mode: "aim", aim: {x: 0, y: 0}, rankings, selected: -1});
  view.setZoom(true);
  view.draw({mode: "rank", selected: 0, aim: rankings[0]});
  pointer("pointerdown", 1, 250, 250 - 22);
  pointer("pointerup", 1, 250, 250 - 22);
  assert.equal(aimCalls.at(-1)[2], 0);

  view.draw({selected: 1, aim: rankings[1]});
  pointer("pointerdown", 2, 250, 250);
  pointer("pointerup", 2, 250, 250);
  assert.equal(aimCalls.at(-1)[2], 1);
});

test("a changed recommendation at the same rank recenters the zoom camera", () => {
  const {view, aimCalls, pointer} = makeBoard();
  const first = {x: 10, y: 20, group: "20", label: "T20", expected: 60};
  const replacement = {x: 90, y: -35, group: "20", label: "S20", expected: 30};
  view.draw({model: {}, mode: "rank", aim: first, rankings: [first], selected: 0});
  view.setZoom(true);
  view.draw({aim: replacement, rankings: [replacement], selected: 0});
  pointer("pointerdown", 1, 250, 250 - 22);
  pointer("pointerup", 1, 250, 250 - 22);
  assert.equal(aimCalls.at(-1)[0], replacement.x);
  assert.equal(aimCalls.at(-1)[1], replacement.y);
  assert.equal(aimCalls.at(-1)[2], 0);
});

test("all five clustered badges remain separated and clickable in place at both zoom levels", () => {
  const {view, badges, pointer, aimCalls} = makeBoard();
  const rankings = [{x: 0, y: 0}, {x: 0, y: 2}, {x: 2, y: -1}, {x: 2, y: 2}, {x: -2, y: 0}];
  view.draw({mode: "rank", rankings, selected: 0, aim: rankings[0]});
  for (const zoom of [false, true]) {
    view.setZoom(zoom);
    const positions = badges.slice(-5);
    assert.deepEqual(positions.map(b => b.text), ["1", "2", "3", "4", "5"]);
    for (const [i, badge] of positions.entries()) {
      for (const other of positions.slice(i + 1)) {
        assert.ok(Math.hypot(badge.x - other.x, badge.y - other.y) >= 29);
      }
      pointer("pointerdown", 1, badge.x, badge.y);
      pointer("pointerup", 1, badge.x, badge.y);
      assert.deepEqual(aimCalls.at(-1), [rankings[i].x, rankings[i].y, i]);
      view.draw({selected: i, aim: rankings[i]});
      assert.deepEqual(badges.slice(-5), positions);
    }
  }
});

test("resize preserves the zoomed board coordinate camera", () => {
  const {view, aimCalls, pointer, resize} = makeBoard();
  view.draw({model: {}, mode: "aim", aim: {x: 25, y: -10}});
  view.setZoom(true);
  resize({left: 0, top: 0, width: 600, height: 450});
  pointer("pointerdown", 1, 300, 225);
  pointer("pointerup", 1, 300, 225);
  assert.ok(Math.abs(aimCalls.at(-1)[0] - 25) < 1e-8);
  assert.ok(Math.abs(aimCalls.at(-1)[1] + 10) < 1e-8);
});
