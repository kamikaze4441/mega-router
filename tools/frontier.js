#!/usr/bin/env node
"use strict";
// mega-router v1.2.0 — Evidence Validator & Deterministic Pareto Frontier Engine
// NEVER overwrites evidence/points.csv.
// Reads and cross-validates:
//   - evidence/sources.md          (3-partition citation ledger + Section 4 unscored ledger)
//   - evidence/points.csv          (12-column RFC-4180 multi-source dataset across 5 grades)
//   - evidence/raw/anthropic-*.csv (raw vendor chart cross-check within 1e-9 tolerance)
//   - evidence/routing-inputs.json (Schema v3 contract & safety invariants)
// Deterministically generates / checks:
//   - evidence/frontier.md               (max profile, fable_weight = 4.0)
//   - evidence/frontier-api.md           (api profile, fable_weight = 1.0, cache-read parity)
//   - evidence/frontier-fable-weight-2.md (fable_weight = 2.0 sensitivity lower bound)
//
// Usage:
//   node tools/frontier.js                   # validate & write all 3 frontier*.md files
//   node tools/frontier.js --check           # validate & byte-for-byte drift check (no writes)
//   node tools/frontier.js --fable-weight N  # validate & print single-weight frontier to stdout
//   node tools/frontier.js --json            # validate & print structured JSON summary to stdout

const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.join(__dirname, "..");
const EVIDENCE_DIR = path.join(REPO_ROOT, "evidence");
const RAW_DIR = path.join(EVIDENCE_DIR, "raw");
const POINTS_PATH = path.join(EVIDENCE_DIR, "points.csv");
const SOURCES_PATH = path.join(EVIDENCE_DIR, "sources.md");
const INPUTS_PATH = path.join(EVIDENCE_DIR, "routing-inputs.json");

const EXPECTED_HEADER = [
  "source",
  "grade",
  "date",
  "benchmark",
  "metric",
  "model",
  "effort",
  "score",
  "cost_usd",
  "time_min",
  "out_tokens",
  "notes",
];

const VALID_GRADES = new Set([
  "independent",
  "empirical_study",
  "community_repo",
  "vendor",
  "community",
]);

const VALID_EFFORTS = new Set([
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "default",
  "escalation",
  "unspecified",
]);

const LOWER_IS_BETTER_METRICS = new Set([
  "Hallucination (%)",
  "Fallback Rate (%)",
  "Refusal Rate (%)",
  "Attack Success Rate (%)",
  "Slop Score",
  "Slop Coverage (%)",
  "Risk Score",
  "Quota Burn (%)",
  "False Positives",
  "Cost per Session (USD)",
  "Cost per Review (USD)",
  "Cost per Run (USD)",
  "Cost Multiplier",
]);

const NON_CAPABILITY_METRICS = new Set([
  "Cache Hit (%)",
]);

const VENDOR_LAUNCH_SLUGS = new Set([
  "anthropic-fable-5-2",
  "anthropic-haiku-5-5",
  "anthropic-sonnet-5-5",
  "anthropic-opus-5-5",
]);

const RAW_VENDOR_FILES = {
  "anthropic-fable-5-2-charts.csv": { slug: "anthropic-fable-5-2", published: "2026-11-09", rank: 4 },
  "anthropic-claude-haiku-5-5-charts.csv": { slug: "anthropic-haiku-5-5", published: "2026-10-07", rank: 3 },
  "anthropic-claude-sonnet-5-5-charts.csv": { slug: "anthropic-sonnet-5-5", published: "2026-09-28", rank: 2 },
  "anthropic-claude-opus-5-5-charts.csv": { slug: "anthropic-opus-5-5", published: "2026-09-22", rank: 1 },
};

const CURRENT_RAW_MODELS = new Set(["Haiku 5.5", "Sonnet 5.5", "Opus 5.5", "Fable 5.2", "Mythos 5.2"]);
const CURRENT_CLAUDE_RE = /^(Haiku 5\.5|Sonnet 5\.5|Opus 5\.5|Fable 5\.2)\b/;

function getFrontierTargets(inputs) {
  const maxW = inputs.profiles.max.fable_weight;
  const apiW = inputs.profiles.api.fable_weight;
  return [
    {
      file: path.join(EVIDENCE_DIR, "frontier.md"),
      rel: "evidence/frontier.md",
      profile: "max",
      title: `Claude Max / Ultra Subscription Frontier (\`max\` profile, \`fable_weight = ${maxW.toFixed(1)}\`)`,
      weight: maxW,
      rationale:
        `Models ~${maxW.toFixed(1)}x Opus 5.5 monthly headroom over Fable 5.2 under Anthropic's 50% weekly Fable cap (paddo.dev 3.5x-5x; 1xy74hy 4.2x-7x; 1xjiwiq ~$2.3K/wk Opus vs ~$470-$650/wk Fable; Anthropic confirmation that the extra 60% API cache-read cut did not carry to subscription meters).`,
    },
    {
      file: path.join(EVIDENCE_DIR, "frontier-api.md"),
      rel: "evidence/frontier-api.md",
      profile: "api",
      title: `Direct Anthropic API Frontier (\`api\` profile, \`fable_weight = ${apiW.toFixed(1)}\`, Cache-Read Parity)`,
      weight: apiW,
      rationale:
        `Direct API USD pricing with true cache-read parity (Fable 5.2 $0.20/MTok == Opus 5.5 $0.20/MTok; OpenRouter live 92.85% Fable / 88.96% Opus cache hit rate). At ${apiW.toFixed(1)}x API cost, Fable 5.2 low/medium/high enter coding and research frontiers earlier.`,
    },
    {
      file: path.join(EVIDENCE_DIR, "frontier-fable-weight-2.md"),
      rel: "evidence/frontier-fable-weight-2.md",
      profile: "sensitivity-2x",
      title: "Conservative 2x Opportunity-Cost Sensitivity Frontier (`fable_weight = 2.0`)",
      weight: 2.0,
      rationale:
        "Conservative lower-bound sensitivity check ($7K displaced Opus / $3K Fable ~= 2.33x before hitting the 50% weekly cap). Demonstrates that even at half of max's 4.0x weight, Opus 5.5 medium/high already reclaim everyday coding frontiers while Fable retains deep research and unprovable judgment leads.",
    },
  ];
}

function isValidIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= daysInMonth[m - 1];
}

// ============================================================================
// RFC-4180 CSV PARSER (STRICT)
// ============================================================================
function parseCsv(text, filename) {
  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let justClosedQuote = false;
  let lineNum = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        if (ch === "\n") lineNum++;
        field += ch;
      }
    } else if (justClosedQuote) {
      if (ch === ",") {
        row.push(field);
        field = "";
        justClosedQuote = false;
      } else if (ch === "\r") {
        if (text[i + 1] === "\n") i++;
        row.push(field);
        records.push({ line: rowStartLine, fields: row });
        row = [];
        field = "";
        justClosedQuote = false;
        lineNum++;
        rowStartLine = lineNum;
      } else if (ch === "\n") {
        row.push(field);
        records.push({ line: rowStartLine, fields: row });
        row = [];
        field = "";
        justClosedQuote = false;
        lineNum++;
        rowStartLine = lineNum;
      } else {
        throw new Error(`${filename}:${lineNum}: unexpected character "${ch}" after closing quote`);
      }
    } else {
      if (ch === '"') {
        if (field.length !== 0) {
          throw new Error(`${filename}:${lineNum}: unexpected quote inside unquoted field`);
        }
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r") {
        if (text[i + 1] === "\n") i++;
        row.push(field);
        records.push({ line: rowStartLine, fields: row });
        row = [];
        field = "";
        lineNum++;
        rowStartLine = lineNum;
      } else if (ch === "\n") {
        row.push(field);
        records.push({ line: rowStartLine, fields: row });
        row = [];
        field = "";
        lineNum++;
        rowStartLine = lineNum;
      } else {
        field += ch;
      }
    }
  }
  if (inQuotes) {
    throw new Error(`${filename}:${rowStartLine}: unclosed quoted field at EOF`);
  }
  if (field.length > 0 || row.length > 0 || justClosedQuote) {
    row.push(field);
    records.push({ line: rowStartLine, fields: row });
  }
  return records;
}

// ============================================================================
// SOURCES.MD PARSER (3 REQUIRED PARTITIONS + SECTION 4)
// ============================================================================
function parseSourcesMd(text) {
  const errors = [];
  const registry = new Map();
  const sectionsSeen = new Set();
  const sectionCounts = { 1: 0, 2: 0, 3: 0 };
  const sectionAllowedGrades = {
    1: new Set(["independent", "vendor"]),
    2: new Set(["empirical_study", "community_repo"]),
    3: new Set(["community"]),
  };

  let currentSection = 0;
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const line = lines[i];

    const secMatch = line.match(/^##\s+Section\s+([1-4]):\s+(.+)$/);
    if (secMatch) {
      currentSection = Number(secMatch[1]);
      sectionsSeen.add(currentSection);
      continue;
    }

    if (currentSection < 1 || currentSection > 3) continue;
    if (!line.startsWith("|")) continue;
    if (/^\|\s*source_id\s*\|/i.test(line)) continue;
    if (/^\|\s*[-:]+\s*\|/.test(line)) continue;

    // Split markdown table row cleanly on unescaped pipes
    const cells = line
      .slice(1, line.endsWith("|") ? -1 : undefined)
      .split(/(?<!\\)\|/)
      .map((c) => c.replace(/\\\|/g, "|").trim());

    if (cells.length !== 5) {
      errors.push(`sources.md:${ln}: expected exact 5 table columns, got ${cells.length}`);
      continue;
    }

    const sourceId = cells[0].replace(/^`|`$/g, "").trim();
    const grade = cells[1].replace(/^`|`$/g, "").trim();
    const date = cells[2].replace(/^`|`$/g, "").trim();
    const titleAndUrl = cells[3];
    const scopeAndCaveats = cells[4];

    if (!/^[a-z0-9][a-z0-9._-]*$/.test(sourceId)) {
      errors.push(`sources.md:${ln}: invalid source_id "${sourceId}"`);
      continue;
    }
    if (!VALID_GRADES.has(grade)) {
      errors.push(`sources.md:${ln}: invalid grade "${grade}" for source "${sourceId}"`);
      continue;
    }
    if (!sectionAllowedGrades[currentSection].has(grade)) {
      errors.push(
        `sources.md:${ln}: source "${sourceId}" has grade "${grade}" which is not allowed in Section ${currentSection}`
      );
    }
    if (!isValidIsoDate(date)) {
      errors.push(`sources.md:${ln}: invalid calendar ISO date "${date}" for source "${sourceId}"`);
    }
    const col4Urls = titleAndUrl.match(/https:\/\/[^\s)>\]"`]+/g) || [];
    if (col4Urls.length === 0) {
      errors.push(`sources.md:${ln}: source "${sourceId}" missing verified https:// URL in column 4 (title_and_url)`);
    }
    const col5Urls = scopeAndCaveats.match(/https:\/\/[^\s)>\]"`]+/g) || [];
    const urlMatches = [...new Set([...col4Urls, ...col5Urls])];
    if (registry.has(sourceId)) {
      errors.push(`sources.md:${ln}: duplicate source_id "${sourceId}"`);
      continue;
    }

    registry.set(sourceId, {
      source_id: sourceId,
      grade,
      date,
      section: currentSection,
      urls: urlMatches,
      title: titleAndUrl,
      caveats: scopeAndCaveats,
    });
    sectionCounts[currentSection]++;
  }

  for (const reqSec of [1, 2, 3, 4]) {
    if (!sectionsSeen.has(reqSec)) {
      errors.push(`sources.md: missing required "## Section ${reqSec}:" partition header`);
    }
  }
  for (const s of [1, 2, 3]) {
    if (sectionCounts[s] === 0) {
      errors.push(`sources.md: Section ${s} contains zero registered sources`);
    }
  }

  return { registry, sectionCounts, errors };
}

// ============================================================================
// RAW VENDOR CSV CROSS-CHECK MAP
// ============================================================================
function loadRawVendorMap() {
  const EFFORT_MAP = { Low: "low", Med: "medium", High: "high", Xhigh: "xhigh", Max: "max" };
  const BENCH_MAP = { "WANDR (relaxed score)": "WANDR" };
  const cleanAscii = (s) =>
    String(s)
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, "-");

  const best = new Map();
  const errors = [];
  for (const [file, src] of Object.entries(RAW_VENDOR_FILES)) {
    const full = path.join(RAW_DIR, file);
    if (!fs.existsSync(full)) {
      errors.push(`raw cross-check: required raw vendor file missing: evidence/raw/${file}`);
      continue;
    }
    let recs;
    try {
      recs = parseCsv(fs.readFileSync(full, "utf8"), `evidence/raw/${file}`);
    } catch (err) {
      errors.push(`raw cross-check: failed reading/parsing evidence/raw/${file}: ${err.message}`);
      continue;
    }
    for (const rec of recs.slice(1)) {
      const [benchRaw, modelRaw, effRaw, x, y] = rec.fields;
      const effort = EFFORT_MAP[(effRaw || "").trim()];
      if (!effort) continue;
      let model = (modelRaw || "").replace(/\*\*/g, "").trim();
      let paren = "";
      const m = model.match(/^(.*?)\s*\((.*)\)$/);
      if (m) {
        model = m[1].trim();
        paren = m[2].trim();
      }
      if (/\$0\.20 cache reads/.test(paren)) continue;
      if (!CURRENT_RAW_MODELS.has(model)) continue;

      const benchmark = cleanAscii(BENCH_MAP[benchRaw] || benchRaw);
      const key = [src.slug, benchmark, model, effort].join("|");
      const dedupKey = [benchmark, model, effort].join("|");
      if (!best.has(dedupKey) || best.get(dedupKey).rank < src.rank) {
        best.set(dedupKey, {
          source: src.slug,
          benchmark,
          model,
          effort,
          score: Number(y),
          cost_usd: Number(x),
          rank: src.rank,
          rawFile: file,
          key,
        });
      }
    }
  }
  if (best.size === 0) {
    errors.push("raw cross-check: loaded 0 raw vendor baseline rows from evidence/raw/");
  } else if (errors.length === 0 && best.size < 145) {
    errors.push(`raw cross-check: expected >= 145 raw vendor baseline rows, loaded ${best.size}`);
  }
  return { map: best, errors };
}

