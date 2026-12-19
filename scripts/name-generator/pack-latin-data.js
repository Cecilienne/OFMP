#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { encodeFrequencyRecords, encodeFrontCodedNames } = require("../../src/name_generator/js/latin-generator.js");

const sourceData = path.resolve(process.argv[2] || path.join(__dirname, "../../outputs/name/data"));
const destinationData = path.resolve(process.argv[3] || path.join(__dirname, "../../src/name_generator/data"));
const files = [
  ["latin-english.js", "english"],
  ["latin-french.js", "french"],
  ["latin-spanish-portuguese.js", "spanish-portuguese"],
  ["latin-italian.js", "italian"],
  ["latin-germanic-nordic.js", "germanic-nordic"],
  ["slavic-cyrillic.js", "slavic-cyrillic"],
];

function readSourceDataset(fileName, style) {
  const sandbox = { window: {} };
  const filePath = path.join(sourceData, fileName);
  vm.runInNewContext(fs.readFileSync(filePath, "utf8"), sandbox, { filename: filePath });
  const dataset = sandbox.window.LatinPlaceData?.[style];
  if (!dataset || !dataset.models || typeof dataset.models !== "object") {
    throw new Error(`Missing ${style} source models in ${filePath}`);
  }
  return dataset;
}

fs.mkdirSync(destinationData, { recursive: true });
let totalSourceBytes = 0;
let totalPackedBytes = 0;
for (const [fileName, style] of files) {
  const dataset = readSourceDataset(fileName, style);
  const models = {};
  for (const [id, sourceModel] of Object.entries(dataset.models)) {
    if (!sourceModel.records?.length) continue;
    models[id] = {
      label: sourceModel.label || id,
      recordCount: sourceModel.records.length,
      packedRecords: encodeFrequencyRecords(sourceModel.records),
      blacklistExtrasPacked: encodeFrontCodedNames(sourceModel.blacklistExtras || []),
    };
  }
  const output = {
    meta: { ...dataset.meta, compactFormat: "latin-transition-model-v1" },
    models,
  };
  const json = JSON.stringify(output);
  const script = `window.LatinPlaceData=window.LatinPlaceData||{};window.LatinPlaceData[${JSON.stringify(style)}]=${json};\n`;
  const sourcePath = path.join(sourceData, fileName);
  const destinationPath = path.join(destinationData, fileName);
  fs.writeFileSync(destinationPath, script, "utf8");
  const sourceBytes = fs.statSync(sourcePath).size;
  const packedBytes = Buffer.byteLength(script, "utf8");
  totalSourceBytes += sourceBytes;
  totalPackedBytes += packedBytes;
  console.log(`${style}: ${Object.keys(models).length} submodels, ${sourceBytes.toLocaleString()} -> ${packedBytes.toLocaleString()} bytes`);
}

console.log(`Latin source total: ${totalSourceBytes.toLocaleString()} bytes`);
console.log(`Latin compact total: ${totalPackedBytes.toLocaleString()} bytes`);
console.log(`Latin reduction: ${(100 * (1 - totalPackedBytes / totalSourceBytes)).toFixed(1)}%`);
