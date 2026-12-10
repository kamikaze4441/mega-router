#!/usr/bin/env node
"use strict";
// mega-router v1.2.0 — Single-Source-of-Truth Build & Drift Checker
// Zero external dependencies (Node 18+ built-ins ONLY: fs, path, crypto).
//
// Reads & validates:
//   - evidence/routing-inputs.json (Schema v3)
//   - evidence/points.csv          (12-column RFC-4180 multi-source dataset, header-name indexed)
//   - evidence/sources.md          (3-partition source citation registry)
//
// Deterministically generates & drift-checks strictly M2-owned outputs:
//   - plugins/model-router/scripts/policy.json
//   - plugins/model-router/hooks/hooks.json
//   - plugins/model-router/agents/{architect,implementer,reviewer,digester,builder,locator,runner}.md
//     (and removes retired plugins/model-router/agents/scout.md + any extraneous agent files)
//   - plugins/model-router/skills/model-router/SKILL.md
//   - plugins/model-router/skills/route/SKILL.md
//   - plugins/model-router/README.md
//   - skill/model-router/SKILL.md
//   - skill/model-router/references/{routing-matrix,playbooks,effort-and-economics,platform-guide}.md
//   - chat/instructions.txt
//   - chat/claude-md.txt
//   - evidence/ladders.md
//   - README.md (between <!-- table:start --> and <!-- table:end -->)
//
// Usage:
//   node tools/build.js                # validate, check, write outputs & delete retired files
//   node tools/build.js --check        # read-only validation, cross-surface checks & drift detection
//   node tools/build.js --print        # read-only: validate & print resolved ladders/pipelines/agents
//   node tools/build.js --json         # emit JSON output (combinable with --check, --print, or write mode)

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

process.stdout.on("error", (err) => {
  if (err && err.code === "EPIPE") process.exit(0);
  throw err;
});

const REPO_ROOT = path.resolve(__dirname, "..");
const EVIDENCE_DIR = path.join(REPO_ROOT, "evidence");
const PLUGIN_DIR = path.join(REPO_ROOT, "plugins", "model-router");
const AGENTS_DIR = path.join(PLUGIN_DIR, "agents");
const SKILL_DIR = path.join(REPO_ROOT, "skill", "model-router");
const SKILL_REFS_DIR = path.join(SKILL_DIR, "references");