// ============================================================================
// STAGE 1 — VALIDATE POINTS.CSV
// ============================================================================
function validatePoints(csvText, sourceRegistry, rawVendorMap) {
  const errors = [];
  let records;
  try {
    records = parseCsv(csvText, "evidence/points.csv");
  } catch (err) {
    return { rows: [], errors: [err.message], byGrade: {}, sourcesUsed: new Set() };
  }

  if (records.length === 0) {
    return { rows: [], errors: ["points.csv: empty file"], byGrade: {}, sourcesUsed: new Set() };
  }

  const header = records[0].fields;
  if (
    header.length !== EXPECTED_HEADER.length ||
    header.some((h, idx) => h !== EXPECTED_HEADER[idx])
  ) {
    errors.push(
      `points.csv:1: invalid header. Expected "${EXPECTED_HEADER.join(",")}", got "${header.join(",")}"`
    );
  }

  const rows = [];
  const seenKeys = new Set();
  const byGrade = {};
  const sourcesUsed = new Set();
  const vendorLaunchLookup = new Map();

  for (let i = 1; i < records.length; i++) {
    const { line, fields } = records[i];
    if (fields.length !== 12) {
      errors.push(`points.csv:${line}: expected 12 columns, got ${fields.length}`);
      continue;
    }

    const [source, grade, date, benchmark, metric, model, effort, scoreStr, costStr, timeStr, tokStr, notes] =
      fields;

    if (!/^[a-z0-9][a-z0-9._-]*$/.test(source)) {
      errors.push(`points.csv:${line}: invalid source slug "${source}"`);
    } else if (!sourceRegistry.has(source)) {
      errors.push(`points.csv:${line}: unregistered source "${source}" not found in evidence/sources.md`);
    }

    if (!VALID_GRADES.has(grade)) {
      errors.push(`points.csv:${line}: invalid grade "${grade}"`);
    } else if (sourceRegistry.has(source) && sourceRegistry.get(source).grade !== grade) {
      errors.push(
        `points.csv:${line}: grade "${grade}" does not match sources.md grade "${sourceRegistry.get(source).grade}" for "${source}"`
      );
    }

    if (!isValidIsoDate(date)) {
      errors.push(`points.csv:${line}: invalid calendar ISO date "${date}"`);
    }

    // Strict printable ASCII across all 12 fields (rejects curly quotes, em-dashes, NBSP, section signs, control chars)
    for (let cIdx = 0; cIdx < fields.length; cIdx++) {
      if (/[^\x20-\x7e]/.test(fields[cIdx])) {
        errors.push(`points.csv:${line}: column "${EXPECTED_HEADER[cIdx]}" contains non-ASCII or control characters`);
      }
    }

    if (!benchmark || /\*\*/.test(benchmark)) {
      errors.push(`points.csv:${line}: benchmark "${benchmark}" is empty or contains markdown formatting`);
    }

    if (!metric) {
      errors.push(`points.csv:${line}: metric is empty`);
    }

    if (!model) {
      errors.push(`points.csv:${line}: model is empty`);
    }

    if (!VALID_EFFORTS.has(effort)) {
      errors.push(`points.csv:${line}: invalid effort "${effort}"`);
    }

    if (!/^-?\d+(\.\d+)?$/.test(scoreStr) || !Number.isFinite(Number(scoreStr))) {
      errors.push(`points.csv:${line}: invalid numeric score "${scoreStr}"`);
    }

    if (
      costStr !== "" &&
      (!/^\d+(\.\d+)?$/.test(costStr) || !Number.isFinite(Number(costStr)) || Number(costStr) < 0)
    ) {
      errors.push(`points.csv:${line}: invalid cost_usd "${costStr}"`);
    }

    if (
      timeStr !== "" &&
      (!/^\d+(\.\d+)?$/.test(timeStr) || !Number.isFinite(Number(timeStr)) || Number(timeStr) <= 0)
    ) {
      errors.push(`points.csv:${line}: invalid time_min "${timeStr}"`);
    }

    if (
      tokStr !== "" &&
      (!/^\d+$/.test(tokStr) || !Number.isFinite(Number(tokStr)) || Number(tokStr) <= 0)
    ) {
      errors.push(`points.csv:${line}: invalid out_tokens "${tokStr}"`);
    }

    // No suite-average cost/time/token leakage onto composite sub-benchmarks
    const hasRunTelemetry = costStr !== "" || timeStr !== "" || tokStr !== "";
    if (hasRunTelemetry) {
      if (source === "aa-v5" && benchmark !== "AA Intelligence Index v5") {
        errors.push(
          `points.csv:${line}: suite-average cost/time/tokens forbidden on aa-v5 sub-benchmark "${benchmark}"`
        );
      }
      if (source === "aa-claude-code" && benchmark !== "AA Claude Code Agent Index") {
        errors.push(
          `points.csv:${line}: suite-average cost/time/tokens forbidden on aa-claude-code sub-benchmark "${benchmark}"`
        );
      }
      if (source === "lmarena-hf" && benchmark !== "LMArena Agent Arena Overall") {
        errors.push(
          `points.csv:${line}: suite-average cost/time/tokens forbidden on lmarena-hf sub-split "${benchmark}" (attach overall Agent Arena p50 cost/out_tokens strictly to "LMArena Agent Arena Overall")`
        );
      }
    }

    const dupKey = [source, benchmark, metric, model, effort].join("|");
    if (seenKeys.has(dupKey)) {
      errors.push(`points.csv:${line}: duplicate key (${dupKey})`);
    }
    seenKeys.add(dupKey);

    const rowObj = {
      line,
      source,
      grade,
      date,
      benchmark,
      metric,
      model,
      effort,
      score: Number(scoreStr),
      cost_usd: costStr === "" ? null : Number(costStr),
      time_min: timeStr === "" ? null : Number(timeStr),
      out_tokens: tokStr === "" ? null : Number(tokStr),
      notes,
    };
    rows.push(rowObj);
    byGrade[grade] = (byGrade[grade] || 0) + 1;
    sourcesUsed.add(source);

    if (VENDOR_LAUNCH_SLUGS.has(source)) {
      vendorLaunchLookup.set([benchmark, model, effort].join("|"), rowObj);
    }
  }

  // Ensure ALL 5 provenance grades are represented
  for (const g of VALID_GRADES) {
    if (!byGrade[g] || byGrade[g] < 1) {
      errors.push(`points.csv: missing required provenance grade "${g}" (expected >= 1 verified row)`);
    }
  }

  // Raw vendor cross-check within 1e-9 tolerance
  for (const [k, raw] of rawVendorMap.entries()) {
    const found = vendorLaunchLookup.get(k);
    if (!found) {
      errors.push(
        `raw cross-check: missing retained vendor row (${k}) from evidence/raw/${raw.rawFile}`
      );
      continue;
    }
    if (found.source !== raw.source) {
      errors.push(
        `raw cross-check: (${k}) expected source "${raw.source}", got "${found.source}"`
      );
    }
    if (Math.abs(found.score - raw.score) > 1e-9) {
      errors.push(
        `raw cross-check: (${k}) score mismatch — points.csv has ${found.score}, raw has ${raw.score}`
      );
    }
    if (found.cost_usd === null || Math.abs(found.cost_usd - raw.cost_usd) > 1e-9) {
      errors.push(
        `raw cross-check: (${k}) cost_usd mismatch — points.csv has ${found.cost_usd}, raw has ${raw.cost_usd}`
      );
    }
  }

  return { rows, errors, byGrade, sourcesUsed };
}

