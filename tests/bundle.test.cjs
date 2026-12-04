// SPDX-License-Identifier: MPL-2.0
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const buildPage = require('../scripts/build.cjs');
const presets = require('../src/presets.json');
require('../src/model.js');

test('the offline page contains the current sources and rankings', () => {
  const file = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  assert.ok(buildPage() === file, 'Rebuild index.html from the current sources.');
});

test('all bundled presets contain five distinct board groups with reproducible scores', () => {
  const radii = [2, 5, 10, 15, 20, 30, 40, 60, 80, 120, 200, 400, 800];
  const shapes = [['circular','mean'], ['elliptical','mean'], ['skew','mean'], ['skew','mode']];
  assert.equal(Object.keys(presets).length, shapes.length * radii.length);
  for (const [kind, anchor] of shapes) {
    for (const radius of radii) {
      const key = [kind, anchor, radius].join(':');
      const rows = presets[key];
      assert.equal(rows?.length, 5, key);
      assert.equal(new Set(rows.map(row => row.group)).size, 5, key);
      const model = DartsModel.make({kind, radius, anchor, angle: 0, ratio: kind === 'circular' ? 1 : 2, skew: 4});
      for (const [i, row] of rows.entries()) {
        const field = DartsModel.board(row.x, row.y);
        assert.equal(field.group, row.group, key);
        assert.equal(field.label, row.label, key);
        assert.ok(!i || row.expected <= rows[i - 1].expected, key);
        assert.ok(Math.abs(DartsModel.expected(model, row.x, row.y) - row.expected) < 1e-6, key);
      }
    }
  }
});