const EXPECTED_CSV_HEADER = [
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

const VALID_CSV_EFFORTS = new Set([
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "default",
  "escalation",
  "unspecified",
]);

const EXPECTED_PROFILES = ["max", "api", "pro", "lean", "ultra"];
const EXPECTED_MODELS = ["haiku", "sonnet", "opus", "fable"];
const EXPECTED_AGENTS = [
  "architect",
  "implementer",
  "reviewer",
  "digester",
  "builder",
  "locator",
  "runner",
];
const EXPECTED_PIPELINES = [
  "spec_then_build",
  "unblock_loop",
  "multi_window_digest",
  "scoped_build",
  "checkable_escalation",
];
const PIPELINE_MIN_STEPS = Object.freeze({
  spec_then_build: 4,
  unblock_loop: 3,
  multi_window_digest: 2,
  scoped_build: 3,
  checkable_escalation: 3,
});
const EXPECTED_CLASSES = [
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
const SEMANTIC_FORBID_HAIKU_CLASSES = [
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
const EXPECTED_EFFORTS = Object.freeze(["low", "medium", "high", "xhigh", "max"]);
const CANONICAL_MODEL_RANK = Object.freeze({
  haiku: 1,
  sonnet: 2,
  opus: 3,
  fable: 4,
});
const CANONICAL_EFFORT_RANK = Object.freeze({
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
  max: 5,
});
const EXPECTED_ANTI_PATTERN_IDS = Object.freeze([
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
  "safety_fallback_ipi_downgrade",
  "review_loop_divergence_cap",
  "subagent_cache_ttl_mismatch",
]);
const AP_REQUIRE_MATCH_MODEL_EFFORT = new Set([
  "opus_low_agentic_cliff",
  "fable_max_coding_regression",
  "sonnet_max_token_bloat",
  "haiku_low_multistep_early_stop",
  "haiku_semantic_delegation_trap",
]);
const AP_REQUIRE_MATCH_CLASSES = new Set([
  "opus_low_agentic_cliff",
  "fable_max_coding_regression",
  "sonnet_max_token_bloat",
  "haiku_semantic_delegation_trap",
]);
const VALID_AP_SEVERITIES = new Set(["critical", "high", "medium", "low"]);
const VALID_AP_ACTIONS = new Set(["deny", "warn", "enforce_config"]);
const EXPECTED_RULE_KEYS = Object.freeze([
  "small_bug",
  "named_effort",
  "unblock_escalation",
  "cache_preservation",
]);

const SUBAGENT_ALLOWED_KEYS = new Set([
  "name",
  "description",
  "tools",
  "disallowedTools",
  "model",
  "permissionMode",
  "maxTurns",
  "autoCompactWindow",
  "skills",
  "mcpServers",
  "hooks",
  "memory",
  "background",
  "effort",
  "isolation",
  "color",
  "initialPrompt",
  "omitClaudeMd",
  "experimental",
]);

// ============================================================================
// UTILITY HELPERS
// ============================================================================
function hasOwn(obj, key) {
  return obj !== null && obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function cmpCodepoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isValidIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= daysInMonth[m - 1];
}

function estimateTokens(text) {
  if (!text) return 0;
  const utf8Bytes = Buffer.byteLength(text, "utf8");
  const trimmed = text.trim();
  const words = trimmed === "" ? 0 : trimmed.split(/\s+/).length;
  return Math.max(Math.ceil(utf8Bytes / 4), words);
}

function countBodyLines(md) {
  const m = md.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  const body = m ? m[1] : md;
  const lines = body.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return { body, lineCount: lines.length };
}

function yamlQuote(str) {
  return JSON.stringify(String(str));
}

function samePair(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === 2 && b.length === 2 && a[0] === b[0] && a[1] === b[1];
}

function pairLabel(inputs, pair) {
  if (!pair) return "—";
  const [m, e] = pair;
  const lbl = inputs.models[m] ? inputs.models[m].label : m;
  return `${lbl} · ${e}`;
}

function pairShort(pair) {
  if (!pair) return "—";
  const names = { haiku: "Haiku", sonnet: "Sonnet", opus: "Opus", fable: "Fable" };
  return `${names[pair[0]] || pair[0]} · ${pair[1]}`;
}

function ladderLabel(inputs, ladder, skipFirst = false) {
  const slice = skipFirst ? ladder.slice(1) : ladder;
  if (slice.length === 0) return "—";
  return slice.map((p) => pairLabel(inputs, p)).join(" → ");
}

function ladderShort(ladder, skipFirst = false) {
  const slice = skipFirst ? ladder.slice(1) : ladder;
  if (slice.length === 0) return "—";
  return slice.map((p) => pairShort(p)).join(" → ");
}

function formatInt(n) {
  return String(Math.trunc(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatRatio(n) {
  const num = Number(n);
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}

function haikuCliffK(inputs) {
  return Math.round(inputs.models.haiku.long_context_cliff.threshold_tokens / 1000);
}

function formatSafetyModel(apiId) {
  if (!apiId) return "hard refusal";
  const m = String(apiId).match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?$/i);
  if (!m) return String(apiId);
  const fam = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  return m[3] !== undefined ? `${fam} ${m[2]}.${m[3]}` : `${fam} ${m[2]}`;
}

function expandRuleText(inputs, rule, profile = "max") {
  let out = String(rule.then || "");
  if (out.includes("{pair}")) {
    const targetCls = rule.as && inputs.classes[rule.as] ? inputs.classes[rule.as] : null;
    const pairStr = targetCls ? pairLabel(inputs, targetCls.start[profile]) : "the target class start";
    out = out.replace(/\{pair\}/g, pairStr);
  }
  if (out.includes("{floor}")) {
    const floorCls = rule.floor_class && inputs.classes[rule.floor_class] ? inputs.classes[rule.floor_class] : null;
    const floorStr = floorCls ? pairLabel(inputs, floorCls.start[profile]) : "the safety floor";
    out = out.replace(/\{floor\}/g, floorStr);
  }
  if (out.includes("{where}")) {
    out = out.replace(/\{where\}/g, "the resolved model");
  }
  return out;
}

/** Profiles that declare same_tables_as (ultra -> max): [[name, base], ...] in EXPECTED_PROFILES order. */
function sameTableProfiles(inputs) {
  return EXPECTED_PROFILES.filter((p) => inputs.profiles[p] && inputs.profiles[p].same_tables_as).map((p) => [
    p,
    inputs.profiles[p].same_tables_as,
  ]);
}

/** e.g. "`ultra` uses the `max` tables" (no final period; "" when no profile declares same_tables_as). */
function sameTableNote(inputs) {
  return sameTableProfiles(inputs)
    .map(([p, base]) => `\`${p}\` uses the \`${base}\` tables`)
    .join("; ");
}

function stepPair(step, prof = "max") {
  return [step.model_by_profile[prof], step.effort_by_profile[prof]];
}

function formatStepProfileSpec(step, { includeProLean = false } = {}) {
  const maxP = stepPair(step, "max");
  const parts = [pairShort(maxP)];
  if (includeProLean) {
    const proP = stepPair(step, "pro");
    const leanP = stepPair(step, "lean");
    const confirmLean =
      Array.isArray(step.confirm_on_profiles) && step.confirm_on_profiles.includes("lean");
    if (samePair(proP, leanP)) {
      if (!samePair(proP, maxP)) {
        parts.push(`Pro/Lean ${pairShort(proP)}${confirmLean ? " (confirm on Lean)" : ""}`);
      } else if (confirmLean) {
        parts.push("confirm on Lean");
      }
    } else {
      if (!samePair(proP, maxP)) parts.push(`Pro ${pairShort(proP)}`);
      if (!samePair(leanP, maxP)) {
        parts.push(`Lean ${pairShort(leanP)}${confirmLean ? " (confirm)" : ""}`);
      } else if (confirmLean) {
        parts.push("confirm on Lean");
      }
    }
  }
  return parts.join("; ");
}

function buildPlaybookSummaryLines(inputs, { boldNames = false } = {}) {
  const wrap = (id) => (boldNames ? `**\`${id}\`**` : `\`${id}\``);
  const stb = inputs.pipelines.spec_then_build;
  const ubl = inputs.pipelines.unblock_loop;
  const mwd = inputs.pipelines.multi_window_digest;
  const scb = inputs.pipelines.scoped_build;
  const chk = inputs.pipelines.checkable_escalation;
  const locCap = inputs.rules.small_bug.max_code_lines;
  const ubTries = inputs.rules.unblock_escalation.max_failed_attempts;
  const maxRounds = stb.max_review_rounds || inputs.classes.review.max_review_rounds;
  return [
    `1. ${wrap("spec_then_build")} (multi-module foundational work only; skip \`<${locCap} LOC\`/1-module): \`${stb.steps[0].agent}\` (${formatStepProfileSpec(stb.steps[0], { includeProLean: true })}) emits self-contained written spec -> \`${stb.steps[1].agent}\` (${formatStepProfileSpec(stb.steps[1])}) builds -> \`${stb.steps[2].agent}\` (${formatStepProfileSpec(stb.steps[2])}) verifies -> optional \`${stb.steps[3].agent}\` (${formatStepProfileSpec(stb.steps[3])}, \`<=${maxRounds}\` rounds).`,
    `2. ${wrap("unblock_loop")}: After ${ubTries} failed Opus attempts or nitpick loop -> \`${ubl.steps[0].agent}\` (${formatStepProfileSpec(ubl.steps[0], { includeProLean: true })}) audits concise repro + failed hypotheses -> \`${ubl.steps[1].agent}\` (${formatStepProfileSpec(ubl.steps[1])}) fixes -> \`${ubl.steps[2].agent}\` (${formatStepProfileSpec(ubl.steps[2])}) verifies.`,
    `3. ${wrap("multi_window_digest")} (\`>1\` context ONLY): Parallel \`${mwd.steps[0].agent}\` (${formatStepProfileSpec(mwd.steps[0])}) shards -> main Opus/Fable (${formatStepProfileSpec(mwd.steps[1])}) synthesizes.`,
    `4. ${wrap("scoped_build")}: Optional \`${scb.steps[0].agent}\` (${formatStepProfileSpec(scb.steps[0])}) -> \`${scb.steps[1].agent}\` (${formatStepProfileSpec(scb.steps[1])}) -> \`${scb.steps[2].agent}\` (${formatStepProfileSpec(scb.steps[2])}); escalate to \`implementer\` after 2 failures.`,
    `5. ${wrap("checkable_escalation")}: Batch/repeatable tasks with tamper-proof automated test oracle: \`${chk.steps[0].agent}\` (\`${formatStepProfileSpec(chk.steps[0])}\`, \`escalation_pass1=true\`) -> \`${chk.steps[1].agent}\` (${formatStepProfileSpec(chk.steps[1])}) check -> failures re-run on \`${formatStepProfileSpec(chk.steps[2])}\`.`,
  ];
}

function formatGroupedMaxStarts(inputs, classNames) {
  const groups = [];
  const keyToGroup = new Map();
  for (const clsName of classNames) {
    const c = inputs.classes[clsName];
    const st = c.start.max;
    const ck = c.checked_start.max;
    const key = `${st[0]}/${st[1]}|${ck[0]}/${ck[1]}`;
    if (!keyToGroup.has(key)) {
      const grp = { names: [], start: st, checked: ck };
      keyToGroup.set(key, grp);
      groups.push(grp);
    }
    keyToGroup.get(key).names.push(clsName);
  }
  return groups
    .map((g) => {
      const sStr = pairShort(g.start);
      const ckPart = samePair(g.start, g.checked) ? "" : ` (${pairShort(g.checked)} w/ check)`;
      return `${g.names.join("/")} ${sStr}${ckPart}`;
    })
    .join("; ");
}

function formatArchDelta(inputs, style) {
  const arch = inputs.classes.architecture;
  const pro = arch.start.pro;
  const lean = arch.start.lean;
  if (samePair(pro, lean)) {
    if (samePair(pro, arch.start.max)) return "";
    return style === "on" ? ` (${pairShort(pro)} on Pro/Lean)` : ` (Pro/Lean ${pairShort(pro)})`;
  }
  return ` (Pro ${pairShort(pro)}, Lean ${pairShort(lean)})`;
}

function sanitizeAgentDescription(raw) {
  return String(raw)
    .replace(/\s*\(replaces retired scout\)/gi, "")
    .replace(/strictly\s*<=\s*100K/gi, "strictly up to 100K")
    .replace(/<=\s*100K/gi, "up to 100K")
    .replace(/\bat\s*>=\s*author/gi, "at or above author")
    .replace(/>=\s*author/gi, "at or above author")
    .replace(/>1\s*context/gi, "over 1 context")
    .replace(/<40\s*LOC/gi, "under 40 LOC")
    .replace(/<=/g, "at most ")
    .replace(/>=/g, "at least ")
    .replace(/</g, "under ")
    .replace(/>/g, "over ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatCompactPolicyJson(obj) {
  const raw = JSON.stringify(obj, null, 2);
  // Keep 2-element [model, effort] string pairs readable on a single line
  const compact = raw.replace(
    /\[\n\s+"(haiku|sonnet|opus|fable)",\n\s+"(low|medium|high|xhigh|max)"\n\s+\]/g,
    '["$1", "$2"]'
  );
  return compact + "\n";
}

// ============================================================================
// STRICT RFC-4180 CSV PARSER + HEADER-NAME POINTS LOADER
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
        `sources.md:${ln}: source "${sourceId}" grade "${grade}" not permitted in Section ${currentSection}`
      );
    }
    if (!isValidIsoDate(date)) {
      errors.push(`sources.md:${ln}: invalid ISO date "${date}" for source "${sourceId}"`);
    }
    const col4Urls = titleAndUrl.match(/https:\/\/[^\s)>\]"`]+/g) || [];
    if (col4Urls.length === 0) {
      errors.push(`sources.md:${ln}: source "${sourceId}" missing https:// URL in column 4`);
    }
    if (registry.has(sourceId)) {
      errors.push(`sources.md:${ln}: duplicate source_id "${sourceId}"`);
      continue;
    }
    registry.set(sourceId, {
      source_id: sourceId,
      grade,
      date,
      section: currentSection,
      urls: col4Urls,
      title: titleAndUrl,
      caveats: scopeAndCaveats,
    });
    sectionCounts[currentSection]++;
  }

  for (const s of [1, 2, 3, 4]) {
    if (!sectionsSeen.has(s)) {
      errors.push(`sources.md: missing "## Section ${s}:" header`);
    }
  }
  for (const s of [1, 2, 3]) {
    if (sectionCounts[s] === 0) {
      errors.push(`sources.md: Section ${s} contains zero registered sources`);
    }
  }

  return { registry, sectionCounts, errors };
}

function parsePointsCsv(csvText, sourceRegistry) {
  const errors = [];
  let records;
  try {
    records = parseCsv(csvText, "evidence/points.csv");
  } catch (err) {
    return { rows: [], errors: [err.message], summary: null, bySourceBench: new Map(), sourcesUsed: new Set() };
  }
  if (records.length === 0) {
    return { rows: [], errors: ["points.csv: empty file"], summary: null, bySourceBench: new Map(), sourcesUsed: new Set() };
  }

  const header = records[0].fields;
  if (
    header.length !== EXPECTED_CSV_HEADER.length ||
    header.some((h, idx) => h !== EXPECTED_CSV_HEADER[idx])
  ) {
    errors.push(
      `points.csv:1: invalid CSV header. Expected "${EXPECTED_CSV_HEADER.join(",")}", got "${header.join(",")}"`
    );
    return { rows: [], errors, summary: null, bySourceBench: new Map(), sourcesUsed: new Set() };
  }

  // Strictly header-name indexed (zero positional array destructuring)
  const col = Object.fromEntries(header.map((h, i) => [h, i]));
  const rows = [];
  const seenKeys = new Set();
  const byGrade = {};
  const sourcesUsed = new Set();
  const benchmarksUsed = new Set();
  const bySourceBench = new Map();
  let withCost = 0;
  let withTime = 0;
  let withTokens = 0;

  for (let i = 1; i < records.length; i++) {
    const { line, fields } = records[i];
    if (fields.length !== EXPECTED_CSV_HEADER.length) {
      errors.push(`points.csv:${line}: expected ${EXPECTED_CSV_HEADER.length} columns, got ${fields.length}`);
      continue;
    }

    for (let cIdx = 0; cIdx < fields.length; cIdx++) {
      if (/[^\x20-\x7e]/.test(fields[cIdx])) {
        errors.push(`points.csv:${line}: column "${header[cIdx]}" contains non-ASCII or control characters`);
      }
    }

    const source = fields[col.source];
    const grade = fields[col.grade];
    const date = fields[col.date];
    const benchmark = fields[col.benchmark];
    const metric = fields[col.metric];
    const model = fields[col.model];
    const effort = fields[col.effort];
    const scoreStr = fields[col.score];
    const costStr = fields[col.cost_usd];
    const timeStr = fields[col.time_min];
    const tokStr = fields[col.out_tokens];
    const notes = fields[col.notes];

    if (!/^[a-z0-9][a-z0-9._-]*$/.test(source)) {
      errors.push(`points.csv:${line}: invalid source slug "${source}"`);
    } else if (!sourceRegistry.has(source)) {
      errors.push(`points.csv:${line}: unregistered source "${source}" not in evidence/sources.md`);
    }

    if (!VALID_GRADES.has(grade)) {
      errors.push(`points.csv:${line}: invalid grade "${grade}"`);
    } else if (sourceRegistry.has(source) && sourceRegistry.get(source).grade !== grade) {
      errors.push(
        `points.csv:${line}: grade "${grade}" disagrees with sources.md grade "${sourceRegistry.get(source).grade}" for "${source}"`
      );
    }

    if (!isValidIsoDate(date)) {
      errors.push(`points.csv:${line}: invalid calendar ISO date "${date}"`);
    }
    if (!benchmark || /\*\*/.test(benchmark)) {
      errors.push(`points.csv:${line}: empty or markdown-formatted benchmark "${benchmark}"`);
    }
    if (!metric) errors.push(`points.csv:${line}: empty metric`);
    if (!model) errors.push(`points.csv:${line}: empty model`);
    if (!VALID_CSV_EFFORTS.has(effort)) {
      errors.push(`points.csv:${line}: invalid effort "${effort}"`);
    }
    if (!/^-?\d+(\.\d+)?$/.test(scoreStr) || !Number.isFinite(Number(scoreStr))) {
      errors.push(`points.csv:${line}: invalid numeric score "${scoreStr}"`);
    }
    if (costStr !== "" && (!/^\d+(\.\d+)?$/.test(costStr) || Number(costStr) < 0)) {
      errors.push(`points.csv:${line}: invalid cost_usd "${costStr}"`);
    }
    if (timeStr !== "" && (!/^\d+(\.\d+)?$/.test(timeStr) || Number(timeStr) <= 0)) {
      errors.push(`points.csv:${line}: invalid time_min "${timeStr}"`);
    }
    if (tokStr !== "" && (!/^\d+$/.test(tokStr) || Number(tokStr) <= 0)) {
      errors.push(`points.csv:${line}: invalid out_tokens "${tokStr}"`);
    }

    const hasRunTelemetry = costStr !== "" || timeStr !== "" || tokStr !== "";
    if (hasRunTelemetry) {
      if (source === "aa-v5" && benchmark !== "AA Intelligence Index v5") {
        errors.push(`points.csv:${line}: suite-average telemetry forbidden on aa-v5 sub-benchmark "${benchmark}"`);
      }
      if (source === "aa-claude-code" && benchmark !== "AA Claude Code Agent Index") {
        errors.push(`points.csv:${line}: suite-average telemetry forbidden on aa-claude-code sub-benchmark "${benchmark}"`);
      }
      if (source === "lmarena-hf" && benchmark !== "LMArena Agent Arena Overall") {
        errors.push(`points.csv:${line}: suite-average telemetry forbidden on lmarena-hf sub-split "${benchmark}"`);
      }
    }

    const dupKey = [source, benchmark, metric, model, effort].join("|");
    if (seenKeys.has(dupKey)) {
      errors.push(`points.csv:${line}: duplicate row key (${dupKey})`);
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
    benchmarksUsed.add(benchmark);
    if (rowObj.cost_usd !== null) withCost++;
    if (rowObj.time_min !== null) withTime++;
    if (rowObj.out_tokens !== null) withTokens++;

    const sbKey = `${source}:::${benchmark}`;
    if (!bySourceBench.has(sbKey)) bySourceBench.set(sbKey, []);
    bySourceBench.get(sbKey).push(rowObj);
  }

  for (const g of VALID_GRADES) {
    if (!byGrade[g] || byGrade[g] < 1) {
      errors.push(`points.csv: missing required provenance grade "${g}"`);
    }
  }

  const vendorRows = byGrade.vendor || 0;
  const nonVendorRows = rows.length - vendorRows;
  const nonVendorPct = rows.length > 0 ? Number(((nonVendorRows / rows.length) * 100).toFixed(1)) : 0;

  const pointsCsvSha256 = crypto
    .createHash("sha256")
    .update(csvText.replace(/\r\n/g, "\n"), "utf8")
    .digest("hex");

  const summary = {
    points_csv_sha256: pointsCsvSha256,
    total_rows: rows.length,
    sources_in_csv: sourcesUsed.size,
    sources_registered: sourceRegistry.size,
    benchmarks_in_csv: benchmarksUsed.size,
    by_grade: {
      independent: byGrade.independent || 0,
      vendor: byGrade.vendor || 0,
      empirical_study: byGrade.empirical_study || 0,
      community_repo: byGrade.community_repo || 0,
      community: byGrade.community || 0,
    },
    non_vendor_rows: nonVendorRows,
    non_vendor_pct: nonVendorPct,
    with_cost_rows: withCost,
    with_time_rows: withTime,
    with_out_tokens_rows: withTokens,
  };

  return { rows, errors, summary, bySourceBench, sourcesUsed };
}

// ============================================================================
// SCHEMA V3 INPUT VALIDATION
// ============================================================================
function validateInputs(inputs, sourceRegistry, csvSourcesUsed = null, bySourceBench = null) {
  const errors = [];
  const check = (cond, msg) => {
    if (!cond) errors.push(`routing-inputs.json: ${msg}`);
  };

  check(isPlainObject(inputs), "root must be a JSON object");
  if (!isPlainObject(inputs)) return errors;

  const checkCitation = (cit, ownerLabel, enforceCsvBenchMatch) => {
    if (!isNonEmptyString(cit)) {
      check(false, `${ownerLabel} citation must be a non-empty string (got ${JSON.stringify(cit)})`);
      return;
    }
    const sepIdx = cit.indexOf(":");
    const prefix = (sepIdx === -1 ? cit : cit.slice(0, sepIdx)).trim();
    const bench = sepIdx === -1 ? "" : cit.slice(sepIdx + 1).trim();
    check(sourceRegistry.has(prefix), `${ownerLabel} cites unregistered source "${prefix}"`);
    if (
      enforceCsvBenchMatch &&
      csvSourcesUsed &&
      csvSourcesUsed.size > 0 &&
      bySourceBench &&
      csvSourcesUsed.has(prefix)
    ) {
      check(
        bench.length > 0 && bySourceBench.has(`${prefix}:::${bench}`),
        `${ownerLabel} cites unknown benchmark "${bench}" for active CSV source "${prefix}"`
      );
    }
  };

  check(inputs.schema_version === 3, `schema_version must be 3 (got ${inputs.schema_version})`);
  check(inputs.version === "1.2.0", `version must be "1.2.0" (got ${inputs.version})`);
  check(inputs.default_profile === "max", `default_profile must be "max" (got ${inputs.default_profile})`);

  // Trust weights
  const expTw = {
    independent: 1.0,
    empirical_study: 1.0,
    vendor: 0.85,
    community_repo: 0.55,
    community: 0.25,
  };
  const tw = inputs.trust_weights;
  check(isPlainObject(tw), "missing trust_weights");
  if (isPlainObject(tw)) {
    const grades = Object.keys(expTw);
    check(
      Object.keys(tw).length === grades.length && grades.every((g) => hasOwn(tw, g)),
      `trust_weights must have exact 5 grade keys: ${grades.join(", ")}`
    );
    for (const g of grades) {
      check(
        isFiniteNumber(tw[g]) && Math.abs(tw[g] - expTw[g]) <= 1e-9,
        `trust_weights.${g} must be ${expTw[g]} (got ${tw[g]})`
      );
    }
    check(
      tw.independent >= tw.vendor &&
        tw.empirical_study >= tw.vendor &&
        tw.vendor >= tw.community_repo &&
        tw.community_repo >= tw.community,
      "trust_weights must be monotonic"
    );
  }

  // Models
  const modelsSet = new Set(EXPECTED_MODELS);
  check(isPlainObject(inputs.models), "missing models");
  if (isPlainObject(inputs.models)) {
    const mKeys = Object.keys(inputs.models);
    check(
      mKeys.length === EXPECTED_MODELS.length && EXPECTED_MODELS.every((m) => hasOwn(inputs.models, m)),
      `models must contain exact 4 models: ${EXPECTED_MODELS.join(", ")}`
    );
    for (const m of EXPECTED_MODELS) {
      const cfg = inputs.models[m];
      check(isPlainObject(cfg), `models.${m} must be a plain object`);
      if (!isPlainObject(cfg)) continue;
      check(
        typeof cfg.rank === "number" && Number.isInteger(cfg.rank) && cfg.rank === CANONICAL_MODEL_RANK[m],
        `models.${m}.rank must be canonical integer ${CANONICAL_MODEL_RANK[m]} (got ${JSON.stringify(cfg.rank)})`
      );
      for (const strField of [
        "label",
        "api_id",
        "alias",
        "min_cc_version",
        "default_effort_cc",
        "default_effort_api",
        "temperament",
      ]) {
        check(isNonEmptyString(cfg[strField]), `models.${m}.${strField} must be a non-empty string`);
      }
      if (hasOwn(cfg, "aliases") && cfg.aliases !== null && cfg.aliases !== undefined) {
        check(
          Array.isArray(cfg.aliases) && cfg.aliases.every((a) => isNonEmptyString(a)),
          `models.${m}.aliases must be an array of non-empty strings`
        );
      }
      for (const numField of [
        "context_window",
        "max_output_tokens",
        "input_per_mtok",
        "output_per_mtok",
        "cache_read_per_mtok",
        "cache_read_mult",
        "cache_write_5m_per_mtok",
        "median_tps",
      ]) {
        check(isFiniteNumber(cfg[numField]), `models.${m}.${numField} must be a finite number`);
      }
      check(isPlainObject(cfg.safety_fallback), `models.${m}.safety_fallback must be a plain object`);
      if (isPlainObject(cfg.safety_fallback)) {
        for (const sfNum of [
          "observed_aa_cc_fallback_pct",
          "shade_coding_ipi_fallback_pct",
          "shade_coding_ipi_asr_pct",
        ]) {
          check(
            isFiniteNumber(cfg.safety_fallback[sfNum]),
            `models.${m}.safety_fallback.${sfNum} must be a finite number`
          );
        }
      }
    }
    if (isPlainObject(inputs.models.opus) && isPlainObject(inputs.models.fable)) {
      check(
        inputs.models.opus.cache_read_per_mtok === 0.2 && inputs.models.fable.cache_read_per_mtok === 0.2,
        "cache-read parity violated: opus and fable cache_read_per_mtok must both equal 0.2"
      );
      check(
        isNonEmptyString(inputs.models.fable.mythos_alias_note) &&
          Array.isArray(inputs.models.fable.aliases) &&
          inputs.models.fable.aliases.includes("mythos"),
        "models.fable must include mythos alias and mythos_alias_note"
      );
      check(
        isPlainObject(inputs.models.opus.safety_fallback) &&
          inputs.models.opus.safety_fallback.cyber === "claude-opus-4-8" &&
          inputs.models.opus.safety_fallback.bio === "claude-opus-5",
        "models.opus.safety_fallback must map cyber->claude-opus-4-8, bio->claude-opus-5"
      );
      check(
        isPlainObject(inputs.models.fable.safety_fallback) &&
          inputs.models.fable.safety_fallback.cyber === "claude-opus-4-8" &&
          inputs.models.fable.safety_fallback.bio === "claude-opus-5",
        "models.fable.safety_fallback must map cyber->claude-opus-4-8, bio->claude-opus-5"
      );
    }
    if (isPlainObject(inputs.models.sonnet)) {
      check(
        isPlainObject(inputs.models.sonnet.safety_fallback) &&
          inputs.models.sonnet.safety_fallback.cyber === "claude-sonnet-5" &&
          inputs.models.sonnet.safety_fallback.bio === null,
        "models.sonnet.safety_fallback must map cyber->claude-sonnet-5, bio->null"
      );
    }
    if (isPlainObject(inputs.models.haiku)) {
      const cliff = inputs.models.haiku.long_context_cliff;
      check(
        isPlainObject(cliff) &&
          cliff.threshold_tokens === 100000 &&
          cliff.multiplier === 5 &&
          cliff.input_per_mtok === 0.5 &&
          cliff.output_per_mtok === 2.5 &&
          cliff.cache_read_per_mtok === 0.05 &&
          isFiniteNumber(cliff.cache_write_5m_per_mtok),
        "models.haiku.long_context_cliff must specify 100000-token 5x cliff ($0.50/$2.50/$0.05)"
      );
      check(
        isPlainObject(inputs.models.haiku.safety_fallback) &&
          inputs.models.haiku.safety_fallback.cyber === null &&
          inputs.models.haiku.safety_fallback.bio === null,
        "models.haiku.safety_fallback must be cyber: null, bio: null"
      );
    }
  }

  // Pricing economics arithmetic
  check(isPlainObject(inputs.pricing_economics), "missing pricing_economics");
  const pe = isPlainObject(inputs.pricing_economics)
    ? inputs.pricing_economics.blended_agentic_94pct_cache_per_mtok
    : null;
  if (isPlainObject(inputs.pricing_economics)) {
    check(isNonEmptyString(inputs.pricing_economics.as_of), "pricing_economics.as_of must be a non-empty string");
    check(
      isNonEmptyString(inputs.pricing_economics.cache_read_parity_note),
      "pricing_economics.cache_read_parity_note must be a non-empty string"
    );
    const sub = inputs.pricing_economics.subscription_vs_api_divergence;
    check(isPlainObject(sub), "missing pricing_economics.subscription_vs_api_divergence");
    if (isPlainObject(sub)) {
      for (const f of [
        "pro_monthly_usd",
        "max_monthly_usd",
        "ultra_monthly_usd",
        "fable_weekly_cap_pct",
        "opus_vs_fable_max_headroom_ratio",
      ]) {
        check(
          isFiniteNumber(sub[f]) && sub[f] > 0,
          `pricing_economics.subscription_vs_api_divergence.${f} must be a positive finite number`
        );
      }
      check(
        isNonEmptyString(sub.evidence_note),
        "pricing_economics.subscription_vs_api_divergence.evidence_note must be a non-empty string"
      );
    }
  }
  check(isPlainObject(pe), "missing pricing_economics.blended_agentic_94pct_cache_per_mtok");
  if (isPlainObject(pe)) {
    check(
      isNonEmptyString(pe.assumptions),
      "pricing_economics.blended_agentic_94pct_cache_per_mtok.assumptions must be a non-empty string"
    );
  }
  if (
    isPlainObject(pe) &&
    isPlainObject(inputs.models) &&
    EXPECTED_MODELS.every((m) => isPlainObject(inputs.models[m])) &&
    isPlainObject(inputs.models.haiku.long_context_cliff)
  ) {
    const b94 = (cr, cw, out) => 0.94 * cr + 0.04 * cw + 0.02 * out;
    const h = inputs.models.haiku;
    const hc = h.long_context_cliff;
    const s = inputs.models.sonnet;
    const o = inputs.models.opus;
    const f = inputs.models.fable;
    const approx = (field, actual, exp, tol) =>
      check(
        isFiniteNumber(actual) && Number.isFinite(exp) && Math.abs(actual - exp) <= tol,
        `pricing_economics.${field} (${actual}) disagrees with model pricing (${Number.isFinite(exp) ? exp.toFixed(4) : "NaN"})`
      );
    approx("haiku_lte_100k", pe.haiku_lte_100k, b94(h.cache_read_per_mtok, h.cache_write_5m_per_mtok, h.output_per_mtok), 0.0005);
    approx("haiku_gt_100k", pe.haiku_gt_100k, b94(hc.cache_read_per_mtok, hc.cache_write_5m_per_mtok, hc.output_per_mtok), 0.0005);
    approx("sonnet", pe.sonnet, b94(s.cache_read_per_mtok, s.cache_write_5m_per_mtok, s.output_per_mtok), 0.0005);
    approx("opus", pe.opus, b94(o.cache_read_per_mtok, o.cache_write_5m_per_mtok, o.output_per_mtok), 0.0005);
    approx("fable", pe.fable, b94(f.cache_read_per_mtok, f.cache_write_5m_per_mtok, f.output_per_mtok), 0.0005);
  }

  // Efforts, canonical effort_ranks & anti-patterns
  const validCodingEfforts = new Set(["low", "medium", "high", "xhigh"]);
  check(
    Array.isArray(inputs.efforts) &&
      inputs.efforts.length === EXPECTED_EFFORTS.length &&
      inputs.efforts.every((e, i) => e === EXPECTED_EFFORTS[i]),
    `efforts must equal ${JSON.stringify(EXPECTED_EFFORTS)}`
  );
  const er = inputs.effort_ranks;
  check(isPlainObject(er), "effort_ranks must be a plain object");
  if (isPlainObject(er)) {
    const erKeys = Object.keys(er);
    check(
      erKeys.length === EXPECTED_EFFORTS.length && EXPECTED_EFFORTS.every((e) => hasOwn(er, e)),
      `effort_ranks must have exact 5 keys: ${EXPECTED_EFFORTS.join(", ")}`
    );
    for (const eKey of EXPECTED_EFFORTS) {
      check(
        typeof er[eKey] === "number" && Number.isInteger(er[eKey]) && er[eKey] === CANONICAL_EFFORT_RANK[eKey],
        `effort_ranks.${eKey} must be canonical integer ${CANONICAL_EFFORT_RANK[eKey]} (got ${JSON.stringify(er[eKey])})`
      );
    }
  }
  check(
    Array.isArray(inputs.excluded_coding_efforts) &&
      inputs.excluded_coding_efforts.every((e) => isNonEmptyString(e)) &&
      inputs.excluded_coding_efforts.includes("max"),
    'excluded_coding_efforts must be a non-empty string array including "max"'
  );
  check(
    isNonEmptyString(inputs.excluded_coding_efforts_why),
    "excluded_coding_efforts_why must be a non-empty string"
  );

  const expectedClassesSet = new Set(EXPECTED_CLASSES);
  const expectedApSet = new Set(EXPECTED_ANTI_PATTERN_IDS);
  check(
    Array.isArray(inputs.anti_patterns) && inputs.anti_patterns.length === EXPECTED_ANTI_PATTERN_IDS.length,
    `anti_patterns must be an array of exact ${EXPECTED_ANTI_PATTERN_IDS.length} entries`
  );
  if (Array.isArray(inputs.anti_patterns)) {
    const seenApIds = new Set();
    for (let idx = 0; idx < inputs.anti_patterns.length; idx++) {
      const ap = inputs.anti_patterns[idx];
      check(isPlainObject(ap), `anti_patterns[${idx}] must be a plain object`);
      if (!isPlainObject(ap)) continue;

      const idOk = isNonEmptyString(ap.id);
      check(idOk, `anti_patterns[${idx}].id must be a non-empty string`);
      const label = idOk ? ap.id : `[${idx}]`;
      if (idOk) {
        check(!seenApIds.has(ap.id), `anti_patterns duplicate id "${ap.id}"`);
        seenApIds.add(ap.id);
        check(expectedApSet.has(ap.id), `anti_patterns contains unexpected id "${ap.id}"`);
      }

      check(
        VALID_AP_SEVERITIES.has(ap.severity),
        `anti_patterns.${label}.severity invalid (${JSON.stringify(ap.severity)})`
      );
      check(
        VALID_AP_ACTIONS.has(ap.action),
        `anti_patterns.${label}.action invalid (${JSON.stringify(ap.action)})`
      );
      check(isNonEmptyString(ap.reason), `anti_patterns.${label}.reason must be a non-empty string`);
      check(isPlainObject(ap.match), `anti_patterns.${label}.match must be a plain object`);
      check(
        ap.redirect === null || isPlainObject(ap.redirect),
        `anti_patterns.${label}.redirect must be null or a plain object`
      );

      if (isPlainObject(ap.match) && idOk) {
        if (AP_REQUIRE_MATCH_MODEL_EFFORT.has(ap.id)) {
          check(
            typeof ap.match.model === "string" && modelsSet.has(ap.match.model),
            `anti_patterns.${ap.id}.match.model invalid (${JSON.stringify(ap.match.model)})`
          );
          check(
            typeof ap.match.effort === "string" &&
              (ap.match.effort === "*" || hasOwn(CANONICAL_EFFORT_RANK, ap.match.effort)),
            `anti_patterns.${ap.id}.match.effort invalid (${JSON.stringify(ap.match.effort)})`
          );
        }
        if (AP_REQUIRE_MATCH_CLASSES.has(ap.id)) {
          check(
            Array.isArray(ap.match.classes) &&
              ap.match.classes.length > 0 &&
              ap.match.classes.every((c) => typeof c === "string" && expectedClassesSet.has(c)),
            `anti_patterns.${ap.id}.match.classes must be a non-empty array of valid class names`
          );
        }
      }

      if (ap.id === "haiku_semantic_delegation_trap") {
        check(isPlainObject(ap.redirect), `anti_patterns.${ap.id}.redirect must be a plain object`);
      }

      check(Array.isArray(ap.evidence), `anti_patterns.${label}.evidence must be an array`);
      if (Array.isArray(ap.evidence)) {
        for (const cit of ap.evidence) {
          checkCitation(cit, `anti_patterns.${label}`, true);
        }
      }
    }
    for (const reqId of EXPECTED_ANTI_PATTERN_IDS) {
      check(seenApIds.has(reqId), `anti_patterns missing required entry "${reqId}"`);
    }
  }

  // Profiles
  check(isPlainObject(inputs.profiles), "missing profiles");
  if (isPlainObject(inputs.profiles)) {
    const pKeys = Object.keys(inputs.profiles);
    check(
      pKeys.length === EXPECTED_PROFILES.length && EXPECTED_PROFILES.every((p) => hasOwn(inputs.profiles, p)),
      `profiles must contain exact ${EXPECTED_PROFILES.length} keys: ${EXPECTED_PROFILES.join(", ")}`
    );
    for (const profName of EXPECTED_PROFILES) {
      const pf = inputs.profiles[profName];
      check(isPlainObject(pf), `profiles.${profName} must be a plain object`);
      if (!isPlainObject(pf)) continue;
      check(
        Array.isArray(pf.models) && pf.models.length > 0 && pf.models.every((m) => modelsSet.has(m)),
        `profiles.${profName}.models must be a non-empty array of valid models`
      );
      check(
        isFiniteNumber(pf.fable_weight) && pf.fable_weight > 0,
        `profiles.${profName}.fable_weight must be a positive finite number`
      );
      check(typeof pf.auto_spawn_fable === "boolean", `profiles.${profName}.auto_spawn_fable must be boolean`);
      check(
        typeof pf.fable_confirm_required === "boolean",
        `profiles.${profName}.fable_confirm_required must be boolean`
      );
      check(isNonEmptyString(pf.about), `profiles.${profName}.about must be a non-empty string`);
    }
    if (isPlainObject(inputs.profiles.pro)) {
      if (Array.isArray(inputs.profiles.pro.models)) {
        check(!inputs.profiles.pro.models.includes("fable"), "profiles.pro must exclude fable");
      }
      check(inputs.profiles.pro.auto_spawn_fable === false, "profiles.pro.auto_spawn_fable must be false");
    }
    if (isPlainObject(inputs.profiles.api)) {
      check(inputs.profiles.api.fable_weight === 1, "profiles.api.fable_weight must be 1.0");
    }
    if (isPlainObject(inputs.profiles.max) && isFiniteNumber(inputs.profiles.max.fable_weight)) {
      check(inputs.profiles.max.fable_weight >= 3.5, "profiles.max.fable_weight must be >= 3.5");
    }
    if (isPlainObject(inputs.profiles.lean) && isPlainObject(inputs.profiles.max)) {
      if (isFiniteNumber(inputs.profiles.lean.fable_weight) && isFiniteNumber(inputs.profiles.max.fable_weight)) {
        check(
          inputs.profiles.lean.fable_weight >= inputs.profiles.max.fable_weight,
          "profiles.lean.fable_weight must be >= max.fable_weight"
        );
      }
      check(inputs.profiles.lean.auto_spawn_fable === false, "profiles.lean.auto_spawn_fable must be false");
      check(inputs.profiles.lean.fable_confirm_required === true, "profiles.lean.fable_confirm_required must be true");
    }
    // A profile that declares same_tables_as (ultra -> max) must match its base everywhere it routes.
    for (const profName of EXPECTED_PROFILES) {
      const pf = inputs.profiles[profName];
      if (!isPlainObject(pf) || pf.same_tables_as === undefined) continue;
      const base = pf.same_tables_as;
      const bp = inputs.profiles[base];
      check(
        EXPECTED_PROFILES.includes(base) && base !== profName && isPlainObject(bp) && bp.same_tables_as === undefined,
        `profiles.${profName}.same_tables_as must name another profile without same_tables_as (got "${base}")`
      );
      if (!isPlainObject(bp)) continue;
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      for (const k of ["models", "fable_weight", "auto_spawn_fable", "fable_confirm_required"]) {
        check(same(pf[k], bp[k]), `profiles.${profName}.${k} must equal profiles.${base}.${k} (same_tables_as)`);
      }
      for (const [clsName, cls] of Object.entries(isPlainObject(inputs.classes) ? inputs.classes : {})) {
        for (const t of ["start", "checked_start", "ladder"]) {
          if (!isPlainObject(cls) || !isPlainObject(cls[t])) continue;
          check(same(cls[t][profName], cls[t][base]), `classes.${clsName}.${t}.${profName} must equal ${t}.${base} (same_tables_as)`);
        }
      }
      for (const [plId, pl] of Object.entries(isPlainObject(inputs.pipelines) ? inputs.pipelines : {})) {
        for (const st of (isPlainObject(pl) && Array.isArray(pl.steps) ? pl.steps : [])) {
          for (const t of ["model_by_profile", "effort_by_profile"]) {
            if (!isPlainObject(st[t])) continue;
            check(same(st[t][profName], st[t][base]), `pipelines.${plId}.${st.phase}.${t}.${profName} must equal ${base} (same_tables_as)`);
          }
          for (const t of ["confirm_on_profiles", "confirm_on_fable_escalation"]) {
            if (!Array.isArray(st[t])) continue;
            check(
              st[t].includes(profName) === st[t].includes(base),
              `pipelines.${plId}.${st.phase}.${t} must list ${profName} exactly when it lists ${base} (same_tables_as)`
            );
          }
        }
      }
    }
  }

  // Agents (exact 7)
  check(isPlainObject(inputs.agents), "missing agents");
  if (isPlainObject(inputs.agents)) {
    const aKeys = Object.keys(inputs.agents);
    check(
      aKeys.length === EXPECTED_AGENTS.length && EXPECTED_AGENTS.every((a) => hasOwn(inputs.agents, a)),
      `agents must contain exact 7 agents: ${EXPECTED_AGENTS.join(", ")}`
    );
    check(!hasOwn(inputs.agents, "scout"), 'retired agent "scout" must not exist in routing-inputs.json');
    for (const aName of EXPECTED_AGENTS) {
      const ag = inputs.agents[aName];
      check(isPlainObject(ag), `agents.${aName} must be a plain object`);
      if (!isPlainObject(ag)) continue;
      check(ag.name === aName, `agents.${aName}.name must equal "${aName}"`);
      check(isNonEmptyString(ag.description), `agents.${aName}.description must be a non-empty string`);
      check(isNonEmptyString(ag.handoff_rule), `agents.${aName}.handoff_rule must be a non-empty string`);
      check(typeof ag.readonly === "boolean", `agents.${aName}.readonly must be boolean`);
      check(
        Array.isArray(ag.tools) && ag.tools.length > 0 && ag.tools.every((t) => isNonEmptyString(t) && !/[\r\n]/.test(t)),
        `agents.${aName}.tools must be a non-empty array of single-line strings`
      );
      check(
        Array.isArray(ag.disallowedTools) && ag.disallowedTools.every((t) => isNonEmptyString(t) && !/[\r\n]/.test(t)),
        `agents.${aName}.disallowedTools must be an array of single-line strings`
      );
      check(
        Array.isArray(ag.allow_tasks) && ag.allow_tasks.length > 0 && ag.allow_tasks.every((t) => isNonEmptyString(t)),
        `agents.${aName}.allow_tasks must be a non-empty string array`
      );
      check(
        Array.isArray(ag.forbid_tasks) &&
          ag.forbid_tasks.length > 0 &&
          ag.forbid_tasks.every((t) => isNonEmptyString(t)),
        `agents.${aName}.forbid_tasks must be a non-empty string array`
      );
      check(modelsSet.has(ag.model), `agents.${aName}.model invalid (${ag.model})`);
      check(validCodingEfforts.has(ag.effort), `agents.${aName}.effort must be non-max coding effort (${ag.effort})`);
      check(
        Array.isArray(ag.allowed_efforts) &&
          ag.allowed_efforts.includes(ag.effort) &&
          ag.allowed_efforts.every((e) => validCodingEfforts.has(e)),
        `agents.${aName}.allowed_efforts invalid`
      );
      if (ag.model === "opus" && Array.isArray(ag.allowed_efforts)) {
        check(!ag.allowed_efforts.includes("low"), `agents.${aName} (opus) must not include "low" in allowed_efforts`);
      }
      if (ag.model === "haiku") {
        check(
          ag.effort !== "low" && (!Array.isArray(ag.allowed_efforts) || !ag.allowed_efforts.includes("low")),
          `agents.${aName} (haiku) must not allow "low" effort`
        );
        check(ag.autoCompactWindow === 100000, `agents.${aName} (haiku) must set autoCompactWindow: 100000`);
      }
      if (hasOwn(ag, "autoCompactWindow") && ag.autoCompactWindow !== null && ag.autoCompactWindow !== undefined) {
        check(
          typeof ag.autoCompactWindow === "number" &&
            Number.isInteger(ag.autoCompactWindow) &&
            ag.autoCompactWindow >= 100000 &&
            ag.autoCompactWindow <= 1000000,
          `agents.${aName}.autoCompactWindow must be an integer in 100000..1000000 (got ${JSON.stringify(ag.autoCompactWindow)})`
        );
      }
      check(
        Number.isInteger(ag.autoCompactWindow),
        `agents.${aName}.autoCompactWindow must be set so no subagent climbs to the ~1M model limit before compacting`
      );
      if (hasOwn(ag, "color") && ag.color !== null && ag.color !== undefined) {
        check(
          typeof ag.color === "string" && /^[a-z0-9-]+$/i.test(ag.color),
          `agents.${aName}.color must match /^[a-z0-9-]+$/i (got ${JSON.stringify(ag.color)})`
        );
      }
      if (ag.readonly) {
        check(Array.isArray(ag.tools) && ag.tools.length > 0, `readonly agent ${aName} must declare explicit tools`);
        check(
          Array.isArray(ag.disallowedTools) &&
            ag.disallowedTools.includes("Write") &&
            ag.disallowedTools.includes("Edit"),
          `readonly agent ${aName} must include Write and Edit in disallowedTools`
        );
      }
      if (ag.model === "fable") {
        check(
          ag.pro_fallback_model && ag.pro_fallback_model !== "fable" && modelsSet.has(ag.pro_fallback_model),
          `fable agent ${aName} must define non-fable pro_fallback_model`
        );
        check(validCodingEfforts.has(ag.pro_fallback_effort), `fable agent ${aName} must define valid pro_fallback_effort`);
      }
    }
  }

  // Pipelines (exact 5)
  check(isPlainObject(inputs.pipelines), "missing pipelines");
  if (isPlainObject(inputs.pipelines)) {
    const plKeys = Object.keys(inputs.pipelines);
    check(
      plKeys.length === EXPECTED_PIPELINES.length && EXPECTED_PIPELINES.every((p) => hasOwn(inputs.pipelines, p)),
      `pipelines must contain exact 5 pipelines: ${EXPECTED_PIPELINES.join(", ")}`
    );
    for (const plId of EXPECTED_PIPELINES) {
      const pl = inputs.pipelines[plId];
      check(isPlainObject(pl), `pipelines.${plId} must be a plain object`);
      if (!isPlainObject(pl)) continue;
      check(isNonEmptyString(pl.name), `pipelines.${plId}.name must be a non-empty string`);
      check(isNonEmptyString(pl.trigger), `pipelines.${plId}.trigger must be a non-empty string`);
      check(isNonEmptyString(pl.handoff_hygiene), `pipelines.${plId}.handoff_hygiene must be a non-empty string`);
      const minSteps = PIPELINE_MIN_STEPS[plId] || 2;
      check(
        Array.isArray(pl.steps) && pl.steps.length >= minSteps,
        `pipelines.${plId}.steps must have >= ${minSteps} steps (got ${Array.isArray(pl.steps) ? pl.steps.length : typeof pl.steps})`
      );
      if (Array.isArray(pl.steps)) {
        for (let sIdx = 0; sIdx < pl.steps.length; sIdx++) {
          const st = pl.steps[sIdx];
          check(isPlainObject(st), `pipelines.${plId}.steps[${sIdx}] must be a plain object`);
          if (!isPlainObject(st)) continue;
          check(isNonEmptyString(st.phase), `pipelines.${plId}.steps[${sIdx}].phase must be a non-empty string`);
          check(typeof st.output === "string", `pipelines.${plId}.steps[${sIdx}].output must be a string`);
          if (st.agent !== null) {
            check(
              typeof st.agent === "string" && isPlainObject(inputs.agents) && hasOwn(inputs.agents, st.agent),
              `pipelines.${plId}.${st.phase} references unknown agent "${st.agent}"`
            );
          }
          check(
            isPlainObject(st.model_by_profile),
            `pipelines.${plId}.${st.phase}.model_by_profile must be a plain object`
          );
          check(
            isPlainObject(st.effort_by_profile),
            `pipelines.${plId}.${st.phase}.effort_by_profile must be a plain object`
          );
          for (const prof of EXPECTED_PROFILES) {
            const m = isPlainObject(st.model_by_profile) ? st.model_by_profile[prof] : undefined;
            const e = isPlainObject(st.effort_by_profile) ? st.effort_by_profile[prof] : undefined;
            check(modelsSet.has(m), `pipelines.${plId}.${st.phase} invalid model "${m}" for profile "${prof}"`);
            check(validCodingEfforts.has(e), `pipelines.${plId}.${st.phase} invalid effort "${e}" for profile "${prof}"`);
            if (prof === "pro") {
              check(m !== "fable", `pipelines.${plId}.${st.phase} must not route to fable on pro`);
            }
            if (m === "opus" && e === "low") {
              check(st.escalation_pass1 === true, `pipelines.${plId}.${st.phase} uses opus/low without escalation_pass1: true`);
            }
            if (m === "haiku" && e === "low") {
              check(false, `pipelines.${plId}.${st.phase} must not use haiku/low`);
            }
            if (plId === "multi_window_digest") {
              check(m !== "haiku", `pipelines.multi_window_digest.${st.phase} must never use haiku`);
            }
            if (prof === "lean" && m === "fable") {
              check(
                Array.isArray(st.confirm_on_profiles) && st.confirm_on_profiles.includes("lean"),
                `pipelines.${plId}.${st.phase} uses fable on lean without "lean" in confirm_on_profiles`
              );
            }
          }
          if (hasOwn(st, "confirm_on_profiles") && st.confirm_on_profiles !== null && st.confirm_on_profiles !== undefined) {
            check(
              Array.isArray(st.confirm_on_profiles) &&
                st.confirm_on_profiles.every((p) => typeof p === "string" && EXPECTED_PROFILES.includes(p)),
              `pipelines.${plId}.${st.phase}.confirm_on_profiles must be an array of valid profile names`
            );
          }
          if (
            hasOwn(st, "confirm_on_fable_escalation") &&
            st.confirm_on_fable_escalation !== null &&
            st.confirm_on_fable_escalation !== undefined
          ) {
            check(
              Array.isArray(st.confirm_on_fable_escalation) &&
                st.confirm_on_fable_escalation.every((p) => typeof p === "string" && EXPECTED_PROFILES.includes(p)),
              `pipelines.${plId}.${st.phase}.confirm_on_fable_escalation must be an array of valid profile names`
            );
          }
        }
      }
      check(Array.isArray(pl.evidence), `pipelines.${plId}.evidence must be an array`);
      if (Array.isArray(pl.evidence)) {
        for (const cit of pl.evidence) {
          // pipelines.*.evidence allows qualitative section citations on active CSV sources (e.g. Opus SC §8.12)
          checkCitation(cit, `pipelines.${plId}.evidence`, false);
        }
      }
    }
  }

  // Classes (exact 12 matching class_order 1-to-1)
  const validTemperaments = new Set(["mechanical", "provable", "judgment"]);
  check(
    Array.isArray(inputs.class_order) &&
      inputs.class_order.length === EXPECTED_CLASSES.length &&
      EXPECTED_CLASSES.every((c, i) => inputs.class_order[i] === c),
    `class_order must equal ${JSON.stringify(EXPECTED_CLASSES)}`
  );
  check(isPlainObject(inputs.classes), "missing classes");
  if (isPlainObject(inputs.classes) && Array.isArray(inputs.class_order)) {
    const cKeys = Object.keys(inputs.classes);
    check(
      cKeys.length === EXPECTED_CLASSES.length && EXPECTED_CLASSES.every((c) => hasOwn(inputs.classes, c)),
      `classes must match class_order 1-to-1 (${EXPECTED_CLASSES.join(", ")})`
    );
    const canonicalModelRank = (m) => (hasOwn(CANONICAL_MODEL_RANK, m) ? CANONICAL_MODEL_RANK[m] : 0);
    const canonicalEffortRank = (e) => (hasOwn(CANONICAL_EFFORT_RANK, e) ? CANONICAL_EFFORT_RANK[e] : 0);

    for (const clsName of EXPECTED_CLASSES) {
      const cls = inputs.classes[clsName];
      check(isPlainObject(cls), `classes.${clsName} must be a plain object`);
      if (!isPlainObject(cls)) continue;
      check(validTemperaments.has(cls.temperament), `classes.${clsName}.temperament invalid (${cls.temperament})`);
      check(isNonEmptyString(cls.task), `classes.${clsName}.task must be a non-empty string`);
      check(isNonEmptyString(cls.help), `classes.${clsName}.help must be a non-empty string`);
      check(isNonEmptyString(cls.reason), `classes.${clsName}.reason must be a non-empty string`);
      if (cls.delegate !== null) {
        check(
          typeof cls.delegate === "string" && isPlainObject(inputs.agents) && hasOwn(inputs.agents, cls.delegate),
          `classes.${clsName}.delegate references unknown agent "${cls.delegate}"`
        );
      }
      if (hasOwn(cls, "verify_delegate") && cls.verify_delegate !== null) {
        check(
          typeof cls.verify_delegate === "string" &&
            isPlainObject(inputs.agents) &&
            hasOwn(inputs.agents, cls.verify_delegate),
          `classes.${clsName}.verify_delegate references unknown agent "${cls.verify_delegate}"`
        );
      }
      if (cls.delegate !== null && isPlainObject(inputs.agents) && isPlainObject(inputs.agents[cls.delegate])) {
        const delAg = inputs.agents[cls.delegate];
        if (SEMANTIC_FORBID_HAIKU_CLASSES.includes(clsName)) {
          check(delAg.model !== "haiku", `semantic class ${clsName}.delegate "${cls.delegate}" must not use haiku`);
        }
        if (clsName === "risky") {
          check(
            canonicalModelRank(delAg.model) >= CANONICAL_MODEL_RANK.opus &&
              canonicalEffortRank(delAg.effort) >= CANONICAL_EFFORT_RANK.high,
            `classes.risky.delegate "${cls.delegate}" must be >= opus/high (got ${delAg.model}/${delAg.effort})`
          );
        }
      }
      if (cls.pipeline !== null) {
        check(
          typeof cls.pipeline === "string" && isPlainObject(inputs.pipelines) && hasOwn(inputs.pipelines, cls.pipeline),
          `classes.${clsName}.pipeline unknown ("${cls.pipeline}")`
        );
      }
      if (hasOwn(cls, "legacy_aliases") && cls.legacy_aliases !== null && cls.legacy_aliases !== undefined) {
        check(
          Array.isArray(cls.legacy_aliases) &&
            cls.legacy_aliases.every((a) => isNonEmptyString(a)),
          `classes.${clsName}.legacy_aliases must be an array of non-empty strings`
        );
      }

      check(isPlainObject(cls.start), `classes.${clsName}.start must be a plain object`);
      check(isPlainObject(cls.checked_start), `classes.${clsName}.checked_start must be a plain object`);
      check(isPlainObject(cls.ladder), `classes.${clsName}.ladder must be a plain object`);

      for (const prof of EXPECTED_PROFILES) {
        const st = isPlainObject(cls.start) ? cls.start[prof] : undefined;
        const cs = isPlainObject(cls.checked_start) ? cls.checked_start[prof] : undefined;
        const lad = isPlainObject(cls.ladder) ? cls.ladder[prof] : undefined;
        check(Array.isArray(st) && st.length === 2, `classes.${clsName}.start.${prof} invalid`);
        check(Array.isArray(cs) && cs.length === 2, `classes.${clsName}.checked_start.${prof} invalid`);
        check(Array.isArray(lad) && lad.length >= 1, `classes.${clsName}.ladder.${prof} invalid`);
        if (Array.isArray(st) && Array.isArray(lad) && lad.length >= 1) {
          check(samePair(st, lad[0]), `classes.${clsName}.start.${prof} must equal ladder.${prof}[0]`);
        }

        const checkSlot = (pair, slotName) => {
          if (!Array.isArray(pair) || pair.length !== 2) return;
          const [m, e] = pair;
          check(modelsSet.has(m), `classes.${clsName}.${slotName} invalid model "${m}"`);
          check(validCodingEfforts.has(e), `classes.${clsName}.${slotName} invalid effort "${e}" (max forbidden on ladders)`);
          if (prof === "pro") check(m !== "fable", `classes.${clsName}.${slotName} must not use fable on pro`);
          check(!(m === "opus" && e === "low"), `classes.${clsName}.${slotName} must not use opus/low`);
          if (m === "haiku" && e === "low") {
            check(
              clsName === "quick" && slotName.startsWith("checked_start"),
              `classes.${clsName}.${slotName} must not use haiku/low (allowed only in quick.checked_start)`
            );
          }
          if (SEMANTIC_FORBID_HAIKU_CLASSES.includes(clsName)) {
            check(m !== "haiku", `semantic class ${clsName}.${slotName} must forbid haiku`);
          }
          if (clsName === "risky") {
            check(
              canonicalModelRank(m) >= CANONICAL_MODEL_RANK.opus &&
                canonicalEffortRank(e) >= CANONICAL_EFFORT_RANK.high,
              `classes.risky.${slotName} must be >= opus/high (got ${m}/${e})`
            );
          }
        };

        checkSlot(st, `start.${prof}`);
        checkSlot(cs, `checked_start.${prof}`);
        if (Array.isArray(lad)) {
          for (let k = 0; k < lad.length; k++) {
            check(
              Array.isArray(lad[k]) && lad[k].length === 2,
              `classes.${clsName}.ladder.${prof}[${k}] must be a [model, effort] pair`
            );
            checkSlot(lad[k], `ladder.${prof}[${k}]`);
          }
        }
      }

      if (SEMANTIC_FORBID_HAIKU_CLASSES.includes(clsName)) {
        check(cls.forbid_haiku === true, `classes.${clsName}.forbid_haiku must be true`);
      }
      if (clsName === "debug") {
        check(cls.delegate === null, "classes.debug.delegate must be null");
        check(cls.verify_delegate === "runner", 'classes.debug.verify_delegate must be "runner"');
      }
      if (clsName === "risky") {
        check(cls.no_step_down === true, "classes.risky.no_step_down must be true");
        check(cls.plan_first === true, "classes.risky.plan_first must be true");
        check(cls.ask_on_haiku_or_sonnet === true, "classes.risky.ask_on_haiku_or_sonnet must be true");
      }
      if (clsName === "review") {
        check(cls.not_below_author === true, "classes.review.not_below_author must be true");
        check(
          typeof cls.max_review_rounds === "number" &&
            Number.isInteger(cls.max_review_rounds) &&
            cls.max_review_rounds >= 1,
          "classes.review.max_review_rounds must be a positive integer"
        );
      }

      check(
        Array.isArray(cls.benchmarks) && cls.benchmarks.length > 0,
        `classes.${clsName}.benchmarks must be a non-empty array`
      );
      if (Array.isArray(cls.benchmarks)) {
        for (const cit of cls.benchmarks) {
          checkCitation(cit, `classes.${clsName}.benchmarks`, true);
        }
      }
    }
  }

  // Rules validation
  check(isPlainObject(inputs.rules), "missing rules");
  if (isPlainObject(inputs.rules)) {
    for (const rKey of EXPECTED_RULE_KEYS) {
      const r = inputs.rules[rKey];
      check(isPlainObject(r), `rules.${rKey} must be a plain object`);
      if (!isPlainObject(r)) continue;
      check(isNonEmptyString(r.ask), `rules.${rKey}.ask must be a non-empty string`);
      check(isNonEmptyString(r.then), `rules.${rKey}.then must be a non-empty string`);
      check(isNonEmptyString(r.why), `rules.${rKey}.why must be a non-empty string`);
    }
    if (isPlainObject(inputs.rules.small_bug)) {
      check(
        isFiniteNumber(inputs.rules.small_bug.max_code_lines) && inputs.rules.small_bug.max_code_lines > 0,
        "rules.small_bug.max_code_lines must be a positive finite number"
      );
      check(
        typeof inputs.rules.small_bug.as === "string" && expectedClassesSet.has(inputs.rules.small_bug.as),
        `rules.small_bug.as must reference a valid class (got ${JSON.stringify(inputs.rules.small_bug.as)})`
      );
    }
    if (isPlainObject(inputs.rules.named_effort)) {
      check(inputs.rules.named_effort.floor_class === "risky", 'rules.named_effort.floor_class must be "risky"');
    }
    if (isPlainObject(inputs.rules.unblock_escalation)) {
      check(
        isFiniteNumber(inputs.rules.unblock_escalation.max_failed_attempts) &&
          inputs.rules.unblock_escalation.max_failed_attempts >= 1,
        "rules.unblock_escalation.max_failed_attempts must be >= 1"
      );
    }
  }

  // Orchestrator validation
  check(isPlainObject(inputs.orchestrator), "missing orchestrator");
  if (isPlainObject(inputs.orchestrator)) {
    check(isNonEmptyString(inputs.orchestrator.single_loop_rule), "orchestrator.single_loop_rule must be a non-empty string");
    check(
      isNonEmptyString(inputs.orchestrator.advisor_fallback_note),
      "orchestrator.advisor_fallback_note must be a non-empty string"
    );
    check(isNonEmptyString(inputs.orchestrator.keyword_on), "orchestrator.keyword_on must be a non-empty string");
    check(isNonEmptyString(inputs.orchestrator.keyword_off), "orchestrator.keyword_off must be a non-empty string");
    const roles = inputs.orchestrator.roles;
    check(isPlainObject(roles), "orchestrator.roles must map every session model to its orchestrator role");
    if (isPlainObject(roles)) {
      for (const mKey of EXPECTED_MODELS) {
        const r = roles[mKey];
        check(isPlainObject(r), `orchestrator.roles.${mKey} missing`);
        if (!isPlainObject(r)) continue;
        check(typeof r.orchestrates === "boolean", `orchestrator.roles.${mKey}.orchestrates must be boolean`);
        check(isNonEmptyString(r.role), `orchestrator.roles.${mKey}.role must be a non-empty string`);
        check(Array.isArray(r.playbooks) && r.playbooks.every((pb) => EXPECTED_PIPELINES.includes(pb)), `orchestrator.roles.${mKey}.playbooks must list known playbooks`);
        check(Array.isArray(r.handles) && r.handles.every((c) => EXPECTED_CLASSES.includes(c)), `orchestrator.roles.${mKey}.handles must list known classes`);
        check(r.orchestrates || r.playbooks.length === 0, `orchestrator.roles.${mKey} does not orchestrate, so it must run no playbooks`);
      }
      check(roles.haiku && roles.haiku.orchestrates === false, "orchestrator.roles.haiku must not orchestrate (Sonnet is the orchestrator floor)");
      check(
        roles.opus && Array.isArray(roles.opus.playbooks) && EXPECTED_PIPELINES.every((pb) => roles.opus.playbooks.includes(pb)),
        "orchestrator.roles.opus must run every playbook"
      );
    }
    const esc = inputs.orchestrator.escalation;
    check(isPlainObject(esc), "orchestrator.escalation missing");
    if (isPlainObject(esc)) {
      check(Number.isInteger(esc.failed_checks_to_climb) && esc.failed_checks_to_climb >= 1, "orchestrator.escalation.failed_checks_to_climb must be a positive integer");
      check(Array.isArray(esc.climb_order) && esc.climb_order.length >= 2 && esc.climb_order.every((a) => EXPECTED_AGENTS.includes(a)), "orchestrator.escalation.climb_order must list known agents");
      for (const k of ["at_turn_start", "climb_rule", "unchecked_review_rule", "risky_rule"]) {
        check(isNonEmptyString(esc[k]), `orchestrator.escalation.${k} must be a non-empty string`);
      }
      const hu = esc.hand_up;
      check(isPlainObject(hu) && isPlainObject(hu.targets), "orchestrator.escalation.hand_up.targets missing");
      if (isPlainObject(hu) && isPlainObject(hu.targets)) {
        for (const [cls, agent] of Object.entries(hu.targets)) {
          check(Boolean(inputs.classes && inputs.classes[cls]), `orchestrator.escalation.hand_up: unknown class "${cls}"`);
          check(agent === "general-purpose" || EXPECTED_AGENTS.includes(agent), `orchestrator.escalation.hand_up: unknown agent "${agent}" for "${cls}"`);
        }
      }
    }
    const ho = inputs.orchestrator.handoff;
    check(isPlainObject(ho) && isNonEmptyString(ho.rule) && isNonEmptyString(ho.file_hint), "orchestrator.handoff needs rule and file_hint");
  }

  // Context-budget validation
  const ctx = inputs.context;
  check(isPlainObject(ctx), "missing context block");
  if (isPlainObject(ctx)) {
    check(Number.isInteger(ctx.main_session_window) && ctx.main_session_window >= 100000 && ctx.main_session_window <= 1000000, "context.main_session_window must be 100000..1000000");
    check(isNonEmptyString(ctx.main_session_command) && ctx.main_session_command.includes(String(ctx.main_session_window)), "context.main_session_command must name context.main_session_window");
    check(Number.isInteger(ctx.digest_shard_max_tokens) && ctx.digest_shard_max_tokens > 0, "context.digest_shard_max_tokens must be a positive integer");
    check(
      inputs.agents && inputs.agents.digester && ctx.digest_shard_max_tokens < inputs.agents.digester.autoCompactWindow,
      "context.digest_shard_max_tokens must stay below the digester's autoCompactWindow so a shard never compacts mid-read"
    );
    check(isNonEmptyString(ctx.milestone_handoff_rule) && isNonEmptyString(ctx.compaction_note), "context needs milestone_handoff_rule and compaction_note");
  }

  // Risk tripwire validation (the hook's only prompt reading)
  const rt = inputs.risk_tripwire;
  check(isPlainObject(rt), "missing risk_tripwire block");
  if (isPlainObject(rt)) {
    check(isFiniteNumber(rt.threshold) && rt.threshold > 0, "risk_tripwire.threshold must be a positive number");
    const w = rt.weights || {};
    for (const k of ["explicit", "destructive", "changing", "per_object", "max_objects"]) {
      check(isFiniteNumber(w[k]) && w[k] > 0, `risk_tripwire.weights.${k} must be a positive number`);
    }
    check(w.explicit >= rt.threshold, "risk_tripwire.weights.explicit must reach the threshold on its own");
    const pats = { explicit: rt.explicit, destructive_actions: rt.destructive_actions, changing_actions: rt.changing_actions, high_stakes_objects: rt.high_stakes_objects };
    for (const [k, v] of Object.entries(pats)) {
      const src = Array.isArray(v) ? v.join("|") : v;
      check(isNonEmptyString(src), `risk_tripwire.${k} must be a non-empty pattern`);
      if (isNonEmptyString(src)) {
        try { new RegExp(src, "gi"); } catch (e) { check(false, `risk_tripwire.${k} does not compile: ${e.message}`); }
      }
    }
  }

  // Full constraints validation (all 4 sub-objects)
  check(isPlainObject(inputs.constraints), "missing constraints");
  if (isPlainObject(inputs.constraints)) {
    const cs = inputs.constraints.standalone_skill;
    check(isPlainObject(cs), "missing constraints.standalone_skill");
    if (isPlainObject(cs)) {
      check(
        Array.isArray(cs.allowed_frontmatter_keys) &&
          cs.allowed_frontmatter_keys.length > 0 &&
          cs.allowed_frontmatter_keys.every((k) => isNonEmptyString(k)),
        "constraints.standalone_skill.allowed_frontmatter_keys must be a non-empty string array"
      );
      check(
        Array.isArray(cs.forbidden_name_substrings) &&
          cs.forbidden_name_substrings.every((k) => isNonEmptyString(k)),
        "constraints.standalone_skill.forbidden_name_substrings must be a string array"
      );
      check(isNonEmptyString(cs.name_regex), "constraints.standalone_skill.name_regex must be a non-empty string");
      if (isNonEmptyString(cs.name_regex)) {
        try {
          new RegExp(cs.name_regex);
        } catch {
          check(false, `constraints.standalone_skill.name_regex is not a valid regex (${JSON.stringify(cs.name_regex)})`);
        }
      }
      check(isNonEmptyString(cs.exact_filename), "constraints.standalone_skill.exact_filename must be a non-empty string");
      for (const nf of [
        "name_max_chars",
        "description_max_chars_claude_ai",
        "description_max_chars_api",
        "body_max_lines",
        "body_max_tokens",
        "zip_max_files",
        "zip_max_uncompressed_bytes",
      ]) {
        check(
          isFiniteNumber(cs[nf]) && cs[nf] > 0,
          `constraints.standalone_skill.${nf} must be a positive finite number`
        );
      }
    }

    const cp = inputs.constraints.claude_code_plugin_skill;
    check(isPlainObject(cp), "missing constraints.claude_code_plugin_skill");
    if (isPlainObject(cp)) {
      for (const nf of [
        "listing_desc_plus_when_to_use_max_chars",
        "body_max_lines",
        "body_max_tokens",
        "post_compaction_max_tokens_per_skill",
        "post_compaction_max_tokens_total",
      ]) {
        check(
          isFiniteNumber(cp[nf]) && cp[nf] > 0,
          `constraints.claude_code_plugin_skill.${nf} must be a positive finite number`
        );
      }
    }

    const ca = inputs.constraints.claude_code_subagent;
    check(isPlainObject(ca), "missing constraints.claude_code_subagent");
    if (isPlainObject(ca)) {
      check(ca.frontmatter_case === "camelCase", 'constraints.claude_code_subagent.frontmatter_case must be "camelCase"');
      check(
        ca.min_auto_compact_window === 100000,
        "constraints.claude_code_subagent.min_auto_compact_window must be 100000"
      );
      check(
        isFiniteNumber(ca.max_nesting_depth) && ca.max_nesting_depth > 0,
        "constraints.claude_code_subagent.max_nesting_depth must be a positive finite number"
      );
      check(
        isFiniteNumber(ca.max_concurrent_subagents) && ca.max_concurrent_subagents > 0,
        "constraints.claude_code_subagent.max_concurrent_subagents must be a positive finite number"
      );
      check(
        typeof ca.require_non_fork_subagent_type_for_routing === "boolean",
        "constraints.claude_code_subagent.require_non_fork_subagent_type_for_routing must be boolean"
      );
    }

    const hc = inputs.constraints.claude_code_hooks;
    check(isPlainObject(hc), "missing constraints.claude_code_hooks");
    if (isPlainObject(hc)) {
      check(hc.pre_tool_use_matcher === "Agent|Task", 'constraints.claude_code_hooks.pre_tool_use_matcher must be "Agent|Task"');
      check(hc.forbid_pre_tool_use_bash === true, "constraints.claude_code_hooks.forbid_pre_tool_use_bash must be true");
      check(hc.forbid_pre_tool_use_write_edit === true, "constraints.claude_code_hooks.forbid_pre_tool_use_write_edit must be true");
      check(isNonEmptyString(hc.why), "constraints.claude_code_hooks.why must be a non-empty string");
    }
  }

  return errors;
}

// ============================================================================
// BUILD POLICY.JSON (SCHEMA V3 + ADDITIVE TRUST_WEIGHTS + DATA-DRIVEN GUARD_RULES)
// ============================================================================
function buildPolicyJson(inputs, csvSummary, bySourceBench, sourceRegistry) {
  // Build cited_benchmarks summary from all class citations
  const citedBenchmarks = {};
  const allClassCitations = [];
  for (const clsName of inputs.class_order) {
    for (const cit of inputs.classes[clsName].benchmarks || []) {
      if (typeof cit !== "string") continue;
      if (!hasOwn(citedBenchmarks, cit)) {
        allClassCitations.push(cit);
        const sepIdx = cit.indexOf(":");
        const source = sepIdx === -1 ? cit.trim() : cit.slice(0, sepIdx).trim();
        const bench = sepIdx === -1 ? "" : cit.slice(sepIdx + 1).trim();
        const rows = bySourceBench.get(`${source}:::${bench}`) || [];
        const srcEntry = sourceRegistry.get(source);
        const metrics = [...new Set(rows.map((r) => r.metric))].sort(cmpCodepoint);
        citedBenchmarks[cit] = {
          source,
          grade: srcEntry ? srcEntry.grade : rows[0]?.grade || "unknown",
          in_csv: rows.length > 0,
          row_count: rows.length,
          metrics,
        };
      }
    }
  }

  // Derive class_aliases directly from classes.*.legacy_aliases
  const classAliases = {};
  for (const clsName of inputs.class_order) {
    const aliases = Array.isArray(inputs.classes[clsName].legacy_aliases)
      ? inputs.classes[clsName].legacy_aliases
      : [];
    for (const al of aliases) {
      classAliases[al] = clsName;
    }
  }

  // Normalize all 12 classes with explicit verify_delegate & optional fields
  const sanitizeLegacyProse = (s) =>
    String(s).replace(/\bv0\.3\.0(?:'s)?\b/gi, (m) => (m.endsWith("'s") ? "the legacy" : "the legacy release"));

  const resolvedClasses = {};
  for (const clsName of inputs.class_order) {
    const c = inputs.classes[clsName];
    resolvedClasses[clsName] = {
      temperament: c.temperament,
      task: c.task,
      help: c.help,
      reason: sanitizeLegacyProse(c.reason),
      start: c.start,
      checked_start: c.checked_start,
      ladder: c.ladder,
      delegate: c.delegate ?? null,
      verify_delegate: hasOwn(c, "verify_delegate") ? c.verify_delegate : null,
      pipeline: c.pipeline ?? null,
      plan_first: Boolean(c.plan_first),
      no_step_down: Boolean(c.no_step_down),
      not_below_author: Boolean(c.not_below_author),
      forbid_haiku: Boolean(c.forbid_haiku),
      legacy_aliases: Array.isArray(c.legacy_aliases) ? c.legacy_aliases.slice() : [],
      max_context_tokens: hasOwn(c, "max_context_tokens") ? c.max_context_tokens : null,
      ask_on_haiku_or_sonnet: Boolean(c.ask_on_haiku_or_sonnet),
      max_review_rounds: hasOwn(c, "max_review_rounds") ? c.max_review_rounds : null,
      note: hasOwn(c, "note") ? c.note : null,
      benchmarks: Array.isArray(c.benchmarks) ? c.benchmarks.slice() : [],
    };
  }

  // Derive guard_rules strictly from inputs (anti_patterns, agents, profiles, classes, constraints)
  const apById = new Map((inputs.anti_patterns || []).map((a) => [a.id, a]));
  const getAp = (id) => {
    const ap = apById.get(id);
    if (!ap) throw new Error(`Internal invariant error: missing validated anti_pattern "${id}"`);
    return ap;
  };

  const guardAgents = {};
  for (const aName of Object.keys(inputs.agents)) {
    const ag = inputs.agents[aName];
    guardAgents[aName] = {
      model: ag.model,
      effort: ag.effort,
      allowed_efforts: ag.allowed_efforts.slice(),
      escalation_pass1_effort: hasOwn(ag, "escalation_pass1_effort") ? ag.escalation_pass1_effort : null,
      pro_fallback_model: hasOwn(ag, "pro_fallback_model") ? ag.pro_fallback_model : null,
      pro_fallback_effort: hasOwn(ag, "pro_fallback_effort") ? ag.pro_fallback_effort : null,
      readonly: Boolean(ag.readonly),
      autoCompactWindow: ag.autoCompactWindow ?? null,
    };
  }

  const apFork = getAp("fork_subagent_routing_ignored");
  const apOpusLow = getAp("opus_low_agentic_cliff");
  const apFableMax = getAp("fable_max_coding_regression");
  const apSonnetMax = getAp("sonnet_max_token_bloat");
  const apHaikuLow = getAp("haiku_low_multistep_early_stop");
  const apHaikuSem = getAp("haiku_semantic_delegation_trap");
  const apHaiku100k = getAp("haiku_long_context_100k_cliff");
  const apMaxTok = getAp("max_tokens_16k_truncation_cliff");
  const apStepDown = getAp("step_down_without_written_spec");
  const apMidSwitch = getAp("mid_session_model_switch_cache_bust");
  const apSmallTax = getAp("small_task_subagent_overhead_tax");
  const apSafetyIpi = getAp("safety_fallback_ipi_downgrade");
  const apReviewCap = getAp("review_loop_divergence_cap");
  const apCacheTtl = getAp("subagent_cache_ttl_mismatch");

  const haikuAgents = Object.keys(inputs.agents).filter((k) => inputs.agents[k].model === "haiku");
  const nonHaikuAgents = Object.keys(inputs.agents).filter((k) => inputs.agents[k].model !== "haiku");
  const fableAgents = Object.keys(inputs.agents).filter((k) => inputs.agents[k].model === "fable");
  const forbiddenMatchers = [];
  if (inputs.constraints.claude_code_hooks.forbid_pre_tool_use_bash) forbiddenMatchers.push("Bash");
  if (inputs.constraints.claude_code_hooks.forbid_pre_tool_use_write_edit) {
    forbiddenMatchers.push("Write", "Edit");
  }

  const fableProfiles = {};
  for (const profName of EXPECTED_PROFILES) {
    const pf = inputs.profiles[profName];
    const allowed = pf.models.includes("fable");
    const entry = {
      allowed,
      auto_spawn: Boolean(pf.auto_spawn_fable),
      confirm_required: Boolean(pf.fable_confirm_required),
      fallback: allowed && !pf.fable_confirm_required
        ? null
        : {
            model: inputs.agents.architect.pro_fallback_model,
            effort: inputs.agents.architect.pro_fallback_effort,
          },
    };
    if (!allowed) {
      entry.action = "deny";
    } else if (pf.fable_confirm_required) {
      entry.action = "warn_confirm";
      entry.confirm_markers = ["fable_confirmed=true", "[fable-confirmed]", "user approved fable"];
    }
    fableProfiles[profName] = entry;
  }

  // The guard is a lookup table over (agent, model, effort). It never classifies prompt text;
  // the only text it reads is an explicit opt-in marker (escalation_pass1, math/science ceiling, fable confirmation).
  const guardRules = {
    matcher: inputs.constraints.claude_code_hooks.pre_tool_use_matcher,
    forbidden_matchers: forbiddenMatchers,
    disable_env_var: "MODEL_ROUTER_GUARD",
    allowed_models: Object.keys(inputs.models),
    valid_efforts: inputs.efforts.slice(),
    coding_excluded_efforts: inputs.excluded_coding_efforts.slice(),
    plugin_agent_prefix: "model-router:",
    builtin_agents: ["fork", "general-purpose", "explore", "plan", "claude-code-guide", "statusline-setup"],
    inherit_session_model_agents: ["general-purpose", "plan"],
    retired_agents: {
      scout: {
        action: "deny",
        reason: `The retired Haiku low-effort exploration agent is disabled due to Haiku semantic digestion failure (22M-tok 0.677 vs 0.831 F1; SWE-Atlas-QnA 33.9%). Use locator (${pairShort([inputs.agents.locator.model, inputs.agents.locator.effort])} <=${haikuCliffK(inputs)}K) for exact file/grep lookup or digester (${pairShort([inputs.agents.digester.model, inputs.agents.digester.effort])}) for >1-context codebase digestion.`,
        redirects: ["locator", "digester"],
      },
    },
    agents: guardAgents,
    fork_override: {
      anti_pattern_id: apFork.id,
      action: apFork.action,
      reason: apFork.reason,
    },
    opus_low_agentic_trap: {
      anti_pattern_id: apOpusLow.id,
      action: apOpusLow.action,
      model: apOpusLow.match.model,
      effort: apOpusLow.match.effort,
      exception: apOpusLow.exception,
      exception_markers: [
        "escalation_pass1=true",
        "escalation_pass1: true",
        "[checkable-pass1]",
        "[escalation_pass1]",
        "checkable_escalation",
      ],
      exception_ineligible_agents: ["general-purpose", "explore", "plan"],
      redirect: apOpusLow.redirect,
      reason: apOpusLow.reason,
    },
    coding_max_effort_traps: [
      {
        anti_pattern_id: apFableMax.id,
        action: apFableMax.action,
        model: apFableMax.match.model,
        effort: apFableMax.match.effort,
        exception: apFableMax.exception,
        exception_markers: [
          "explicit_user_math_science_ceiling",
          "[ceiling-math-science]",
          "frontiermath",
          "hle ceiling",
        ],
        redirect: apFableMax.redirect,
        reason: apFableMax.reason,
      },
      {
        anti_pattern_id: apSonnetMax.id,
        action: apSonnetMax.action,
        model: apSonnetMax.match.model,
        effort: apSonnetMax.match.effort,
        exception: apSonnetMax.exception,
        exception_markers: [],
        redirect: apSonnetMax.redirect,
        reason: apSonnetMax.reason,
      },
    ],
    haiku_low_multistep_trap: {
      anti_pattern_id: apHaikuLow.id,
      action: apHaikuLow.action,
      model: apHaikuLow.match.model,
      effort: apHaikuLow.match.effort,
      redirect: apHaikuLow.redirect,
      reason: apHaikuLow.reason,
    },
    haiku_mechanical_only: {
      anti_pattern_id: apHaikuSem.id,
      action: apHaikuSem.action,
      model: apHaikuSem.match.model,
      allowed_agents: haikuAgents,
      redirects: apHaikuSem.redirect,
      reason: apHaikuSem.reason,
    },
    risky_pause_guard: {
      class: "risky",
      min_model: inputs.classes.risky.start.max[0],
      min_effort: inputs.classes.risky.start.max[1],
      pause_on_session_models: ["haiku", "sonnet"],
      no_step_down: Boolean(inputs.classes.risky.no_step_down),
      plan_first: Boolean(inputs.classes.risky.plan_first),
      reason: inputs.classes.risky.reason,
    },
    fable_policy: {
      allowed_agents: fableAgents,
      allowed_efforts: inputs.efforts.filter((e) => !inputs.excluded_coding_efforts.includes(e)),
      architect_allowed_efforts: inputs.agents.architect.allowed_efforts.slice(),
      forbid_direct_file_edits: Boolean(inputs.agents.architect.readonly),
      profiles: fableProfiles,
    },
    advisories: {
      haiku_100k_cliff: {
        anti_pattern_id: apHaiku100k.id,
        threshold_tokens: inputs.models.haiku.long_context_cliff.threshold_tokens,
        required_auto_compact_window: inputs.constraints.claude_code_subagent.min_auto_compact_window,
        escalate_to: apHaiku100k.redirect,
      },
    },
  };

  return {
    schema_version: inputs.schema_version,
    version: inputs.version,
    default_profile: inputs.default_profile,
    note: "Generated deterministically by tools/build.js from evidence/routing-inputs.json (Schema v3) and evidence/points.csv. Do not edit manually; run `node tools/build.js`.",
    trust_weights: inputs.trust_weights,
    evidence_summary: {
      as_of: inputs.pricing_economics.as_of,
      points_csv_sha256: csvSummary.points_csv_sha256,
      total_rows: csvSummary.total_rows,
      sources_in_csv: csvSummary.sources_in_csv,
      sources_registered: csvSummary.sources_registered,
      benchmarks_in_csv: csvSummary.benchmarks_in_csv,
      by_grade: csvSummary.by_grade,
      non_vendor_pct: csvSummary.non_vendor_pct,
      with_cost_rows: csvSummary.with_cost_rows,
      cited_benchmarks: citedBenchmarks,
    },
    models: inputs.models,
    efforts: inputs.efforts,
    effort_ranks: inputs.effort_ranks,
    excluded_coding_efforts: inputs.excluded_coding_efforts,
    excluded_coding_efforts_why: inputs.excluded_coding_efforts_why,
    pricing_economics: inputs.pricing_economics,
    profiles: inputs.profiles,
    class_order: inputs.class_order,
    class_aliases: classAliases,
    classes: resolvedClasses,
    pipelines: inputs.pipelines,
    agents: inputs.agents,
    rules: inputs.rules,
    orchestrator: {
      ...inputs.orchestrator,
      single_loop_rule: String(inputs.orchestrator.single_loop_rule).replace(
        /passive\s+'workers do the rest'\s+delegation/i,
        "passive blanket-worker delegation"
      ),
    },
    context: inputs.context,
    risk_tripwire: inputs.risk_tripwire,
    anti_patterns: inputs.anti_patterns,
    constraints: inputs.constraints,
    guard_rules: guardRules,
  };
}

// ============================================================================
// BUILD SESSION CARDS (SessionStart / PostModelSwitch context, one per profile)
// ============================================================================

/**
 * Pre-render the routing card for every profile so router.js only has to add
 * the "This session" line. The card is the whole routing contract Claude reads:
 * Claude places the task itself; the hook no longer classifies prompts.
 */
/** One line naming where a session below a class's start tier hands that class, per profile. */
function handUpText(src, prof, pre) {
  const hu = src.orchestrator && src.orchestrator.escalation && src.orchestrator.escalation.hand_up;
  if (!hu || !hu.targets) return "";
  const lab = (m, e) => `${src.models[m] ? src.models[m].label : m} · ${e}`;
  const allowed = new Set(((src.profiles || {})[prof] || {}).models || Object.keys(src.models));
  const groups = new Map();
  for (const [cls, agent] of Object.entries(hu.targets)) {
    let t;
    if (agent === "general-purpose") {
      const st = (src.classes[cls].start || {})[prof] || src.classes[cls].start.max;
      const pair = allowed.has(st[0]) ? st : ["opus", "high"];
      t = `general-purpose (omit subagent_type; model ${pair[0]}, effort ${pair[1]})`;
    } else {
      const ag = src.agents[agent];
      const pair = prof === "pro" && ag.pro_fallback_model ? [ag.pro_fallback_model, ag.pro_fallback_effort || ag.effort] : [ag.model, ag.effort];
      t = `${pre}${agent} (${lab(pair[0], pair[1])}${prof === "lean" && pair[0] === "fable" ? ", confirm first" : ""})`;
    }
    if ((hu.ask_first || []).includes(cls)) t = `ask first, then ${t}`;
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(cls);
  }
  return `Hand-up targets (pass the prompt verbatim): ${[...groups].map(([t, c]) => `${c.join(", ")} → ${t}`).join("; ")}.`;
}

function buildSessionCards(policy) {
  const lab = (m, e) => {
    const base = policy.models[m] ? policy.models[m].label : m;
    return e ? `${base} · ${e}` : base;
  };
  const LP = p => lab(p[0], p[1]);
  const eq = (x, y) => x[0] === y[0] && x[1] === y[1];
  const pick = (obj, prof) => (obj && (obj[prof] || obj.max)) || null;
  const models = policy.models;
  const o = policy.orchestrator || {};
  const ctx = policy.context || {};
  const sub = (policy.pricing_economics && policy.pricing_economics.subscription_vs_api_divergence) || {};
  const pre = policy.guard_rules.plugin_agent_prefix;
  const priority = ["risky", "debug", "architecture", "digest", "implement", "review", "research", "edit", "write", "lookup", "quick"];

  const row = (cls, prof) => {
    const e = policy.classes[cls];
    const allowed = new Set(policy.profiles[prof].models);
    const fbk = policy.guard_rules.fable_policy.profiles[prof].fallback || { model: "opus", effort: "high" };
    const fit = p => (allowed.has(p[0]) ? [...p] : [fbk.model, fbk.effort]);
    const start = fit(pick(e.start, prof));
    const checked = fit(pick(e.checked_start, prof) || start);
    const ladder = (pick(e.ladder, prof) || [start]).filter(p => allowed.has(p[0]));
    const i = ladder.findIndex(p => eq(p, start));
    return { e, start, checked, climb: i >= 0 ? ladder.slice(i + 1) : ladder.filter(p => !eq(p, start)) };
  };

  const cards = {};
  for (const prof of Object.keys(policy.profiles)) {
    const profObj = policy.profiles[prof];
    const allowed = new Set(profObj.models);
    const groups = new Map();
    for (const cls of policy.class_order.filter(k => k !== "unsure")) {
      const { e, start, checked, climb } = row(cls, prof);
      let t = LP(start) + (eq(start, checked) ? "" : ` (${LP(checked)} with a cheap check)`);
      if (e.plan_first) t += ", plan first";
      if (e.no_step_down) t += ", never lower";
      if (climb.length) t += `, then ${climb.map(LP).join(" → ")}`;
      if (e.not_below_author) t += ", never below author tier";
      if (e.max_review_rounds) t += `, <=${e.max_review_rounds} rounds`;
      if (e.max_context_tokens) t += `, <=${Math.round(e.max_context_tokens / 1000)}K`;
      if (!groups.has(t)) groups.set(t, []);
      groups.get(t).push(`${cls} (${e.help || cls})`);
    }
    const ladders = [...groups].map(([k, v]) => `${v.join(", ")}: ${k}`).join("; ");
    const unsure = row("unsure", prof).start;
    const risky = row("risky", prof).start;

    let profLine;
    if (prof === "max") profLine = `Max/Ultra plan (~${sub.opus_vs_fable_max_headroom_ratio || 4}x Opus headroom vs Fable's ${sub.fable_weekly_cap_pct || 50}% weekly cap; fable_weight=${profObj.fable_weight}x).`;
    else if (prof === "api") profLine = `Direct API plan (cache-read parity: Fable $${Number(models.fable.cache_read_per_mtok).toFixed(2)} == Opus $${Number(models.opus.cache_read_per_mtok).toFixed(2)}/MTok; fable_weight=${profObj.fable_weight}x).`;
    else if (prof === "pro") profLine = `Pro plan (no included Fable allowance; escalations cap at ${lab("opus")}; architect uses ${lab(policy.agents.architect.pro_fallback_model || "opus", policy.agents.architect.pro_fallback_effort || "high")}).`;
    else if (prof === "lean") profLine = `Lean conservation plan (fable_weight=${profObj.fable_weight}x; Fable is never spawned automatically, so confirm with the user before escalating to Fable).`;
    else if (prof === "ultra") profLine = `Ultra plan, routed exactly like max (Fable gets the same ${sub.fable_weekly_cap_pct || 50}% weekly share as on Max, so fable_weight stays ${profObj.fable_weight}x).`;
    else profLine = `${prof} plan.`;
    const provLine = prof === "pro"
      ? `${lab("opus")} does provable, checkable engineering (building from specs, multi-file builds, test harnesses, audits). Pro has no Fable tier, so use ${lab("opus")} high or xhigh for architectural judgment and for breaking stuck loops.`
      : `${lab("opus")} does provable, checkable engineering (building from specs, multi-file builds, test harnesses, audits; ~${sub.opus_vs_fable_max_headroom_ratio || 4}x Max headroom). ${lab("fable")} does judgment that no test can check (architecture, creative or UI taste, blind-spot audits) and breaks stuck Opus loops.`;

    const R = policy.rules;
    const rules = [];
    if (R.small_bug) rules.push(`${R.small_bug.ask} ${String(R.small_bug.then).replace("{pair}", LP(row(R.small_bug.as, prof).start))}`);
    if (R.named_effort) rules.push(`${R.named_effort.ask} ${String(R.named_effort.then).replace("{where}", "the start model of that kind of work").replace("{floor}", LP(row(R.named_effort.floor_class || "risky", prof).start))}`);
    if (R.unblock_escalation) rules.push(`${R.unblock_escalation.ask} ${prof === "pro" ? String(R.unblock_escalation.then).replace(/Fable medium\/high/gi, "Opus xhigh").replace(/Fable/gi, "Opus") : R.unblock_escalation.then}`);
    if (R.cache_preservation) rules.push(`${R.cache_preservation.ask} ${R.cache_preservation.then}`);

    const roles = Object.keys(models).filter(m => o.roles[m] && allowed.has(m)).map(m => `${lab(m)}: ${o.roles[m].role}`).join(" ");
    const caps = Object.values(policy.agents).map(a => `${a.name} ${Math.round(a.autoCompactWindow / 1000)}K`).join(", ");
    const agents = Object.values(policy.agents).map(ag => {
      const pair = prof === "pro" && ag.pro_fallback_model ? [ag.pro_fallback_model, ag.pro_fallback_effort || ag.effort] : [ag.model, ag.effort];
      const tags = [ag.readonly ? "read-only" : null, prof === "lean" && pair[0] === "fable" ? "confirm first" : null].filter(Boolean);
      return `${pre}${ag.name} (${LP(pair)}${tags.length ? ", " + tags.join(", ") : ""})`;
    }).join("; ");
    const pipes = Object.entries(policy.pipelines).map(([pid, p]) => `${pid}: ` + p.steps.map(s => {
      const who = s.agent || (s.runs_in_main_session ? "main" : s.phase);
      const pair = [(s.model_by_profile && s.model_by_profile[prof]) || "opus", (s.effort_by_profile && s.effort_by_profile[prof]) || "high"];
      return `${who}${s.optional ? "?" : ""} (${LP(pair)}${s.escalation_pass1 ? " escalation_pass1=true" : ""})`;
    }).join(" → ")).join("; ");
    const pretty = id => {
      const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/i.exec(String(id || ""));
      return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? "." + m[3] : ""}` : String(id || "");
    };
    const ofb = models.opus.safety_fallback || {};
    const ffb = models.fable.safety_fallback || {};
    const econ = Object.values(models).map(m => {
      const base = `${String(m.label).replace(/ \d.*/, "")} $${m.input_per_mtok}/$${m.output_per_mtok} (cache $${m.cache_read_per_mtok})`;
      return m.long_context_cliff ? `${base} ${m.long_context_cliff.multiplier}x >${Math.round(m.long_context_cliff.threshold_tokens / 1000)}K` : base;
    }).join("; ");
    const esc = o.escalation;
    const on = o.keyword_on || "orchestrate", off = o.keyword_off || "solo";

    const lines = [
      `model-router (plugin v${policy.version}, ${prof} plan). On every prompt, place the task yourself from the table below before you start, then act in this session's orchestrator role.`,
      `- Orchestrator roles by session model: ${roles}`,
      `- Escalation: ${esc.at_turn_start} ${handUpText(policy, prof, pre)} ${esc.climb_rule} ${esc.unchecked_review_rule} ${esc.risky_rule} Handoffs: ${o.handoff.rule}`,
      `- Context: worker autoCompactWindow caps ${caps}; digester shards <=${Math.round(ctx.digest_shard_max_tokens / 1000)}K tokens of source. Main session: ${ctx.main_session_command}. ${ctx.milestone_handoff_rule} Compaction is lossy, so scope tasks to finish before it fires.`,
      `- Profile economics: ${profLine}`,
      `- Provability: ${provLine}`,
      `- Where each kind of work starts (${prof} plan). The first pair is the start, a pair in parentheses is the start when a cheap check exists, and pairs after 'then' are climb steps: ${ladders}. Priority: ${priority.join(", ")}. Unsure: ${LP(unsure)}. Excluded from coding ladders: ${policy.excluded_coding_efforts.join(", ")} (reserve strictly for explicit user math/science ceilings).`,
      `- These questions place a task. Can the result be checked cheaply (tests, command, fact lookup)? Start on the pair in parentheses and climb on failure. ${rules.join(" ")} What does a mistake cost? Security, auth, secrets, payments, destructive migrations, live prod, legal or medical stakes make the task risky (plan first, never lower than ${LP(risky)}).`,
      `- Subagents: single-loop first for <=1-context and <40 LOC work; shard >1-context corpora flat to digester, never Haiku. Pass a named subagent_type when routing model or effort; leaving it out starts a general-purpose agent, and a fork (subagent_type "fork") always runs on this model, so never give a fork a model or effort. ${agents}.`,
      `- Five playbooks: ${pipes}. Written-spec handoff: stepping down a model tier drops preserved thinking and the prompt cache, so always hand over a self-contained written spec (goals, invariants, file contracts, verification commands).`,
      "- Spawn table (PreToolUse guard on Agent|Task, by agent, model and effort only): Haiku only on locator and runner (never digestion, research, coding, debug or review, never >100K context, 5x cliff); never Opus low outside checkable_escalation pass-1 (escalation_pass1=true); never Fable max or Sonnet max on coding; never Haiku low; never a model or effort on a fork. Built-in and third-party agents spawned without a model pass. Use 64K-128K max_tokens on Opus/Fable, never 16K.",
      "- Advisory: open with '⚙ Better on <model> · <effort>: <reason>' only when this session is mismatched and you are not delegating; say nothing when it fits; add one short summary line after delegating.",
      `- Safety fallbacks: both ${lab("opus")} and ${lab("fable")} run cyber/bio/RSI safety classifiers (cyber -> ${pretty(ofb.cyber)}, bio/RSI -> ${pretty(ofb.bio)}; Shade IPI ${ffb.shade_coding_ipi_fallback_pct}% Fable / ${ofb.shade_coding_ipi_fallback_pct}% Opus fallback hazard -> advise /config ask-each-time; vetted orgs use claude-mythos-5-2); ${lab("sonnet")} -> ${pretty(models.sonnet.safety_fallback && models.sonnet.safety_fallback.cyber) || "Sonnet 5"} cyber/RSI, bio refusal; ${lab("haiku")} -> refusal.`,
      `- Pricing ($/MTok in/out): ${econ}.`,
      `- Controls: /effort or one-turn ultrathink (xhigh; not ultracode) keeps the prompt cache; avoid mid-session /model (+42% cache-bust tax); keep 5m subagentPromptCacheTtl on fast workers. ${o.advisor_fallback_note} '${off}' turns routing off for one prompt; '${on}' turns on active selective orchestration, and '${on}' followed by the word low limits subagents to <=100K mechanical locator/runner calls.`,
    ];
    cards[prof] = lines.map(l => l.replace(/\[/g, "(").replace(/\]/g, ")"));
  }
  return cards;
}

// ============================================================================
// BUILD HOOKS.JSON
// ============================================================================
function buildHooksJson(inputs) {
  const preToolMatcher = inputs.constraints.claude_code_hooks.pre_tool_use_matcher;
  const cmdHook = [
    {
      type: "command",
      command: 'node "${CLAUDE_PLUGIN_ROOT}/scripts/router.js"',
      timeout: 10,
    },
  ];
  const obj = {
    hooks: {
      SessionStart: [
        {
          matcher: "startup|resume|clear|compact",
          hooks: cmdHook,
        },
      ],
      UserPromptSubmit: [{ hooks: cmdHook }],
      PreModelSwitch: [{ hooks: cmdHook }],
      PostModelSwitch: [{ hooks: cmdHook }],
      Stop: [{ hooks: cmdHook }],
      PreToolUse: [
        {
          matcher: preToolMatcher,
          hooks: cmdHook,
        },
      ],
    },
  };
  return JSON.stringify(obj, null, 2) + "\n";
}

// ============================================================================
// BUILD 7 SPECIALIZED CAMELCASE SUBAGENTS (plugins/model-router/agents/*.md)
// ============================================================================
function buildAgentMd(inputs, agentName) {
  const ag = inputs.agents[agentName];
  const cleanDesc = sanitizeAgentDescription(ag.description);

  const fmLines = [
    "---",
    `name: ${ag.name}`,
    `description: ${yamlQuote(cleanDesc)}`,
    `tools: ${ag.tools.join(", ")}`,
  ];
  if (Array.isArray(ag.disallowedTools) && ag.disallowedTools.length > 0) {
    fmLines.push(`disallowedTools: ${ag.disallowedTools.join(", ")}`);
  }
  fmLines.push(`model: ${ag.model}`);
  fmLines.push(`effort: ${ag.effort}`);
  if (ag.autoCompactWindow !== null && ag.autoCompactWindow !== undefined) {
    fmLines.push(`autoCompactWindow: ${ag.autoCompactWindow}`);
  }
  if (ag.color) {
    fmLines.push(`color: ${ag.color}`);
  }
  fmLines.push("---");

  const modelLabel = inputs.models[ag.model].label;
  const hCliff = inputs.models.haiku.long_context_cliff;
  const hThreshK = haikuCliffK(inputs);
  const maxRounds = inputs.classes.review.max_review_rounds;
  const locCap = inputs.rules.small_bug.max_code_lines;
  const unblockProEffort = inputs.pipelines.unblock_loop.steps[0].effort_by_profile.pro;
  const opusLbl = inputs.models.opus.label;
  const fableLbl = inputs.models.fable.label;
  const cyberFb = formatSafetyModel(inputs.models.opus.safety_fallback.cyber);
  const bioFb = formatSafetyModel(inputs.models.opus.safety_fallback.bio);

  const body = [];
  body.push(`# ${ag.name} (${modelLabel} · ${ag.effort})`);
  body.push("");

  // Role-specific operational header & guidance
  if (agentName === "architect") {
    body.push(
      `You are the read-only systems architect and unblocking specialist for unprovable judgment. Never edit files.`
    );
    body.push("");
    body.push(
      `- **Pro Account Fallback:** On Claude Pro (zero included Fable allowance), invoke this role with \`model: ${ag.pro_fallback_model}\` and \`effort: ${ag.pro_fallback_effort}\` (or \`${unblockProEffort}\` for \`unblock_loop\`).`
    );
    body.push(
      "- **Ownership & Context Framing:** Adopt a long-term codebase-owner mindset (lifts deduplication and structural cohesion), track your remaining context budget, and never treat a hard problem as impossible."
    );
  } else if (agentName === "implementer") {
    body.push(
      `You are the deep engineering builder for meticulous, verifiable, hill-climbable execution.`
    );
    body.push("");
    body.push(
      `- **Allowed Efforts:** \`${ag.allowed_efforts.join("`, `")}\`. Pass-1 \`${ag.escalation_pass1_effort}\` effort is permitted ONLY when explicitly tagged \`escalation_pass1=true\` inside \`checkable_escalation\` with a deterministic automated test oracle.`
    );
  } else if (agentName === "reviewer") {
    const diffRange = maxRounds > 1 ? `rounds 2-${maxRounds}` : "subsequent rounds";
    body.push(
      `You are the read-only adversarial code, diff, and security reviewer operating in fresh context at or above the author's model tier. Never edit source files or tests.`
    );
    body.push("");
    body.push(
      `- **Review Discipline (${maxRounds}-Round Cap):** Inspect diffs on commits (diff-only re-review on ${diffRange}), rank findings (\`BLOCKER\` / \`IMPORTANT\`, \`SHOULD-FIX\`, \`NIT\`, \`PRE-EXISTING\`) with exact \`path:line\` and concrete fixes, never repeat prior-round nits, and stop at round ${maxRounds} to escalate unresolved structural issues to \`architect\` (\`unblock_loop\`) or human review. Note BOTH ${opusLbl} and ${fableLbl} run cyber/bio safety fallbacks (\`${cyberFb}\` / \`${bioFb}\`) on untrusted security inputs.`
    );
  } else if (agentName === "digester") {
    body.push(
      `You are the read-only multi-window shard digester for \`multi_window_digest\` (>1 context window corpora ONLY; 0.831 F1 @ -31% cost under Opus vs Haiku's 0.677 F1 collapse). Never edit files or run shell commands.`
    );
  } else if (agentName === "builder") {
    body.push(
      `You are the scoped single-module builder (\`scoped_build\`) for bounded edits, small bugfixes (<${locCap} LOC), boilerplate scripts, and deterministic code migrations.`
    );
  } else if (agentName === "locator") {
    body.push(
      `You are the read-only mechanical locator capped at ${ag.autoCompactWindow} tokens (\`autoCompactWindow: ${ag.autoCompactWindow}\` prevents Haiku's ${hCliff.multiplier}x >${hThreshK}K price cliff). Pure mechanical retrieval only — never interpret architecture or summarize meaning.`
    );
  } else if (agentName === "runner") {
    body.push(
      `You are the read-only command and test runner capped at ${ag.autoCompactWindow} tokens (\`autoCompactWindow: ${ag.autoCompactWindow}\` prevents Haiku's ${hCliff.multiplier}x >${hThreshK}K price cliff). Execute commands and return verbatim results — never edit code or diagnose root causes.`
    );
  }

  body.push("");
  body.push("## Allowed Tasks");
  for (const t of ag.allow_tasks) {
    body.push(`- ${t}`);
  }
  body.push("");
  body.push("## Forbidden Tasks");
  for (const t of ag.forbid_tasks) {
    body.push(`- ${t}`);
  }
  body.push("");
  body.push("## Handoff Rule");
  body.push(ag.handoff_rule);
  body.push("");

  return fmLines.join("\n") + "\n\n" + body.join("\n");
}

// ============================================================================
// COMPACT 12-CLASS ROUTING TABLE HELPER (USED ACROSS SKILL SURFACES)
// ============================================================================
function buildCompactClassTableLines(inputs) {
  const lines = [
    "| Class | Temp | Max Start (Checked) | Max Climb | API / Pro / Lean Start | Delegate / Playbook |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const clsName of inputs.class_order) {
    const c = inputs.classes[clsName];
    const maxStart = pairShort(c.start.max);
    const maxChk = samePair(c.start.max, c.checked_start.max) ? "" : ` (${pairShort(c.checked_start.max)})`;
    const climb = ladderShort(c.ladder.max, true);
    const apiS = pairShort(c.start.api);
    const proS = pairShort(c.start.pro);
    const leanS = pairShort(c.start.lean);
    const deltas =
      apiS === maxStart && proS === maxStart && leanS === maxStart
        ? "same"
        : `${apiS} / ${proS} / ${leanS}`;
    const delParts = [];
    if (c.delegate) delParts.push(`\`${c.delegate}\``);
    else if (c.verify_delegate) delParts.push(`verify: \`${c.verify_delegate}\``);
    if (c.pipeline) delParts.push(`\`${c.pipeline}\``);
    const delCol = delParts.length > 0 ? delParts.join(" · ") : "—";
    lines.push(`| \`${clsName}\` | ${c.temperament} | **${maxStart}**${maxChk} | ${climb} | ${deltas} | ${delCol} |`);
  }
  return lines;
}

// ============================================================================
// STANDALONE SKILL BUNDLE (skill/model-router/SKILL.md + 4 references/*.md)
// ============================================================================
function buildStandaloneSkillMd(inputs, csvSummary) {
  const fm = [
    "---",
    "name: model-router",
    'description: "Routes tasks to the best Claude model, effort level, and subagents using multi-source benchmarks, Opus-vs-Fable provability, and multi-phase playbooks. Use on any task or orchestrate/solo prompt."',
    "license: MIT",
    'compatibility: "Claude Code, claude.ai, Claude Desktop, Skills API"',
    "metadata:",
    `  version: ${yamlQuote(inputs.version)}`,
    `  schema: ${yamlQuote(String(inputs.schema_version))}`,
    '  author: "kamikaze4441"',
    "---",
  ];

  const mH = inputs.models.haiku;
  const mS = inputs.models.sonnet;
  const mO = inputs.models.opus;
  const mF = inputs.models.fable;
  const hCliff = mH.long_context_cliff;
  const hThreshK = haikuCliffK(inputs);
  const sub = inputs.pricing_economics.subscription_vs_api_divergence;
  const headroom = formatRatio(sub.opus_vs_fable_max_headroom_ratio);
  const sbRule = inputs.rules.small_bug;
  const neRule = inputs.rules.named_effort;
  const ubRule = inputs.rules.unblock_escalation;
  const maxRounds = inputs.classes.review.max_review_rounds;
  const dig = inputs.agents.digester;
  const loc = inputs.agents.locator;
  const run = inputs.agents.runner;
  const haikuRolesBoundary =
    loc.effort === run.effort && loc.autoCompactWindow === run.autoCompactWindow
      ? `Confine **Haiku (\`${loc.effort}\`, \`autoCompactWindow: ${loc.autoCompactWindow}\`)** strictly to mechanical lookup (\`locator\`) and verbatim test execution (\`runner\`) \`<=${hThreshK}K\` tokens.`
      : `Confine **Haiku** strictly to mechanical lookup (\`locator\`: \`${loc.effort}\`, \`autoCompactWindow: ${loc.autoCompactWindow}\`) and verbatim test execution (\`runner\`: \`${run.effort}\`, \`autoCompactWindow: ${run.autoCompactWindow}\`) \`<=${hThreshK}K\` tokens.`;

  const roleSummaries = EXPECTED_AGENTS.map((aName) => {
    const ag = inputs.agents[aName];
    const tags = [`\`${ag.model}/${ag.effort}\``];
    if (ag.readonly) tags.push("read-only");
    if (ag.pro_fallback_model) tags.push(`Pro -> \`${ag.pro_fallback_model}/${ag.pro_fallback_effort}\``);
    if (aName === "reviewer") tags.push(`\`>= author\`, \`<=${maxRounds}\` rounds`);
    if (aName === "digester") tags.push("`>1` ctx only");
    if (ag.autoCompactWindow) tags.push(`\`<=${Math.round(ag.autoCompactWindow / 1000)}K\``);
    return `\`${aName}\` (${tags.join(", ")})`;
  }).join(", ");

  const fableWeightSummary = EXPECTED_PROFILES.map((p) => {
    const pf = inputs.profiles[p];
    if (!pf.models.includes("fable")) return `\`${p}=no-Fable\``;
    return `\`${p}=${pf.fable_weight.toFixed(1)}\`${pf.fable_confirm_required ? " confirm" : ""}`;
  }).join(", ");

  const cyberFb = formatSafetyModel(mO.safety_fallback.cyber);
  const bioFb = formatSafetyModel(mO.safety_fallback.bio);
  const sonnetCyberFb = formatSafetyModel(mS.safety_fallback.cyber);

  const lines = [
    `# model-router (v${inputs.version})`,
    "",
    `Evidence-driven, phase-aware Claude model, effort, and subagent router grounded in ${formatInt(csvSummary.total_rows)} verified multi-source benchmark rows across ${csvSummary.sources_in_csv} active / ${csvSummary.sources_registered} registered sources.`,
    "",
    "## Operating Mode (Dual-Surface)",
    "",
    "- **Claude Code (Active Orchestration):** Use typed non-fork subagents `Agent(subagent_type=\"model-router:<role>\", model=\"<alias>\", effort=\"<level>\")`, `/effort`, `ultrathink`, `/model`, and `/advisor`. Delegate distinct subtasks via isolated non-fork subagents instead of switching the main session model mid-conversation.",
    "- **`claude.ai` Web & Desktop Chat (Advisory + Written-Spec Handoff):** Chat has NO `Agent` tool, NO subagent hooks, and NO `/model` or `/effort` slash commands. NEVER tell a Chat user to run `/model`, `/effort`, or spawn subagents. Instead, when mismatched, open with one line `⚙ Better on <model> · <effort>: <reason>` pointing to the **UI model/effort picker**, and for multi-phase specs or unblocking, emit a self-contained written spec/diagnosis block to paste into a fresh Opus/Fable chat.",
    "",
    "## 1. Opus-vs-Fable Provability Rule",
    "",
    `- **${mO.label}:** Daily-driver workhorse for provable, verifiable, hill-climbable engineering (implementing from specs, multi-file refactors, test harnesses, security/code audits) with **~${headroom}x Claude Max subscription headroom** over Fable (${sub.fable_weekly_cap_pct}% weekly cap).`,
    `- **${mF.label}:** Escalation specialist for unprovable architectural judgment, creative/UI taste & genuinely distinct design options, structural blind-spot audits (paddo.dev 4/4 vs 1/4 hidden-bug reviews), and breaking stuck Opus nitpick loops ("gaslighting itself").`,
    `- **Single-question test:** *"Can the result be verified and hill-climbed toward a clear target?"* Yes -> **${mO.label}** (\`high\`/\`medium\`). No -> **${mF.label}** (\`medium\`/\`high\`).`,
    "",
    "## 2. 12-Class Routing Table (Max Default + Profile Deltas)",
    "",
    ...buildCompactClassTableLines(inputs),
    "",
    `- **Override rules:** (1) \`small_bug\`: \`<${sbRule.max_code_lines} LOC\` bug with code in prompt and clear check -> \`${sbRule.as}\` (\`${pairShort(inputs.classes[sbRule.as].start.max)}\`). (2) \`named_effort\`: explicit effort wins except \`${neRule.floor_class}\` never drops below \`${pairShort(inputs.classes[neRule.floor_class].start.max)}\` and coding never defaults to \`${inputs.excluded_coding_efforts.join("/")}\`. (3) \`unblock_escalation\`: after ${ubRule.max_failed_attempts} failed Opus root-cause attempts -> \`unblock_loop\`. (4) \`cache_preservation\`: adjust \`/effort\` or delegate via non-fork subagent instead of switching session model mid-chat. Full ${EXPECTED_PROFILES.length}-profile ladders & safety table: [references/routing-matrix.md](references/routing-matrix.md).`,
    "",
    "## 3. Single-Loop First, Haiku Boundary & 7 Subagent Roles",
    "",
    `- **Eliminate Haiku digestion failure:** Keep \`<=1\`-context comprehension, research, and small single-module builds (\`<${sbRule.max_code_lines} LOC\`) in the main Opus/Fable session (zero subagents — avoids \`+62%\` / \`2.8x\` small-task subagent overhead tax). For \`>1\`-context corpora (\`>200K-1M+\`), shard flat in parallel to **\`digester\`** (\`${pairLabel(inputs, [dig.model, dig.effort])}\`, 0.831 F1 @ -31% cost vs Haiku 0.677 F1). ${haikuRolesBoundary}`,
    `- **7 roles (\`model-router:*\`):** ${roleSummaries}.`,
    "- **Named-subagent rule (Claude Code):** Pass a named `subagent_type` (for example `model-router:implementer`) when setting `model` or `effort`. Leaving it out starts a fresh general-purpose agent; `subagent_type: \"fork\"` copies the conversation and always runs on the parent model, so a fork ignores `model` and `effort`.",
    "",
    "## 4. Five Multi-Phase Playbooks & Written-Spec Handoff",
    "",
    ...buildPlaybookSummaryLines(inputs, { boldNames: false }),
    "- **Written-Spec Handoff Hygiene:** Stepping down model tiers (`Fable -> Opus/Sonnet`) drops preserved thinking blocks and switching models breaks prompt cache. Always emit a self-contained written spec (goals, invariants, file contracts, exact verification commands). Details: [references/playbooks.md](references/playbooks.md).",
    "",
    "## 5. Effort Scaling, Anti-Patterns & Economics",
    "",
    "- **Effort vs model tier:** Higher effort fixes missed edge cases & verification rigor; higher model tier fixes conceptual/architectural approach. Daily drivers: `medium`/`high`; `xhigh` for large logs, harnesses, security, or thorough audits.",
    `- **Hard anti-patterns:** NEVER \`Opus · low\` on agentic/search/debug/review (0.827 -> 0.489 F1 cliff; ONLY inside \`checkable_escalation\` pass-1); NEVER \`Fable · max\` on coding (regresses 58.5 -> 55.7 @ $44.22; reserve for explicit user math/science ceilings); NEVER \`Sonnet · max\` (193k-285k token bloat, costlier than Opus \`max\`); NEVER \`Haiku · low\` on multi-step tool loops (early-stopping/search-skipping); NEVER Haiku on digestion/research/coding/review or \`>${hThreshK}K\` tokens (${hCliff.multiplier}x price cliff); NEVER \`max_tokens=16K\` on Opus/Fable (silent truncation — use \`64K-128K\`).`,
    `- **Economics:** API cache-read parity (\`Fable $${mF.cache_read_per_mtok.toFixed(2)} == Opus $${mO.cache_read_per_mtok.toFixed(2)}\`, \`Sonnet $${mS.cache_read_per_mtok.toFixed(2)}\`, \`Haiku $${mH.cache_read_per_mtok.toFixed(2)}\`/\`$${hCliff.cache_read_per_mtok.toFixed(2)} >${hThreshK}K\`) vs ~${headroom}x Opus Max subscription headroom (\`fable_weight\`: ${fableWeightSummary}). Deep dive: [references/effort-and-economics.md](references/effort-and-economics.md).`,
    "",
    "## 6. Safety Fallbacks, Cache Preservation & Controls",
    "",
    `- **Risky Pause-Guard (Mandatory):** On \`risky\` work (security/auth/secrets/payments/destructive migrations/live prod/legal/medical), never step below \`${pairLabel(inputs, inputs.classes.risky.start.max)}\`, plan first, and **if running on Haiku or Sonnet, ask before acting**.`,
    `- **Accurate 4-Model Cyber/Bio Safety Fallbacks:** BOTH \`${mO.label}\` and \`${mF.label}\` run cyber/bio/RSI safety classifiers (1P fallback: cyber -> \`${cyberFb}\`, bio/RSI -> \`${bioFb}\`; Shade IPI fallback hazard ${mF.safety_fallback.shade_coding_ipi_fallback_pct}% Fable / ${mO.safety_fallback.shade_coding_ipi_fallback_pct}% Opus -> advise \`/config\` ask-each-time; vetted orgs use \`claude-mythos-5-2\`). \`${mS.label}\` -> \`${sonnetCyberFb}\` (cyber/RSI), hard refusal (bio). \`${mH.label}\` -> hard refusal (no fallback).`,
    `- **Cache, Effort & Controls:** Changing effort or one-turn \`ultrathink\` (\`xhigh\`; distinct from \`ultracode\`, a workflow toggle) preserves prompt cache. Mid-session model switches bust cache (+42% tax). Keep 5m default \`subagentPromptCacheTtl\` for short workers (blind 1h doubles write cost 2.0x vs 1.25x; avoid sleep-polling in high-context subagents). \`/advisor fable\` is an emergency fallback ONLY after Fable's ${sub.fable_weekly_cap_pct}% Max cap hits 100% (re-sends full uncached transcript to all-models pool). Cap automated code review loops at **${maxRounds} rounds** (+ diff-only re-review).`,
    `- **Keywords & Reporting:** Start a prompt with \`${inputs.orchestrator.keyword_off}\` to disable routing/delegation for that turn; \`${inputs.orchestrator.keyword_on}\` enables active selective orchestration. Open with \`⚙ Better on <model> · <effort>: <reason>\` ONLY when mismatched and not delegating; say nothing when it fits. After delegating, append one concise summary line of subagents run. Platform matrix: [references/platform-guide.md](references/platform-guide.md).`,
    "",
  ];

  return fm.join("\n") + "\n\n" + lines.join("\n");
}

function buildReferenceRoutingMatrix(inputs, csvSummary) {
  const mO = inputs.models.opus;
  const mF = inputs.models.fable;
  const hThreshK = haikuCliffK(inputs);
  const cyberFb = formatSafetyModel(mO.safety_fallback.cyber);
  const bioFb = formatSafetyModel(mO.safety_fallback.bio);

  const lines = [
    `# Routing Matrix, Model Specs & Provenance (v${inputs.version})`,
    "",
    `Generated deterministically from \`evidence/routing-inputs.json\` (Schema v${inputs.schema_version}) and \`evidence/points.csv\` (**${csvSummary.total_rows}** verified rows across **${csvSummary.sources_in_csv}** CSV sources / **${csvSummary.sources_registered}** registered sources, **${csvSummary.non_vendor_pct}%** non-vendor).`,
    "",
    "## 1. Provenance Trust-Weight Schedule",
    "",
    "| Grade | Trust Weight | CSV Rows | Scope |",
    "| --- | ---: | ---: | --- |",
    `| \`independent\` | ${inputs.trust_weights.independent.toFixed(2)} | ${csvSummary.by_grade.independent} | Third-party leaderboards, harnesses & live platform telemetry |`,
    `| \`empirical_study\` | ${inputs.trust_weights.empirical_study.toFixed(2)} | ${csvSummary.by_grade.empirical_study} | Controlled Anthropic & academic multi-agent / effort studies |`,
    `| \`vendor\` | ${inputs.trust_weights.vendor.toFixed(2)} | ${csvSummary.by_grade.vendor} | Official model launch curves & System Cards |`,
    `| \`community_repo\` | ${inputs.trust_weights.community_repo.toFixed(2)} | ${csvSummary.by_grade.community_repo} | Public GitHub model-router repos with reproducible proof sets |`,
    `| \`community\` | ${inputs.trust_weights.community.toFixed(2)} | ${csvSummary.by_grade.community} | Practitioner field studies & quota telemetry (guardrails / tie-breakers) |`,
    "",
    "## 2. Four-Model Specifications & Pricing (as of " + inputs.pricing_economics.as_of + ")",
    "",
    "| Model | API ID | Ctx / Max Out | Input / Output ($/MTok) | Cache Read ($/MTok) | 94%-Cache Blended ($/MTok) | Median TPS | CC Default |",
    "| --- | --- | --- | --- | --- | ---: | ---: | --- |",
  ];
  const blend = inputs.pricing_economics.blended_agentic_94pct_cache_per_mtok;
  for (const mKey of EXPECTED_MODELS) {
    const m = inputs.models[mKey];
    const ctxM = Math.round(m.context_window / 1000000);
    const maxOutK = Math.round(m.max_output_tokens / 1000);
    const cliff = m.long_context_cliff;
    const blendVal =
      mKey === "haiku"
        ? `$${blend.haiku_lte_100k.toFixed(4)} (<=${hThreshK}K) / $${blend.haiku_gt_100k.toFixed(4)} (>${hThreshK}K)`
        : `$${blend[mKey].toFixed(4)}`;
    const ioCol =
      mKey === "haiku" && cliff
        ? `$${m.input_per_mtok.toFixed(2)} / $${m.output_per_mtok.toFixed(2)} (${cliff.multiplier}x >${hThreshK}K: $${cliff.input_per_mtok.toFixed(2)}/$${cliff.output_per_mtok.toFixed(2)})`
        : `$${m.input_per_mtok.toFixed(2)} / $${m.output_per_mtok.toFixed(2)}`;
    const crCol =
      mKey === "haiku" && cliff
        ? `$${m.cache_read_per_mtok.toFixed(2)} ($${cliff.cache_read_per_mtok.toFixed(2)} >${hThreshK}K)`
        : `$${m.cache_read_per_mtok.toFixed(2)} (${m.cache_read_mult}x)`;
    lines.push(
      `| **${m.label}** (\`${m.alias}\`) | \`${m.api_id}\` | ${ctxM}M / ${maxOutK}K | ${ioCol} | ${crCol} | ${blendVal} | ${m.median_tps} | \`${m.default_effort_cc}\` |`
    );
  }
  lines.push("");
  lines.push(`- **Mythos Alias Note:** ${inputs.models.fable.mythos_alias_note}`);
  lines.push("");
  lines.push("## 3. Accurate 4-Model Cyber/Bio/RSI Safety Fallback & Shade IPI Matrix");
  lines.push("");
  lines.push("| Model | Cyber Fallback | Bio Fallback | RSI Fallback | Observed AA CC Fallback | Shade Coding IPI Fallback (ASR) |");
  lines.push("| --- | --- | --- | --- | ---: | --- |");
  for (const mKey of EXPECTED_MODELS) {
    const m = inputs.models[mKey];
    const sf = m.safety_fallback;
    lines.push(
      `| **${m.label}** | ${sf.cyber ? `\`${sf.cyber}\`` : "Hard refusal"} | ${sf.bio ? `\`${sf.bio}\`` : "Hard refusal"} | ${sf.rsi ? `\`${sf.rsi}\`` : "Hard refusal"} | ${sf.observed_aa_cc_fallback_pct}% | ${sf.shade_coding_ipi_fallback_pct}% (${sf.shade_coding_ipi_asr_pct}% ASR) |`
    );
  }
  lines.push("");
  lines.push(`Both ${mO.label} and ${mF.label} run cyber/bio/RSI classifiers on 1P surfaces (cyber -> ${cyberFb}, bio/RSI -> ${bioFb}). Advise configuring \`/config\` to ask before silent fallback on untrusted security inputs.`);
  lines.push("");
  lines.push(`## 4. Billing / Subscription Profiles (${EXPECTED_PROFILES.length})`);
  lines.push("");
  lines.push("| Profile | Models | `fable_weight` | Auto-Spawn Fable | Confirm Fable | Purpose |");
  lines.push("| --- | --- | ---: | --- | --- | --- |");
  for (const pKey of EXPECTED_PROFILES) {
    const pf = inputs.profiles[pKey];
    lines.push(
      `| \`${pKey}\` | ${pf.models.join(", ")} | ${pf.fable_weight.toFixed(1)}x | ${pf.auto_spawn_fable ? "yes" : "no"} | ${pf.fable_confirm_required ? "yes" : "no"} | ${pf.about} |`
    );
  }
  lines.push("");
  lines.push(`## 5. Complete 12-Class × ${EXPECTED_PROFILES.length}-Profile Routing Ladders`);
  lines.push("");
  for (const pKey of EXPECTED_PROFILES) {
    lines.push(`### Profile: \`${pKey}\` (fable_weight=${inputs.profiles[pKey].fable_weight.toFixed(1)}x)`);
    lines.push("");
    if (inputs.profiles[pKey].same_tables_as) {
      lines.push(`Same ladders as \`${inputs.profiles[pKey].same_tables_as}\` above (\`same_tables_as\` in routing-inputs.json; the build checks that every start, checked start and ladder matches).`);
      lines.push("");
      continue;
    }
    lines.push("| Class | Temp | Start | Checked Start | Full Ladder | Delegate / Pipeline |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const clsName of inputs.class_order) {
      const c = inputs.classes[clsName];
      const delParts = [];
      if (c.delegate) delParts.push(`\`${c.delegate}\``);
      else if (c.verify_delegate) delParts.push(`verify:\`${c.verify_delegate}\``);
      if (c.pipeline) delParts.push(`\`${c.pipeline}\``);
      lines.push(
        `| \`${clsName}\` | ${c.temperament} | **${pairShort(c.start[pKey])}** | ${pairShort(c.checked_start[pKey])} | ${ladderShort(c.ladder[pKey])} | ${delParts.join(" · ") || "—"} |`
      );
    }
    lines.push("");
  }
  lines.push("## 6. Deterministic Override Rules");
  lines.push("");
  for (const rKey of EXPECTED_RULE_KEYS) {
    const r = inputs.rules[rKey];
    lines.push(`- **\`${rKey}\`:** ${r.ask} -> ${expandRuleText(inputs, r)} *(${r.why})*`);
  }
  lines.push("");
  return lines.join("\n");
}

function buildReferencePlaybooks(inputs) {
  const maxRounds = inputs.classes.review.max_review_rounds;
  const diffRange = maxRounds > 1 ? `rounds 2-${maxRounds}` : "subsequent rounds";
  const lines = [
    `# Multi-Phase Playbooks & 7-Subagent Specifications (v${inputs.version})`,
    "",
    "## 1. Single-Loop-First Principle & Solo Boundary",
    "",
    String(inputs.orchestrator.single_loop_rule).replace(
      /passive\s+'workers do the rest'\s+delegation/i,
      "passive blanket-worker delegation"
    ),
    "",
    `- **Small-task solo threshold:** ${inputs.pipelines.spec_then_build.small_task_solo_threshold}`,
    `- **Prompt framing rules:** Adopt Anthropic's long-term codebase-owner framing in architectural prompts; never frame a hard problem as impossible (Goodhart Labs HoneyBench proved impossibility framing drops effort 3x).`,
    `- **Code review convergence cap:** Cap automated author <-> reviewer loops at **${maxRounds} rounds** with diff-only re-review on ${diffRange} before escalating to \`unblock_loop\` or human review.`,
    "",
    "## 2. Five Multi-Phase Orchestration Playbooks",
    "",
  ];

  for (const plId of EXPECTED_PIPELINES) {
    const pl = inputs.pipelines[plId];
    lines.push(`### \`${plId}\` — ${pl.name}`);
    lines.push("");
    lines.push(`- **Trigger:** ${pl.trigger}`);
    lines.push(`- **Handoff Hygiene:** ${pl.handoff_hygiene}`);
    if (pl.max_review_rounds) {
      lines.push(`- **Max Review Rounds:** ${pl.max_review_rounds}`);
    }
    lines.push("");
    lines.push("| Phase | Agent | `max` | `api` | `pro` | `lean` | Flags / Confirm | Output |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const st of pl.steps) {
      const cell = (p) => pairShort([st.model_by_profile[p], st.effort_by_profile[p]]);
      const flags = [];
      if (st.optional) flags.push("optional");
      if (st.parallel) flags.push("parallel");
      if (st.runs_in_main_session) flags.push("main-session");
      if (st.escalation_pass1) flags.push("escalation_pass1=true");
      if (st.conditional) flags.push(st.conditional);
      if (Array.isArray(st.confirm_on_profiles) && st.confirm_on_profiles.length > 0) {
        flags.push(`confirm:${st.confirm_on_profiles.join(",")}`);
      }
      if (Array.isArray(st.confirm_on_fable_escalation) && st.confirm_on_fable_escalation.length > 0) {
        flags.push(`confirm-fable-esc:${st.confirm_on_fable_escalation.join(",")}`);
      }
      lines.push(
        `| \`${st.phase}\` | ${st.agent ? `\`${st.agent}\`` : "main session"} | ${cell("max")} | ${cell("api")} | ${cell("pro")} | ${cell("lean")} | ${flags.join("; ") || "—"} | ${st.output} |`
      );
    }
    lines.push("");
  }

  lines.push("## 3. Written-Spec Handoff Template (Mandatory on Tier Step-Down)");
  lines.push("");
  lines.push(
    "Whenever stepping down model tiers (`Fable -> Opus` or `Opus -> Sonnet`), preserved thinking blocks are silently dropped and prompt cache resets. Always emit a self-contained specification with:"
  );
  lines.push("");
  lines.push("```markdown");
  lines.push("## Goal & Non-Goals");
  lines.push("## Architectural Invariants & Edge Cases");
  lines.push("## Exact File Paths, Interfaces & Data Contracts");
  lines.push("## Step-by-Step Implementation Plan");
  lines.push("## Deterministic Verification Commands (Done-When Criteria)");
  lines.push("```");
  lines.push("");
  lines.push("## 4. Seven Specialized CamelCase Subagents");
  lines.push("");
  lines.push("| Agent | Model · Effort | Allowed Efforts | Read-Only | Auto-Compact | Tools | Disallowed | Pro Fallback |");
  lines.push("| --- | --- | --- | --- | ---: | --- | --- | --- |");
  for (const aName of EXPECTED_AGENTS) {
    const ag = inputs.agents[aName];
    const proFb = ag.pro_fallback_model ? pairShort([ag.pro_fallback_model, ag.pro_fallback_effort]) : "—";
    lines.push(
      `| \`${ag.name}\` | **${pairShort([ag.model, ag.effort])}** | ${ag.allowed_efforts.join(", ")} | ${ag.readonly ? "yes" : "no"} | ${ag.autoCompactWindow ?? "—"} | ${ag.tools.join(", ")} | ${ag.disallowedTools.length ? ag.disallowedTools.join(", ") : "—"} | ${proFb} |`
    );
  }
  lines.push("");
  for (const aName of EXPECTED_AGENTS) {
    const ag = inputs.agents[aName];
    lines.push(`### \`${ag.name}\` (${inputs.models[ag.model].label} · ${ag.effort})`);
    lines.push(`- **Allow:** ${ag.allow_tasks.join("; ")}`);
    lines.push(`- **Forbid:** ${ag.forbid_tasks.join("; ")}`);
    lines.push(`- **Handoff:** ${ag.handoff_rule}`);
    lines.push("");
  }
  return lines.join("\n");
}

function buildReferenceEffortEconomics(inputs) {
  const pe = inputs.pricing_economics;
  const bl = pe.blended_agentic_94pct_cache_per_mtok;
  const sub = pe.subscription_vs_api_divergence;
  const mH = inputs.models.haiku;
  const hCliff = mH.long_context_cliff;
  const hThreshK = haikuCliffK(inputs);
  const dig = inputs.agents.digester;
  const loc = inputs.agents.locator;
  const headroom = formatRatio(sub.opus_vs_fable_max_headroom_ratio);

  const lines = [
    `# Effort Scaling Laws, Anti-Patterns & Economics (v${inputs.version})`,
    "",
    "## 1. Effort Scaling Laws",
    "",
    "- **Effort vs Tier Axis (Anthropic 370-Task Coding & Spending Your Effort):** Raising **effort** fixes missed edge cases, skipped checks, and security rigor (security jumps 64% -> 87% across effort). Raising **model tier** fixes conceptual framing, architectural blind spots, and closed-book factuality (SimpleQA 24% -> 47% -> 72% -> 94%).",
    "- **Daily-Driver Knees:** `medium` and `high` are optimal daily drivers across Opus 5.5, Sonnet 5.5, and Fable 5.2. Use `xhigh` for large logs, test harnesses, security reviews, and thorough audits.",
    `- **Coding \`max\` Effort Exclusion:** ${inputs.excluded_coding_efforts_why}`,
    "",
    "## 2. All 14 Machine-Readable Anti-Patterns",
    "",
    "| ID | Severity | Action | Exception | Redirect | Empirical Rationale |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const ap of inputs.anti_patterns) {
    let red = "—";
    if (ap.redirect) {
      if (ap.redirect.model) {
        red = ap.redirect.agent
          ? `\`${ap.redirect.agent}\` (${pairShort([ap.redirect.model, ap.redirect.effort])})`
          : pairShort([ap.redirect.model, ap.redirect.effort]);
      } else {
        red = "per-class (`digester`/`builder`/`implementer`/`reviewer`/`architect`)";
      }
    }
    lines.push(
      `| \`${ap.id}\` | ${ap.severity} | \`${ap.action}\` | ${ap.exception ? `\`${ap.exception}\`` : "none"} | ${red} | ${ap.reason.replace(/\|/g, "\\|")} |`
    );
  }
  lines.push("");
  lines.push("## 3. Cache-Read Parity & 94%-Cache Blended Economics");
  lines.push("");
  lines.push(pe.cache_read_parity_note);
  lines.push("");
  lines.push(`- **Assumptions:** ${bl.assumptions}`);
  lines.push(`- **Blended $/MTok:** Haiku <=${hThreshK}K **$${bl.haiku_lte_100k.toFixed(4)}** | Haiku >${hThreshK}K **$${bl.haiku_gt_100k.toFixed(4)}** (${hCliff.multiplier}x cliff!) | Sonnet **$${bl.sonnet.toFixed(4)}** | Opus **$${bl.opus.toFixed(4)}** | Fable **$${bl.fable.toFixed(4)}**`);
  lines.push(`- **True API Fable/Opus Cost Ratio:** **${bl.fable_to_opus_ratio_at_2pct_out}x** (at 2% output) | **${bl.fable_to_opus_ratio_at_1pct_out}x** (at 1% output) | **${bl.fable_to_opus_ratio_at_1pct_out_0pct_write_floor}x** theoretical floor (99% cache read / 0% write / 1% output).`);
  lines.push("");
  lines.push(`## 4. Haiku >${hThreshK}K Context Price Cliff`);
  lines.push("");
  lines.push(`- Below ${formatInt(hCliff.threshold_tokens)} prompt tokens: \`$${mH.input_per_mtok.toFixed(2)}\` input / \`$${mH.output_per_mtok.toFixed(2)}\` output / \`$${mH.cache_read_per_mtok.toFixed(2)}\` cache read per MTok.`);
  lines.push(`- Above ${formatInt(hCliff.threshold_tokens)} prompt tokens: jumps **${hCliff.multiplier}x** to \`$${hCliff.input_per_mtok.toFixed(2)}\` input / \`$${hCliff.output_per_mtok.toFixed(2)}\` output / \`$${hCliff.cache_read_per_mtok.toFixed(2)}\` cache read per MTok.`);
  lines.push(`- Empirical proof: Anthropic Managed Agents (Ref 18/25) found 5% of turns >${hThreshK}K caused 73% of spend (90K compaction cut cost 70%); OpenRouter live telemetry observed a 20.4x median Claude Code session cost jump past 50 turns. Always enforce \`autoCompactWindow: ${loc.autoCompactWindow}\` on Haiku subagents (\`locator\`, \`runner\`) and route >${hThreshK}K digestion to \`digester\` (\`${pairLabel(inputs, [dig.model, dig.effort])}\`).`);
  lines.push("");
  lines.push(`## 5. Subscription vs API Divergence (~${headroom}x Max Opus Headroom)`);
  lines.push("");
  lines.push(`- **Tiers:** Pro ($${sub.pro_monthly_usd}/mo, 0 included Fable), Max ($${sub.max_monthly_usd}/mo), Ultra ($${sub.ultra_monthly_usd}/mo). Fable is capped at **${sub.fable_weekly_cap_pct}%** of weekly quota (~**${sub.opus_vs_fable_max_headroom_ratio.toFixed(1)}x** Opus headroom).`);
  lines.push(`- **Evidence:** ${sub.evidence_note}`);
  lines.push(`- **\`/advisor fable\` emergency rule:** ${inputs.orchestrator.advisor_fallback_note}`);
  lines.push("- **Subagent Cache TTL (`subagentPromptCacheTtl`):** Keep default `5m` TTL on fast workers (`locator`, `runner`, short `digester`) because forcing `1h` blindly doubles cache-write cost (2.0x vs 1.25x); avoid sleep-polling inside high-context subagents (which expires the 5m cache every 6-8 min).");
  lines.push("");
  return lines.join("\n");
}

function buildReferencePlatformGuide(inputs) {
  const cs = inputs.constraints.standalone_skill;
  const cp = inputs.constraints.claude_code_plugin_skill;
  const ca = inputs.constraints.claude_code_subagent;
  const ch = inputs.constraints.claude_code_hooks;
  const loc = inputs.agents.locator;
  const dig = inputs.agents.digester;
  const hThreshK = haikuCliffK(inputs);
  const zipMaxMb = Math.round(cs.zip_max_uncompressed_bytes / 1048576);

  const lines = [
    `# Platform & Surface Guide (v${inputs.version})`,
    "",
    "## 1. Four-Surface Capability Matrix",
    "",
    "| Capability | Claude Code (Plugin) | `claude.ai` Web & Desktop Chat | Cowork | Claude API / Agent SDK |",
    "| --- | --- | --- | --- | --- |",
    "| Active non-fork `Agent(subagent_type, model, effort)` | Yes (7 named `model-router:*` agents) | **No** (advisory UI picker only) | Limited (uses uploaded skills) | Yes (SDK subagents / multi-call orchestration) |",
    "| Lifecycle Hooks (`PreToolUse` `Agent\\|Task`) | Yes (6 hooks via `router.js`) | **No** | **No** | Custom application middleware |",
    "| Slash Commands (`/model`, `/effort`, `/advisor`, `/route`) | Yes (`ultrathink` = one-turn `xhigh`) | **No** (use UI model & effort picker) | UI controls | Per-request `model` & `output_config.effort` params |",
    `| Skill Upload Format | Plugin skills (\`when_to_use\` supported) | Strict 6-key open-spec ZIP (\`<=${cs.zip_max_files}\` files, \`<=${zipMaxMb} MB\`, desc \`<=${cs.description_max_chars_claude_ai}\` chars) | Same strict 6-key ZIP | Skills API (\`<=${formatInt(cs.description_max_chars_api)}\` desc; keep \`<=${cs.description_max_chars_claude_ai}\` for universal parity) |`,
    "| Recommended Handoff on Tier Step-Down | Written spec to `implementer`/`builder` | Self-contained written spec pasted into fresh chat | Written spec in shared file | Explicit spec prompt (stepping down drops preserved thinking blocks) |",
    "",
    "## 2. Claude Code Subagent & Hook Invariants",
    "",
    `- **Named-subagent precedence (CC v2.1.292+):** Pass a named \`subagent_type\` whenever routing \`model\` or \`effort\`. Omitting \`subagent_type\` starts a fresh general-purpose agent (overrides honored); only \`subagent_type: \"fork\"\` inherits the parent model and ignores overrides. Subagents can nest up to ${ca.max_nesting_depth} layers unless their \`tools\` omit \`Agent\` (all 7 plugin agents do). Note built-in \`Explore\` may step down models — prefer explicit \`model-router:locator\` (\`${pairShort([loc.model, loc.effort])} <=${hThreshK}K\`) or \`model-router:digester\` (\`${pairShort([dig.model, dig.effort])} >1 ctx\`).`,
    `- **Subagent limits:** Max nesting depth **${ca.max_nesting_depth}** layers; max **${ca.max_concurrent_subagents}** concurrent subagents; strict **${ca.frontmatter_case}** frontmatter keys; Haiku subagents require \`autoCompactWindow >= ${ca.min_auto_compact_window}\`; read-only agents must declare both explicit \`tools\` and \`disallowedTools\`.`,
    `- **Hook Matcher Boundary (\`PreToolUse\` === \`"${ch.pre_tool_use_matcher}"\`):** ${ch.why}`,
    `- **Synced-skill security stripping (CC v2.1.273+):** Synced skills strip 11 Claude Code extension fields (including \`hooks\`, \`mcpServers\`, \`permissionMode\`, \`model\`, \`effort\`), which is why standalone \`skill/model-router/SKILL.md\` stays strictly within the 6-key open spec.`,
    "- **`ultrathink` vs `ultracode` vs `opusplan`:** Typing `ultrathink` raises effort to `xhigh` for one turn while preserving prompt cache; `ultracode` is a separate dynamic-workflow toggle (not an effort keyword); `opusplan` switches main-session models (risking cache invalidation — prefer `architect` -> `implementer` non-fork subagents).",
    "- **Safety Fallback Setting (`/config`):** Set `/config` -> *Switch models when a message is flagged* to **ask each time** so untrusted security inputs do not silently downgrade Fable 5.2 or Opus 5.5 to Opus 4.8 (Shade IPI hazard).",
    "",
    "## 3. `claude.ai` Chat & Upload Compliance Constraints",
    "",
    `- **Strict 6-key frontmatter allowlist:** \`${cs.allowed_frontmatter_keys.join("`, `")}\`. Any extra top-level key (\`model\`, \`effort\`, \`when_to_use\`, \`version\`, etc.) causes hard upload rejection.`,
    `- **Name & Description limits:** \`name\` 1..${cs.name_max_chars} chars matching \`${cs.name_regex}\`, matching enclosing folder, excluding \`${cs.forbidden_name_substrings.join("` / `")}\`; \`description\` 1..${cs.description_max_chars_claude_ai} chars with zero \`<\` or \`>\`.`,
    `- **Bundle & Compaction Budgets:** Exact uppercase \`${cs.exact_filename}\`, body \`< ${cs.body_max_lines}\` lines and \`< ${cs.body_max_tokens}\` estimated tokens (survives Claude Code post-compaction re-attachment: \`${cp.post_compaction_max_tokens_per_skill}\` tok/skill, \`${cp.post_compaction_max_tokens_total}\` tok total); ZIP single root \`<skill-name>/\`, \`<= ${cs.zip_max_files}\` files, \`<= ${cs.zip_max_uncompressed_bytes}\` bytes (${zipMaxMb} MiB), zero junk files.`,
    "- **Chat Workflow:** Paste `chat/instructions.txt` into **Settings › Your Claude › Instructions** and upload `dist/model-router.zip` (built via `node tools/package-skill.js`) under **Customize › Skills**. Follow `⚙ Better on <model> · <effort>` advisories via the UI picker and copy written specs when stepping down from Fable to Opus.",
    "",
    "## 4. Claude API & Agent SDK Notes",
    "",
    "- **Set `max_tokens` to `64K-128K`:** Thinking tokens count toward `max_tokens`; at `16,384`, 85% of Fable 5.2 and 25% of Opus 5.5 repo-agent tasks truncate silently.",
    "- **Adaptive Thinking & `tool_choice` 400s:** Opus 5.5 and Fable 5.2 run adaptive thinking by default; forced `tool_choice` (`any` or specific tool) with thinking enabled returns HTTP 400 — use `tool_choice: auto` when thinking is active.",
    `- **Vetted Cyber/Bio Organizations:** ${inputs.models.fable.mythos_alias_note}`,
    "",
  ];
  return lines.join("\n");
}

// ============================================================================
// CLAUDE CODE PLUGIN SKILLS (model-router auto-invocable + route manual)
// ============================================================================
function buildPluginAutoSkillMd(inputs) {
  const fm = [
    "---",
    "name: model-router",
    'description: "Routes tasks to optimal Claude model, effort, and non-fork subagents using multi-source benchmarks, Opus-vs-Fable provability, and 5 playbooks."',
    'when_to_use: "Use at task start, on foundational architecture/spec-then-build, stuck loops, multi-file digestion, risky changes, orchestrate/solo prompts, or when choosing model/effort/subagents."',
    "---",
  ];

  const mH = inputs.models.haiku;
  const mS = inputs.models.sonnet;
  const mO = inputs.models.opus;
  const mF = inputs.models.fable;
  const hCliff = mH.long_context_cliff;
  const hThreshK = haikuCliffK(inputs);
  const sub = inputs.pricing_economics.subscription_vs_api_divergence;
  const headroom = formatRatio(sub.opus_vs_fable_max_headroom_ratio);
  const sbRule = inputs.rules.small_bug;
  const neRule = inputs.rules.named_effort;
  const ubRule = inputs.rules.unblock_escalation;
  const maxRounds = inputs.classes.review.max_review_rounds;
  const diffRange = maxRounds > 1 ? `rounds 2-${maxRounds}` : "subsequent rounds";
  const cyberFb = formatSafetyModel(mO.safety_fallback.cyber);
  const bioFb = formatSafetyModel(mO.safety_fallback.bio);
  const sonnetCyberFb = formatSafetyModel(mS.safety_fallback.cyber);

  const agentRoleTail = {
    architect: "foundational specs, unprovable taste, blind-spot audits, unblocking Opus loops.",
    implementer: (ag) =>
      `multi-file implementation from written specs, complex refactors, test harnesses (\`escalation_pass1=true\` ${ag.escalation_pass1_effort || "low"} ONLY inside \`checkable_escalation\`).`,
    reviewer: `fresh-context adversarial diff/security review \`>= author\` tier, capped at **${maxRounds} rounds** (diff-only on ${diffRange}).`,
    digester:
      "flat-sharded `>1`-context codebase comprehension & defect search (0.831 F1 @ -31% cost vs Haiku 0.677 F1). NEVER spawn for `<=1`-context repos.",
    builder: `bounded single-module edits, \`<${sbRule.max_code_lines} LOC\` bugfixes, deterministic migrations; escalate to \`implementer\` after 2 failures.`,
    locator: `exact file paths, grep/glob inventories, verbatim line extraction strictly \`<=${hThreshK}K\` tokens.`,
    runner: `verbatim test/build/lint commands & exit codes strictly \`<=${hThreshK}K\` tokens.`,
  };

  const agentBullets = EXPECTED_AGENTS.map((aName) => {
    const ag = inputs.agents[aName];
    const tags = [`\`${ag.model}/${ag.effort}\``];
    if (ag.readonly) tags.push("read-only");
    if (ag.pro_fallback_model) tags.push(`Pro -> \`${ag.pro_fallback_model}/${ag.pro_fallback_effort}\``);
    if (ag.autoCompactWindow) tags.push(`\`autoCompactWindow: ${ag.autoCompactWindow}\``);
    const tailSpec = agentRoleTail[aName];
    const tail = typeof tailSpec === "function" ? tailSpec(ag) : tailSpec;
    return `- \`model-router:${aName}\` (${tags.join(", ")}): ${tail}`;
  });

  const orch = inputs.orchestrator;
  const esc = orch.escalation;
  const ctx = inputs.context;
  const roleBullets = EXPECTED_MODELS.map((mKey) => {
    const r = orch.roles[mKey];
    const pbs = r.playbooks.length ? ` Playbooks: ${r.playbooks.map((pb) => `\`${pb}\``).join(", ")}.` : "";
    return `- **${inputs.models[mKey].label} session:** ${r.role}${pbs}`;
  });
  const capGroups = new Map();
  for (const aName of EXPECTED_AGENTS) {
    const w = inputs.agents[aName].autoCompactWindow;
    if (!capGroups.has(w)) capGroups.set(w, []);
    capGroups.get(w).push(`\`${aName}\``);
  }
  const capText = [...capGroups.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([w, names]) => `${names.join("/")} ${Math.round(w / 1000)}K`)
    .join(", ");

  const lines = [
    `# model-router (Claude Code Plugin v${inputs.version})`,
    "",
    "Route every task to the right `(model, effort, subagent)`. You classify the task from the table below; the hooks only track the session model, flag risky prompts, and enforce the spawn table.",
    "",
    "## 1. Your Orchestrator Role (by session model)",
    "",
    ...roleBullets,
    `- **Escalation:** ${esc.at_turn_start} ${esc.climb_rule} ${esc.unchecked_review_rule} ${esc.risky_rule.replace("stop and ask the user before acting", "plan first and **ask before acting**")}`,
    `- ${handUpText(inputs, "max", "model-router:").replace(/^Hand-up targets/, "**Hand-up targets**")}`,
    `- **Handoffs:** ${orch.handoff.rule} Example path: \`${orch.handoff.file_hint}\`.`,
    "",
    "## 2. Context Budgets & Compaction",
    "",
    `- **Worker caps (\`autoCompactWindow\`):** ${capText}. Shard digestion at <=${Math.round(ctx.digest_shard_max_tokens / 1000)}K tokens of source per \`digester\` so no shard compacts mid-read.`,
    `- **Main session:** \`${ctx.main_session_command}\` keeps your own context under ${Math.round(ctx.main_session_window / 1000)}K (the default compacts near the model's ~1M limit).`,
    `- **Long builds:** ${ctx.milestone_handoff_rule}`,
    `- **Why:** ${ctx.compaction_note}`,
    "",
    "## 3. Delegation & Provability",
    "",
    '- **Named subagents:** Call `Agent(subagent_type="model-router:<role>", model="<alias>", effort="<level>")`. Leaving out `subagent_type` starts a fresh general-purpose agent; `subagent_type: "fork"` copies this conversation and always runs on this model, so never pass `model` or `effort` with a fork. Plugin agents cannot spawn agents of their own (no `Agent` tool), so orchestration stays flat.',
    `- **${mO.label}:** Daily-driver workhorse for provable, verifiable, hill-climbable engineering (implementing specs, multi-file builds, test harnesses, security/code audits) with **~${headroom}x Max subscription headroom** over Fable.`,
    `- **${mF.label}:** Escalation specialist for unprovable architectural judgment, creative/UI taste & genuinely distinct options, structural blind-spot audits (paddo.dev 4/4 vs 1/4 hidden-bug reviews), and breaking stuck Opus nitpick loops.`,
    `- **Single-loop first:** Keep \`<=1\`-context tasks and \`<${sbRule.max_code_lines} LOC\` single-module work in the main session (avoid \`+62%\` / \`2.8x\` small-task subagent overhead tax).`,
    "",
    "## 4. 12-Class Routing Table (Max Default + Profile Deltas)",
    "",
    ...buildCompactClassTableLines(inputs),
    "",
    `- **Override rules:** \`small_bug\` (\`<${sbRule.max_code_lines} LOC\` with code in prompt + clear check) -> \`${sbRule.as}\` (\`${pairShort(inputs.classes[sbRule.as].start.max)}\`). \`named_effort\` wins except \`${neRule.floor_class} >= ${pairShort(inputs.classes[neRule.floor_class].start.max)}\` and coding never defaults to \`${inputs.excluded_coding_efforts.join("/")}\`. \`unblock_escalation\` triggers \`unblock_loop\` after ${ubRule.max_failed_attempts} failed Opus attempts. \`cache_preservation\`: prefer \`/effort\` or a named subagent over mid-session \`/model\`. Use \`/model-router:route <task>\` for full 4-profile ladders.`,
    "",
    "## 5. Seven Specialized Subagents (`model-router:*`)",
    "",
    ...agentBullets,
    "",
    "## 6. Five Multi-Phase Playbooks & Written-Spec Hygiene",
    "",
    ...buildPlaybookSummaryLines(inputs, { boldNames: true }),
    "- **Written-Spec Handoff:** Stepping down model tiers (`Fable -> Opus/Sonnet`) silently drops preserved thinking blocks and `/model` resets cache — always emit a self-contained written specification (goals, invariants, file contracts, exact verification commands).",
    "",
    "## 7. Spawn Table, Safety Fallbacks & Cache Controls",
    "",
    `- **Spawn table (enforced by \`PreToolUse\` on \`${inputs.constraints.claude_code_hooks.pre_tool_use_matcher}\`, by agent/model/effort only):** Haiku only on \`locator\` and \`runner\` (never digestion/research/coding/debug/review, never \`>${hThreshK}K\` context, ${hCliff.multiplier}x price cliff); NEVER \`Opus · low\` outside \`checkable_escalation\` pass-1 (\`escalation_pass1=true\`); NEVER \`Fable · max\` on coding (regresses 58.5 -> 55.7 @ $44.22); NEVER \`Sonnet · max\` (193k-285k token bloat); NEVER \`Haiku · low\`; never \`model\`/\`effort\` on a fork. Built-in and third-party agents spawned without a model pass. Use \`64K-128K\` max_tokens on Opus/Fable, never 16K.`,
    `- **Risky Pause-Guard:** On \`risky\` work (security/auth/secrets/payments/destructive migrations/live prod/legal/medical), never drop below \`${pairLabel(inputs, inputs.classes.risky.start.max)}\`, plan first, and **if running on Haiku or Sonnet, ask before acting**.`,
    `- **4-Model Safety Fallbacks:** BOTH \`${mO.label}\` and \`${mF.label}\` run cyber/bio/RSI safety classifiers (\`${cyberFb}\` cyber / \`${bioFb}\` bio; Shade IPI ${mF.safety_fallback.shade_coding_ipi_fallback_pct}% Fable / ${mO.safety_fallback.shade_coding_ipi_fallback_pct}% Opus -> advise \`/config\` ask-each-time; vetted orgs use \`claude-mythos-5-2\`). \`${mS.label}\` -> \`${sonnetCyberFb}\` (cyber/RSI) / refusal (bio). \`${mH.label}\` -> refusal.`,
    `- **Cache & Controls:** \`/effort\` or one-turn \`ultrathink\` (\`xhigh\`; NOT \`ultracode\`) keeps prompt cache; avoid mid-session \`/model\` (+42% cache-bust tax); keep 5m \`subagentPromptCacheTtl\` on fast workers. ${orch.advisor_fallback_note} \`${orch.keyword_off}\` disables routing for a turn; \`${orch.keyword_on}\` enables active selective orchestration. Open with \`⚙ Better on <model> · <effort>: <reason>\` only when mismatched and not delegating; append one concise summary line after delegating.`,
    "",
  ];

  return fm.join("\n") + "\n\n" + lines.join("\n");
}

function buildPluginRouteSkillMd(inputs) {
  const sbRule = inputs.rules.small_bug;
  const neRule = inputs.rules.named_effort;
  const ubRule = inputs.rules.unblock_escalation;
  const maxRounds = inputs.classes.review.max_review_rounds;
  const hThreshK = haikuCliffK(inputs);
  const sub = inputs.pricing_economics.subscription_vs_api_divergence;
  const mO = inputs.models.opus;
  const mF = inputs.models.fable;
  const cyberFb = formatSafetyModel(mO.safety_fallback.cyber);
  const bioFb = formatSafetyModel(mO.safety_fallback.bio);

  const fm = [
    "---",
    "name: route",
    `description: ${yamlQuote(`Show v${inputs.version} model-router ladders, 5 playbooks, and 7 subagents for a task. Type /model-router:route followed by the task.`)}`,
    'argument-hint: "[task]"',
    "disable-model-invocation: true",
    "---",
  ];

  const lines = [
    `Answer concisely (at most 12 lines) for \`"$ARGUMENTS"\` using the v${inputs.version} routing table below.`,
    "",
    "1. **Classify the task:** Name its class (1 of 12), temperament (`mechanical` | `provable` | `judgment`), start `(model, effort)` + checked start for the active profile (`max` default, `ultra` same as `max`, or `api`/`pro`/`lean`), matching playbook (`spec_then_build`, `unblock_loop`, `multi_window_digest`, `scoped_build`, `checkable_escalation`, or solo), and subagent role (from the 7 `model-router:*` agents).",
    `2. **Apply override rules:** \`small_bug\` (\`<${sbRule.max_code_lines} LOC\` with code in prompt + clear check -> \`${sbRule.as}\`, \`${pairLabel(inputs, inputs.classes[sbRule.as].start.max)}\`); \`named_effort\` wins except \`${neRule.floor_class}\` floor (\`${pairLabel(inputs, inputs.classes[neRule.floor_class].start.max)}\`) and \`${inputs.excluded_coding_efforts.join("/")}\` excluded from coding ladders; \`unblock_escalation\` after ${ubRule.max_failed_attempts} failed Opus attempts. For \`risky\` work on Haiku or Sonnet, **ask before acting** and plan first.`,
    "",
    "## 12 Classes & 4-Profile Ladders",
    "",
    "| Class | Temp | `max` (checked) | `api` | `pro` | `lean` | Delegate / Playbook |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];

  for (const clsName of inputs.class_order) {
    const c = inputs.classes[clsName];
    const maxChk = samePair(c.start.max, c.checked_start.max) ? "" : ` (chk: ${pairShort(c.checked_start.max)})`;
    const delParts = [];
    if (c.delegate) delParts.push(`\`model-router:${c.delegate}\``);
    else if (c.verify_delegate) delParts.push(`verify: \`model-router:${c.verify_delegate}\``);
    if (c.pipeline) delParts.push(`\`${c.pipeline}\``);
    lines.push(
      `| \`${clsName}\` | ${c.temperament} | ${ladderShort(c.ladder.max)}${maxChk} | ${ladderShort(c.ladder.api)} | ${ladderShort(c.ladder.pro)} | ${ladderShort(c.ladder.lean)} | ${delParts.join(" · ") || "—"} |`
    );
  }

  const routeAgentList = EXPECTED_AGENTS.map((aName) => {
    const ag = inputs.agents[aName];
    const tags = [`\`${pairLabel(inputs, [ag.model, ag.effort])}\``];
    if (ag.pro_fallback_model) {
      tags.push(`Pro -> \`${pairLabel(inputs, [ag.pro_fallback_model, ag.pro_fallback_effort])}\``);
    }
    if (aName === "reviewer") tags.push(`\`<=${maxRounds}\` rounds`);
    if (aName === "digester") tags.push("`>1` ctx only");
    if (ag.autoCompactWindow) tags.push(`\`<=${Math.round(ag.autoCompactWindow / 1000)}K\``);
    return `\`model-router:${aName}\` (${tags.join(", ")})`;
  }).join(", ");

  const stb = inputs.pipelines.spec_then_build;
  const ubl = inputs.pipelines.unblock_loop;
  const mwd = inputs.pipelines.multi_window_digest;
  const scb = inputs.pipelines.scoped_build;
  const chk = inputs.pipelines.checkable_escalation;

  lines.push("");
  lines.push("## 7 Subagents & Operational Reminders");
  lines.push("");
  lines.push(`- **Agents:** ${routeAgentList}.`);
  lines.push(
    `- **Playbooks:** \`spec_then_build\` (${formatStepProfileSpec(stb.steps[0], { includeProLean: true })} spec -> ${formatStepProfileSpec(stb.steps[1])} build -> ${formatStepProfileSpec(stb.steps[2])} verify -> ${formatStepProfileSpec(stb.steps[3])} audit; written spec required on step-down), \`unblock_loop\` (${formatStepProfileSpec(ubl.steps[0], { includeProLean: true })} diagnoses stuck Opus loop), \`multi_window_digest\` (>1 ctx ${formatStepProfileSpec(mwd.steps[0])} shards -> ${formatStepProfileSpec(mwd.steps[1])} synthesis), \`scoped_build\` (optional \`${scb.steps[0].agent}\` -> \`${scb.steps[1].agent}\` ${formatStepProfileSpec(scb.steps[1])} -> \`${scb.steps[2].agent}\` ${formatStepProfileSpec(scb.steps[2])}), \`checkable_escalation\` (${formatStepProfileSpec(chk.steps[0])} pass-1 w/ \`escalation_pass1=true\` -> \`${chk.steps[1].agent}\` -> ${formatStepProfileSpec(chk.steps[2])}).`
  );
  lines.push(
    `- **Controls & Safety:** \`/effort\` or \`ultrathink\` (\`xhigh\`; NOT \`ultracode\`) preserves cache; mid-session \`/model\` busts cache (+42% tax) — prefer non-fork \`Agent(subagent_type, model, effort)\`. Haiku is banned from digestion/research/coding/debug/review and \`>${hThreshK}K\` context; \`${inputs.excluded_coding_efforts.join("/")}\` is excluded from coding ladders. Both ${mO.label} and ${mF.label} run cyber/bio safety fallbacks (\`${cyberFb}\`/\`${bioFb}\`); \`/advisor fable\` is emergency-only after ${sub.fable_weekly_cap_pct}% Fable cap.`
  );
  lines.push("");
  return fm.join("\n") + "\n\n" + lines.join("\n");
}

// ============================================================================
// PLUGINS/MODEL-ROUTER/README.MD (GENERATED — ZERO DRIFT)
// ============================================================================
function buildPluginReadme(inputs, csvSummary) {
  const hThreshK = haikuCliffK(inputs);
  const dig = inputs.agents.digester;
  const lines = [
    `# model-router (Claude Code plugin v${inputs.version})`,
    "",
    `Evidence-driven, phase-aware model, effort, and subagent router for Claude Code grounded in ${csvSummary.total_rows} verified multi-source benchmark rows (${csvSummary.sources_in_csv} CSV / ${csvSummary.sources_registered} registered sources, ${csvSummary.non_vendor_pct}% non-vendor). Embeds the Opus-vs-Fable provability axis, single-loop-first selective orchestration, 12 task classes, 5 multi-phase playbooks, and ${EXPECTED_PROFILES.length} billing profiles (${EXPECTED_PROFILES.map((p) => `\`${p}\``).join(", ")}${sameTableNote(inputs) ? "; " + sameTableNote(inputs) : ""}).`,
    "",
    "## 7 Specialized CamelCase Subagents (`agents/`)",
    "",
    "| Agent | Model | Effort | Allowed Efforts | Read-Only | Auto-Compact | Pro Fallback | Purpose |",
    "| --- | --- | --- | --- | --- | ---: | --- | --- |",
  ];
  for (const aName of EXPECTED_AGENTS) {
    const ag = inputs.agents[aName];
    const proFb = ag.pro_fallback_model ? pairLabel(inputs, [ag.pro_fallback_model, ag.pro_fallback_effort]) : "—";
    const desc = sanitizeAgentDescription(ag.description);
    lines.push(
      `| \`model-router:${ag.name}\` | ${inputs.models[ag.model].label} | \`${ag.effort}\` | ${ag.allowed_efforts.join(", ")} | ${ag.readonly ? "yes" : "no"} | ${ag.autoCompactWindow ?? "—"} | ${proFb} | ${desc} |`
    );
  }
  lines.push("");
  lines.push(
    `*(Note: The legacy Haiku low-effort exploration agent has been retired and replaced by \`locator\` for <=${hThreshK}K mechanical lookup and \`digester\` on ${pairLabel(inputs, [dig.model, dig.effort])} for >1-context codebase digestion.)*`
  );
  lines.push("");
  lines.push("## Skills & Hooks");
  lines.push("");
  lines.push("- **2 Plugin Skills:** Auto-invocable `model-router` (`skills/model-router/SKILL.md`) + manual `/model-router:route [task]` (`skills/route/SKILL.md`, `disable-model-invocation: true`).");
  lines.push(
    `- **6 Lifecycle Hooks (\`hooks/hooks.json\`):** \`SessionStart\`, \`UserPromptSubmit\`, \`PreModelSwitch\`, \`PostModelSwitch\`, \`Stop\`, and \`PreToolUse\` (matcher strictly \`"${inputs.constraints.claude_code_hooks.pre_tool_use_matcher}"\` — NEVER hooks \`Bash\`, \`Write\`, or \`Edit\`).`
  );
  lines.push("");
  lines.push("## 5 Multi-Phase Playbooks");
  lines.push("");
  for (const plId of EXPECTED_PIPELINES) {
    const pl = inputs.pipelines[plId];
    lines.push(`- **\`${plId}\`** (${pl.name}): ${pl.trigger}`);
  }
  lines.push("");
  lines.push("## Requirements & Environment Variables");
  lines.push("");
  lines.push(
    `- **Requirements:** Claude Code **${inputs.models.fable.min_cc_version}+** recommended (for ${inputs.models.fable.label}, \`Agent.effort\`, and \`autoCompactWindow\`; **${inputs.models.haiku.min_cc_version}+** minimum on Pro without Fable) and **Node 18+** as \`node\`.`
  );
  lines.push("- **Env vars:** `MODEL_ROUTER_PROFILE=" + EXPECTED_PROFILES.join("|") + "` (default `max`), `MODEL_ROUTER_GUARD=0` (disables `PreToolUse` spawn guard), `MODEL_ROUTER_KEYWORD_HINTS=1|0` (toggles visible upward keyword hints).");
  lines.push("- Full documentation, standalone `claude.ai` ZIP packager (`tools/package-skill.js`), and evidence ledger live in the [repository README](../../README.md).");
  lines.push("");
  return lines.join("\n");
}

// ============================================================================
// CHAT/INSTRUCTIONS.TXT (STRICTLY CLAUDE.AI / DESKTOP CHAT — ZERO CC COMMANDS)
// ============================================================================
function buildChatInstructions(inputs) {
  const cQuick = inputs.classes.quick;
  const cLookup = inputs.classes.lookup;
  const cWrite = inputs.classes.write;
  const cEdit = inputs.classes.edit;
  const cArch = inputs.classes.architecture;
  const cRisky = inputs.classes.risky;
  const cReview = inputs.classes.review;
  const cUnsure = inputs.classes.unsure;
  const hThreshK = haikuCliffK(inputs);
  const locCap = inputs.rules.small_bug.max_code_lines;
  const maxRounds = cReview.max_review_rounds;
  const headroom = formatRatio(inputs.pricing_economics.subscription_vs_api_divergence.opus_vs_fable_max_headroom_ratio);
  const opusLbl = inputs.models.opus.label;
  const fableLbl = inputs.models.fable.label;
  const cyberFb = formatSafetyModel(inputs.models.opus.safety_fallback.cyber);
  const bioFb = formatSafetyModel(inputs.models.opus.safety_fallback.bio);

  const quickStr = samePair(cQuick.start.max, cQuick.checked_start.max)
    ? `quick ${pairLabel(inputs, cQuick.start.max)} (<=${hThreshK}K)`
    : `quick ${pairLabel(inputs, cQuick.start.max)} (${pairShort(cQuick.checked_start.max)} 1-turn check, <=${hThreshK}K)`;
  const lookupStr = samePair(cLookup.start.max, cLookup.checked_start.max)
    ? `lookup ${pairShort(cLookup.start.max)} (<=${hThreshK}K exact)`
    : `lookup ${pairShort(cLookup.start.max)} (${pairShort(cLookup.checked_start.max)} w/ check, <=${hThreshK}K)`;
  const writeStr = samePair(cWrite.start.max, cWrite.checked_start.max)
    ? `write ${pairLabel(inputs, cWrite.start.max)}`
    : `write ${pairLabel(inputs, cWrite.start.max)} (${pairShort(cWrite.checked_start.max)} w/ check)`;
  const editStr = samePair(cEdit.start.max, cEdit.checked_start.max)
    ? `edit (<${locCap} LOC) ${pairShort(cEdit.start.max)}`
    : `edit (<${locCap} LOC) ${pairShort(cEdit.start.max)} (${pairShort(cEdit.checked_start.max)} w/ check)`;
  const midStr = formatGroupedMaxStarts(inputs, ["implement", "digest", "debug", "research"]);
  const archStr = `architecture ${pairShort(cArch.start.max)}${formatArchDelta(inputs, "on")}`;
  const riskyStr = `risky ${pairShort(cRisky.start.max)} (plan first, never lower)`;
  const reviewStr = `review ${pairShort(cReview.start.max)} (>= author, <=${maxRounds} rounds)`;
  const unsureStr = `unsure ${pairShort(cUnsure.start.max)}`;

  const text = [
    `Route each prompt via model-router v${inputs.version} (Max default).`,
    `If the active model or effort does not fit, open with "⚙ Better on <model> · <effort>: <reason>" pointing to the UI model and effort picker, then answer; stay silent when it fits.`,
    `Provability rule: ${opusLbl} (high/medium) handles provable, verifiable engineering (~${headroom}x Max headroom); ${fableLbl} (medium/high, never max) handles unprovable architecture, taste, blind-spot audits, and unblocking Opus loops.`,
    `Max starts: ${quickStr}; ${lookupStr}; ${writeStr}; ${editStr}; ${midStr}; ${archStr}; ${riskyStr}; ${reviewStr}; ${unsureStr}.`,
    `Overrides: <${locCap} LOC bug w/ code+check -> ${pairShort(inputs.classes[inputs.rules.small_bug.as].start.max)}; named effort wins except risky >= ${pairShort(cRisky.start.max)} and no coding ${inputs.excluded_coding_efforts.join("/")}.`,
    `Risky pause-guard: on Haiku or Sonnet for risky work, ask before acting; both ${opusLbl} and ${fableLbl} run cyber/bio classifiers (${cyberFb}/${bioFb} fallback).`,
    `Never recommend Haiku for digestion, research, fact-checking, coding, or review (or >${hThreshK}K); never Opus · low unverified, Fable · max, or Sonnet · max.`,
    `For foundational design or unblocking loops, write a self-contained spec in Fable before switching to a fresh Opus chat (stepping down drops thinking blocks and resets cache).`,
    `"${inputs.orchestrator.keyword_off}" turns routing off for a turn; use the uploaded model-router skill for full Max/API/Pro/Lean ladders.`,
  ].join(" ");
  return text + "\n";
}

// ============================================================================
// CHAT/CLAUDE-MD.TXT (CLAUDE CODE CLAUDE.MD DROP-IN)
// ============================================================================
function buildChatClaudeMd(inputs) {
  const cQuick = inputs.classes.quick;
  const cLookup = inputs.classes.lookup;
  const cWrite = inputs.classes.write;
  const cEdit = inputs.classes.edit;
  const cArch = inputs.classes.architecture;
  const cRisky = inputs.classes.risky;
  const cReview = inputs.classes.review;
  const cUnsure = inputs.classes.unsure;
  const hThreshK = haikuCliffK(inputs);
  const locCap = inputs.rules.small_bug.max_code_lines;
  const maxRounds = cReview.max_review_rounds;
  const ubTries = inputs.rules.unblock_escalation.max_failed_attempts;
  const sub = inputs.pricing_economics.subscription_vs_api_divergence;
  const headroom = formatRatio(sub.opus_vs_fable_max_headroom_ratio);
  const opusLbl = inputs.models.opus.label;
  const fableLbl = inputs.models.fable.label;
  const cyberFb = formatSafetyModel(inputs.models.opus.safety_fallback.cyber);
  const bioFb = formatSafetyModel(inputs.models.opus.safety_fallback.bio);

  const quickStr = samePair(cQuick.start.max, cQuick.checked_start.max)
    ? `quick ${pairLabel(inputs, cQuick.start.max)} (<=${hThreshK}K)`
    : `quick ${pairLabel(inputs, cQuick.start.max)} (${pairShort(cQuick.checked_start.max)} 1-turn, <=${hThreshK}K)`;
  const lookupStr = samePair(cLookup.start.max, cLookup.checked_start.max)
    ? `lookup ${pairShort(cLookup.start.max)} (<=${hThreshK}K exact)`
    : `lookup ${pairShort(cLookup.start.max)} (${pairShort(cLookup.checked_start.max)} w/ check, <=${hThreshK}K)`;
  const writeStr = samePair(cWrite.start.max, cWrite.checked_start.max)
    ? `write ${pairLabel(inputs, cWrite.start.max)}`
    : `write ${pairLabel(inputs, cWrite.start.max)} (${pairShort(cWrite.checked_start.max)} w/ check)`;
  const editStr = samePair(cEdit.start.max, cEdit.checked_start.max)
    ? `edit (<${locCap} LOC) ${pairShort(cEdit.start.max)}`
    : `edit (<${locCap} LOC) ${pairShort(cEdit.start.max)} (${pairShort(cEdit.checked_start.max)} w/ check)`;
  const midStr = formatGroupedMaxStarts(inputs, ["implement", "digest", "debug", "research"]);
  const archStr = `architecture ${pairShort(cArch.start.max)}${formatArchDelta(inputs, "prefix")}`;
  const riskyStr = `risky ${pairShort(cRisky.start.max)} (plan first, never lower)`;
  const reviewStr = `review ${pairShort(cReview.start.max)} (>= author, <=${maxRounds} rounds)`;
  const unsureStr = `unsure ${pairShort(cUnsure.start.max)}`;

  const formatChatAgent = (aName, prefixModelRouter) => {
    const ag = inputs.agents[aName];
    const tags = [pairShort([ag.model, ag.effort])];
    if (ag.pro_fallback_model) tags.push(`Pro->${pairShort([ag.pro_fallback_model, ag.pro_fallback_effort])}`);
    if (ag.readonly) tags.push("ro");
    if (aName === "reviewer") tags.push(`<=${maxRounds} rounds`);
    if (aName === "digester") tags.push(">1 ctx");
    if (ag.autoCompactWindow) tags.push(`<=${Math.round(ag.autoCompactWindow / 1000)}K \`autoCompactWindow: ${ag.autoCompactWindow}\``);
    const label = prefixModelRouter ? `\`model-router:${aName}\`` : `\`${aName}\``;
    return `${label} (${tags.join(", ")})`;
  };

  const loc = inputs.agents.locator;
  const run = inputs.agents.runner;
  const sameHaiku =
    loc.model === run.model &&
    loc.effort === run.effort &&
    loc.readonly === run.readonly &&
    loc.autoCompactWindow === run.autoCompactWindow;

  const agentParts = [
    formatChatAgent("architect", true),
    formatChatAgent("implementer", false),
    formatChatAgent("reviewer", false),
    formatChatAgent("digester", false),
    formatChatAgent("builder", false),
  ];
  if (sameHaiku) {
    const tags = [pairShort([loc.model, loc.effort])];
    if (loc.readonly) tags.push("ro");
    if (loc.autoCompactWindow) tags.push(`<=${Math.round(loc.autoCompactWindow / 1000)}K \`autoCompactWindow: ${loc.autoCompactWindow}\``);
    agentParts.push(`\`locator\` & \`runner\` (${tags.join(", ")})`);
  } else {
    agentParts.push(formatChatAgent("locator", false));
    agentParts.push(formatChatAgent("runner", false));
  }

  const lines = [
    `## model-router (v${inputs.version})`,
    "",
    `- **Placement (Max; \`/model-router:route\`):** ${opusLbl} = provable/verifiable (~${headroom}x Max headroom); ${fableLbl} = unprovable judgment, taste, blind-spot audits, unblocking loops. Starts: ${quickStr}; ${lookupStr}; ${writeStr}; ${editStr}; ${midStr}; ${archStr}; ${riskyStr}; ${reviewStr}; ${unsureStr}. Small bug (<${locCap} LOC w/ code+check) -> ${pairShort(inputs.classes[inputs.rules.small_bug.as].start.max)}; named effort wins except risky >= ${pairShort(cRisky.start.max)} and no coding \`${inputs.excluded_coding_efforts.join("/")}\`.`,
    `- **Advisory & Safety:** Open \`⚙ Better on <model> · <effort>: <reason>\` only when mismatched & not delegating. On Haiku/Sonnet for risky work, **ask before acting**. Both ${opusLbl} & ${fableLbl} run cyber/bio fallbacks (${cyberFb}/${bioFb}; set \`/config\` to ask).`,
    `- **Single-Loop First & 7 Subagents:** Keep \`<=1\`-ctx/\`<${locCap} LOC\` in main Opus/Fable. Non-fork \`Agent(subagent_type, model, effort)\` ONLY: ${agentParts.join(", ")}.`,
    `- **Playbooks & Bans:** \`spec_then_build\` (written spec on step-down), \`unblock_loop\` (${ubTries} failed tries), \`multi_window_digest\` (>1 ctx), \`scoped_build\`, \`checkable_escalation\` (\`escalation_pass1=true\`). NEVER Haiku for digestion/research/coding/debug/review; NEVER \`Opus · low\` unverified, \`Fable · max\`, \`Sonnet · max\`, \`Haiku · low\`, or model/effort on a fork.`,
    `- **Cache & Controls:** Prefer \`/effort\` or \`ultrathink\` over \`/model\` (+42% cache-bust); \`/advisor fable\` emergency-only after ${sub.fable_weekly_cap_pct}% cap; \`${inputs.orchestrator.keyword_off}\` off; \`${inputs.orchestrator.keyword_on}\` on.`,
    "",
  ];
  return lines.join("\n");
}

// ============================================================================
// EVIDENCE/LADDERS.MD (FULL DERIVATION + LIVE POINTS.CSV EVIDENCE)
// ============================================================================
function buildLaddersMd(inputs, csvSummary, bySourceBench, sourceRegistry) {
  const pe = inputs.pricing_economics;
  const bl = pe.blended_agentic_94pct_cache_per_mtok;

  const lines = [
    "# Ladders & Routing Policy Derivation (generated by tools/build.js; do not edit)",
    "",
    `- **Schema & Version:** v${inputs.schema_version} / \`${inputs.version}\` (default profile: \`${inputs.default_profile}\`, as of \`${pe.as_of}\`)`,
    `- **Live Dataset Provenance (\`evidence/points.csv\` + \`evidence/sources.md\`):** **${csvSummary.total_rows}** verified rows across **${csvSummary.sources_in_csv}** CSV sources / **${csvSummary.sources_registered}** registered sources (**${csvSummary.benchmarks_in_csv}** distinct benchmarks, **${csvSummary.non_vendor_pct}%** non-vendor; \`independent: ${csvSummary.by_grade.independent}\`, \`vendor: ${csvSummary.by_grade.vendor}\`, \`empirical_study: ${csvSummary.by_grade.empirical_study}\`, \`community_repo: ${csvSummary.by_grade.community_repo}\`, \`community: ${csvSummary.by_grade.community}\`; ${csvSummary.with_cost_rows} rows with USD cost).`,
    "",
    "## Provenance Trust Weights & Blended Pricing",
    "",
    "| Grade | Trust Weight | CSV Rows |",
    "| --- | ---: | ---: |",
  ];
  for (const g of ["independent", "empirical_study", "vendor", "community_repo", "community"]) {
    lines.push(`| \`${g}\` | ${inputs.trust_weights[g].toFixed(2)} | ${csvSummary.by_grade[g]} |`);
  }
  lines.push("");
  lines.push("| Model | Input / Output ($/MTok) | Cache Read ($/MTok) | 94%-Cache Blended ($/MTok) | Default CC Effort |");
  lines.push("| --- | --- | --- | ---: | --- |");
  const hThreshK = haikuCliffK(inputs);
  for (const mKey of EXPECTED_MODELS) {
    const m = inputs.models[mKey];
    const bStr =
      mKey === "haiku"
        ? `$${bl.haiku_lte_100k.toFixed(4)} (<=${hThreshK}K) / $${bl.haiku_gt_100k.toFixed(4)} (>${hThreshK}K)`
        : `$${bl[mKey].toFixed(4)}`;
    lines.push(
      `| ${m.label} | $${m.input_per_mtok.toFixed(2)} / $${m.output_per_mtok.toFixed(2)} | $${m.cache_read_per_mtok.toFixed(2)} | ${bStr} | \`${m.default_effort_cc}\` |`
    );
  }
  lines.push("");
  lines.push(`**Excluded coding efforts (\`${inputs.excluded_coding_efforts.join(", ")}\`):** ${inputs.excluded_coding_efforts_why}`);
  lines.push("");
  lines.push(`## Task Classes (12 Classes × ${EXPECTED_PROFILES.length} Profiles)`);
  lines.push("");

  const currentClaudeRe = /^(Haiku 5\.5|Sonnet 5\.5|Opus 5\.5|Fable 5\.2)\b/;

  for (const clsName of inputs.class_order) {
    const c = inputs.classes[clsName];
    lines.push(`### \`${clsName}\``);
    lines.push("");
    const flags = [];
    if (c.plan_first) flags.push("`plan_first`");
    if (c.no_step_down) flags.push("`no_step_down`");
    if (c.not_below_author) flags.push("`not_below_author`");
    if (c.forbid_haiku) flags.push("`forbid_haiku`");
    if (c.ask_on_haiku_or_sonnet) flags.push("`ask_on_haiku_or_sonnet`");
    if (c.max_context_tokens) flags.push(`\`max_context_tokens=${c.max_context_tokens}\``);
    if (c.max_review_rounds) flags.push(`\`max_review_rounds=${c.max_review_rounds}\``);
    const metaParts = [
      `Temperament: \`${c.temperament}\``,
      `Delegate: ${c.delegate ? `\`${c.delegate}\`` : "none"}`,
      hasOwn(c, "verify_delegate") && c.verify_delegate ? `Verify Delegate: \`${c.verify_delegate}\`` : null,
      `Pipeline: ${c.pipeline ? `\`${c.pipeline}\`` : "none"}`,
      flags.length ? `Flags: ${flags.join(", ")}` : null,
      Array.isArray(c.legacy_aliases) && c.legacy_aliases.length
        ? `Legacy Aliases: ${c.legacy_aliases.map((a) => `\`${a}\``).join(", ")}`
        : null,
    ].filter(Boolean);
    lines.push(`- ${metaParts.join(" · ")}`);
    lines.push(`- **Task:** ${c.task}`);
    lines.push(
      `- **Reason:** ${String(c.reason).replace(/\bv0\.3\.0(?:'s)?\b/gi, (m) =>
        m.endsWith("'s") ? "the legacy" : "the legacy release"
      )}`
    );
    if (c.note) lines.push(`- **Note:** ${c.note}`);
    lines.push("");
    lines.push("| Profile | Start | Checked Start | Escalation Ladder |");
    lines.push("| --- | --- | --- | --- |");
    for (const pKey of EXPECTED_PROFILES) {
      lines.push(
        `| \`${pKey}\` | ${pairLabel(inputs, c.start[pKey])} | ${pairLabel(inputs, c.checked_start[pKey])} | ${ladderLabel(inputs, c.ladder[pKey])} |`
      );
    }
    lines.push("");
    lines.push("**Multi-Source Evidence Citations:**");
    for (const cit of c.benchmarks) {
      if (typeof cit !== "string") continue;
      const sepIdx = cit.indexOf(":");
      const source = sepIdx === -1 ? cit.trim() : cit.slice(0, sepIdx).trim();
      const bench = sepIdx === -1 ? "" : cit.slice(sepIdx + 1).trim();
      const srcObj = sourceRegistry.get(source);
      const grade = srcObj ? srcObj.grade : "unknown";
      const tw = inputs.trust_weights[grade] !== undefined ? inputs.trust_weights[grade].toFixed(2) : "—";
      const matched = bySourceBench.get(`${source}:::${bench}`) || [];
      if (matched.length === 0) {
        lines.push(`- \`${cit}\` — [qualitative source: \`${grade}\`, weight ${tw}, registered in \`evidence/sources.md\`]`);
      } else {
        const claudeRows = matched.filter((r) => currentClaudeRe.test(r.model));
        const sampleRows = (claudeRows.length > 0 ? claudeRows : matched).slice(0, 6);
        const metricLabel = sampleRows[0].metric;
        const pts = sampleRows
          .map((r) => {
            const cPart = r.cost_usd !== null ? ` @ $${r.cost_usd}` : "";
            return `${r.model} (${r.effort}): ${r.score}${cPart}`;
          })
          .join("; ");
        const moreCount = matched.length - sampleRows.length;
        const more = moreCount > 0 ? ` (+${moreCount} more ${moreCount === 1 ? "row" : "rows"})` : "";
        const rowWord = matched.length === 1 ? "CSV row" : "CSV rows";
        lines.push(`- \`${cit}\` [\`${grade}\`, w=${tw}, ${matched.length} ${rowWord}, metric \`${metricLabel}\`]: ${pts}${more}`);
      }
    }
    lines.push("");
  }

  lines.push("## Multi-Phase Orchestration Pipelines (5 Pipelines)");
  lines.push("");
  for (const plId of EXPECTED_PIPELINES) {
    const pl = inputs.pipelines[plId];
    lines.push(`### \`${plId}\` — ${pl.name}`);
    lines.push("");
    lines.push(`- **Trigger:** ${pl.trigger}`);
    if (pl.small_task_solo_threshold) lines.push(`- **Solo Threshold:** ${pl.small_task_solo_threshold}`);
    lines.push(`- **Handoff Hygiene:** ${pl.handoff_hygiene}`);
    if (pl.max_review_rounds) lines.push(`- **Max Review Rounds:** ${pl.max_review_rounds}`);
    lines.push("");
    lines.push("| Phase | Agent | `max` | `api` | `pro` | `lean` | Confirm Rules | Output |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const st of pl.steps) {
      const cell = (p) => pairLabel(inputs, [st.model_by_profile[p], st.effort_by_profile[p]]);
      const conf = [];
      if (Array.isArray(st.confirm_on_profiles) && st.confirm_on_profiles.length > 0) {
        conf.push(`confirm_on_profiles: ${st.confirm_on_profiles.join(",")}`);
      }
      if (Array.isArray(st.confirm_on_fable_escalation) && st.confirm_on_fable_escalation.length > 0) {
        conf.push(`confirm_on_fable_escalation: ${st.confirm_on_fable_escalation.join(",")}`);
      }
      if (st.escalation_pass1) conf.push("escalation_pass1: true");
      if (st.optional) conf.push("optional");
      if (st.parallel) conf.push("parallel");
      lines.push(
        `| \`${st.phase}\` | ${st.agent ? `\`${st.agent}\`` : "main"} | ${cell("max")} | ${cell("api")} | ${cell("pro")} | ${cell("lean")} | ${conf.join("; ") || "—"} | ${st.output} |`
      );
    }
    lines.push("");
  }

  lines.push("## Specialized Subagent Roster (7 Agents)");
  lines.push("");
  lines.push("| Agent | Model | Default Effort | Allowed Efforts | Read-Only | Tools | Disallowed Tools | Auto-Compact | Pro Fallback |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | ---: | --- |");
  for (const aName of EXPECTED_AGENTS) {
    const ag = inputs.agents[aName];
    const proFb = ag.pro_fallback_model ? pairLabel(inputs, [ag.pro_fallback_model, ag.pro_fallback_effort]) : "—";
    lines.push(
      `| \`${ag.name}\` | ${inputs.models[ag.model].label} | \`${ag.effort}\` | ${ag.allowed_efforts.join(", ")} | ${ag.readonly ? "yes" : "no"} | ${ag.tools.join(", ")} | ${ag.disallowedTools.length ? ag.disallowedTools.join(", ") : "—"} | ${ag.autoCompactWindow ?? "—"} | ${proFb} |`
    );
  }
  const dig = inputs.agents.digester;
  lines.push("");
  lines.push(
    `*(Legacy Haiku low-effort exploration agent retired in v1.0.0; replaced by \`locator\` for <=${hThreshK}K exact retrieval and \`digester\` on ${pairLabel(inputs, [dig.model, dig.effort])} for >1-context codebase comprehension.)*`
  );
  lines.push("");
  return lines.join("\n");
}