// ============================================================================
// STAGE 2 — VALIDATE ROUTING-INPUTS.JSON (SCHEMA V3)
// ============================================================================
function validateRoutingInputs(inputs, sourceRegistry) {
  const errors = [];
  const check = (cond, msg) => {
    if (!cond) errors.push(`routing-inputs.json: ${msg}`);
  };

  check(inputs && typeof inputs === "object", "root must be an object");
  if (!inputs || typeof inputs !== "object") return errors;

  check(inputs.schema_version === 3, `schema_version must be 3 (got ${inputs.schema_version})`);
  check(inputs.version === "1.2.0", `version must be "1.2.0" (got ${inputs.version})`);
  check(inputs.default_profile === "max", `default_profile must be "max" (got ${inputs.default_profile})`);

  // Trust weights check (exact 5 provenance grades, finite in (0, 1], monotonic hierarchy)
  const expectedTrustWeights = {
    independent: 1.0,
    empirical_study: 1.0,
    vendor: 0.85,
    community_repo: 0.55,
    community: 0.25,
  };
  const tw = inputs.trust_weights;
  check(tw && typeof tw === "object" && !Array.isArray(tw), "missing trust_weights map");
  if (tw && typeof tw === "object" && !Array.isArray(tw)) {
    const twKeys = Object.keys(tw);
    const reqGrades = Object.keys(expectedTrustWeights);
    check(
      twKeys.length === reqGrades.length && reqGrades.every((g) => Object.prototype.hasOwnProperty.call(tw, g)),
      `trust_weights must contain exact 5 grade keys: ${reqGrades.join(", ")}`
    );
    for (const g of reqGrades) {
      const v = tw[g];
      check(
        typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 1,
        `trust_weights.${g} must be a finite number in (0, 1] (got ${v})`
      );
      if (typeof v === "number" && Number.isFinite(v)) {
        check(
          Math.abs(v - expectedTrustWeights[g]) <= 1e-9,
          `trust_weights.${g} must be ${expectedTrustWeights[g]} (got ${v})`
        );
      }
    }
    if (reqGrades.every((g) => typeof tw[g] === "number" && Number.isFinite(tw[g]))) {
      check(
        tw.independent >= tw.vendor &&
          tw.empirical_study >= tw.vendor &&
          tw.vendor >= tw.community_repo &&
          tw.community_repo >= tw.community,
        "trust_weights must satisfy monotonic hierarchy independent/empirical_study >= vendor >= community_repo >= community"
      );
    }
  }

  // Models check
  const reqModels = ["haiku", "sonnet", "opus", "fable"];
  check(inputs.models && typeof inputs.models === "object", "missing models object");
  if (inputs.models) {
    for (const m of reqModels) {
      const cfg = inputs.models[m];
      check(Boolean(cfg), `missing model "${m}"`);
      if (!cfg) continue;
      for (const f of [
        "label",
        "api_id",
        "alias",
        "rank",
        "input_per_mtok",
        "output_per_mtok",
        "cache_read_per_mtok",
        "cache_read_mult",
        "default_effort_cc",
        "default_effort_api",
        "temperament",
        "safety_fallback",
      ]) {
        check(cfg[f] !== undefined && cfg[f] !== null, `models.${m}.${f} is required`);
      }
    }
    if (inputs.models.fable && inputs.models.opus) {
      check(
        inputs.models.fable.cache_read_per_mtok === 0.2 &&
          inputs.models.opus.cache_read_per_mtok === 0.2,
        "cache-read parity invariant violated: fable and opus cache_read_per_mtok must both equal 0.20"
      );
      check(
        inputs.models.fable.mythos_alias_note && inputs.models.fable.aliases?.includes("mythos"),
        "models.fable must include mythos alias and mythos_alias_note"
      );
      check(
        inputs.models.opus.safety_fallback?.cyber === "claude-opus-4-8" &&
          inputs.models.opus.safety_fallback?.bio === "claude-opus-5",
        "models.opus.safety_fallback must reflect cyber->claude-opus-4-8 and bio->claude-opus-5"
      );
      check(
        inputs.models.fable.safety_fallback?.cyber === "claude-opus-4-8" &&
          inputs.models.fable.safety_fallback?.bio === "claude-opus-5",
        "models.fable.safety_fallback must reflect cyber->claude-opus-4-8 and bio->claude-opus-5"
      );
    }
    if (inputs.models.sonnet) {
      check(
        inputs.models.sonnet.safety_fallback?.cyber === "claude-sonnet-5" &&
          inputs.models.sonnet.safety_fallback?.bio === null,
        "models.sonnet.safety_fallback must reflect cyber->claude-sonnet-5 and bio->null"
      );
    }
    if (inputs.models.haiku) {
      const cliff = inputs.models.haiku.long_context_cliff;
      check(
        cliff &&
          cliff.threshold_tokens === 100000 &&
          cliff.input_per_mtok === 0.5 &&
          cliff.output_per_mtok === 2.5 &&
          cliff.cache_read_per_mtok === 0.05,
        "models.haiku.long_context_cliff must define 100000-token 5x cliff ($0.50/$2.50/$0.05)"
      );
      check(
        inputs.models.haiku.safety_fallback?.cyber === null &&
          inputs.models.haiku.safety_fallback?.bio === null,
        "models.haiku.safety_fallback must reflect no server-side fallback (cyber: null, bio: null)"
      );
    }
  }

  // Efforts & anti_patterns
  const expEfforts = ["low", "medium", "high", "xhigh", "max"];
  check(
    Array.isArray(inputs.efforts) &&
      inputs.efforts.length === expEfforts.length &&
      inputs.efforts.every((e, idx) => e === expEfforts[idx]),
    `efforts must be exact ordered list ${JSON.stringify(expEfforts)}`
  );
  check(
    Array.isArray(inputs.excluded_coding_efforts) && inputs.excluded_coding_efforts.includes("max"),
    `excluded_coding_efforts must contain "max"`
  );

  const reqAntiPatterns = [
    "opus_low_agentic_cliff",
    "fable_max_coding_regression",
    "sonnet_max_token_bloat",
    "haiku_low_multistep_early_stop",
    "haiku_semantic_delegation_trap",
    "haiku_long_context_100k_cliff",
    "max_tokens_16k_truncation_cliff",
    "fork_subagent_routing_ignored",
    "step_down_without_written_spec",
    "mid_session_model_switch_cache_bust",
    "small_task_subagent_overhead_tax",
  ];
  const apIds = new Set((inputs.anti_patterns || []).map((a) => a.id));
  for (const id of reqAntiPatterns) {
    check(apIds.has(id), `anti_patterns missing required rule "${id}"`);
  }
  for (const ap of inputs.anti_patterns || []) {
    for (const cit of ap.evidence || []) {
      const prefix = String(cit).split(":")[0].trim();
      check(sourceRegistry.has(prefix), `anti_patterns.${ap.id}.evidence cites unregistered source "${prefix}"`);
    }
  }

  // Pricing economics arithmetic self-check (94%/4%/2% blended + 1%-output ratios)
  const pe = inputs.pricing_economics?.blended_agentic_94pct_cache_per_mtok;
  check(pe && typeof pe === "object", "missing pricing_economics.blended_agentic_94pct_cache_per_mtok");
  if (pe && inputs.models?.haiku && inputs.models?.sonnet && inputs.models?.opus && inputs.models?.fable) {
    const blend94 = (cr, cw, out) => 0.94 * cr + 0.04 * cw + 0.02 * out;
    const h = inputs.models.haiku;
    const hc = h.long_context_cliff;
    const s = inputs.models.sonnet;
    const o = inputs.models.opus;
    const f = inputs.models.fable;

    const expHaikuLte = blend94(h.cache_read_per_mtok, h.cache_write_5m_per_mtok, h.output_per_mtok);
    const expHaikuGt = hc
      ? blend94(hc.cache_read_per_mtok, hc.cache_write_5m_per_mtok, hc.output_per_mtok)
      : NaN;
    const expSonnet = blend94(s.cache_read_per_mtok, s.cache_write_5m_per_mtok, s.output_per_mtok);
    const expOpus = blend94(o.cache_read_per_mtok, o.cache_write_5m_per_mtok, o.output_per_mtok);
    const expFable = blend94(f.cache_read_per_mtok, f.cache_write_5m_per_mtok, f.output_per_mtok);
    const expRatio2 = expFable / expOpus;
    const expOpus1 = 0.95 * o.cache_read_per_mtok + 0.04 * o.cache_write_5m_per_mtok + 0.01 * o.output_per_mtok;
    const expFable1 = 0.95 * f.cache_read_per_mtok + 0.04 * f.cache_write_5m_per_mtok + 0.01 * f.output_per_mtok;
    const expRatio1 = expFable1 / expOpus1;
    const expOpus1Floor = 0.99 * o.cache_read_per_mtok + 0.01 * o.output_per_mtok;
    const expFable1Floor = 0.99 * f.cache_read_per_mtok + 0.01 * f.output_per_mtok;
    const expRatio1Floor = expFable1Floor / expOpus1Floor;

    const checkApprox = (field, actual, expected, tol = 0.01) => {
      check(
        typeof actual === "number" && Number.isFinite(actual) && Math.abs(actual - expected) <= tol,
        `pricing_economics.blended_agentic_94pct_cache_per_mtok.${field} (${actual}) disagrees with exact model pricing (${expected.toFixed(4)}) by >${tol}`
      );
    };
    checkApprox("haiku_lte_100k", pe.haiku_lte_100k, expHaikuLte, 0.0005);
    checkApprox("haiku_gt_100k", pe.haiku_gt_100k, expHaikuGt, 0.0005);
    checkApprox("sonnet", pe.sonnet, expSonnet, 0.0005);
    checkApprox("opus", pe.opus, expOpus, 0.0005);
    checkApprox("fable", pe.fable, expFable, 0.0005);
    checkApprox("fable_to_opus_ratio_at_2pct_out", pe.fable_to_opus_ratio_at_2pct_out, expRatio2, 0.01);
    checkApprox("fable_to_opus_ratio_at_1pct_out", pe.fable_to_opus_ratio_at_1pct_out, expRatio1, 0.01);
    if (pe.fable_to_opus_ratio_at_1pct_out_0pct_write_floor !== undefined) {
      checkApprox(
        "fable_to_opus_ratio_at_1pct_out_0pct_write_floor",
        pe.fable_to_opus_ratio_at_1pct_out_0pct_write_floor,
        expRatio1Floor,
        0.01
      );
    }
  }

  const VALID_MODELS_SET = new Set(reqModels);
  const VALID_CODING_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);

  // Profiles check
  const reqProfiles = ["max", "api", "pro", "lean", "ultra"];
  check(inputs.profiles && typeof inputs.profiles === "object", "missing profiles object");
  if (inputs.profiles) {
    const pKeys = Object.keys(inputs.profiles);
    check(
      pKeys.length === reqProfiles.length && reqProfiles.every((p) => inputs.profiles[p]),
      `profiles must contain exact ${reqProfiles.length} keys: ${reqProfiles.join(", ")}`
    );
    for (const p of reqProfiles) {
      const pf = inputs.profiles[p];
      if (!pf) continue;
      check(
        typeof pf.fable_weight === "number" && Number.isFinite(pf.fable_weight) && pf.fable_weight > 0,
        `profiles.${p}.fable_weight must be a positive finite number`
      );
      check(
        Array.isArray(pf.models) && pf.models.length > 0 && pf.models.every((m) => VALID_MODELS_SET.has(m)),
        `profiles.${p}.models must contain only valid model keys (${reqModels.join(", ")})`
      );
    }
    if (inputs.profiles.pro) {
      check(
        Array.isArray(inputs.profiles.pro.models) && !inputs.profiles.pro.models.includes("fable"),
        "profiles.pro.models must exclude fable"
      );
      check(inputs.profiles.pro.auto_spawn_fable === false, "profiles.pro.auto_spawn_fable must be false");
    }
    if (inputs.profiles.api) {
      check(inputs.profiles.api.fable_weight === 1, "profiles.api.fable_weight must be 1.0");
    }
    if (inputs.profiles.max) {
      check(inputs.profiles.max.fable_weight >= 3.5, "profiles.max.fable_weight must be >= 3.5 (~4x Opus headroom)");
    }
    if (inputs.profiles.lean && inputs.profiles.max) {
      check(
        inputs.profiles.lean.fable_weight >= inputs.profiles.max.fable_weight,
        "profiles.lean.fable_weight must be >= profiles.max.fable_weight"
      );
      check(inputs.profiles.lean.auto_spawn_fable === false, "profiles.lean.auto_spawn_fable must be false");
    }
    for (const p of reqProfiles) {
      const pf = inputs.profiles[p];
      if (!pf) continue;
      if (pf.same_tables_as !== undefined) {
        check(
          reqProfiles.includes(pf.same_tables_as) && pf.same_tables_as !== p,
          `profiles.${p}.same_tables_as must name another profile (got "${pf.same_tables_as}")`
        );
      }
      for (const cit of pf.evidence || []) {
        const prefix = String(cit).split(":")[0].trim();
        check(sourceRegistry.has(prefix), `profiles.${p}.evidence cites unregistered source "${prefix}"`);
      }
    }
  }

  // Agents check (exact 7)
  const reqAgents = ["architect", "implementer", "reviewer", "digester", "builder", "locator", "runner"];
  check(inputs.agents && typeof inputs.agents === "object", "missing agents object");
  if (inputs.agents) {
    const aKeys = Object.keys(inputs.agents);
    check(
      aKeys.length === 7 && reqAgents.every((a) => inputs.agents[a]),
      `agents must contain exact 7 keys: ${reqAgents.join(", ")}`
    );
    const expectedAgentPairs = {
      architect: ["fable", "medium"],
      implementer: ["opus", "high"],
      reviewer: ["opus", "high"],
      digester: ["sonnet", "high"],
      builder: ["sonnet", "high"],
      locator: ["haiku", "medium"],
      runner: ["haiku", "medium"],
    };
    for (const [name, ag] of Object.entries(inputs.agents)) {
      if (!ag) continue;
      check(ag.name === name, `agents.${name}.name mismatch`);
      check(VALID_MODELS_SET.has(ag.model), `agents.${name}.model "${ag.model}" invalid`);
      check(VALID_CODING_EFFORTS.has(ag.effort), `agents.${name}.effort "${ag.effort}" invalid or forbidden`);
      if (expectedAgentPairs[name]) {
        const [expM, expE] = expectedAgentPairs[name];
        check(ag.model === expM && ag.effort === expE, `agents.${name} must default to ${expM}/${expE}`);
      }
      check(
        Array.isArray(ag.allowed_efforts) && ag.allowed_efforts.length > 0,
        `agents.${name}.allowed_efforts must be a non-empty array`
      );
      for (const ae of ag.allowed_efforts || []) {
        check(
          VALID_CODING_EFFORTS.has(ae),
          `agents.${name}.allowed_efforts contains invalid or forbidden effort "${ae}" (must be low|medium|high|xhigh, never max)`
        );
        check(
          !(ag.model === "opus" && ae === "low"),
          `agents.${name}.allowed_efforts must NOT include "low" on opus (use separate escalation_pass1_effort)`
        );
        check(
          !(ag.model === "haiku" && ae === "low"),
          `agents.${name}.allowed_efforts must NOT include "low" on haiku subagent`
        );
      }
      if (ag.escalation_pass1_effort !== undefined && ag.escalation_pass1_effort !== null) {
        check(
          VALID_CODING_EFFORTS.has(ag.escalation_pass1_effort),
          `agents.${name}.escalation_pass1_effort "${ag.escalation_pass1_effort}" invalid`
        );
        check(
          !(ag.model === "haiku" && ag.escalation_pass1_effort === "low"),
          `agents.${name}.escalation_pass1_effort must NOT be "low" on haiku subagent`
        );
      }
      if (ag.model === "fable") {
        check(
          ag.pro_fallback_model !== undefined,
          `agents.${name} (fable) MUST define a non-fable pro_fallback_model`
        );
      }
      if (ag.pro_fallback_model !== undefined) {
        check(
          VALID_MODELS_SET.has(ag.pro_fallback_model) && ag.pro_fallback_model !== "fable",
          `agents.${name}.pro_fallback_model "${ag.pro_fallback_model}" invalid or forbidden (pro must never use fable)`
        );
        if (ag.model !== "haiku") {
          check(
            ag.pro_fallback_model !== "haiku",
            `agents.${name}.pro_fallback_model must NOT downgrade non-haiku agent (${ag.model}) to haiku`
          );
        }
      }
      if (ag.pro_fallback_effort !== undefined) {
        check(
          VALID_CODING_EFFORTS.has(ag.pro_fallback_effort),
          `agents.${name}.pro_fallback_effort "${ag.pro_fallback_effort}" invalid or forbidden (never max)`
        );
        const fbModel = ag.pro_fallback_model ?? ag.model;
        check(
          !(fbModel === "opus" && ag.pro_fallback_effort === "low"),
          `agents.${name}.pro_fallback_effort must NOT be "low" on opus`
        );
        check(
          !(fbModel === "haiku" && ag.pro_fallback_effort === "low"),
          `agents.${name}.pro_fallback_effort must NOT be "low" on haiku`
        );
      }
      if (ag.model === "haiku") {
        check(
          ag.autoCompactWindow === 100000,
          `agents.${name} (Haiku) MUST set autoCompactWindow: 100000`
        );
      }
      if (ag.readonly) {
        check(
          Array.isArray(ag.tools) &&
            ag.tools.length > 0 &&
            Array.isArray(ag.disallowedTools) &&
            ag.disallowedTools.includes("Write") &&
            ag.disallowedTools.includes("Edit"),
          `readonly agent "${name}" must explicitly list tools and disallow Write/Edit`
        );
      }
    }
  }

  // Pipelines check (exact 5)
  const reqPipelines = [
    "spec_then_build",
    "unblock_loop",
    "multi_window_digest",
    "scoped_build",
    "checkable_escalation",
  ];
  check(inputs.pipelines && typeof inputs.pipelines === "object", "missing pipelines object");
  if (inputs.pipelines) {
    const plKeys = Object.keys(inputs.pipelines);
    check(
      plKeys.length === 5 && reqPipelines.every((p) => inputs.pipelines[p]),
      `pipelines must contain exact 5 keys: ${reqPipelines.join(", ")}`
    );
    for (const [pid, pl] of Object.entries(inputs.pipelines)) {
      check(Array.isArray(pl.steps) && pl.steps.length >= 2, `pipelines.${pid} must define >=2 steps`);
      for (let sIdx = 0; sIdx < (pl.steps || []).length; sIdx++) {
        const st = pl.steps[sIdx];
        const hasValidAgent =
          typeof st.agent === "string" &&
          inputs.agents &&
          Object.prototype.hasOwnProperty.call(inputs.agents, st.agent) &&
          Boolean(inputs.agents[st.agent]);
        if (st.agent !== null) {
          check(hasValidAgent, `pipelines.${pid}.steps[${sIdx}] references unknown agent "${st.agent}"`);
          if (pid === "multi_window_digest" && hasValidAgent && inputs.agents[st.agent].model === "haiku") {
            check(
              false,
              `pipelines.multi_window_digest.steps[${sIdx}] must NOT use haiku agent "${st.agent}"`
            );
          }
        }
        check(
          st.model_by_profile && typeof st.model_by_profile === "object",
          `pipelines.${pid}.steps[${sIdx}] missing model_by_profile`
        );
        check(
          st.effort_by_profile && typeof st.effort_by_profile === "object",
          `pipelines.${pid}.steps[${sIdx}] missing effort_by_profile`
        );
        for (const p of reqProfiles) {
          const pm = st.model_by_profile?.[p];
          const peff = st.effort_by_profile?.[p];
          check(
            VALID_MODELS_SET.has(pm),
            `pipelines.${pid}.steps[${sIdx}].model_by_profile.${p} invalid model "${pm}"`
          );
          check(
            VALID_CODING_EFFORTS.has(peff),
            `pipelines.${pid}.steps[${sIdx}].effort_by_profile.${p} invalid or forbidden effort "${peff}" (never max)`
          );
          if (p === "pro") {
            check(pm !== "fable", `pipelines.${pid}.steps[${sIdx}] (pro) must NOT contain fable`);
          }
          if (Array.isArray(inputs.profiles?.[p]?.models) && VALID_MODELS_SET.has(pm)) {
            check(
              inputs.profiles[p].models.includes(pm),
              `pipelines.${pid}.steps[${sIdx}] (${p}) model "${pm}" is not permitted by profiles.${p}.models`
            );
          }
          if (pm === "opus" && peff === "low") {
            check(
              st.escalation_pass1 === true,
              `pipelines.${pid}.steps[${sIdx}] (${p}) leaks Opus/low without escalation_pass1: true`
            );
          }
          check(
            !(pm === "haiku" && peff === "low"),
            `pipelines.${pid}.steps[${sIdx}] (${p}) must NOT use haiku/low (violates haiku_low_multistep_early_stop)`
          );
          if (pid === "multi_window_digest") {
            check(pm !== "haiku", `pipelines.multi_window_digest.steps[${sIdx}] (${p}) must NOT use haiku`);
          }
          if (hasValidAgent) {
            const ag = inputs.agents[st.agent];
            if (ag.model !== "haiku") {
              check(
                pm !== "haiku",
                `pipelines.${pid}.steps[${sIdx}] (${p}) must NOT downgrade non-haiku agent "${st.agent}" (${ag.model}) to haiku`
              );
            }
            const allowedByAgent = Array.isArray(ag.allowed_efforts) && ag.allowed_efforts.includes(peff);
            const allowedByPass1 =
              st.escalation_pass1 === true &&
              ag.escalation_pass1_effort !== undefined &&
              ag.escalation_pass1_effort !== null &&
              peff === ag.escalation_pass1_effort;
            const allowedByProFallback =
              p === "pro" &&
              ag.pro_fallback_model !== undefined &&
              ag.pro_fallback_model !== null &&
              pm === ag.pro_fallback_model &&
              ag.pro_fallback_effort !== undefined &&
              ag.pro_fallback_effort !== null &&
              peff === ag.pro_fallback_effort;
            check(
              allowedByAgent || allowedByPass1 || allowedByProFallback,
              `pipelines.${pid}.steps[${sIdx}] (${p}) effort "${peff}" is not permitted by agent "${st.agent}"`
            );
          }
        }
        if (st.confirm_on_profiles !== undefined) {
          check(
            Array.isArray(st.confirm_on_profiles),
            `pipelines.${pid}.steps[${sIdx}].confirm_on_profiles must be an array`
          );
          if (Array.isArray(st.confirm_on_profiles)) {
            for (const cp of st.confirm_on_profiles) {
              check(
                reqProfiles.includes(cp),
                `pipelines.${pid}.steps[${sIdx}].confirm_on_profiles contains unknown profile "${cp}"`
              );
              if (reqProfiles.includes(cp)) {
                check(
                  st.model_by_profile?.[cp] === "fable",
                  `pipelines.${pid}.steps[${sIdx}].confirm_on_profiles includes "${cp}" even though model_by_profile.${cp} is "${st.model_by_profile?.[cp]}" (not fable)`
                );
              }
            }
          }
        }
        if (st.confirm_on_fable_escalation !== undefined) {
          check(
            Array.isArray(st.confirm_on_fable_escalation),
            `pipelines.${pid}.steps[${sIdx}].confirm_on_fable_escalation must be an array`
          );
          if (Array.isArray(st.confirm_on_fable_escalation)) {
            for (const cp of st.confirm_on_fable_escalation) {
              check(
                reqProfiles.includes(cp),
                `pipelines.${pid}.steps[${sIdx}].confirm_on_fable_escalation contains unknown profile "${cp}"`
              );
              if (reqProfiles.includes(cp)) {
                check(
                  Array.isArray(inputs.profiles?.[cp]?.models) && inputs.profiles[cp].models.includes("fable"),
                  `pipelines.${pid}.steps[${sIdx}].confirm_on_fable_escalation includes "${cp}" whose profile models exclude fable`
                );
              }
            }
          }
        }
      }
      for (const cit of pl.evidence || []) {
        const prefix = String(cit).split(":")[0].trim();
        check(sourceRegistry.has(prefix), `pipelines.${pid}.evidence cites unregistered source "${prefix}"`);
      }
    }
  }

  // Classes check (all 12 required classes + validate EVERY key in inputs.classes so extra classes cannot bypass)
  const reqClasses = [
    "quick",
    "lookup",
    "write",
    "edit",
    "implement",
    "digest",
    "debug",
    "research",
    "architecture",
    "risky",
    "review",
    "unsure",
  ];
  const validTemperaments = new Set(["provable", "judgment", "mechanical"]);
  const semanticNoHaikuClasses = new Set([
    "edit",
    "implement",
    "digest",
    "debug",
    "research",
    "architecture",
    "risky",
    "review",
    "unsure",
  ]);
  check(inputs.classes && typeof inputs.classes === "object", "missing classes object");
  if (inputs.classes) {
    for (const c of reqClasses) {
      check(Boolean(inputs.classes[c]), `missing required class "${c}"`);
    }
    for (const c of Object.keys(inputs.classes)) {
      const cls = inputs.classes[c];
      if (!cls || typeof cls !== "object") {
        check(false, `classes.${c} must be an object`);
        continue;
      }
      check(validTemperaments.has(cls.temperament), `classes.${c}.temperament "${cls.temperament}" invalid`);
      check(
        cls.delegate === null || (inputs.agents && Boolean(inputs.agents[cls.delegate])),
        `classes.${c}.delegate "${cls.delegate}" invalid`
      );
      if (cls.verify_delegate !== undefined && cls.verify_delegate !== null) {
        check(
          inputs.agents && Boolean(inputs.agents[cls.verify_delegate]),
          `classes.${c}.verify_delegate "${cls.verify_delegate}" invalid`
        );
      }
      check(
        cls.pipeline === null || (inputs.pipelines && Boolean(inputs.pipelines[cls.pipeline])),
        `classes.${c}.pipeline "${cls.pipeline}" invalid`
      );
      check(Array.isArray(cls.benchmarks) && cls.benchmarks.length > 0, `classes.${c}.benchmarks must be non-empty`);
      for (const cit of cls.benchmarks || []) {
        const prefix = String(cit).split(":")[0].trim();
        check(sourceRegistry.has(prefix), `classes.${c}.benchmarks cites unregistered source "${prefix}"`);
      }

      for (const p of reqProfiles) {
        const st = cls.start?.[p];
        const cst = cls.checked_start?.[p];
        const lad = cls.ladder?.[p];
        check(Array.isArray(st) && st.length === 2, `classes.${c}.start.${p} missing [model, effort]`);
        check(Array.isArray(cst) && cst.length === 2, `classes.${c}.checked_start.${p} missing [model, effort]`);
        check(Array.isArray(lad) && lad.length >= 1, `classes.${c}.ladder.${p} missing steps`);

        if (Array.isArray(lad)) {
          for (const item of lad) {
            check(Array.isArray(item), `classes.${c}.ladder.${p} contains non-array entry`);
          }
        }
        const taggedPairs = [
          ...(Array.isArray(st) ? [{ slot: "start", pair: st }] : []),
          ...(Array.isArray(cst) ? [{ slot: "checked_start", pair: cst }] : []),
          ...(Array.isArray(lad) ? lad.filter(Array.isArray).map((pair) => ({ slot: "ladder", pair })) : []),
        ];
        for (const { slot, pair } of taggedPairs) {
          check(pair.length === 2, `classes.${c}.${slot} (${p}) contains malformed [model, effort] pair`);
          const [m, e] = pair;
          check(VALID_MODELS_SET.has(m), `classes.${c}.${slot} (${p}) contains unknown model "${m}"`);
          check(e !== "max", `classes.${c}.${slot} (${p}) contains forbidden "max" effort`);
          check(
            VALID_CODING_EFFORTS.has(e),
            `classes.${c}.${slot} (${p}) contains invalid effort "${e}" (must be low|medium|high|xhigh)`
          );
          check(!(m === "opus" && e === "low"), `classes.${c}.${slot} (${p}) leaks Opus/low outside checkable_escalation`);
          if (!(c === "quick" && slot === "checked_start")) {
            check(
              !(m === "haiku" && e === "low"),
              `classes.${c}.${slot} (${p}) leaks Haiku/low outside quick.checked_start (violates haiku_low_multistep_early_stop)`
            );
          }
          if (p === "pro") {
            check(m !== "fable", `classes.${c}.${slot} (pro) must NOT contain fable`);
          }
          if (semanticNoHaikuClasses.has(c)) {
            check(m !== "haiku", `semantic class "${c}".${slot} (${p}) must NOT route to haiku`);
          }
        }
        if (c === "risky" && st) {
          check(st[0] === "opus" && st[1] === "high", `classes.risky (${p}) start must be opus/high`);
        }
      }

      if (semanticNoHaikuClasses.has(c) && cls.delegate && inputs.agents?.[cls.delegate]) {
        check(
          inputs.agents[cls.delegate].model !== "haiku",
          `semantic class "${c}" delegate "${cls.delegate}" must NOT use haiku`
        );
      }
    }

    if (inputs.classes.risky) {
      check(inputs.classes.risky.no_step_down === true, "classes.risky.no_step_down must be true");
      check(inputs.classes.risky.plan_first === true, "classes.risky.plan_first must be true");
    }
    if (inputs.classes.review) {
      check(inputs.classes.review.not_below_author === true, "classes.review.not_below_author must be true");
    }
  }

  // Hook constraint check
  check(
    inputs.constraints?.claude_code_hooks?.pre_tool_use_matcher === "Agent|Task",
    'constraints.claude_code_hooks.pre_tool_use_matcher must be "Agent|Task"'
  );

  return errors;
}

