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
  const toleranceCells = [];
  const uncertainToleranceCells = [];
  const circleRadii = [];
  const labels = [];
  let pendingRectangles = [];
  let resizeCallback;
  let bounds = {left: 0, top: 0, width: 500, height: 500};
  const context = {
    beginPath() { pendingRectangles = []; },
    arc(_x, _y, radius) { circleRadii.push(radius); },
    moveTo() {}, lineTo() {}, closePath() {}, clip() {},
    rect(x, y, width, height) { pendingRectangles.push({x, y, width, height}); },
    fill() {
      if (this.fillStyle === "rgba(74, 123, 205, 0.31)") toleranceCells.push(...pendingRectangles);
      if (this.fillStyle === "rgba(164, 196, 239, 0.48)") uncertainToleranceCells.push(...pendingRectangles);
    },
    stroke() {},
    save() {}, restore() {}, translate() {}, scale() {}, setTransform() {}, clearRect() {},
    fillText(text, x, y) {
      labels.push(text);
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
    canvas, view, DartsBoard: root.DartsBoard, aimCalls, draws, badges, pointer, toleranceCells,
    uncertainToleranceCells, circleRadii, labels,
    key(event) { listeners.get("keydown")({preventDefault() {}, repeat: false, shiftKey: false, ...event}); },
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

test("tolerance map uses board millimetres, overlays only its loss region, and follows zoom", () => {
  const {view, toleranceCells} = makeBoard();
  const values = new Float32Array([0.4, 0.9, 0.8, 0.5, 1, 0.7, 0.1, 0.95, 0.3]);
  const tolerance = {map: {step: 100, extent: 1, values, best: 1}, loss: 0.2};
  view.draw({mode: "aim", model: {}, aim: {x: 0, y: 0}, tolerance});
  const area = (cells) => cells.reduce((sum, cell) => sum + cell.width * cell.height, 0);
  const baseArea = area(toleranceCells);
  assert.ok(Math.abs(baseArea / (100 * 500 * 0.475 / 225.5) ** 2 - 4) < 1e-8);
  const unzoomed = toleranceCells.map(cell => ({...cell}));
  toleranceCells.length = 0;
  view.setZoom(true);
  toleranceCells.length = 0;
  view.draw({tolerance});
  assert.ok(Math.abs(area(toleranceCells) / baseArea - 16) < 1e-8);
  assert.ok(Math.abs(toleranceCells[0].width - unzoomed[0].width * 4) < 1e-8);
});

test("tolerance errors render nominal cells normally and only near-cutoff failures as lighter blue", () => {
  const {view, toleranceCells, uncertainToleranceCells} = makeBoard();
  const values = new Float32Array([0, 0, 0, 9.5, 10, 8.95, 0, 9.15, Number.NaN]);
  const errors = new Float32Array([0.05, 0.05, 0.05, 0.05, 0.2, 0.2, 0.05, 0.1, Number.POSITIVE_INFINITY]);
  const tolerance = {
    map: {step: 10, extent: 1, values, errors, best: 10, bestError: 0.1}, loss: 1,
  };
  view.draw({mode: "aim", aim: {x: 0, y: 0}, tolerance});
  const countCells = cells => cells.reduce((sum, cell) => sum + cell.width * cell.height, 0)
    / (10 * 500 * 0.475 / 225.5) ** 2;
  assert.ok(Math.abs(countCells(toleranceCells) - 2) < 1e-8, "far-above-cutoff nominal cells use the normal fill");
  assert.ok(Math.abs(countCells(uncertainToleranceCells) - 2) < 1e-8, "near-cutoff cells on either side use the uncertainty fill");
});

test("practice target rotation recenters zoom and resets its keyboard cursor", () => {
  const {view, aimCalls, pointer, key} = makeBoard();
  const t20 = {x: 0, y: 90};
  const t19 = {x: -85, y: 52};
  view.draw({mode: "practice", aim: t20});
  view.setZoom(true);
  key({key: "ArrowRight"});
  view.draw({aim: t19});

  pointer("pointerdown", 1, 250, 250);
  pointer("pointerup", 1, 250, 250);
  assert.deepEqual(aimCalls.at(-1), [t19.x, t19.y]);

  key({key: "Enter"});
  assert.deepEqual(aimCalls.at(-1), [t19.x, t19.y]);
});

test("practice and checkout taps include canvas misses; arrow keys move a cursor until Enter", () => {
  const {view, aimCalls, pointer, key, labels, circleRadii} = makeBoard();
  view.draw({mode: "practice", aim: {x: 0, y: 50}, points: [{x: 2, y: 3}, {x: 2, y: 3}]});
  assert.ok(labels.includes("2"), "repeated real observations are count-labeled in practice mode");
  assert.ok(circleRadii.includes(9.2), "the active aim point remains visible");
  assert.ok(!circleRadii.includes(8), "practice mode has no bull calibration reticle");

  key({key: "ArrowRight"});
  assert.equal(aimCalls.length, 0, "moving the keyboard cursor does not register a tap");
  key({key: "Enter"});
  assert.equal(aimCalls.length, 1);
  assert.ok(Math.abs(aimCalls[0][0] - 1) < 1e-8);
  assert.ok(Math.abs(aimCalls[0][1] - 50) < 1e-8);

  pointer("pointerdown", 1, 0, 0);
  pointer("pointerup", 1, 0, 0);
  assert.equal(aimCalls.length, 2);
  assert.ok(Math.hypot(aimCalls[1][0], aimCalls[1][1]) > 225.5, "outside-board clicks still register as misses");

  view.draw({mode: "checkout", aim: {x: 0, y: 0}});
  key({key: "ArrowRight"});
  key({key: " "});
  assert.equal(aimCalls.length, 3);
});

test("tolerance distances follow asymmetric contiguous runs from the selected point", () => {
  const {DartsBoard} = makeBoard();
  const values = new Float32Array([
    8, 8, 9.1, 8, 8,
    8, 9.2, 9.2, 9.2, 8,
    8, 9.5, 10, 9.1, 8.5,
    8, 8, 9.8, 8, 8,
    8, 8, 8, 8, 8,
  ]);
  const distances = DartsBoard.toleranceDistances(
    {step: 10, extent: 2, best: 10, values}, 1, {x: 0, y: 0});
  assert.equal(distances.left, 15);
  assert.equal(distances.right, 15);
  assert.equal(distances.down, 25);
  assert.equal(distances.up, 15);
});

test("tolerance distances stop at a gap and do not join a separated island", () => {
  const {DartsBoard} = makeBoard();
  const values = new Float32Array(25).fill(0);
  values[2 * 5 + 2] = 10;
  values[2 * 5 + 4] = 10;
  const distances = DartsBoard.toleranceDistances(
    {step: 10, extent: 2, best: 10, values}, 1, {x: 0, y: 0});
  assert.equal(distances.right, 5);
  assert.equal(distances.left, 5);
  assert.equal(distances.up, 5);
  assert.equal(distances.down, 5);
});

test("tolerance distances return null without a qualifying nearest cell and stop at board edge", () => {
  const {DartsBoard} = makeBoard();
  const empty = {step: 10, extent: 1, best: 10, values: new Float32Array(9)};
  assert.equal(DartsBoard.toleranceDistances(empty, 1, {x: 0, y: 0}), null);
  assert.equal(DartsBoard.toleranceDistances({...empty, values: new Float32Array()}, 1, {x: 0, y: 0}), null);

  const full = {step: 10, extent: 20, best: 10, values: new Float32Array(41 * 41).fill(10)};
  const distances = DartsBoard.toleranceDistances(full, 0, {x: 160, y: 0});
  assert.ok(Math.abs(distances.right - 10) < 1e-8);
});