// ============================================================================
// README.MD GENERATED BLOCK (<!-- table:start --> ... <!-- table:end -->)
// ============================================================================
function buildReadmeTableBlock(inputs, csvSummary) {
  const lines = [
    "## The table",
    "",
    `Each class defines a **Start (Max)**, a **Checked Start** (when a fast deterministic test/check exists), an escalation **Climb**, and profile starts for **\`api\`** (direct API cache-read parity), **\`pro\`** (no Fable allowance), and **\`lean\`** (Fable conservation with confirmation).${sameTableNote(inputs) ? ` ${sameTableNote(inputs)}.` : ""}`,
    "",
    "| Class | Temperament | Start (Max) | Checked Start | Climb To (Max) | API / Pro / Lean Starts | Delegate / Playbook |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];

  for (const clsName of inputs.class_order) {
    const c = inputs.classes[clsName];
    const maxS = pairLabel(inputs, c.start.max);
    const maxChk = samePair(c.start.max, c.checked_start.max) ? "—" : pairLabel(inputs, c.checked_start.max);
    const climb = ladderLabel(inputs, c.ladder.max, true);
    const apiS = pairShort(c.start.api);
    const proS = pairShort(c.start.pro);
    const leanS = pairShort(c.start.lean);
    const maxShort = pairShort(c.start.max);
    const profileCol =
      apiS === maxShort && proS === maxShort && leanS === maxShort
        ? "same"
        : `${apiS} / ${proS} / ${leanS}`;
    const delParts = [];
    if (c.delegate) delParts.push(`\`${c.delegate}\``);
    else if (c.verify_delegate) delParts.push(`verify: \`${c.verify_delegate}\``);
    if (c.pipeline) delParts.push(`\`${c.pipeline}\``);
    lines.push(
      `| **\`${clsName}\`**: ${c.help} | ${c.temperament} | ${maxS} | ${maxChk} | ${climb} | ${profileCol} | ${delParts.join(" · ") || "—"} |`
    );
  }

  const sbRule = inputs.rules.small_bug;
  const neRule = inputs.rules.named_effort;
  const maxRounds = inputs.classes.review.max_review_rounds;
  const sub = inputs.pricing_economics.subscription_vs_api_divergence;
  const mO = inputs.models.opus;
  const mF = inputs.models.fable;
  const cyberFb = formatSafetyModel(mO.safety_fallback.cyber);
  const bioFb = formatSafetyModel(mO.safety_fallback.bio);

  lines.push("");
  lines.push(
    `**Overrides & Controls:** When unsure, start on **${pairLabel(inputs, inputs.classes.unsure.start.max)}** (\`${pairLabel(inputs, inputs.classes.unsure.start.lean)}\` on \`lean\`). Small bugs (\`<${sbRule.max_code_lines} LOC\`, code in prompt, clear check) route as \`${sbRule.as}\` (**${pairLabel(inputs, inputs.classes[sbRule.as].start.max)}**). Explicit named effort wins except \`${neRule.floor_class}\` never drops below **${pairLabel(inputs, inputs.classes[neRule.floor_class].start.max)}** (plan first; **ask before acting** on Haiku or Sonnet) and \`${inputs.excluded_coding_efforts.join("/")}\` effort is excluded from all coding ladders. Mid-session, prefer \`/effort\` or one-turn \`ultrathink\` (preserves prompt cache) or typed non-fork subagents over \`/model\` (+42% cache-bust tax). Both ${mO.label} and ${mF.label} run cyber/bio safety classifiers (\`${cyberFb}\` / \`${bioFb}\` fallback — set \`/config\` to ask on untrusted security inputs). Cap automated code review loops at **${maxRounds} rounds**, and reserve \`/advisor fable\` strictly as an emergency fallback after Fable's ${sub.fable_weekly_cap_pct}% Max cap hits 100%.`
  );
  lines.push("");
  lines.push("### Multi-Phase Playbooks (5) & Specialized Subagents (7)");
  lines.push("");
  for (const plId of EXPECTED_PIPELINES) {
    const pl = inputs.pipelines[plId];
    lines.push(`- **\`${plId}\`** (${pl.name}): ${pl.trigger}`);
  }
  lines.push("");
  const agentList = EXPECTED_AGENTS.map((aName) => {
    const ag = inputs.agents[aName];
    const extras = [];
    if (ag.readonly) extras.push("read-only");
    if (ag.autoCompactWindow) extras.push(`autoCompactWindow: ${ag.autoCompactWindow}`);
    if (ag.pro_fallback_model) extras.push(`Pro -> ${pairShort([ag.pro_fallback_model, ag.pro_fallback_effort])}`);
    return `\`${ag.name}\` (${pairLabel(inputs, [ag.model, ag.effort])}${extras.length ? `, ${extras.join(", ")}` : ""})`;
  }).join("; ");
  lines.push(`**Subagents (\`plugins/model-router/agents/\`):** ${agentList}.`);
  lines.push("");
  const twSummary = ["independent", "empirical_study", "vendor", "community_repo", "community"]
    .map((g) => `\`${g}: ${inputs.trust_weights[g].toFixed(2)}\``)
    .join(", ");
  lines.push(
    `**Single-Source Build & Provenance:** Grounded in **${csvSummary.total_rows}** verified rows across **${csvSummary.sources_in_csv}** CSV sources / **${csvSummary.sources_registered}** registered sources (**${csvSummary.non_vendor_pct}%** non-vendor; trust weights ${twSummary}). Run \`node tools/frontier.js --check\`, \`node tools/build.js --check\`, and \`node tools/package-skill.js --check\` to verify zero drift across [` +
      "`evidence/ladders.md`](evidence/ladders.md), [`evidence/EVIDENCE.md`](evidence/EVIDENCE.md), [`evidence/frontier.md`](evidence/frontier.md), and [`evidence/community-synthesis.md`](evidence/community-synthesis.md)."
  );

  return lines.join("\n");
}

function patchReadmeWithBlock(existingReadme, tableBlock) {
  const startMarker = "<!-- table:start -->";
  const endMarker = "<!-- table:end -->";
  const sIdx = existingReadme.indexOf(startMarker);
  const eIdx = existingReadme.indexOf(endMarker);
  if (sIdx === -1 || eIdx === -1 || eIdx < sIdx) {
    throw new Error("README.md is missing valid <!-- table:start --> ... <!-- table:end --> markers");
  }
  return (
    existingReadme.slice(0, sIdx + startMarker.length) +
    "\n" +
    tableBlock +
    "\n" +
    existingReadme.slice(eIdx)
  );
}

// ============================================================================
// SIMPLE FRONTMATTER EXTRACTOR FOR BUILD-TIME SELF-CHECKS
// ============================================================================
function extractSimpleFrontmatter(md) {
  const lines = md.split("\n");
  if (lines[0] !== "---") return { ok: false, error: 'Missing "---" on line 1', topKeys: [], kv: {} };
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "---") {
      close = i;
      break;
    }
  }
  if (close === -1) return { ok: false, error: 'Missing closing "---"', topKeys: [], kv: {} };
  const fmLines = lines.slice(1, close);
  const topKeys = [];
  const kv = {};
  for (const ln of fmLines) {
    if (!ln.trim() || ln.startsWith("  ") || ln.trim().startsWith("#")) continue;
    const m = ln.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (m) {
      topKeys.push(m[1]);
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        try {
          v = v.startsWith('"') ? JSON.parse(v) : v.slice(1, -1);
        } catch {
          v = v.slice(1, -1);
        }
      }
      kv[m[1]] = v;
    }
  }
  return { ok: true, topKeys, kv, rawFm: fmLines.join("\n") };
}