// ============================================================================
// STAGE 3 — PARETO FRONTIER & CROSS-VALIDATION RENDERER
// ============================================================================
function fmtCost(v) {
  if (v === 0) return "$0.00";
  if (v < 0.01) return `$${v.toFixed(4)}`;
  if (v < 1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

function fmtScore(r) {
  const s = r.score;
  if (Math.abs(s - Math.round(s)) < 1e-9 && Math.abs(s) >= 100) return String(Math.round(s));
  if (/F1|APGR|AUROC/i.test(r.metric) || Math.abs(s) < 2) return s.toFixed(3);
  if (/\$/.test(r.metric)) return `$${s.toFixed(2)}`;
  return Number.isInteger(s) ? String(s) : s.toFixed(2).replace(/0$/, "");
}

function shortLabel(r) {
  const m = r.model
    .replace(/^Haiku 5\.5/, "Haiku")
    .replace(/^Sonnet 5\.5/, "Sonnet")
    .replace(/^Opus 5\.5/, "Opus")
    .replace(/^Fable 5\.2/, "Fable");
  if (r.effort === "default" || r.effort === "unspecified") return m;
  if (r.effort === "escalation" && /escalation/i.test(m)) return m;
  return `${m} ${r.effort}`;
}

function effectiveCost(r, fableWeight) {
  if (r.model === "Fable 5.2" || /^Fable 5\.2 \(/.test(r.model)) {
    return r.cost_usd * fableWeight;
  }
  if (/^Fable 5\.2 \+/.test(r.model)) {
    // If notes specify exact Fable USD share (e.g. "$2.48 Fable"), weight ONLY the Fable portion
    const m = r.notes.match(/\$(\d+(?:\.\d+)?)\s+Fable\b/i);
    if (m) {
      const fableShare = Number(m[1]);
      if (Number.isFinite(fableShare) && fableShare <= r.cost_usd) {
        return fableShare * fableWeight + (r.cost_usd - fableShare);
      }
    }
    return r.cost_usd * fableWeight;
  }
  return r.cost_usd;
}

function computePareto(items) {
  const frontier = items
    .filter(
      (r) =>
        !items.some(
          (o) =>
            o !== r &&
            o.effCost <= r.effCost + 1e-12 &&
            o.score >= r.score - 1e-12 &&
            (o.effCost < r.effCost - 1e-12 || o.score > r.score + 1e-12)
        )
    )
    .sort((a, b) => a.effCost - b.effCost || b.score - a.score);
  const fSet = new Set(frontier);
  const dominated = items.filter((r) => !fSet.has(r)).sort((a, b) => a.effCost - b.effCost);
  return { frontier, dominated };
}

function toleranceForMetric(metric) {
  if (/elo/i.test(metric) || metric === "Index") {
    return { val: 60, label: "60 Elo/pts" };
  }
  if (/F1/i.test(metric)) return { val: 0.03, label: "0.03 F1" };
  if (/Balance/i.test(metric)) return { val: 500, label: "$500" };
  if (metric === "Score") return { val: 0.05, label: "0.05" };
  if (metric === "Score (0-5)") return { val: 0.25, label: "0.25 pts" };
  return { val: 3.0, label: "3.0 pts" };
}

function buildFrontierGroups(rows, fableWeight) {
  const groups = new Map();

  for (const r of rows) {
    if (r.cost_usd === null) continue;
    if (LOWER_IS_BETTER_METRICS.has(r.metric)) continue;
    if (NON_CAPABILITY_METRICS.has(r.metric)) continue;
    if (/^Mythos\b/.test(r.model)) continue; // Exclude vetted-only Mythos 5.2 from general-account frontiers
    if (!CURRENT_CLAUDE_RE.test(r.model)) continue; // Keep Claude 5.5/Fable 5.2 frontiers clean of legacy/router-comparison baselines

    const isAnthropicVendor =
      r.grade === "vendor" && (VENDOR_LAUNCH_SLUGS.has(r.source) || /^anthropic-sc-/.test(r.source));
    const groupSource = isAnthropicVendor ? "anthropic-vendor" : r.source;
    const key = [r.grade, groupSource, r.benchmark, r.metric].join("|");

    if (!groups.has(key)) {
      groups.set(key, {
        grade: r.grade,
        groupSource,
        sources: new Set(),
        benchmark: r.benchmark,
        metric: r.metric,
        rows: [],
      });
    }
    const g = groups.get(key);
    g.sources.add(r.source);
    g.rows.push({ ...r, effCost: effectiveCost(r, fableWeight) });
  }

  // Keep groups with >=2 distinct model/config series
  const out = [];
  for (const g of groups.values()) {
    const distinctModels = new Set(g.rows.map((r) => r.model));
    if (distinctModels.size < 2) continue;
    out.push(g);
  }

  const gradeRank = { independent: 1, empirical_study: 2, community_repo: 3, community: 4, vendor: 5 };
  out.sort(
    (a, b) =>
      (gradeRank[a.grade] || 9) - (gradeRank[b.grade] || 9) ||
      a.benchmark.localeCompare(b.benchmark) ||
      a.groupSource.localeCompare(b.groupSource)
  );
  return out;
}

function lookupRow(rows, source, benchmark, model, effort, metric) {
  return rows.find(
    (r) =>
      r.source === source &&
      r.benchmark === benchmark &&
      r.model === model &&
      (effort === undefined || r.effort === effort) &&
      (metric === undefined || r.metric === metric)
  );
}

function fmtCell(rows, source, benchmark, model, effort, suffix = "", showCost = false) {
  const r = lookupRow(rows, source, benchmark, model, effort);
  if (!r) return "—";
  const base = `${fmtScore(r)}${suffix}`;
  if (showCost && r.cost_usd !== null) return `${base} (${fmtCost(r.cost_usd)})`;
  return base;
}

// ============================================================================
// TRUST-WEIGHTED NORMALIZATION & SENSITIVITY / STABILITY ENGINE
// ============================================================================
const CANONICAL_4_MODELS = ["Fable 5.2", "Opus 5.5", "Sonnet 5.5", "Haiku 5.5"];
const CANONICAL_4_SET = new Set(CANONICAL_4_MODELS);
const EXPLICIT_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

function normalizeGroupSource(r) {
  if (r.grade === "vendor" && (VENDOR_LAUNCH_SLUGS.has(r.source) || /^anthropic-sc-/.test(r.source))) {
    return "anthropic-vendor";
  }
  return r.source;
}

// Exact tie-aware Pearson-on-midranks Spearman rank correlation
function spearmanRho(rankMapA, rankMapB, keys) {
  const n = keys.length;
  if (n < 2) return 1.0;
  const xs = keys.map((k) => rankMapA[k]);
  const ys = keys.map((k) => rankMapB[k]);
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX <= 1e-15 && denY <= 1e-15) return 1.0;
  if (denX <= 1e-15 || denY <= 1e-15) return 0.0;
  return num / Math.sqrt(denX * denY);
}

function fmtMidRank(r) {
  return Number.isInteger(r) ? `#${r}` : `#${r.toFixed(1)} (tie)`;
}

function pairwiseAgreement(rankMapA, rankMapB, keys) {
  let concordant = 0;
  let total = 0;
  const flips = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const a = keys[i];
      const b = keys[j];
      total++;
      const diffA = rankMapA[a] - rankMapA[b];
      const diffB = rankMapB[a] - rankMapB[b];
      const dirA = Math.abs(diffA) <= 1e-9 ? 0 : Math.sign(diffA);
      const dirB = Math.abs(diffB) <= 1e-9 ? 0 : Math.sign(diffB);
      if (dirA === dirB) {
        concordant++;
      } else {
        flips.push(
          `${a} (${fmtMidRank(rankMapA[a])}->${fmtMidRank(rankMapB[a])}) vs ${b} (${fmtMidRank(rankMapA[b])}->${fmtMidRank(rankMapB[b])})`
        );
      }
    }
  }
  return {
    concordant,
    total,
    pct: total > 0 ? (concordant / total) * 100 : 100,
    flips,
  };
}

