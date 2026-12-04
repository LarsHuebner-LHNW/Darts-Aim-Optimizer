// SPDX-License-Identifier: MPL-2.0
"use strict";

const fs = require("node:fs");
const path = require("node:path");
require("../src/model.js");
require("../src/rank.js");

const radii = [2, 5, 10, 15, 20, 30, 40, 60, 80, 120, 200, 400, 800];
const shapes = [
  { kind: "circular", ratio: 1, anchor: "mean" },
  { kind: "elliptical", ratio: 2, anchor: "mean" },
  { kind: "skew", ratio: 2, skew: 4, anchor: "mean" },
  { kind: "skew", ratio: 2, skew: 4, anchor: "mode" }
];
const results = {};
for (const shape of shapes) {
  for (const radius of radii) {
    const config = { ...shape, radius, angle: 0 };
    const key = `${shape.kind}:${shape.anchor}:${radius}`;
    results[key] = globalThis.DartsRank.search(config);
    const groups = new Set(results[key].map((point) => point.group));
    if (results[key].length !== 5 || groups.size !== 5 || results[key].some((point) =>
      !Number.isFinite(point.expected) || point.expected < 0 || point.expected > 60.001 ||
      globalThis.DartsModel.board(point.x, point.y).group !== point.group)) {
      throw new Error(`Invalid precomputed result for ${key}`);
    }
    process.stdout.write(`${key} ${results[key].map((point) => point.label).join(", ")}\n`);
  }
}
const destination = path.join(__dirname, "../src/presets.json");
const temporary = destination + ".tmp";
fs.writeFileSync(temporary, JSON.stringify(results, null, 2) + "\n");
fs.renameSync(temporary, destination);