// ============================================================================
// COMPREHENSIVE CROSS-SURFACE & FORBIDDEN-LEGACY CHECKS
// ============================================================================
function runGeneratedChecks(inputs, policyObj, outputs, csvSummary) {
  const errors = [];
  const check = (cond, msg) => {
    if (!cond) errors.push(`check: ${msg}`);
  };

  // 1. Standalone SKILL.md
  const standalonePath = path.join(SKILL_DIR, "SKILL.md");
  const standaloneText = outputs.get(standalonePath);
  const standaloneFm = extractSimpleFrontmatter(standaloneText);
  const cs = inputs.constraints.standalone_skill;
  const allowedStandalone = new Set(cs.allowed_frontmatter_keys);
  check(standaloneFm.ok, `skill/model-router/SKILL.md: ${standaloneFm.error || "invalid frontmatter"}`);
  const extraStandaloneKeys = standaloneFm.topKeys.filter((k) => !allowedStandalone.has(k));
  check(extraStandaloneKeys.length === 0, `skill/model-router/SKILL.md has disallowed top-level keys: ${extraStandaloneKeys.join(", ")}`);
  check(standaloneFm.kv.name === "model-router", `skill/model-router/SKILL.md name must be "model-router"`);
  check(new RegExp(cs.name_regex).test(standaloneFm.kv.name || ""), "standalone name fails regex");
  check(!/(?:claude|anthropic)/i.test(standaloneFm.kv.name || ""), "standalone name contains forbidden word");
  const sDesc = String(standaloneFm.kv.description || "");
  check(sDesc.length >= 1 && sDesc.length <= cs.description_max_chars_claude_ai, `standalone description length ${sDesc.length} out of 1..${cs.description_max_chars_claude_ai}`);
  check(!/[<>]/.test(sDesc), "standalone description must not contain < or >");
  const standaloneBody = countBodyLines(standaloneText);
  const standaloneTokens = estimateTokens(standaloneBody.body);
  check(standaloneBody.lineCount < cs.body_max_lines, `standalone body lines ${standaloneBody.lineCount} >= ${cs.body_max_lines}`);
  check(standaloneTokens < cs.body_max_tokens, `standalone body est. tokens ${standaloneTokens} >= ${cs.body_max_tokens}`);

  // Verify every references/*.md link in standalone SKILL.md resolves to a generated file
  const refMatches = standaloneBody.body.match(/references\/[A-Za-z0-9_.-]+\.md/g) || [];
  check(refMatches.length >= 4, "standalone SKILL.md must link all 4 references/*.md files");
  for (const r of refMatches) {
    check(outputs.has(path.join(SKILL_DIR, r)), `standalone SKILL.md links missing reference "${r}"`);
  }

  // 2. Plugin skills
  const cp = inputs.constraints.claude_code_plugin_skill;
  const autoSkillPath = path.join(PLUGIN_DIR, "skills", "model-router", "SKILL.md");
  const autoSkillText = outputs.get(autoSkillPath);
  const autoFm = extractSimpleFrontmatter(autoSkillText);
  check(autoFm.ok, "plugins/model-router/skills/model-router/SKILL.md frontmatter invalid");
  check(autoFm.kv["disable-model-invocation"] !== "true", "plugin auto skill must NOT disable model invocation");
  const autoListingChars = String(autoFm.kv.description || "").length + String(autoFm.kv.when_to_use || "").length;
  check(
    autoListingChars <= cp.listing_desc_plus_when_to_use_max_chars,
    `plugin auto skill listing chars ${autoListingChars} > ${cp.listing_desc_plus_when_to_use_max_chars}`
  );
  const autoBody = countBodyLines(autoSkillText);
  const autoTokens = estimateTokens(autoBody.body);
  check(autoBody.lineCount < cp.body_max_lines, `plugin auto skill body lines ${autoBody.lineCount} >= ${cp.body_max_lines}`);
  check(autoTokens < cp.body_max_tokens, `plugin auto skill body est. tokens ${autoTokens} >= ${cp.body_max_tokens}`);

  const routeSkillPath = path.join(PLUGIN_DIR, "skills", "route", "SKILL.md");
  const routeSkillText = outputs.get(routeSkillPath);
  const routeFm = extractSimpleFrontmatter(routeSkillText);
  check(routeFm.ok, "plugins/model-router/skills/route/SKILL.md frontmatter invalid");
  check(routeFm.kv["disable-model-invocation"] === "true", "route skill must set disable-model-invocation: true");
  check(Boolean(routeFm.kv["argument-hint"]), "route skill must set argument-hint");
  const routeBody = countBodyLines(routeSkillText);
  const routeTokens = estimateTokens(routeBody.body);
  check(routeBody.lineCount < cp.body_max_lines, `route skill body lines ${routeBody.lineCount} >= ${cp.body_max_lines}`);
  check(routeTokens < cp.body_max_tokens, `route skill body est. tokens ${routeTokens} >= ${cp.body_max_tokens}`);

  // 3. Agents (exact 7 camelCase matching policy.json)
  for (const aName of EXPECTED_AGENTS) {
    const aPath = path.join(AGENTS_DIR, `${aName}.md`);
    const aText = outputs.get(aPath);
    const aFm = extractSimpleFrontmatter(aText);
    const ag = policyObj.agents[aName];
    check(aFm.ok, `agents/${aName}.md frontmatter invalid`);
    for (const k of aFm.topKeys) {
      check(!k.includes("_"), `agents/${aName}.md has forbidden snake_case key "${k}"`);
      check(SUBAGENT_ALLOWED_KEYS.has(k), `agents/${aName}.md has unknown key "${k}"`);
    }
    check(aFm.kv.name === ag.name, `agents/${aName}.md name mismatch`);
    check(aFm.kv.model === ag.model, `agents/${aName}.md model mismatch`);
    check(aFm.kv.effort === ag.effort, `agents/${aName}.md effort mismatch`);
    check(!/[<>]/.test(String(aFm.kv.description || "")), `agents/${aName}.md description contains < or >`);
    check(!/\bscout\b/i.test(String(aFm.kv.description || "")), `agents/${aName}.md description mentions retired scout`);
    if (ag.model === "haiku") {
      check(
        hasOwn(aFm.kv, "autoCompactWindow") && Number(aFm.kv.autoCompactWindow) === 100000,
        `agents/${aName}.md must declare autoCompactWindow: 100000`
      );
    } else if (ag.autoCompactWindow === null || ag.autoCompactWindow === undefined) {
      check(!hasOwn(aFm.kv, "autoCompactWindow"), `agent ${aName}.md must omit null autoCompactWindow`);
    } else {
      check(
        hasOwn(aFm.kv, "autoCompactWindow") && Number(aFm.kv.autoCompactWindow) === ag.autoCompactWindow,
        `agent ${aName}.md autoCompactWindow must equal ${ag.autoCompactWindow}`
      );
    }
    if (ag.readonly) {
      check(Boolean(aFm.kv.tools) && Boolean(aFm.kv.disallowedTools), `readonly agent ${aName}.md must set tools and disallowedTools`);
    }
  }

  // 4. Hooks.json
  const hooksJson = JSON.parse(outputs.get(path.join(PLUGIN_DIR, "hooks", "hooks.json")));
  const hookKeys = Object.keys(hooksJson.hooks || {});
  for (const reqHook of ["SessionStart", "UserPromptSubmit", "PreModelSwitch", "PostModelSwitch", "Stop", "PreToolUse"]) {
    check(hookKeys.includes(reqHook), `hooks.json missing required hook "${reqHook}"`);
  }
  const preMatcher = hooksJson.hooks.PreToolUse?.[0]?.matcher;
  check(preMatcher === "Agent|Task", `hooks.json PreToolUse matcher must be "Agent|Task" (got "${preMatcher}")`);

  // 5. Chat surface budgets, strict claude.ai boundary & 4-model version labels
  const chatInstr = outputs.get(path.join(REPO_ROOT, "chat", "instructions.txt"));
  const chatClaudeMd = outputs.get(path.join(REPO_ROOT, "chat", "claude-md.txt"));
  check(chatInstr.length <= 1800, `chat/instructions.txt length ${chatInstr.length} exceeds 1800 chars`);
  check(
    !/\bAgent\b|\bTask\b|\/model|\/effort|\/advisor|\/route|\/config|\bsubagent\b|\bhooks\b|\bultrathink\b|\bCLAUDE\.md\b/.test(chatInstr),
    "chat/instructions.txt must not mention Claude Code Agent/Task/slash commands"
  );
  check(chatClaudeMd.length <= 2200, `chat/claude-md.txt length ${chatClaudeMd.length} exceeds 2200 chars`);
  for (const mKey of EXPECTED_MODELS) {
    const mLbl = inputs.models[mKey].label;
    check(chatInstr.includes(mLbl), `chat/instructions.txt missing model label "${mLbl}"`);
    check(chatClaudeMd.includes(mLbl), `chat/claude-md.txt missing model label "${mLbl}"`);
  }

  // 6. Risky pause-guard ubiquity
  for (const p of [
    standalonePath,
    autoSkillPath,
    routeSkillPath,
    path.join(REPO_ROOT, "chat", "instructions.txt"),
    path.join(REPO_ROOT, "chat", "claude-md.txt"),
  ]) {
    check(/ask before acting/i.test(outputs.get(p)), `${path.relative(REPO_ROOT, p)} missing mandatory risky pause-guard "ask before acting"`);
  }

  // 7. Policy.json integrity (including CSV provenance digest & canonical risky safety floor)
  check(policyObj.schema_version === 3, "policy.json schema_version must be 3");
  check(policyObj.version === "1.2.0", 'policy.json version must be "1.2.0"');
  check(policyObj.default_profile === "max", 'policy.json default_profile must be "max"');
  check(policyObj.classes.debug.delegate === null && policyObj.classes.debug.verify_delegate === "runner", "policy.json debug delegate/verify_delegate mismatch");
  check(Object.keys(policyObj.trust_weights || {}).length === 5, "policy.json missing 5 trust_weights");
  check(Boolean(policyObj.guard_rules && policyObj.guard_rules.haiku_mechanical_only && policyObj.guard_rules.fable_policy && policyObj.guard_rules.fork_override), "policy.json missing complete guard_rules");
  check(
    /^[0-9a-f]{64}$/.test(String(policyObj.evidence_summary?.points_csv_sha256 || "")),
    "policy.json missing valid 64-hex evidence_summary.points_csv_sha256"
  );
  const rpg = policyObj.guard_rules && policyObj.guard_rules.risky_pause_guard;
  check(
    rpg &&
      (CANONICAL_MODEL_RANK[rpg.min_model] || 0) >= CANONICAL_MODEL_RANK.opus &&
      (CANONICAL_EFFORT_RANK[rpg.min_effort] || 0) >= CANONICAL_EFFORT_RANK.high,
    `policy.json guard_rules.risky_pause_guard must be >= opus/high (got ${rpg?.min_model}/${rpg?.min_effort})`
  );

  // 8. Forbidden legacy strings, template placeholder leaks & start-first ladder invariant
  const forbiddenPatterns = [
    { name: "fable_helper_ban_1", re: /never give a helper a fable model/i },
    { name: "fable_helper_ban_2", re: /never a fable worker/i },
    { name: "workers_do_the_rest", re: /workers do the rest/i },
    { name: "orchestrate_high_low", re: /orchestrate\s+(?:high|low)\b/i },
    { name: "model_router_scout", re: /model-router:scout\b/i },
    { name: "backtick_scout", re: /`scout`/i },
    { name: "haiku_long_summarize", re: /for long material to summarize,\s*haiku/i },
    { name: "raw_input_ratio", re: /per input token haiku is 1,\s*sonnet 20,\s*opus 40,\s*fable 80/i },
    { name: "fable_blocks_security", re: /security work stays on opus \(fable 5\.2 blocks most of it\)/i },
    { name: "four_workers_legacy", re: /four (?:fixed-tier )?workers|four worker agents/i },
    { name: "version_0_3_0", re: /(?:^|[^0-9.])v?0\.3\.0\b/i },
    { name: "mid_ladder_bold_start", re: /\*\*(?:Haiku|Sonnet|Opus|Fable)[^*|]*\*\* →|→ \*\*(?:Haiku|Sonnet|Opus|Fable)/ },
  ];
  if (inputs.agents.builder.effort !== "medium") {
    forbiddenPatterns.push({
      name: "builder_medium_drift",
      re: /\bbuilder\b[^\n]{0,30}sonnet(?:\s*5\.5)?\s*[·/]\s*medium/i,
    });
  }
  if (!samePair(inputs.classes.unsure.start.max, ["sonnet", "high"])) {
    forbiddenPatterns.push({
      name: "unsure_sonnet_max",
      re: /when unsure:\s*sonnet(?:\s*5\.5)?\s*[·/]\s*high(?!\s*\(lean)/i,
    });
  }

  for (const [absPath, content] of outputs.entries()) {
    const rel = path.relative(REPO_ROOT, absPath).split(path.sep).join("/");
    for (const pat of forbiddenPatterns) {
      if (pat.re.test(content)) {
        errors.push(`forbidden-legacy [${pat.name}] matched in ${rel}`);
      }
    }
    if (!rel.endsWith(".json") && /\{(pair|where|floor|effort)\}/.test(content)) {
      errors.push(`unexpanded template placeholder matched in ${rel}`);
    }
  }

  // 9. Comprehensive Cross-Surface Agreement (7 agents across 7 surfaces, 12 classes in chat/*, live CSV counts)
  const pluginReadme = outputs.get(path.join(PLUGIN_DIR, "README.md"));
  const rootReadme = outputs.get(path.join(REPO_ROOT, "README.md"));
  const playbooksRef = outputs.get(path.join(SKILL_REFS_DIR, "playbooks.md"));
  const routingMatrixRef = outputs.get(path.join(SKILL_REFS_DIR, "routing-matrix.md"));
  const laddersMd = outputs.get(path.join(EVIDENCE_DIR, "ladders.md"));

  const locAg = inputs.agents.locator;
  const runAg = inputs.agents.runner;
  const sameHaikuAgents =
    locAg.model === runAg.model &&
    locAg.effort === runAg.effort &&
    locAg.readonly === runAg.readonly &&
    locAg.autoCompactWindow === runAg.autoCompactWindow;

  for (const aName of EXPECTED_AGENTS) {
    const ag = inputs.agents[aName];
    const lbl = inputs.models[ag.model].label;
    const ps = pairShort([ag.model, ag.effort]);
    check(
      pluginReadme.includes(`\`model-router:${aName}\` | ${lbl} | \`${ag.effort}\``),
      `plugins/model-router/README.md disagrees with policy for agent "${aName}"`
    );
    check(
      rootReadme.includes(`\`${aName}\` (${lbl} · ${ag.effort}`),
      `README.md disagrees with policy for agent "${aName}"`
    );
    check(
      standaloneText.includes(`\`${aName}\` (\`${ag.model}/${ag.effort}\``),
      `skill/model-router/SKILL.md disagrees with policy for agent "${aName}"`
    );
    check(
      autoSkillText.includes(`\`model-router:${aName}\` (\`${ag.model}/${ag.effort}\``),
      `plugins/model-router/skills/model-router/SKILL.md disagrees with policy for agent "${aName}"`
    );
    check(
      routeSkillText.includes(`\`model-router:${aName}\` (\`${lbl} · ${ag.effort}\``),
      `plugins/model-router/skills/route/SKILL.md disagrees with policy for agent "${aName}"`
    );
    check(
      playbooksRef.includes(`| \`${aName}\` | **${ps}** |`),
      `skill/model-router/references/playbooks.md disagrees with policy for agent "${aName}"`
    );
    if (aName === "architect") {
      check(
        chatClaudeMd.includes(`\`model-router:architect\` (${ps}`),
        `chat/claude-md.txt disagrees with policy for agent "architect"`
      );
    } else if ((aName === "locator" || aName === "runner") && sameHaikuAgents) {
      check(
        chatClaudeMd.includes(`\`locator\` & \`runner\` (${ps}`),
        `chat/claude-md.txt disagrees with policy for grouped haiku agent "${aName}"`
      );
    } else {
      check(
        chatClaudeMd.includes(`\`${aName}\` (${ps}`),
        `chat/claude-md.txt disagrees with policy for agent "${aName}"`
      );
    }
  }
  check(rootReadme.includes("chat/claude-md.txt"), "README.md must explicitly document chat/claude-md.txt");

  // Cross-check all 12 classes + Pro/Lean architecture delta in both chat files
  const verifyChatStarts = (text, label, prefix) => {
    const startIdx = text.indexOf(prefix);
    check(startIdx !== -1, `${label} missing "${prefix}" section`);
    if (startIdx === -1) return;
    const rest = text.slice(startIdx + prefix.length);
    const endIdx = rest.indexOf(". ");
    const section = endIdx === -1 ? rest : rest.slice(0, endIdx);
    const clauses = section.split("; ").map((c) => c.trim());
    for (const clsName of EXPECTED_CLASSES) {
      const c = inputs.classes[clsName];
      const expectedShort = pairShort(c.start.max);
      const expectedFull = pairLabel(inputs, c.start.max);
      const matchedClause = clauses.find((cl) => {
        const m = cl.match(/^([a-z]+(?:\/[a-z]+)*)\b/);
        return m && m[1].split("/").includes(clsName);
      });
      check(
        Boolean(matchedClause) && (matchedClause.includes(expectedShort) || matchedClause.includes(expectedFull)),
        `${label} disagrees with policy for class "${clsName}" (expected ${expectedShort})`
      );
      if (clsName === "architecture" && matchedClause) {
        const proP = c.start.pro;
        const leanP = c.start.lean;
        if (samePair(proP, leanP)) {
          if (!samePair(proP, c.start.max)) {
            check(
              matchedClause.includes(pairShort(proP)),
              `${label} architecture clause missing Pro/Lean start ${pairShort(proP)}`
            );
          }
        } else {
          check(
            matchedClause.includes(`Pro ${pairShort(proP)}`) && matchedClause.includes(`Lean ${pairShort(leanP)}`),
            `${label} architecture clause missing distinct Pro ${pairShort(proP)} / Lean ${pairShort(leanP)}`
          );
        }
      }
    }
  };
  verifyChatStarts(chatInstr, "chat/instructions.txt", "Max starts: ");
  verifyChatStarts(chatClaudeMd, "chat/claude-md.txt", "Starts: ");

  // Cross-check live CSV counts across all 5 surfaces + dynamic economics/playbook values in SKILL.md
  if (csvSummary) {
    const rawRows = String(csvSummary.total_rows);
    const fmtRows = formatInt(csvSummary.total_rows);
    const srcCsv = String(csvSummary.sources_in_csv);
    const srcReg = String(csvSummary.sources_registered);
    check(
      standaloneText.includes(`${fmtRows} verified multi-source benchmark rows across ${srcCsv} active / ${srcReg} registered sources`),
      "skill/model-router/SKILL.md CSV row/source counts out of sync with live points.csv"
    );
    check(
      routingMatrixRef.includes(`**${rawRows}** verified rows across **${srcCsv}** CSV sources / **${srcReg}** registered sources`),
      "skill/model-router/references/routing-matrix.md CSV counts out of sync"
    );
    check(
      pluginReadme.includes(`${rawRows} verified multi-source benchmark rows (${srcCsv} CSV / ${srcReg} registered sources`),
      "plugins/model-router/README.md CSV counts out of sync"
    );
    check(
      laddersMd.includes(`**${rawRows}** verified rows across **${srcCsv}** CSV sources / **${srcReg}** registered sources`),
      "evidence/ladders.md CSV counts out of sync"
    );
    check(
      rootReadme.includes(`**${rawRows}** verified rows across **${srcCsv}** CSV sources / **${srcReg}** registered sources`),
      "README.md CSV counts out of sync"
    );
  }
  const leanFw = inputs.profiles.lean.fable_weight.toFixed(1);
  check(
    standaloneText.includes(`\`lean=${leanFw}\``),
    `skill/model-router/SKILL.md missing live lean fable_weight (${leanFw})`
  );
  const stbMaxPair = pairShort(stepPair(inputs.pipelines.spec_then_build.steps[0], "max"));
  check(
    standaloneText.includes(stbMaxPair),
    `skill/model-router/SKILL.md missing live spec_then_build step-0 max pair (${stbMaxPair})`
  );

  const skillMetrics = {
    standalone_desc_chars: sDesc.length,
    standalone_body_lines: standaloneBody.lineCount,
    standalone_est_tokens: standaloneTokens,
    plugin_auto_listing_chars: autoListingChars,
    plugin_auto_body_lines: autoBody.lineCount,
    plugin_auto_est_tokens: autoTokens,
    plugin_route_body_lines: routeBody.lineCount,
    plugin_route_est_tokens: routeTokens,
    chat_instructions_chars: chatInstr.length,
    chat_claude_md_chars: chatClaudeMd.length,
  };

  return { errors, skillMetrics };
}

// ============================================================================
// EXTRANEOUS / RETIRED FILE SCANNER
// ============================================================================
function findExtraneousManagedFiles(expectedAgentsSet, expectedRefsSet) {
  const retired = [];
  if (fs.existsSync(AGENTS_DIR)) {
    for (const f of fs.readdirSync(AGENTS_DIR).sort(cmpCodepoint)) {
      if (!expectedAgentsSet.has(f)) {
        retired.push(path.join(AGENTS_DIR, f));
      }
    }
  }
  if (fs.existsSync(SKILL_REFS_DIR)) {
    for (const f of fs.readdirSync(SKILL_REFS_DIR).sort(cmpCodepoint)) {
      if (!expectedRefsSet.has(f)) {
        retired.push(path.join(SKILL_REFS_DIR, f));
      }
    }
  }
  return retired;
}

// ============================================================================
// CLI PARSER & MAIN
// ============================================================================
function parseCli(argv) {
  const opts = { check: false, print: false, json: false, help: false };
  const unknown = [];
  for (const arg of argv) {
    if (arg === "--check") opts.check = true;
    else if (arg === "--print") opts.print = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else unknown.push(arg);
  }
  return { opts, unknown };
}

function main() {
  const { opts, unknown } = parseCli(process.argv.slice(2));
  if (opts.help && unknown.length === 0) {
    process.stdout.write(
      [
        "Usage: node tools/build.js [--check | --print] [--json]",
        "",
        "  (default)  Validate inputs, generate all M2 surfaces, remove retired scout.md",
        "  --check    Read-only validation, cross-surface checks, and byte-for-byte drift check",
        "  --print    Read-only: validate inputs and print resolved 12x4 ladders, 5 pipelines, and 7 agents",
        "  --json     Emit structured JSON output (combinable with --check, --print, or write mode)",
        "             Note: --check and --print are mutually exclusive.",
        "",
      ].join("\n")
    );
    process.exitCode = 0;
    return;
  }

  if (unknown.length > 0) {
    const errMsg = `Unknown CLI argument(s): ${unknown.join(", ")}`;
    if (opts.json) {
      process.stdout.write(
        JSON.stringify({ valid: false, in_sync: false, errors: [errMsg], drift: [], retired_present: [] }, null, 2) + "\n"
      );
    } else {
      process.stderr.write(`ERROR: ${errMsg}\nUsage: node tools/build.js [--check | --print] [--json]\n`);
    }
    process.exitCode = 1;
    return;
  }

  if (opts.print && opts.check) {
    const errMsg = "Conflicting CLI flags: --print and --check are mutually exclusive";
    if (opts.json) {
      process.stdout.write(
        JSON.stringify({ valid: false, in_sync: false, errors: [errMsg], drift: [], retired_present: [] }, null, 2) + "\n"
      );
    } else {
      process.stderr.write(`ERROR: ${errMsg}\nUsage: node tools/build.js [--check | --print] [--json]\n`);
    }
    process.exitCode = 1;
    return;
  }

  const errors = [];

  // Load & parse evidence/sources.md, evidence/points.csv, evidence/routing-inputs.json
  const sourcesPath = path.join(EVIDENCE_DIR, "sources.md");
  const pointsPath = path.join(EVIDENCE_DIR, "points.csv");
  const inputsPath = path.join(EVIDENCE_DIR, "routing-inputs.json");
  const readmePath = path.join(REPO_ROOT, "README.md");

  let sourcesRes = { registry: new Map(), errors: [] };
  if (!fs.existsSync(sourcesPath)) {
    errors.push("Missing evidence/sources.md");
  } else {
    sourcesRes = parseSourcesMd(fs.readFileSync(sourcesPath, "utf8"));
    errors.push(...sourcesRes.errors);
  }

  let csvRes = { rows: [], errors: [], summary: null, bySourceBench: new Map(), sourcesUsed: new Set() };
  if (!fs.existsSync(pointsPath)) {
    errors.push("Missing evidence/points.csv");
  } else {
    csvRes = parsePointsCsv(fs.readFileSync(pointsPath, "utf8"), sourcesRes.registry);
    errors.push(...csvRes.errors);
  }

  let inputs = null;
  if (!fs.existsSync(inputsPath)) {
    errors.push("Missing evidence/routing-inputs.json");
  } else {
    let parsedOk = false;
    try {
      inputs = JSON.parse(fs.readFileSync(inputsPath, "utf8"));
      parsedOk = true;
    } catch (err) {
      errors.push(`routing-inputs.json: invalid JSON (${err.message})`);
    }
    if (parsedOk) {
      const csvSources = csvRes.errors.length === 0 ? csvRes.sourcesUsed : null;
      const csvByBench = csvRes.errors.length === 0 ? csvRes.bySourceBench : null;
      errors.push(...validateInputs(inputs, sourcesRes.registry, csvSources, csvByBench));
    }
  }

  if (!fs.existsSync(readmePath)) {
    errors.push("Missing README.md");
  }

  if (errors.length > 0 || !inputs || !csvRes.summary) {
    emitResult(
      {
        valid: false,
        in_sync: false,
        errors,
        drift: [],
        retired_present: [],
        outputs_count: 0,
        dataset: csvRes.summary,
        skill_metrics: null,
      },
      opts
    );
    process.exitCode = 1;
    return;
  }

  if (opts.print) {
    if (opts.json) {
      const printReport = {
        valid: true,
        mode: "print",
        schema_version: inputs.schema_version,
        version: inputs.version,
        default_profile: inputs.default_profile,
        dataset: csvRes.summary,
        profiles: EXPECTED_PROFILES,
        classes: Object.fromEntries(
          inputs.class_order.map((clsName) => {
            const c = inputs.classes[clsName];
            return [
              clsName,
              {
                temperament: c.temperament,
                start: c.start,
                checked_start: c.checked_start,
                ladder: c.ladder,
                delegate: c.delegate ?? null,
                verify_delegate: hasOwn(c, "verify_delegate") ? c.verify_delegate : null,
                pipeline: c.pipeline ?? null,
              },
            ];
          })
        ),
        pipelines: Object.fromEntries(
          EXPECTED_PIPELINES.map((plId) => {
            const pl = inputs.pipelines[plId];
            return [
              plId,
              {
                name: pl.name,
                steps: pl.steps.map((s) => ({
                  phase: s.phase,
                  agent: s.agent ?? null,
                  model_by_profile: s.model_by_profile,
                  effort_by_profile: s.effort_by_profile,
                })),
              },
            ];
          })
        ),
        agents: Object.fromEntries(
          EXPECTED_AGENTS.map((aName) => {
            const ag = inputs.agents[aName];
            return [
              aName,
              {
                model: ag.model,
                effort: ag.effort,
                allowed_efforts: ag.allowed_efforts.slice(),
                readonly: Boolean(ag.readonly),
                autoCompactWindow: ag.autoCompactWindow ?? null,
                pro_fallback_model: hasOwn(ag, "pro_fallback_model") ? ag.pro_fallback_model : null,
                pro_fallback_effort: hasOwn(ag, "pro_fallback_effort") ? ag.pro_fallback_effort : null,
              },
            ];
          })
        ),
      };
      process.stdout.write(JSON.stringify(printReport, null, 2) + "\n");
    } else {
      process.stdout.write(`=== mega-router v${inputs.version} (Schema v${inputs.schema_version}) ===\n\n`);
      for (const clsName of inputs.class_order) {
        const c = inputs.classes[clsName];
        process.stdout.write(
          `${clsName.padEnd(13)} [${c.temperament.padEnd(10)}] max=${pairShort(c.start.max)} | api=${pairShort(c.start.api)} | pro=${pairShort(c.start.pro)} | lean=${pairShort(c.start.lean)} | delegate=${c.delegate || (c.verify_delegate ? "verify:" + c.verify_delegate : "-")} | pipeline=${c.pipeline || "-"}\n`
        );
      }
      process.stdout.write("\nPipelines:\n");
      for (const plId of EXPECTED_PIPELINES) {
        const pl = inputs.pipelines[plId];
        process.stdout.write(`- ${plId}: ${pl.steps.map((s) => `${s.phase}(${s.agent || "main"})`).join(" -> ")}\n`);
      }
      process.stdout.write("\nAgents:\n");
      for (const aName of EXPECTED_AGENTS) {
        const ag = inputs.agents[aName];
        process.stdout.write(
          `- ${aName.padEnd(12)} ${pairShort([ag.model, ag.effort]).padEnd(16)} readonly=${ag.readonly} autoCompactWindow=${ag.autoCompactWindow ?? "-"}\n`
        );
      }
    }
    process.exitCode = 0;
    return;
  }

  // Generate ALL M2-owned outputs strictly in memory
  const policyObj = buildPolicyJson(inputs, csvRes.summary, csvRes.bySourceBench, sourcesRes.registry);
  policyObj.cards = buildSessionCards(policyObj);
  const outputs = new Map();

  outputs.set(path.join(PLUGIN_DIR, "scripts", "policy.json"), formatCompactPolicyJson(policyObj));
  outputs.set(path.join(PLUGIN_DIR, "hooks", "hooks.json"), buildHooksJson(inputs));

  const expectedAgentFiles = new Set();
  for (const aName of EXPECTED_AGENTS) {
    const fName = `${aName}.md`;
    expectedAgentFiles.add(fName);
    outputs.set(path.join(AGENTS_DIR, fName), buildAgentMd(inputs, aName));
  }

  outputs.set(path.join(PLUGIN_DIR, "skills", "model-router", "SKILL.md"), buildPluginAutoSkillMd(inputs));
  outputs.set(path.join(PLUGIN_DIR, "skills", "route", "SKILL.md"), buildPluginRouteSkillMd(inputs));
  outputs.set(path.join(PLUGIN_DIR, "README.md"), buildPluginReadme(inputs, csvRes.summary));

  outputs.set(path.join(SKILL_DIR, "SKILL.md"), buildStandaloneSkillMd(inputs, csvRes.summary));
  const refMap = {
    "routing-matrix.md": buildReferenceRoutingMatrix(inputs, csvRes.summary),
    "playbooks.md": buildReferencePlaybooks(inputs),
    "effort-and-economics.md": buildReferenceEffortEconomics(inputs),
    "platform-guide.md": buildReferencePlatformGuide(inputs),
  };
  const expectedRefFiles = new Set(Object.keys(refMap));
  for (const [rName, rContent] of Object.entries(refMap)) {
    outputs.set(path.join(SKILL_REFS_DIR, rName), rContent);
  }

  outputs.set(path.join(REPO_ROOT, "chat", "instructions.txt"), buildChatInstructions(inputs));
  outputs.set(path.join(REPO_ROOT, "chat", "claude-md.txt"), buildChatClaudeMd(inputs));
  outputs.set(path.join(EVIDENCE_DIR, "ladders.md"), buildLaddersMd(inputs, csvRes.summary, csvRes.bySourceBench, sourcesRes.registry));

  const existingReadme = fs.readFileSync(readmePath, "utf8");
  let patchedReadme;
  try {
    patchedReadme = patchReadmeWithBlock(existingReadme, buildReadmeTableBlock(inputs, csvRes.summary));
  } catch (err) {
    errors.push(err.message);
  }
  if (patchedReadme) {
    outputs.set(readmePath, patchedReadme);
  }

  // Run all structural, cross-surface, and forbidden-legacy checks BEFORE writing anything
  const checkRes =
    errors.length === 0 ? runGeneratedChecks(inputs, policyObj, outputs, csvRes.summary) : { errors: [], skillMetrics: null };
  errors.push(...checkRes.errors);

  if (errors.length > 0) {
    emitResult(
      {
        valid: false,
        in_sync: false,
        errors,
        drift: [],
        retired_present: [],
        outputs_count: outputs.size,
        dataset: csvRes.summary,
        skill_metrics: checkRes.skillMetrics,
      },
      opts
    );
    process.exitCode = 1;
    return;
  }

  const retiredAbs = findExtraneousManagedFiles(expectedAgentFiles, expectedRefFiles);
  const retiredRel = retiredAbs.map((p) => path.relative(REPO_ROOT, p).split(path.sep).join("/"));

  // Compute drift against disk
  const drift = [];
  for (const [absPath, expectedContent] of outputs.entries()) {
    const rel = path.relative(REPO_ROOT, absPath).split(path.sep).join("/");
    if (!fs.existsSync(absPath)) {
      drift.push({ file: rel, status: "missing" });
    } else {
      const actual = fs.readFileSync(absPath, "utf8");
      if (actual !== expectedContent) {
        drift.push({ file: rel, status: "modified" });
      }
    }
  }

  if (opts.check) {
    const inSync = drift.length === 0 && retiredRel.length === 0;
    const checkErrors = [];
    for (const d of drift) {
      checkErrors.push(`drift (${d.status}): ${d.file}`);
    }
    for (const r of retiredRel) {
      checkErrors.push(`retired/extraneous file present: ${r}`);
    }
    emitResult(
      {
        valid: inSync,
        in_sync: inSync,
        errors: checkErrors,
        drift: drift.map((d) => `${d.file} (${d.status})`),
        retired_present: retiredRel,
        outputs_count: outputs.size,
        dataset: csvRes.summary,
        skill_metrics: checkRes.skillMetrics,
      },
      opts
    );
    process.exitCode = inSync ? 0 : 1;
    return;
  }

  // Structural write-phase invariant guard: read-only modes must NEVER reach disk mutation
  if (opts.check || opts.print) {
    throw new Error("Internal invariant violation: read-only mode reached write phase");
  }

  // Write mode: write changed files & delete retired/extraneous files
  const written = [];
  for (const [absPath, expectedContent] of outputs.entries()) {
    const rel = path.relative(REPO_ROOT, absPath).split(path.sep).join("/");
    const prev = fs.existsSync(absPath) ? fs.readFileSync(absPath, "utf8") : null;
    if (prev !== expectedContent) {
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, expectedContent, "utf8");
      written.push(rel);
    }
  }

  const removed = [];
  for (const absPath of retiredAbs) {
    const rel = path.relative(REPO_ROOT, absPath).split(path.sep).join("/");
    fs.rmSync(absPath, { recursive: true, force: true });
    removed.push(rel);
  }

  emitResult(
    {
      valid: true,
      in_sync: true,
      errors: [],
      drift: [],
      retired_present: [],
      written,
      removed,
      outputs_count: outputs.size,
      dataset: csvRes.summary,
      skill_metrics: checkRes.skillMetrics,
    },
    opts
  );
  process.exitCode = 0;
}