function rankEntries(scoreMap, keys) {
  const sorted = [...keys].sort((a, b) => {
    const diff = scoreMap[b].score - scoreMap[a].score;
    if (Math.abs(diff) > 1e-9) return diff;
    const fpDiff = (scoreMap[b].frontier_presence_pct || 0) - (scoreMap[a].frontier_presence_pct || 0);
    if (Math.abs(fpDiff) > 1e-9) return fpDiff;
    return a.localeCompare(b);
  });
  const ranks = {};
  const competitionRanks = {};
  const displayRanks = {};
  const tiedKeys = [];

  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (
      j + 1 < sorted.length &&
      Math.abs(scoreMap[sorted[j + 1]].score - scoreMap[sorted[i]].score) <= 1e-9
    ) {
      j++;
    }
    const compRank = i + 1;
    const midRank = (i + 1 + (j + 1)) / 2;
    const isTie = j > i;
    for (let idx = i; idx <= j; idx++) {
      const k = sorted[idx];
      ranks[k] = midRank;
      competitionRanks[k] = compRank;
      displayRanks[k] = isTie ? `#${compRank}= (tie, mid ${midRank.toFixed(1)})` : `#${compRank}`;
      if (isTie) tiedKeys.push(k);
    }
    i = j + 1;
  }

  return { order: sorted, ranks, competition_ranks: competitionRanks, display_ranks: displayRanks, tied_keys: tiedKeys };
}

function computeTrustSensitivity(rows, inputs, fableWeight) {
  const regimes = {
    trust_weighted: { ...inputs.trust_weights },
    independent_only: {
      independent: 1.0,
      empirical_study: 0.0,
      vendor: 0.0,
      community_repo: 0.0,
      community: 0.0,
    },
    unweighted: {
      independent: 1.0,
      empirical_study: 1.0,
      vendor: 1.0,
      community_repo: 1.0,
      community: 1.0,
    },
  };

  // Build within-benchmark normalized groups for canonical 4 models (higher-is-better capability only, excl. Mythos & non-capability telemetry)
  const benchGroups = new Map();
  for (const r of rows) {
    if (LOWER_IS_BETTER_METRICS.has(r.metric)) continue;
    if (NON_CAPABILITY_METRICS.has(r.metric)) continue;
    if (/^Mythos\b/.test(r.model)) continue;
    if (!CANONICAL_4_SET.has(r.model)) continue;

    const gSrc = normalizeGroupSource(r);
    const key = [r.grade, gSrc, r.benchmark, r.metric].join("|");
    if (!benchGroups.has(key)) {
      benchGroups.set(key, { grade: r.grade, groupSource: gSrc, benchmark: r.benchmark, metric: r.metric, rows: [] });
    }
    benchGroups.get(key).rows.push(r);
  }

  // Track A: Model-level within-benchmark min-max normalization (peak score per model within each benchmark >=2 models)
  const modelBenchNorms = [];
  const gradeBenchCounts = { independent: 0, empirical_study: 0, vendor: 0, community_repo: 0, community: 0 };

  for (const g of benchGroups.values()) {
    const peakByModel = new Map();
    for (const r of g.rows) {
      if (!peakByModel.has(r.model) || r.score > peakByModel.get(r.model)) {
        peakByModel.set(r.model, r.score);
      }
    }
    if (peakByModel.size < 2) continue;
    const vals = [...peakByModel.values()];
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const normByModel = {};
    for (const [m, sc] of peakByModel.entries()) {
      normByModel[m] = maxV > minV ? (sc - minV) / (maxV - minV) : 1.0;
    }
    modelBenchNorms.push({ grade: g.grade, benchmark: g.benchmark, groupSource: g.groupSource, normByModel });
    gradeBenchCounts[g.grade] = (gradeBenchCounts[g.grade] || 0) + 1;
  }

  const modelRegimes = {};
  const weightShareByGrade = {};
  for (const [rName, wMap] of Object.entries(regimes)) {
    const acc = {};
    for (const m of CANONICAL_4_MODELS) acc[m] = { wSum: 0, wScore: 0, count: 0 };
    const gWeights = { independent: 0, empirical_study: 0, vendor: 0, community_repo: 0, community: 0 };
    let totalBenchWeight = 0;

    for (const b of modelBenchNorms) {
      const w = wMap[b.grade] || 0;
      if (w <= 0) continue;
      gWeights[b.grade] += w;
      totalBenchWeight += w;
      for (const [m, norm] of Object.entries(b.normByModel)) {
        acc[m].wSum += w;
        acc[m].wScore += w * norm;
        acc[m].count += 1;
      }
    }

    const scores = {};
    for (const m of CANONICAL_4_MODELS) {
      scores[m] = {
        score: acc[m].wSum > 0 ? acc[m].wScore / acc[m].wSum : 0,
        benchmarks: acc[m].count,
        effective_weight: Number(acc[m].wSum.toFixed(2)),
      };
    }
    const ranked = rankEntries(scores, CANONICAL_4_MODELS);
    modelRegimes[rName] = {
      scores,
      order: ranked.order,
      ranks: ranked.ranks,
      display_ranks: ranked.display_ranks,
      tied_keys: ranked.tied_keys,
    };
    weightShareByGrade[rName] = Object.fromEntries(
      Object.entries(gWeights).map(([g, w]) => [g, totalBenchWeight > 0 ? Number(((w / totalBenchWeight) * 100).toFixed(1)) : 0])
    );
  }

  const modelVsIndep = {
    spearman_rho: Number(
      spearmanRho(modelRegimes.trust_weighted.ranks, modelRegimes.independent_only.ranks, CANONICAL_4_MODELS).toFixed(4)
    ),
    ...pairwiseAgreement(modelRegimes.trust_weighted.ranks, modelRegimes.independent_only.ranks, CANONICAL_4_MODELS),
  };
  const modelVsUnweighted = {
    spearman_rho: Number(
      spearmanRho(modelRegimes.trust_weighted.ranks, modelRegimes.unweighted.ranks, CANONICAL_4_MODELS).toFixed(4)
    ),
    ...pairwiseAgreement(modelRegimes.trust_weighted.ranks, modelRegimes.unweighted.ranks, CANONICAL_4_MODELS),
  };

  // Track B: Effort-tier within-benchmark normalization (coding-safe explicit efforts low/medium/high/xhigh across >=2 models)
  const effortBenchNorms = [];
  for (const g of benchGroups.values()) {
    const codingSafe = g.rows.filter((r) => EXPLICIT_EFFORTS.has(r.effort) && r.effort !== "max");
    const distinctModels = new Set(codingSafe.map((r) => r.model));
    const distinctPairs = new Set(codingSafe.map((r) => `${r.model}|${r.effort}`));
    if (distinctModels.size < 2 || distinctPairs.size < 3) continue;
    const vals = codingSafe.map((r) => r.score);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const normByPair = {};
    for (const r of codingSafe) {
      const pk = `${r.model} (${r.effort})`;
      const nVal = maxV > minV ? (r.score - minV) / (maxV - minV) : 1.0;
      if (normByPair[pk] === undefined || nVal > normByPair[pk]) normByPair[pk] = nVal;
    }
    effortBenchNorms.push({ grade: g.grade, benchmark: g.benchmark, normByPair });
  }

  // Keep (model, effort) pairs evaluated across >=5 independent benchmarks for apples-to-apples stability comparison
  const indepPairCounts = {};
  for (const b of effortBenchNorms) {
    if (b.grade !== "independent") continue;
    for (const pk of Object.keys(b.normByPair)) indepPairCounts[pk] = (indepPairCounts[pk] || 0) + 1;
  }
  const commonEffortPairs = Object.keys(indepPairCounts)
    .filter((pk) => indepPairCounts[pk] >= 5)
    .sort();

  const effortRegimes = {};
  for (const [rName, wMap] of Object.entries(regimes)) {
    const acc = {};
    for (const pk of commonEffortPairs) acc[pk] = { wSum: 0, wScore: 0, count: 0 };
    for (const b of effortBenchNorms) {
      const w = wMap[b.grade] || 0;
      if (w <= 0) continue;
      for (const pk of commonEffortPairs) {
        if (b.normByPair[pk] === undefined) continue;
        acc[pk].wSum += w;
        acc[pk].wScore += w * b.normByPair[pk];
        acc[pk].count += 1;
      }
    }
    const scores = {};
    for (const pk of commonEffortPairs) {
      scores[pk] = {
        score: acc[pk].wSum > 0 ? acc[pk].wScore / acc[pk].wSum : 0,
        benchmarks: acc[pk].count,
      };
    }
    const ranked = rankEntries(scores, commonEffortPairs);
    effortRegimes[rName] = {
      scores,
      order: ranked.order,
      ranks: ranked.ranks,
      display_ranks: ranked.display_ranks,
      tied_keys: ranked.tied_keys,
    };
  }

  const effortVsIndep = {
    spearman_rho: Number(
      spearmanRho(effortRegimes.trust_weighted.ranks, effortRegimes.independent_only.ranks, commonEffortPairs).toFixed(4)
    ),
    ...pairwiseAgreement(effortRegimes.trust_weighted.ranks, effortRegimes.independent_only.ranks, commonEffortPairs),
  };
  const effortVsUnweighted = {
    spearman_rho: Number(
      spearmanRho(effortRegimes.trust_weighted.ranks, effortRegimes.unweighted.ranks, commonEffortPairs).toFixed(4)
    ),
    ...pairwiseAgreement(effortRegimes.trust_weighted.ranks, effortRegimes.unweighted.ranks, commonEffortPairs),
  };

  // Track C: Cost-Weighted Pareto Frontier Presence % & Near-Best Ceiling Win Share % across active fable_weight
  // Model-preservation rule: exclude max rows ONLY when every canonical model in that benchmark has non-max rows
  // (never silently expunge max-only competing models from mixed-effort leaderboards).
  const frontierGroups = buildFrontierGroups(rows, fableWeight);
  const frontierWinRegimes = {};
  const frontierPresenceRegimes = {};
  let canonicalGroupsEvaluated = 0;
  let codingSafeGroupsUsed = 0;

  for (const [rName, wMap] of Object.entries(regimes)) {
    const wins = {};
    const onFrontier = {};
    for (const m of CANONICAL_4_MODELS) {
      wins[m] = 0;
      onFrontier[m] = 0;
    }
    let totalW = 0;
    let gCount = 0;
    let csCount = 0;

    for (const g of frontierGroups) {
      const w = wMap[g.grade] || 0;
      if (w <= 0) continue;
      // Only count canonical-model groups with >=2 canonical models
      const canonicalRows = g.rows.filter((r) => CANONICAL_4_SET.has(r.model));
      const distinctCanon = new Set(canonicalRows.map((r) => r.model));
      if (distinctCanon.size < 2) continue;

      const codingSafe = canonicalRows.filter((r) => r.effort !== "max");
      const useCodingSafe = new Set(codingSafe.map((r) => r.model)).size === distinctCanon.size;
      const evalRows = useCodingSafe ? codingSafe : canonicalRows;
      gCount++;
      if (useCodingSafe) csCount++;

      const pareto = computePareto(evalRows);
      const topScore = Math.max(...evalRows.map((r) => r.score));
      const tol = toleranceForMetric(g.metric);
      const isSmallIndex = g.metric === "Index" && topScore <= 100;
      const tolVal = isSmallIndex ? 3.0 : tol.val;
      const bestNear = evalRows
        .filter((r) => topScore - r.score <= tolVal + 1e-12)
        .sort((a, b) => a.effCost - b.effCost || b.score - a.score)[0];

      totalW += w;
      if (bestNear && wins[bestNear.model] !== undefined) wins[bestNear.model] += w;
      const seenOnF = new Set(pareto.frontier.map((r) => r.model));
      for (const m of seenOnF) {
        if (onFrontier[m] !== undefined) onFrontier[m] += w;
      }
    }

    if (rName === "trust_weighted") {
      canonicalGroupsEvaluated = gCount;
      codingSafeGroupsUsed = csCount;
    }

    const winScores = {};
    const presenceScores = {};
    for (const m of CANONICAL_4_MODELS) {
      const winPct = totalW > 0 ? (wins[m] / totalW) * 100 : 0;
      const presPct = totalW > 0 ? (onFrontier[m] / totalW) * 100 : 0;
      winScores[m] = {
        score: winPct,
        frontier_presence_pct: Number(presPct.toFixed(1)),
      };
      presenceScores[m] = {
        score: presPct,
        win_share_pct: Number(winPct.toFixed(1)),
      };
    }
    const rankedWin = rankEntries(winScores, CANONICAL_4_MODELS);
    frontierWinRegimes[rName] = {
      scores: winScores,
      order: rankedWin.order,
      ranks: rankedWin.ranks,
      display_ranks: rankedWin.display_ranks,
      tied_keys: rankedWin.tied_keys,
      groups_evaluated: gCount,
      total_weight: Number(totalW.toFixed(2)),
    };
    const rankedPres = rankEntries(presenceScores, CANONICAL_4_MODELS);
    frontierPresenceRegimes[rName] = {
      scores: presenceScores,
      order: rankedPres.order,
      ranks: rankedPres.ranks,
      display_ranks: rankedPres.display_ranks,
      tied_keys: rankedPres.tied_keys,
      groups_evaluated: gCount,
      total_weight: Number(totalW.toFixed(2)),
    };
  }

  const frontierVsIndep = {
    spearman_rho: Number(
      spearmanRho(frontierWinRegimes.trust_weighted.ranks, frontierWinRegimes.independent_only.ranks, CANONICAL_4_MODELS).toFixed(4)
    ),
    ...pairwiseAgreement(frontierWinRegimes.trust_weighted.ranks, frontierWinRegimes.independent_only.ranks, CANONICAL_4_MODELS),
  };
  const frontierVsUnweighted = {
    spearman_rho: Number(
      spearmanRho(frontierWinRegimes.trust_weighted.ranks, frontierWinRegimes.unweighted.ranks, CANONICAL_4_MODELS).toFixed(4)
    ),
    ...pairwiseAgreement(frontierWinRegimes.trust_weighted.ranks, frontierWinRegimes.unweighted.ranks, CANONICAL_4_MODELS),
  };
  const presenceVsIndep = {
    spearman_rho: Number(
      spearmanRho(frontierPresenceRegimes.trust_weighted.ranks, frontierPresenceRegimes.independent_only.ranks, CANONICAL_4_MODELS).toFixed(4)
    ),
    ...pairwiseAgreement(frontierPresenceRegimes.trust_weighted.ranks, frontierPresenceRegimes.independent_only.ranks, CANONICAL_4_MODELS),
  };
  const presenceVsUnweighted = {
    spearman_rho: Number(
      spearmanRho(frontierPresenceRegimes.trust_weighted.ranks, frontierPresenceRegimes.unweighted.ranks, CANONICAL_4_MODELS).toFixed(4)
    ),
    ...pairwiseAgreement(frontierPresenceRegimes.trust_weighted.ranks, frontierPresenceRegimes.unweighted.ranks, CANONICAL_4_MODELS),
  };

  return {
    trust_weights: inputs.trust_weights,
    benchmarks_normalized_total: modelBenchNorms.length,
    benchmarks_by_grade: gradeBenchCounts,
    weight_share_pct: weightShareByGrade,
    model_composite: {
      regimes: modelRegimes,
      trust_vs_independent: modelVsIndep,
      trust_vs_unweighted: modelVsUnweighted,
    },
    effort_tier_composite: {
      pairs_evaluated: commonEffortPairs.length,
      benchmarks_used: effortBenchNorms.length,
      regimes: effortRegimes,
      trust_vs_independent: effortVsIndep,
      trust_vs_unweighted: effortVsUnweighted,
    },
    pareto_frontier_presence: {
      fable_weight: fableWeight,
      canonical_groups_evaluated: canonicalGroupsEvaluated,
      coding_safe_groups_used: codingSafeGroupsUsed,
      regimes: frontierPresenceRegimes,
      trust_vs_independent: presenceVsIndep,
      trust_vs_unweighted: presenceVsUnweighted,
    },
    pareto_win_share: {
      fable_weight: fableWeight,
      canonical_groups_evaluated: canonicalGroupsEvaluated,
      coding_safe_groups_used: codingSafeGroupsUsed,
      regimes: frontierWinRegimes,
      trust_vs_independent: frontierVsIndep,
      trust_vs_unweighted: frontierVsUnweighted,
    },
  };
}

