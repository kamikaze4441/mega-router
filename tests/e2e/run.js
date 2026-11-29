#!/usr/bin/env node
"use strict";

const {
  ALL_FEATURES,
  getRegisteredTests,
  executeTests,
  formatTextReport,
} = require("./lib/harness");
const { runSelfTest, formatSelfTestReport } = require("./self_test");

// Load all 6 E2E test suites (zero internal tools/ or plugins/ imports)
require("./suites/tier1_evidence_routing");
require("./suites/tier1_surfaces_runtime");
require("./suites/tier2_evidence_packaging");
require("./suites/tier2_runtime_guards");
require("./suites/tier3_combinations");
require("./suites/tier4_scenarios");

function printUsage(stream) {
  stream.write(
    [
      "Usage: node tests/e2e/run.js [options]",
      "",
      "Options:",
      "  --tier <1|2|3|4>      Run only tests in the specified tier",
      "  --feature <F1..F13>   Run only tests tagged with the specified feature ID",
      "  --self-test           Validate suite integrity, thresholds, opaque-box guard, and helpers",
      "  --json                Emit machine-readable JSON output to stdout",
      "  -h, --help            Print this usage message",
      "",
    ].join("\n")
  );
}

function parseArgs(argv) {
  const opts = {
    tier: null,
    feature: null,
    selfTest: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--self-test") {
      opts.selfTest = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--tier" || arg.startsWith("--tier=")) {
      const raw = arg.startsWith("--tier=") ? arg.slice("--tier=".length) : argv[++i];
      if (raw === undefined || !/^[1-4]$/.test(String(raw))) {
        throw new Error(`Invalid --tier value: ${JSON.stringify(raw)} (expected 1, 2, 3, or 4)`);
      }
      opts.tier = Number(raw);
    } else if (arg === "--feature" || arg.startsWith("--feature=")) {
      const raw = arg.startsWith("--feature=") ? arg.slice("--feature=".length) : argv[++i];
      if (raw === undefined || !ALL_FEATURES.includes(String(raw))) {
        throw new Error(
          `Invalid --feature value: ${JSON.stringify(raw)} (expected one of: ${ALL_FEATURES.join(", ")})`
        );
      }
      opts.feature = String(raw);
    } else {
      throw new Error(`Unknown CLI argument: ${JSON.stringify(arg)}`);
    }
  }
  return opts;
}

process.stdout.on("error", (err) => {
  if (err && err.code === "EPIPE") {
    process.exit(process.exitCode || 0);
  }
  throw err;
});

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n\n`);
    printUsage(process.stderr);
    process.exitCode = 2;
    return;
  }

  if (opts.help) {
    printUsage(process.stdout);
    process.exitCode = 0;
    return;
  }

  const allTests = getRegisteredTests();

  if (opts.selfTest) {
    const report = runSelfTest(allTests);
    if (opts.json) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    } else {
      process.stdout.write(formatSelfTestReport(report) + "\n");
    }
    process.exitCode = report.failed === 0 ? 0 : 1;
    return;
  }

  let selected = allTests;
  if (opts.tier !== null) {
    selected = selected.filter((t) => t.tier === opts.tier);
  }
  if (opts.feature !== null) {
    selected = selected.filter((t) => t.features.includes(opts.feature));
  }

  if (selected.length === 0) {
    process.stderr.write(
      `Error: No tests matched filter (tier=${opts.tier}, feature=${opts.feature})\n`
    );
    process.exitCode = 2;
    return;
  }

  const report = executeTests(selected);
  if (opts.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    process.stdout.write(formatTextReport(report, opts) + "\n");
  }
  process.exitCode = report.failed === 0 ? 0 : 1;
  return;
}

main();