function emitResult(report, opts) {
  if (opts.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return;
  }
  if (report.valid) {
    const ds = report.dataset;
    const sm = report.skill_metrics;
    const lines = [];
    if (opts.check) {
      lines.push(
        `OK build --check: ${report.outputs_count} outputs in sync (0 drift, 0 retired files; ${ds.total_rows} CSV rows / ${ds.sources_in_csv} CSV / ${ds.sources_registered} registered sources)`
      );
    } else {
      lines.push(
        `OK build: ${report.outputs_count} outputs verified (${(report.written || []).length} written, ${(report.removed || []).length} retired removed)`
      );
      for (const w of report.written || []) lines.push(`  wrote ${w}`);
      for (const r of report.removed || []) lines.push(`  removed ${r}`);
    }
    if (sm) {
      lines.push(
        `  metrics: standalone(${sm.standalone_desc_chars}/200 desc, ${sm.standalone_body_lines}/<500 lines, ${sm.standalone_est_tokens}/<5000 tok) | plugin-auto(${sm.plugin_auto_listing_chars}/1536 chars, ${sm.plugin_auto_body_lines} lines) | chat(${sm.chat_instructions_chars}/1800, claude-md ${sm.chat_claude_md_chars}/2200)`
      );
    }
    process.stdout.write(lines.join("\n") + "\n");
  } else {
    for (const e of report.errors) {
      process.stderr.write(`ERROR: ${e}\n`);
    }
    process.stderr.write(`Build check failed: ${report.errors.length} error(s)\n`);
  }
}

main();