function renderFrontierMarkdown(rows, inputs, meta, byGrade, sourcesUsedCount) {
  const maxDate = rows.reduce((acc, r) => (r.date > acc ? r.date : acc), "2026-01-01");
  const groups = buildFrontierGroups(rows, meta.weight);
  const lines = [];

  lines.push(`# ${meta.title}`);
  lines.push("");
  lines.push(
    `*Generated deterministically by \`node tools/frontier.js\` from \`evidence/points.csv\` (${rows.length} verified rows across ${sourcesUsedCount} sources; snapshot date \`${maxDate}\`). Do not edit manually — regenerate via \`node tools/frontier.js\`.*`
  );
  lines.push("");
  lines.push("## Profile Economics & Dataset Composition");
  lines.push("");
  lines.push(`- **Profile**: \`${meta.profile}\` | **Fable Cost Multiplier (\`fable_weight\`)**: \`${meta.weight.toFixed(1)}x\``);
  lines.push(`- **Weight Rationale**: ${meta.rationale}`);
  lines.push(
    `- **Dataset Composition**: ${rows.length} verified rows — \`independent\`: ${byGrade.independent || 0}, \`vendor\`: ${byGrade.vendor || 0}, \`empirical_study\`: ${byGrade.empirical_study || 0}, \`community_repo\`: ${byGrade.community_repo || 0}, \`community\`: ${byGrade.community || 0} (**${(((rows.length - (byGrade.vendor || 0)) / rows.length) * 100).toFixed(1)}% non-vendor**).`
  );
  lines.push("");

  // Nov 2026 Pricing & Cache-Read Parity Table
  lines.push("### Nov 2026 Official API Pricing, Cache-Read Parity & Blended Agentic Workload");
  lines.push("");
  lines.push("| Model | Base Input ($/MTok) | Output ($/MTok) | Cache Read ($/MTok & Mult) | 5m Cache Write | Blended 94%-Cache Agentic ($/MTok)* | Long-Context Cliff |");
  lines.push("|---|---:|---:|---|---:|---:|---|");
  const pe = inputs.pricing_economics.blended_agentic_94pct_cache_per_mtok;
  for (const key of ["haiku", "sonnet", "opus", "fable"]) {
    const m = inputs.models[key];
    const blend =
      key === "haiku"
        ? `$${pe.haiku_lte_100k.toFixed(4)} (<=100K) / $${pe.haiku_gt_100k.toFixed(4)} (>100K)`
        : `$${pe[key].toFixed(4)}`;
    const cliff = m.long_context_cliff
      ? `**5x >100K** ($${m.long_context_cliff.input_per_mtok.toFixed(2)}/$${m.long_context_cliff.output_per_mtok.toFixed(2)}/$${m.long_context_cliff.cache_read_per_mtok.toFixed(2)})`
      : "Flat 1M context";
    lines.push(
      `| **${m.label}** | $${m.input_per_mtok.toFixed(2)} | $${m.output_per_mtok.toFixed(2)} | **$${m.cache_read_per_mtok.toFixed(2)}** (${m.cache_read_mult}x) | $${m.cache_write_5m_per_mtok.toFixed(3)} | ${blend} | ${cliff} |`
    );
  }
  lines.push("");
  lines.push(
    `*Note: Blended 94%-cache workload assumes 94% cache read + 4% 5m cache write + 2% output tokens per 1M processed tokens (matching AA Claude Code 90.2%-95.2% & OpenRouter live 92.85% Fable / 88.96% Opus cache hits). Because Fable 5.2 and Opus 5.5 share **$0.20/MTok cache reads**, true API Fable:Opus ratio narrows to ~${pe.fable_to_opus_ratio_at_1pct_out.toFixed(2)}x-${pe.fable_to_opus_ratio_at_2pct_out.toFixed(2)}x at 4% 5m cache writes (down to a ${(pe.fable_to_opus_ratio_at_1pct_out_0pct_write_floor || 1.5).toFixed(2)}x floor at 99% cache read / 0% write / 1% output), whereas Max/Ultra subscription meters penalize Fable ~4x due to its 50% weekly cap.*`
  );
  lines.push("");

  // Pareto Frontiers Grouped by Provenance
  const gradeHeadings = [
    ["independent", "1. Independent Leaderboards"],
    ["empirical_study", "2. Controlled Empirical Routing & Engineering Studies"],
    ["community_repo", "3. Public Model-Router Repository Proofs"],
    ["community", "4. Community Practitioner Field Benchmarks"],
    ["vendor", "5. Vendor Cost Curves (Anthropic Launch Charts & System Cards)"],
  ];

  for (const [gKey, heading] of gradeHeadings) {
    const gList = groups.filter((g) => g.grade === gKey);
    if (gList.length === 0) continue;
    lines.push(`## ${heading}`);
    lines.push("");
    for (const g of gList) {
      const modelsStr = [...new Set(g.rows.map((r) => r.model.replace(/ 5\.\d/, "")))].sort().join(", ");
      const srcStr = [...g.sources].sort().join(", ");
      lines.push(`### ${g.benchmark} (${modelsStr}; \`${g.metric}\` | source: \`${srcStr}\`)`);
      lines.push("");

      const codingSafeRows = g.rows.filter((r) => r.effort !== "max");
      const allGroupModels = new Set(g.rows.map((r) => r.model));
      const codingSafeModels = new Set(codingSafeRows.map((r) => r.model));
      const fullRes = computePareto(g.rows);
      const tol = toleranceForMetric(g.metric);
      // Adjust tolerance specifically for Index < 100 (AA-II v5 & AA Claude Code Index)
      const isSmallIndex = g.metric === "Index" && Math.max(...g.rows.map((r) => r.score)) <= 100;
      const tolVal = isSmallIndex ? 3.0 : tol.val;
      const tolLabel = isSmallIndex ? "3.0 pts" : tol.label;

      if (codingSafeRows.length > 0 && codingSafeRows.length < g.rows.length && codingSafeModels.size >= 2) {
        const safeRes = computePareto(codingSafeRows);
        const partialNote =
          codingSafeModels.size < allGroupModels.size
            ? " *(partial coverage: omits `max`-only models — Full-Effort Frontier shown below)*"
            : "";
        lines.push(
          "- **Coding-Safe Frontier (excl. `max`)**: " +
            safeRes.frontier.map((r) => `${shortLabel(r)} ${fmtScore(r)} @ ${fmtCost(r.effCost)}`).join(" -> ") +
            partialNote
        );
      }
      lines.push(
        "- **Full-Effort Frontier (all rows)**: " +
          fullRes.frontier.map((r) => `${shortLabel(r)} ${fmtScore(r)} @ ${fmtCost(r.effCost)}`).join(" -> ")
      );

      const topScore = Math.max(...g.rows.map((r) => r.score));
      const near = g.rows
        .filter((r) => topScore - r.score <= tolVal + 1e-12)
        .sort((a, b) => a.effCost - b.effCost || b.score - a.score)[0];
      lines.push(
        `- **Cheapest within ${tolLabel} of best (${fmtScore({ score: topScore, metric: g.metric })})**: ${shortLabel(near)} (${fmtScore(near)} @ ${fmtCost(near.effCost)})`
      );
      lines.push(
        `- **Dominated (never worth it here)**: ${fullRes.dominated.length ? fullRes.dominated.map(shortLabel).join(", ") : "none"}`
      );

      // Surface specific caveats when present
      const caveats = [];
      if (g.rows.some((r) => /provisional <=100K/i.test(r.notes))) {
        caveats.push("Haiku 5.5 cost is provisional <=100K tier (pre->100K 5x surcharge)");
      }
      if (g.rows.some((r) => /pre-Oct-7/i.test(r.notes))) {
        caveats.push("Sonnet 5.5 cost in this chart predates the Oct 7 cache-read halving ($0.20->$0.10)");
      }
      if (meta.weight !== 1 && g.rows.some((r) => /^Fable\b/.test(r.model))) {
        caveats.push(`Fable effective cost weighted at ${meta.weight.toFixed(1)}x`);
      }
      if (caveats.length > 0) {
        lines.push(`- *Caveat*: ${caveats.join("; ")}.`);
      }
      lines.push("");
    }
  }

  // Multi-Source Cross-Validation Capability Matrix
  lines.push("## 6. Multi-Source Cross-Validation Capability Matrix (All 4 Current Claude Models)");
  lines.push("");
  lines.push("| Benchmark (Source, Effort) | Haiku 5.5 | Sonnet 5.5 | Opus 5.5 | Fable 5.2 |");
  lines.push("|---|---|---|---|---|");

  const matrixRows = [
    ["AA Intelligence Index v5 (`aa-v5`, `medium`)", "aa-v5", "AA Intelligence Index v5", "medium", "", true],
    ["AA Intelligence Index v5 (`aa-v5`, `high`)", "aa-v5", "AA Intelligence Index v5", "high", "", true],
    ["CursorBench 4.0 (`cursorbench-4`, `high`)", "cursorbench-4", "CursorBench 4.0", "high", "%", true],
    ["AA SWE-Atlas-QnA (`aa-claude-code`, `max` / Fable `med`)", "aa-claude-code", "SWE-Atlas-QnA (Claude Code)", null, "%", false],
    ["Ramp SWE-bench v2.1 Native CC (`ramp-swebench-v2`, `high`)", "ramp-swebench-v2", "Ramp SWE-bench v2.1 Native (Claude Code)", "high", "%", false],
    ["Ramp SWE-bench v2.0 Bash-Only (`ramp-swebench-v2`, `high`)", "ramp-swebench-v2", "Ramp SWE-bench v2.0 Bash-Only (mini-swe-agent)", "high", "%", false],
    ["LiveBench 2.0 Delegated Ops (`livebench-2`, `max`/Fable `xhigh`)", "livebench-2", "LiveBench 2.0 Delegated Operations", null, "%", false],
    ["LiveBench 2.0 Coding (`livebench-2`, `max`/Fable `xhigh`)", "livebench-2", "LiveBench 2.0 Coding", null, "%", true],
    ["Terminal-Bench 4.1 (`tbench-public`, `max`)", "tbench-public", "Terminal-Bench 4.1", "max", "%", true],
    ["FrontierSWE v2 (`frontierswe-v2`, `max`)", "frontierswe-v2", "FrontierSWE v2", "max", "%", true],
    ["Vals Code Migration v1.1 (`vals-ai`, `max`)", "vals-ai", "Code Migration v1.1", "max", "%", false],
    ["Vals SRE Bench (`vals-ai`, `max`)", "vals-ai", "SRE Bench", "max", "%", false],
    ["Vals SWE-bench Multimodal (`vals-ai`, `max`)", "vals-ai", "SWE-bench Multimodal (Vals)", "max", "%", false],
    ["Vending-Bench 2 (`vending-bench-2`, `default`)", "vending-bench-2", "Vending-Bench 2", "default", "", true],
    ["OpenRouter Tau2-bench Airline (`openrouter-tau2`, `default`)", "openrouter-tau2", "OpenRouter Tau2-bench Airline", "default", "%", true],
    ["Epoch SimpleQA Verified (`epoch-ai`, `max`)", "epoch-ai", "SimpleQA Verified", "max", "%", false],
    ["Epoch WeirdML v3 (`epoch-ai`, `xhigh`)", "epoch-ai", "WeirdML v3", "xhigh", "%", false],
    ["SimpleBench (`simplebench`, `unspecified`)", "simplebench", "SimpleBench", "unspecified", "%", true],
    ["LMArena Agent Steerability (`lmarena-hf`, `max` / Haiku `high`)", "lmarena-hf", "LMArena Agent Steerability", null, "", false],
    ["LMArena Agent Tool Efficiency (`lmarena-hf`, `max` / Haiku `high`)", "lmarena-hf", "LMArena Agent Tool Efficiency (Overall)", null, "", false],
    ["Design Arena Website Direct (`design-arena`, `default`)", "design-arena", "Design Arena Website (Direct)", "default", " Elo", false],
    ["22M-Token Defect Search (`anthropic-optimizing`, `high`/Haiku `med`)", "anthropic-optimizing", "22M-Token Defect Search (Ref 8)", null, " F1", true],
    ["OpenRouter 30d Cache Hit Rate (`openrouter-telemetry`, `default`)", "openrouter-telemetry", "OpenRouter Weighted Cache Hit Rate", "default", "%", false],
  ];

  for (const [label, src, bench, eff, suf, showCost] of matrixRows) {
    const cells = ["Haiku 5.5", "Sonnet 5.5", "Opus 5.5", "Fable 5.2"].map((m) => {
      if (eff !== null) return fmtCell(rows, src, bench, m, eff, suf, showCost);
      // Pick representative apples-to-apples effort for mixed-effort leaderboards
      const prefOrder =
        src === "aa-claude-code" && m === "Fable 5.2"
          ? ["medium", "high", "max"]
          : src === "lmarena-hf"
            ? ["max", "high"]
            : src === "anthropic-optimizing" && m === "Haiku 5.5"
              ? ["medium"]
              : ["high", "xhigh", "max", "medium"];
      for (const peff of prefOrder) {
        const hit = lookupRow(rows, src, bench, m, peff);
        if (hit) {
          const val = `${fmtScore(hit)}${suf}${showCost && hit.cost_usd !== null ? ` (${fmtCost(hit.cost_usd)})` : ""}`;
          return `${val} \`${peff}\``;
        }
      }
      return "—";
    });
    lines.push(`| ${label} | ${cells.join(" | ")} |`);
  }
  lines.push("");

  // Automated Empirical Effort-Scaling & Anti-Pattern Delta Table (computed directly from points.csv)
  lines.push("## 7. Automated Empirical Effort-Scaling & Anti-Pattern Deltas (Computed Directly from `points.csv`)");
  lines.push("");
  lines.push("| Empirical Phenomenon | Baseline Config | Comparison / Trap Config | Measured Delta | Source |");
  lines.push("|---|---|---|---|---|");

  const deltaSpecs = [
    [
      "Opus 5.5 `low` agentic cliff (22M-tok defect search)",
      ["anthropic-optimizing", "22M-Token Defect Search (Ref 8)", "Opus 5.5", "medium"],
      ["anthropic-optimizing", "22M-Token Defect Search (Ref 8)", "Opus 5.5", "low"],
      "F1",
    ],
    [
      "Opus 5.5 `low` coding cliff (AA FrontierCode 2.0)",
      ["aa-v5", "FrontierCode 2.0", "Opus 5.5", "medium"],
      ["aa-v5", "FrontierCode 2.0", "Opus 5.5", "low"],
      "pts",
    ],
    [
      "Opus 5.5 `low` SWE cliff (Hard12)",
      ["ibragim-hard12", "Hard12-SWE (36 trials)", "Opus 5.5", "medium"],
      ["ibragim-hard12", "Hard12-SWE (36 trials)", "Opus 5.5", "low"],
      "pts",
    ],
    [
      "Fable 5.2 `max` coding regression (AA Claude Code)",
      ["aa-claude-code", "AA Claude Code Agent Index", "Fable 5.2", "xhigh"],
      ["aa-claude-code", "AA Claude Code Agent Index", "Fable 5.2", "max"],
      "pts",
    ],
    [
      "Fable 5.2 `max` timeout regression (ARC-AGI-3 Std)",
      ["arc-agi", "ARC-AGI-3 (Std Harness)", "Fable 5.2", "xhigh"],
      ["arc-agi", "ARC-AGI-3 (Std Harness)", "Fable 5.2", "max"],
      "pts",
    ],
    [
      "Fable 5.2 `max` LiveBench 2.0 regression",
      ["livebench-2", "LiveBench 2.0 Overall", "Fable 5.2", "xhigh"],
      ["livebench-2", "LiveBench 2.0 Overall", "Fable 5.2", "max"],
      "pts",
    ],
    [
      "Sonnet 5.5 `max` LiveBench 1.0 regression",
      ["livebench-1", "LiveBench 1.0 Overall", "Sonnet 5.5", "xhigh"],
      ["livebench-1", "LiveBench 1.0 Overall", "Sonnet 5.5", "max"],
      "pts",
    ],
    [
      "Sonnet 5.5 `max` costlier than Opus `max` (TB 4.1)",
      ["tbench-public", "Terminal-Bench 4.1", "Opus 5.5", "max"],
      ["tbench-public", "Terminal-Bench 4.1", "Sonnet 5.5", "max"],
      "pts",
    ],
    [
      "Haiku vs Sonnet digestion subagents (22M-tok defect search)",
      ["anthropic-optimizing", "22M-Token Defect Search (Ref 8)", "Opus 5.5 + Sonnet 5.5 subagents", "high"],
      ["anthropic-optimizing", "22M-Token Defect Search (Ref 8)", "Opus 5.5 + Haiku 5.5 subagents", "high"],
      "F1",
    ],
    [
      "Haiku subagent coding degradation (Hard12)",
      ["ibragim-hard12", "Hard12-SWE (36 trials)", "Opus 5.5", "medium"],
      ["ibragim-hard12", "Hard12-SWE (36 trials)", "Opus 5.5 + Haiku 5.5 subagents", "medium"],
      "pts",
    ],
    [
      "Checkable `Opus low -> high` escalation vs fixed `high`",
      ["anthropic-optimizing", "SWE-bench Pro Subset (478 tasks, Ref 3)", "Opus 5.5", "high"],
      ["anthropic-optimizing", "SWE-bench Pro Subset (478 tasks, Ref 3)", "Opus 5.5 (low->high escalation)", "escalation"],
      "pts",
    ],
    [
      "Mid-session `/model` switch cache-bust tax (`jev-router`)",
      ["dominicrico-jev-router", "Jev-Warm-Session (5x8 turns)", "Opus 5.5", "medium"],
      ["dominicrico-jev-router", "Jev-Warm-Session (5x8 turns)", "Jev-Router (stickiness off)", "unspecified"],
      "mult",
    ],
    [
      "Small-task 4-subagent overhead tax (`1xuqnnc`, 35 runs)",
      ["reddit-1xuqnnc", "BookingSite-40-Playwright (7 runs)", "Sonnet 5.5", "medium"],
      ["reddit-1xuqnnc", "BookingSite-40-Playwright (7 runs)", "Sonnet 5.5 + 4 subagents", "medium"],
      "pts",
    ],
    [
      "Haiku >100K 5x cliff in live Claude Code sessions (OpenRouter)",
      ["openrouter-telemetry", "OpenRouter Claude Code Session Cost (10-49 turns)", "Haiku 5.5", "default"],
      ["openrouter-telemetry", "OpenRouter Claude Code Session Cost (50+ turns)", "Haiku 5.5", "default"],
      "usd",
    ],
    [
      "Fable 5.2 1M context-counter lift (ProgramBench)",
      ["anthropic-sc-fable-5-2", "ProgramBench (1M Long-Ctx)", "Fable 5.2", "max"],
      ["anthropic-sc-fable-5-2", "ProgramBench (1M Long-Ctx, w/ Ctx Counter)", "Fable 5.2", "max"],
      "pts",
    ],
  ];

  for (const [desc, aSpec, bSpec, unit] of deltaSpecs) {
    const a = lookupRow(rows, ...aSpec);
    const b = lookupRow(rows, ...bSpec);
    if (!a || !b) continue;
    const diff = b.score - a.score;
    const sign = diff >= 0 ? "+" : "";
    let deltaStr = `${sign}${unit === "F1" ? diff.toFixed(3) : diff.toFixed(2)} ${unit}`;
    if (unit === "usd") {
      const mult = b.score / a.score;
      deltaStr = `${fmtCost(a.score)} -> ${fmtCost(b.score)} (**${mult.toFixed(2)}x**!)`;
    } else if (unit === "mult") {
      deltaStr = `${a.score.toFixed(2)}x (${fmtCost(a.cost_usd)}) -> ${b.score.toFixed(2)}x (${fmtCost(b.cost_usd)}) (**+${Math.round((b.score - a.score) * 100)}% cost**)`;
    } else if (a.cost_usd !== null && b.cost_usd !== null) {
      const costRatio = b.cost_usd / a.cost_usd;
      deltaStr += ` (cost ${fmtCost(a.cost_usd)} -> ${fmtCost(b.cost_usd)}, ${costRatio.toFixed(2)}x)`;
    }
    const baseStr = `${shortLabel(a)}: ${fmtScore(a)}`;
    const compStr = `${shortLabel(b)}: ${fmtScore(b)}`;
    lines.push(`| ${desc} | ${baseStr} | ${compStr} | ${deltaStr} | \`${a.source}\` |`);
  }
  lines.push("");

  // Section 8 — Trust-Weight Sensitivity & Stability Check
  const sens = computeTrustSensitivity(rows, inputs, meta.weight);
  const tw = sens.trust_weights;
  lines.push("## 8. Trust-Weight Sensitivity & Stability Check (Within-Benchmark Normalized)");
  lines.push("");
  lines.push(
    `*Methodology: To prevent incomparable scales (Elo vs % vs F1 vs USD) from distorting cross-source aggregation and prevent single low-trust community points from hijacking numeric frontier picks, every higher-is-better capability benchmark comparing >=2 canonical Claude models (excluding operational telemetry such as \`Cache Hit (%)\` and unifying Anthropic launch charts + System Cards under \`anthropic-vendor\` so shared benchmarks share one scale) is normalized within-benchmark onto \`[0, 1]\` via min-max scaling BEFORE computing provenance-weighted means using \`routing-inputs.json:trust_weights\` (\`independent=${tw.independent.toFixed(2)}\`, \`empirical_study=${tw.empirical_study.toFixed(2)}\`, \`vendor=${tw.vendor.toFixed(2)}\`, \`community_repo=${tw.community_repo.toFixed(2)}\`, \`community=${tw.community.toFixed(2)}\`). All Spearman \`rho\` statistics use exact tie-aware midranks (Pearson correlation on midranks).*`
  );
  lines.push("");

  // Effective weight share table
  lines.push("### 8.1 Provenance Effective Weight Share Across Normalized Benchmarks");
  lines.push("");
  lines.push("| Provenance Grade | Benchmarks Normalized | Trust Weight | Trust-Weighted Share (%) | Independent-Only Share (%) | Unweighted Share (%) |");
  lines.push("|---|---:|---:|---:|---:|---:|");
  for (const g of ["independent", "empirical_study", "vendor", "community_repo", "community"]) {
    lines.push(
      `| \`${g}\` | ${sens.benchmarks_by_grade[g] || 0} | ${tw[g].toFixed(2)} | ${sens.weight_share_pct.trust_weighted[g].toFixed(1)}% | ${sens.weight_share_pct.independent_only[g].toFixed(1)}% | ${sens.weight_share_pct.unweighted[g].toFixed(1)}% |`
    );
  }
  lines.push("");

  // Model-level composite comparison
  const mc = sens.model_composite;
  lines.push(`### 8.2 Model Capability Composite (${sens.benchmarks_normalized_total} Within-Benchmark Normalized Series)`);
  lines.push("");
  lines.push("| Model | Trust-Weighted Score (Rank, n) | Independent-Only Score (Rank, n) | Unweighted Score (Rank, n) |");
  lines.push("|---|---|---|---|");
  for (const m of mc.regimes.trust_weighted.order) {
    const tR = mc.regimes.trust_weighted;
    const iR = mc.regimes.independent_only;
    const uR = mc.regimes.unweighted;
    lines.push(
      `| **${m}** | **${tR.scores[m].score.toFixed(4)}** (${tR.display_ranks[m]}, n=${tR.scores[m].benchmarks}) | ${iR.scores[m].score.toFixed(4)} (${iR.display_ranks[m]}, n=${iR.scores[m].benchmarks}) | ${uR.scores[m].score.toFixed(4)} (${uR.display_ranks[m]}, n=${uR.scores[m].benchmarks}) |`
    );
  }
  lines.push("");
  lines.push(
    `- **Trust-Weighted vs. Independent-Only**: Spearman \`rho = ${mc.trust_vs_independent.spearman_rho.toFixed(4)}\`, Pairwise Concordance \`${mc.trust_vs_independent.concordant}/${mc.trust_vs_independent.total} (${mc.trust_vs_independent.pct.toFixed(1)}%)\` — **Rank flips**: ${mc.trust_vs_independent.flips.length ? mc.trust_vs_independent.flips.join("; ") : "**NONE (0 rank flips — exact ordinal match)**"}.`
  );
  lines.push(
    `- **Trust-Weighted vs. Unweighted**: Spearman \`rho = ${mc.trust_vs_unweighted.spearman_rho.toFixed(4)}\`, Pairwise Concordance \`${mc.trust_vs_unweighted.concordant}/${mc.trust_vs_unweighted.total} (${mc.trust_vs_unweighted.pct.toFixed(1)}%)\` — **Rank flips**: ${mc.trust_vs_unweighted.flips.length ? mc.trust_vs_unweighted.flips.join("; ") : "**NONE (0 rank flips — exact ordinal match)**"}.`
  );
  lines.push("");

  // Effort-tier composite stability
  const ec = sens.effort_tier_composite;
  lines.push(`### 8.3 Coding-Safe Effort-Tier Stability (${ec.pairs_evaluated} Pairs Evaluated Across >=5 Independent Effort-Sweep Benchmarks)`);
  lines.push("");
  lines.push("| `(Model, Effort)` Tier | Trust-Weighted (Rank, n) | Independent-Only (Rank, n) | Unweighted (Rank, n) |");
  lines.push("|---|---|---|---|");
  for (const pk of ec.regimes.trust_weighted.order) {
    const tR = ec.regimes.trust_weighted;
    const iR = ec.regimes.independent_only;
    const uR = ec.regimes.unweighted;
    lines.push(
      `| ${pk} | **${tR.scores[pk].score.toFixed(4)}** (${tR.display_ranks[pk]}, n=${tR.scores[pk].benchmarks}) | ${iR.scores[pk].score.toFixed(4)} (${iR.display_ranks[pk]}, n=${iR.scores[pk].benchmarks}) | ${uR.scores[pk].score.toFixed(4)} (${uR.display_ranks[pk]}, n=${uR.scores[pk].benchmarks}) |`
    );
  }
  lines.push("");
  lines.push(
    `- **Trust-Weighted vs. Independent-Only**: Spearman \`rho = ${ec.trust_vs_independent.spearman_rho.toFixed(4)}\`, Pairwise Concordance \`${ec.trust_vs_independent.concordant}/${ec.trust_vs_independent.total} (${ec.trust_vs_independent.pct.toFixed(1)}%)\` — **Rank flips**: ${ec.trust_vs_independent.flips.length ? ec.trust_vs_independent.flips.join("; ") : "**NONE (0 rank flips)**"}.`
  );
  lines.push(
    `- **Trust-Weighted vs. Unweighted**: Spearman \`rho = ${ec.trust_vs_unweighted.spearman_rho.toFixed(4)}\`, Pairwise Concordance \`${ec.trust_vs_unweighted.concordant}/${ec.trust_vs_unweighted.total} (${ec.trust_vs_unweighted.pct.toFixed(1)}%)\` — **Rank flips**: ${ec.trust_vs_unweighted.flips.length ? ec.trust_vs_unweighted.flips.join("; ") : "**NONE (0 rank flips)**"}.`
  );
  lines.push("");

  // Section 8.4 — Both Cost-Weighted Pareto Frontier Presence % AND Near-Best Ceiling Win Share %
  const pp = sens.pareto_frontier_presence;
  const pw = sens.pareto_win_share;
  lines.push(`### 8.4 Cost-Weighted Pareto Frontier Presence & Near-Best Ceiling Win Share at \`fable_weight = ${meta.weight.toFixed(1)}x\``);
  lines.push("");
  lines.push(
    `*Model-Preservation Rule (${pw.canonical_groups_evaluated} canonical multi-model Pareto benchmarks; ${pw.coding_safe_groups_used} full coding-safe sweeps + ${pw.canonical_groups_evaluated - pw.coding_safe_groups_used} mixed/\`max\`-only leaderboards): \`max\`-effort rows are excluded ONLY when every canonical model evaluated on that benchmark also has non-\`max\` rows. Whenever any competing model only has a \`max\` row (e.g., \`LMArena Agent Arena Overall\`, \`Code Arena WebDev 3D\`, \`AA Claude Code\`, \`Terminal-Bench 4.1\`, \`FrontierSWE v2\`), all canonical rows are preserved so no model is silently expunged and Section 8.4 remains 100% consistent with Sections 1–5 winners.*`
  );
  lines.push("");

  lines.push("#### 8.4a Cost-Weighted Pareto Frontier Presence % (Cost-Quality Envelope Coverage)");
  lines.push("");
  lines.push("| Model | Trust-Weighted Frontier % (Rank) | Independent-Only Frontier % (Rank) | Unweighted Frontier % (Rank) |");
  lines.push("|---|---|---|---|");
  for (const m of pp.regimes.trust_weighted.order) {
    const tR = pp.regimes.trust_weighted;
    const iR = pp.regimes.independent_only;
    const uR = pp.regimes.unweighted;
    lines.push(
      `| **${m}** | **${tR.scores[m].score.toFixed(1)}%** (${tR.display_ranks[m]}) | ${iR.scores[m].score.toFixed(1)}% (${iR.display_ranks[m]}) | ${uR.scores[m].score.toFixed(1)}% (${uR.display_ranks[m]}) |`
    );
  }
  lines.push("");
  lines.push(
    `- **Frontier Presence Trust-Weighted vs. Independent-Only**: Spearman \`rho = ${pp.trust_vs_independent.spearman_rho.toFixed(4)}\`, Pairwise Concordance \`${pp.trust_vs_independent.concordant}/${pp.trust_vs_independent.total} (${pp.trust_vs_independent.pct.toFixed(1)}%)\` — **Rank flips**: ${pp.trust_vs_independent.flips.length ? pp.trust_vs_independent.flips.join("; ") : "**NONE (0 rank flips)**"}.`
  );
  lines.push(
    `- **Frontier Presence Trust-Weighted vs. Unweighted**: Spearman \`rho = ${pp.trust_vs_unweighted.spearman_rho.toFixed(4)}\`, Pairwise Concordance \`${pp.trust_vs_unweighted.concordant}/${pp.trust_vs_unweighted.total} (${pp.trust_vs_unweighted.pct.toFixed(1)}%)\` — **Rank flips**: ${pp.trust_vs_unweighted.flips.length ? pp.trust_vs_unweighted.flips.join("; ") : "**NONE (0 rank flips)**"}.`
  );
  lines.push("");

  lines.push("#### 8.4b Near-Best Ceiling Win Share % (Cheapest Model Within Metric Tolerance of Peak Score)");
  lines.push("");
  lines.push("| Model | Trust-Weighted Win % (Rank / Frontier %) | Independent-Only Win % (Rank / Frontier %) | Unweighted Win % (Rank / Frontier %) |");
  lines.push("|---|---|---|---|");
  for (const m of pw.regimes.trust_weighted.order) {
    const tR = pw.regimes.trust_weighted;
    const iR = pw.regimes.independent_only;
    const uR = pw.regimes.unweighted;
    lines.push(
      `| **${m}** | **${tR.scores[m].score.toFixed(1)}%** (${tR.display_ranks[m]} / ${tR.scores[m].frontier_presence_pct.toFixed(1)}%) | ${iR.scores[m].score.toFixed(1)}% (${iR.display_ranks[m]} / ${iR.scores[m].frontier_presence_pct.toFixed(1)}%) | ${uR.scores[m].score.toFixed(1)}% (${uR.display_ranks[m]} / ${uR.scores[m].frontier_presence_pct.toFixed(1)}%) |`
    );
  }
  lines.push("");
  lines.push(
    `- **Near-Best Win-Share Trust-Weighted vs. Independent-Only**: Spearman \`rho = ${pw.trust_vs_independent.spearman_rho.toFixed(4)}\`, Pairwise Concordance \`${pw.trust_vs_independent.concordant}/${pw.trust_vs_independent.total} (${pw.trust_vs_independent.pct.toFixed(1)}%)\` — **Rank flips**: ${pw.trust_vs_independent.flips.length ? pw.trust_vs_independent.flips.join("; ") : "**NONE (0 rank flips)**"}.`
  );
  lines.push(
    `- **Near-Best Win-Share Trust-Weighted vs. Unweighted**: Spearman \`rho = ${pw.trust_vs_unweighted.spearman_rho.toFixed(4)}\`, Pairwise Concordance \`${pw.trust_vs_unweighted.concordant}/${pw.trust_vs_unweighted.total} (${pw.trust_vs_unweighted.pct.toFixed(1)}%)\` — **Rank flips**: ${pw.trust_vs_unweighted.flips.length ? pw.trust_vs_unweighted.flips.join("; ") : "**NONE (0 rank flips)**"}.`
  );
  lines.push(
    `- **Community Guardrail Discipline**: Low-trust \`community\` rows (${sens.weight_share_pct.trust_weighted.community.toFixed(1)}% effective weight) and \`community_repo\` rows (${sens.weight_share_pct.trust_weighted.community_repo.toFixed(1)}% effective weight) cannot hijack numeric frontier rankings; convergent practitioner findings are preserved separately as explicit guardrails and tie-breakers in \`evidence/community-synthesis.md\` and \`routing-inputs.json:anti_patterns\`.`
  );
  lines.push("");

  // Explicit Data Gaps & Methodology Caveats
  lines.push("## 9. Methodology Caveats & Explicit Data Gaps");
  lines.push("");
  lines.push("- **Mythos 5.2 Excluded from General Frontiers**: `claude-mythos-5-2` (vetted Cyber/Bio Verification orgs only) is retained in `evidence/points.csv` for auditability but excluded from general-account Pareto tables.");
  lines.push("- **Lower-Is-Better & Non-Capability Telemetry Separated**: Error, hallucination, refusal, IPI ASR, slop, quota-burn, cost-only metrics, and operational telemetry (`Cache Hit (%)`) are validated in `points.csv` for pricing/economics citations and never fed into higher-is-better capability composites or Pareto maximization.");
  lines.push("- **No Suite-Average Cost Leakage**: On `aa-v5`, `aa-claude-code`, and `lmarena-hf`, overall suite/session `cost_usd`/`time_min`/`out_tokens` appear ONLY on the composite/overall index rows (`AA Intelligence Index v5`, `AA Claude Code Agent Index`, `LMArena Agent Arena Overall`), never duplicated onto individual sub-benchmarks or sub-splits.");
  lines.push("- **Provisional Haiku & Pre-Oct-7 Sonnet Costs**: Artificial Analysis Haiku 5.5 costs reflect <=100K pricing (understating >100K workloads); Sep 28 Sonnet 5.5 vendor charts reflect pre-Oct-7 $0.20 cache reads (updated to $0.10 in Oct 7 charts and live CursorBench 4.0).");
  lines.push("- **Undisclosed Official Subscription Weights**: Anthropic does not publish internal Pro/Max/Ultra quota formulas; `fable_weight = 4.0` (`max`) and `2.0` (sensitivity) are empirically grounded in `paddo.dev`, `1xy74hy`, `1xjiwiq`, and `what-a-task-costs-on-opus-5-5`.");
  lines.push("- **Verified Unscored Leaderboards**: GDM-MRCRv2, LongBench v2, RULER, LiveCodeBench, BigCodeBench, Aider Polyglot, SWE-rebench, BFCL, and BrowseComp were directly inspected and confirmed unscored for Claude 5.5 / Fable 5.2 (see `evidence/sources.md` Section 4).");
  lines.push("");

  return lines.join("\n");
}

// ============================================================================
// MAIN CLI ENTRYPOINT
// ============================================================================
function main() {
  const args = process.argv.slice(2);
  let checkMode = false;
  let jsonMode = false;
  let customWeight = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--check") {
      checkMode = true;
    } else if (arg === "--json") {
      jsonMode = true;
    } else if (arg === "--fable-weight" || arg.startsWith("--fable-weight=")) {
      if (customWeight !== null) {
        console.error("ERROR: --fable-weight specified more than once");
        process.exit(1);
      }
      const rawW = arg.startsWith("--fable-weight=")
        ? arg.slice("--fable-weight=".length)
        : args[++i];
      const parsedW = rawW !== undefined && /^\d+(\.\d+)?$/.test(rawW) ? Number(rawW) : NaN;
      if (!Number.isFinite(parsedW) || parsedW <= 0) {
        console.error("ERROR: --fable-weight requires a positive finite number");
        process.exit(1);
      }
      customWeight = parsedW;
    } else {
      console.error(
        `ERROR: unknown argument "${arg}". Usage: node tools/frontier.js [--check] [--json] | --fable-weight <N>`
      );
      process.exit(1);
    }
  }

  if (customWeight !== null && (checkMode || jsonMode)) {
    console.error("ERROR: --fable-weight cannot be combined with --check or --json");
    process.exit(1);
  }

  // Read inputs
  if (!fs.existsSync(SOURCES_PATH)) {
    console.error(`ERROR: missing ${SOURCES_PATH}`);
    process.exit(1);
  }
  if (!fs.existsSync(POINTS_PATH)) {
    console.error(`ERROR: missing ${POINTS_PATH}`);
    process.exit(1);
  }
  if (!fs.existsSync(INPUTS_PATH)) {
    console.error(`ERROR: missing ${INPUTS_PATH}`);
    process.exit(1);
  }

  const sourcesText = fs.readFileSync(SOURCES_PATH, "utf8");
  const pointsText = fs.readFileSync(POINTS_PATH, "utf8");
  let inputs;
  try {
    inputs = JSON.parse(fs.readFileSync(INPUTS_PATH, "utf8"));
  } catch (err) {
    console.error(`ERROR: invalid JSON in evidence/routing-inputs.json: ${err.message}`);
    process.exit(1);
  }

  const { registry: sourceRegistry, sectionCounts, errors: sourceErrors } = parseSourcesMd(sourcesText);
  const { map: rawVendorMap, errors: rawErrors } = loadRawVendorMap();
  const { rows, errors: pointErrors, byGrade, sourcesUsed } = validatePoints(
    pointsText,
    sourceRegistry,
    rawVendorMap
  );
  const inputErrors = validateRoutingInputs(inputs, sourceRegistry);

  const allErrors = [...sourceErrors, ...rawErrors, ...pointErrors, ...inputErrors];
  if (allErrors.length > 0) {
    if (jsonMode) {
      console.log(
        JSON.stringify(
          {
            valid: false,
            error_count: allErrors.length,
            errors: allErrors,
          },
          null,
          2
        )
      );
    } else {
      console.error(`VALIDATION FAILED (${allErrors.length} error${allErrors.length === 1 ? "" : "s"}):`);
      for (const e of allErrors) console.error(`  - ${e}`);
    }
    process.exit(1);
  }

  // Single custom weight stdout mode (non-mutating)
  if (customWeight !== null) {
    const md = renderFrontierMarkdown(
      rows,
      inputs,
      {
        profile: `custom-${customWeight}x`,
        title: `Custom Sensitivity Frontier (\`fable_weight = ${customWeight}\`)`,
        weight: customWeight,
        rationale: `User-specified Fable cost multiplier of ${customWeight}x.`,
      },
      byGrade,
      sourcesUsed.size
    );
    process.stdout.write(md);
    process.exit(0);
  }

  // Render all 3 canonical frontier files (deriving max & api weights dynamically from routing-inputs.json)
  const frontierTargets = getFrontierTargets(inputs);
  const rendered = frontierTargets.map((t) => ({
    ...t,
    content: renderFrontierMarkdown(rows, inputs, t, byGrade, sourcesUsed.size),
    groups: buildFrontierGroups(rows, t.weight).length,
  }));

  if (checkMode || jsonMode) {
    const drift = [];
    for (const r of rendered) {
      if (!fs.existsSync(r.file)) {
        drift.push(`${r.rel}: file missing`);
      } else {
        const disk = fs.readFileSync(r.file, "utf8");
        if (disk !== r.content) {
          drift.push(`${r.rel}: content differs from generated output (run "node tools/frontier.js")`);
        }
      }
    }

    if (jsonMode) {
      const sensitivityByProfile = Object.fromEntries(
        frontierTargets.map((t) => [t.profile, computeTrustSensitivity(rows, inputs, t.weight)])
      );
      console.log(
        JSON.stringify(
          {
            valid: true,
            row_count: rows.length,
            by_grade: byGrade,
            trust_weights: inputs.trust_weights,
            sources_registered: sourceRegistry.size,
            sources_by_section: sectionCounts,
            sources_used_in_points: sourcesUsed.size,
            raw_vendor_rows_verified: rawVendorMap.size,
            classes: Object.keys(inputs.classes).length,
            profiles: Object.keys(inputs.profiles).length,
            pipelines: Object.keys(inputs.pipelines).length,
            agents: Object.keys(inputs.agents).length,
            anti_patterns: inputs.anti_patterns.length,
            frontier_groups: Object.fromEntries(rendered.map((r) => [r.profile, r.groups])),
            trust_sensitivity: {
              benchmarks_normalized_total: sensitivityByProfile.max.benchmarks_normalized_total,
              benchmarks_by_grade: sensitivityByProfile.max.benchmarks_by_grade,
              weight_share_pct: sensitivityByProfile.max.weight_share_pct,
              model_composite: sensitivityByProfile.max.model_composite,
              effort_tier_composite: {
                pairs_evaluated: sensitivityByProfile.max.effort_tier_composite.pairs_evaluated,
                benchmarks_used: sensitivityByProfile.max.effort_tier_composite.benchmarks_used,
                trust_vs_independent: sensitivityByProfile.max.effort_tier_composite.trust_vs_independent,
                trust_vs_unweighted: sensitivityByProfile.max.effort_tier_composite.trust_vs_unweighted,
              },
              pareto_frontier_presence_by_profile: Object.fromEntries(
                Object.entries(sensitivityByProfile).map(([p, s]) => [p, s.pareto_frontier_presence])
              ),
              pareto_win_share_by_profile: Object.fromEntries(
                Object.entries(sensitivityByProfile).map(([p, s]) => [p, s.pareto_win_share])
              ),
            },
            files_in_sync: drift.length === 0,
            drift,
          },
          null,
          2
        )
      );
      process.exit(checkMode && drift.length > 0 ? 1 : 0);
    }

    if (drift.length > 0) {
      console.error(`DRIFT DETECTED (${drift.length} file${drift.length === 1 ? "" : "s"} out of sync):`);
      for (const d of drift) console.error(`  - ${d}`);
      process.exit(1);
    }

    console.log(
      `up to date: 3 frontier outputs match inputs; points.csv (${rows.length} rows, ${sourcesUsed.size} sources, all 5 grades), sources.md (${sourceRegistry.size} registered), raw vendor cross-check (${rawVendorMap.size} raw vendor rows verified), and routing-inputs.json v3 valid`
    );
    process.exit(0);
  }

  // Default mode: write only changed files after 100% validation passed
  const written = [];
  for (const r of rendered) {
    const existing = fs.existsSync(r.file) ? fs.readFileSync(r.file, "utf8") : null;
    if (existing !== r.content) {
      fs.writeFileSync(r.file, r.content, "utf8");
      written.push(r.rel);
    }
  }
  console.log(
    `valid: ${rows.length} rows (${Object.entries(byGrade).map(([k, v]) => `${k}=${v}`).join(", ")}), ${sourceRegistry.size} sources registered (${sourcesUsed.size} in CSV), ${rawVendorMap.size} raw vendor rows verified, schema v3 valid`
  );
  console.log(
    written.length > 0
      ? `wrote: ${written.join(", ")}`
      : "unchanged: all 3 frontier markdown files already up to date"
  );
  process.exit(0);
}

main();
