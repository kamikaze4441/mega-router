"use strict";

const nodeAssert = require("assert");
const childProcess = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const { REPO_ROOT, createHookEnvSandbox } = require("./sandbox");

const ROUTER_SCRIPT = path.join(REPO_ROOT, "plugins", "model-router", "scripts", "router.js");
const BUILD_SCRIPT = path.join(REPO_ROOT, "tools", "build.js");
const FRONTIER_SCRIPT = path.join(REPO_ROOT, "tools", "frontier.js");
const PACKAGE_SCRIPT = path.join(REPO_ROOT, "tools", "package-skill.js");

const VALID_FEATURE_RE = /^F([1-9]|1[0-3])$/;
const ALL_FEATURES = [
  "F1", "F2", "F3", "F4", "F5", "F6", "F7",
  "F8", "F9", "F10", "F11", "F12", "F13",
];
const VALID_MODELS = new Set(["haiku", "sonnet", "opus", "fable"]);
const VALID_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const DEFAULT_MODEL_RANKS = { haiku: 1, sonnet: 2, opus: 3, fable: 4 };

class AssertionError extends Error {
  constructor(message) {
    super(message);
    this.name = "AssertionError";
  }
}

// ---------------------------------------------------------------------------
// Test Registry
// ---------------------------------------------------------------------------

const REGISTRY = [];
const REGISTRY_IDS = new Set();

function registerTest(def) {
  if (!def || typeof def !== "object") {
    throw new Error("registerTest requires a test definition object");
  }
  const { id, tier, features, fn } = def;
  const title = def.title || def.name;
  if (typeof id !== "string" || !id.trim()) {
    throw new Error(`Invalid test id: ${JSON.stringify(id)}`);
  }
  if (REGISTRY_IDS.has(id)) {
    throw new Error(`Duplicate test ID registered: "${id}"`);
  }
  if (!Number.isInteger(tier) || tier < 1 || tier > 4) {
    throw new Error(`Test "${id}" has invalid tier: ${JSON.stringify(tier)} (expected 1..4)`);
  }
  if (!Array.isArray(features) || features.length === 0) {
    throw new Error(`Test "${id}" must specify a non-empty features array`);
  }
  for (const f of features) {
    if (typeof f !== "string" || !VALID_FEATURE_RE.test(f)) {
      throw new Error(`Test "${id}" has invalid feature tag: ${JSON.stringify(f)}`);
    }
  }
  if (typeof title !== "string" || !title.trim()) {
    throw new Error(`Test "${id}" must specify a non-empty title/name`);
  }
  if (typeof fn !== "function") {
    throw new Error(`Test "${id}" must specify an executable function fn`);
  }

  REGISTRY_IDS.add(id);
  REGISTRY.push({
    id,
    tier,
    features: Array.from(new Set(features)),
    title: title.trim(),
    name: title.trim(),
    fn,
  });
}

function getRegisteredTests() {
  return REGISTRY.slice();
}

function resetRegistry() {
  REGISTRY.length = 0;
  REGISTRY_IDS.clear();
}

// ---------------------------------------------------------------------------
// Strict Assertions
// ---------------------------------------------------------------------------

function fmt(v) {
  try {
    return JSON.stringify(v);
  } catch (_) {
    return String(v);
  }
}

function assert(cond, msg) {
  if (!cond) {
    throw new AssertionError(msg || "Assertion failed");
  }
}

function assertEqual(actual, expected, msg) {
  if (!Object.is(actual, expected)) {
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(expected)}, got ${fmt(actual)}`
    );
  }
}

function assertNotEqual(actual, unexpected, msg) {
  if (Object.is(actual, unexpected)) {
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected value not to equal ${fmt(unexpected)}`
    );
  }
}

function assertDeepEqual(actual, expected, msg) {
  try {
    nodeAssert.deepStrictEqual(actual, expected);
  } catch (err) {
    throw new AssertionError(
      `${msg ? msg + ": " : ""}${err.message}`
    );
  }
}

function assertIncludes(haystack, needle, msg) {
  if (typeof haystack === "string") {
    if (!haystack.includes(needle)) {
      throw new AssertionError(
        `${msg ? msg + ": " : ""}expected string to include ${fmt(needle)}`
      );
    }
    return;
  }
  if (Array.isArray(haystack)) {
    if (!haystack.includes(needle)) {
      throw new AssertionError(
        `${msg ? msg + ": " : ""}expected array ${fmt(haystack)} to include ${fmt(needle)}`
      );
    }
    return;
  }
  throw new AssertionError(
    `${msg ? msg + ": " : ""}assertIncludes requires string or array (got ${typeof haystack})`
  );
}

function assertNotIncludes(haystack, needle, msg) {
  if (typeof haystack === "string") {
    if (haystack.includes(needle)) {
      throw new AssertionError(
        `${msg ? msg + ": " : ""}expected string NOT to include ${fmt(needle)}`
      );
    }
    return;
  }
  if (Array.isArray(haystack)) {
    if (haystack.includes(needle)) {
      throw new AssertionError(
        `${msg ? msg + ": " : ""}expected array ${fmt(haystack)} NOT to include ${fmt(needle)}`
      );
    }
    return;
  }
  throw new AssertionError(
    `${msg ? msg + ": " : ""}assertNotIncludes requires string or array (got ${typeof haystack})`
  );
}

function assertMatch(str, regex, msg) {
  if (typeof str !== "string" || !regex.test(str)) {
    const snippet = typeof str === "string" ? str.slice(0, 300) : fmt(str);
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(snippet)} to match ${regex}`
    );
  }
}

function assertNotMatch(str, regex, msg) {
  if (typeof str !== "string") {
    throw new AssertionError(`${msg ? msg + ": " : ""}assertNotMatch requires string (got ${typeof str})`);
  }
  if (regex.test(str)) {
    const m = str.match(regex);
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected string NOT to match ${regex} (matched: ${fmt(m && m[0])})`
    );
  }
}

function assertGte(actual, min, msg) {
  if (typeof actual !== "number" || !Number.isFinite(actual) || actual < min) {
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(actual)} >= ${min}`
    );
  }
}

function assertLte(actual, max, msg) {
  if (typeof actual !== "number" || !Number.isFinite(actual) || actual > max) {
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(actual)} <= ${max}`
    );
  }
}

function assertGt(actual, min, msg) {
  if (typeof actual !== "number" || !Number.isFinite(actual) || actual <= min) {
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(actual)} > ${min}`
    );
  }
}

function assertLt(actual, max, msg) {
  if (typeof actual !== "number" || !Number.isFinite(actual) || actual >= max) {
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected ${fmt(actual)} < ${max}`
    );
  }
}

function assertThrows(fn, regexOrMsg, msg) {
  let threw = false;
  let err = null;
  try {
    fn();
  } catch (e) {
    threw = true;
    err = e;
  }
  if (!threw) {
    throw new AssertionError(
      msg || (typeof regexOrMsg === "string" ? regexOrMsg : "Expected function to throw, but it succeeded")
    );
  }
  if (regexOrMsg instanceof RegExp) {
    const text = err && err.message ? err.message : String(err);
    if (!regexOrMsg.test(text)) {
      throw new AssertionError(
        `${msg ? msg + ": " : ""}thrown error "${text}" did not match ${regexOrMsg}`
      );
    }
  }
  return err;
}

function assertExitZero(res, msg) {
  if (!res || res.status !== 0) {
    const detail = res
      ? `status=${res.status}, signal=${res.signal}, stderr=${(res.stderr || "").slice(0, 400)}, stdout=${(res.stdout || "").slice(0, 300)}`
      : "no result";
    throw new AssertionError(`${msg ? msg + ": " : ""}expected exit code 0 (${detail})`);
  }
}

function assertExitNonZero(res, msg) {
  if (!res || res.status === 0 || res.status === null) {
    const detail = res
      ? `status=${res.status}, signal=${res.signal}, stdout=${(res.stdout || "").slice(0, 300)}, stderr=${(res.stderr || "").slice(0, 300)}`
      : "no result";
    throw new AssertionError(`${msg ? msg + ": " : ""}expected non-zero exit code (${detail})`);
  }
}

// ---------------------------------------------------------------------------
// Non-Brittle Contract Normalizers
// ---------------------------------------------------------------------------

function normalizeModelName(raw) {
  if (typeof raw !== "string") return null;
  const low = raw.trim().toLowerCase();
  if (VALID_MODELS.has(low)) return low;
  if (low.includes("haiku")) return "haiku";
  if (low.includes("sonnet")) return "sonnet";
  if (low.includes("opus")) return "opus";
  if (low.includes("fable") || low.includes("mythos")) return "fable";
  return null;
}

function normalizeEffortName(raw) {
  if (typeof raw !== "string") return null;
  const low = raw.trim().toLowerCase();
  return VALID_EFFORTS.has(low) ? low : null;
}

function normalizePair(p) {
  if (!p) return null;
  if (Array.isArray(p) && p.length >= 2) {
    const m = normalizeModelName(p[0]);
    const e = normalizeEffortName(p[1]);
    return m && e ? [m, e] : null;
  }
  if (typeof p === "object") {
    const m = normalizeModelName(p.model);
    const e = normalizeEffortName(p.effort);
    return m && e ? [m, e] : null;
  }
  if (typeof p === "string") {
    const mMatch = p.match(/(?:^|[^a-z])(haiku|sonnet|opus|fable|mythos)(?=$|[^a-z])/i);
    const eMatch = p.match(/(?:^|[^a-z])(xhigh|medium|high|low|max)(?=$|[^a-z])/i);
    if (mMatch && eMatch) {
      const m = normalizeModelName(mMatch[1]);
      const e = normalizeEffortName(eMatch[1]);
      return m && e ? [m, e] : null;
    }
  }
  return null;
}

function getClassSpec(policy, className, profileName) {
  if (!policy || typeof policy !== "object") return null;
  if (
    profileName &&
    policy.profiles &&
    policy.profiles[profileName] &&
    policy.profiles[profileName].classes &&
    policy.profiles[profileName].classes[className]
  ) {
    return policy.profiles[profileName].classes[className];
  }
  if (policy.classes && policy.classes[className]) {
    return policy.classes[className];
  }
  return null;
}

function getProfileSpecificLadder(policy, className, profileName = "max") {
  if (!policy || typeof policy !== "object") return null;
  const pObj = policy.profiles && policy.profiles[profileName];
  const cObj = policy.classes && policy.classes[className];

  let raw = null;
  if (pObj && pObj.classes && pObj.classes[className] && Array.isArray(pObj.classes[className].ladder)) {
    raw = pObj.classes[className].ladder;
  } else if (pObj && pObj.ladders && Array.isArray(pObj.ladders[className])) {
    raw = pObj.ladders[className];
  } else if (cObj && cObj.ladder && !Array.isArray(cObj.ladder) && Array.isArray(cObj.ladder[profileName])) {
    raw = cObj.ladder[profileName];
  } else if (cObj && cObj.ladders && Array.isArray(cObj.ladders[profileName])) {
    raw = cObj.ladders[profileName];
  }

  if (!Array.isArray(raw)) return null;
  return raw.map((item) => {
    const norm = normalizePair(item);
    if (!norm) {
      throw new AssertionError(
        `Malformed (model, effort) pair in ladder for ${className}/${profileName}: ${fmt(item)}`
      );
    }
    return norm;
  });
}

function getLadder(policy, className, profileName = "max") {
  if (!policy || typeof policy !== "object") return [];
  const profLadder = getProfileSpecificLadder(policy, className, profileName);
  if (profLadder !== null) return profLadder;

  const cObj = policy.classes && policy.classes[className];
  const raw = cObj && Array.isArray(cObj.ladder) ? cObj.ladder : null;
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const norm = normalizePair(item);
    if (!norm) {
      throw new AssertionError(
        `Malformed (model, effort) pair in ladder for ${className}/${profileName}: ${fmt(item)}`
      );
    }
    return norm;
  });
}

function getStart(policy, className, profileName = "max") {
  if (!policy || typeof policy !== "object") return null;
  const pObj = policy.profiles && policy.profiles[profileName];
  const cObj = policy.classes && policy.classes[className];

  const profileCandidates = [
    pObj && pObj.classes && pObj.classes[className] && pObj.classes[className].start,
    pObj && pObj.starts && pObj.starts[className],
    cObj && cObj.start && !Array.isArray(cObj.start) && typeof cObj.start === "object" && cObj.start[profileName],
    cObj && cObj.starts && cObj.starts[profileName],
    cObj && cObj[profileName],
  ];
  for (const cand of profileCandidates) {
    const pair = normalizePair(cand);
    if (pair) return pair;
  }

  const profLadder = getProfileSpecificLadder(policy, className, profileName);
  const sharedStart = normalizePair(cObj && cObj.start);
  if (sharedStart) {
    if (profLadder && profLadder.length > 0) {
      const ladderModels = new Set(profLadder.map((p) => p[0]));
      if (!ladderModels.has(sharedStart[0])) {
        return profLadder[0];
      }
    }
    return sharedStart;
  }

  const ladder = profLadder || getLadder(policy, className, profileName);
  return ladder.length > 0 ? ladder[0] : null;
}

function getCheckedStart(policy, className, profileName = "max") {
  if (!policy || typeof policy !== "object") return null;
  const pObj = policy.profiles && policy.profiles[profileName];
  const cObj = policy.classes && policy.classes[className];

  const profileCandidates = [
    pObj && pObj.classes && pObj.classes[className] && pObj.classes[className].checked_start,
    pObj && pObj.classes && pObj.classes[className] && pObj.classes[className].checked,
    pObj && pObj.checked_starts && pObj.checked_starts[className],
    cObj && cObj.checked_start && !Array.isArray(cObj.checked_start) && typeof cObj.checked_start === "object" && cObj.checked_start[profileName],
    cObj && cObj.checked && !Array.isArray(cObj.checked) && typeof cObj.checked === "object" && cObj.checked[profileName],
  ];
  for (const cand of profileCandidates) {
    const pair = normalizePair(cand);
    if (pair) return pair;
  }

  const sharedChecked =
    normalizePair(cObj && cObj.checked_start) || normalizePair(cObj && cObj.checked);
  if (sharedChecked) {
    const profLadder = getProfileSpecificLadder(policy, className, profileName);
    if (profLadder && profLadder.length > 0) {
      const ladderModels = new Set(profLadder.map((p) => p[0]));
      if (!ladderModels.has(sharedChecked[0])) {
        let maxLadderRank = 0;
        for (const m of ladderModels) {
          const r = getModelRank(policy, m) || 0;
          if (r > maxLadderRank) maxLadderRank = r;
        }
        const checkedRank = getModelRank(policy, sharedChecked[0]) || 0;
        if (maxLadderRank > 0 && checkedRank > maxLadderRank) {
          return null;
        }
      }
    }
    return sharedChecked;
  }
  return null;
}

function getAllClassPairs(policy, className, profileName = "max", { includeChecked = true } = {}) {
  const out = [];
  const start = getStart(policy, className, profileName);
  if (start) out.push({ kind: "start", pair: start });
  if (includeChecked) {
    const chk = getCheckedStart(policy, className, profileName);
    if (chk) out.push({ kind: "checked_start", pair: chk });
  }
  for (const rung of getLadder(policy, className, profileName)) {
    out.push({ kind: "ladder", pair: rung });
  }
  return out;
}

function getModelRank(policy, modelName) {
  if (
    policy &&
    policy.models &&
    policy.models[modelName] &&
    typeof policy.models[modelName].rank === "number"
  ) {
    return policy.models[modelName].rank;
  }
  return DEFAULT_MODEL_RANKS[modelName] || null;
}

function profileAllowsModel(policy, profileName, modelName) {
  if (!policy || !policy.profiles || !policy.profiles[profileName]) return false;
  const normTarget = normalizeModelName(modelName) || modelName;
  const p = policy.profiles[profileName];

  if (Array.isArray(p.models)) {
    return p.models.map((m) => normalizeModelName(m) || m).includes(normTarget);
  }
  if (Array.isArray(p.allowed_models)) {
    return p.allowed_models.map((m) => normalizeModelName(m) || m).includes(normTarget);
  }
  if (Array.isArray(p.exclude_models)) {
    return !p.exclude_models.map((m) => normalizeModelName(m) || m).includes(normTarget);
  }
  if (Array.isArray(p.excluded_models)) {
    return !p.excluded_models.map((m) => normalizeModelName(m) || m).includes(normTarget);
  }
  if (
    normTarget === "fable" &&
    (p.allow_fable === false ||
      p.fable_allowed === false ||
      p.fable === false ||
      p.fable_access === false)
  ) {
    return false;
  }

  const targetRank = getModelRank(policy, normTarget);
  if (typeof p.max_rank === "number" && targetRank !== null) {
    return targetRank <= p.max_rank;
  }
  const capModel = normalizeModelName(p.max_model || p.cap || p.model_cap);
  if (capModel) {
    const capRank = getModelRank(policy, capModel);
    if (targetRank !== null && capRank !== null) {
      return targetRank <= capRank;
    }
  }

  if (policy.models && !policy.models[normTarget]) return false;

  // Actual ladder/start fallback: inspect all configured pairs for this profile
  if (policy.classes && typeof policy.classes === "object") {
    const seenModels = new Set();
    for (const clsName of Object.keys(policy.classes)) {
      for (const entry of getAllClassPairs(policy, clsName, profileName)) {
        if (entry && entry.pair && entry.pair[0]) {
          seenModels.add(entry.pair[0]);
        }
      }
    }
    if (seenModels.size > 0) {
      if (seenModels.has(normTarget)) return true;
      let maxSeenRank = 0;
      for (const sm of seenModels) {
        const r = getModelRank(policy, sm) || 0;
        if (r > maxSeenRank) maxSeenRank = r;
      }
      if (targetRank !== null && maxSeenRank > 0) {
        return targetRank <= maxSeenRank;
      }
      return false;
    }
  }

  return Boolean(policy.models && policy.models[normTarget]);
}

function getAgentsMap(docOrAgents) {
  if (!docOrAgents || typeof docOrAgents !== "object") return {};
  const raw = Object.prototype.hasOwnProperty.call(docOrAgents, "agents")
    ? docOrAgents.agents
    : docOrAgents;
  if (!raw || typeof raw !== "object") return {};
  if (Array.isArray(raw)) {
    const map = {};
    for (const item of raw) {
      if (item && typeof item === "object" && typeof item.name === "string" && item.name.trim()) {
        map[item.name.trim()] = item;
      }
    }
    return map;
  }
  return raw;
}

function getPipelinePhases(pipeline) {
  if (!pipeline) return [];
  if (Array.isArray(pipeline)) return pipeline;
  if (Array.isArray(pipeline.phases)) return pipeline.phases;
  if (Array.isArray(pipeline.steps)) return pipeline.steps;
  if (Array.isArray(pipeline.stages)) return pipeline.stages;
  return [];
}

function getPhaseAgentName(phase) {
  if (!phase) return "";
  if (typeof phase === "string") {
    return phase.trim().replace(/^model-router:/i, "").toLowerCase();
  }
  if (typeof phase !== "object") return "";
  if (
    (Object.prototype.hasOwnProperty.call(phase, "agent") && phase.agent === null) ||
    (Object.prototype.hasOwnProperty.call(phase, "subagent") && phase.subagent === null) ||
    (Object.prototype.hasOwnProperty.call(phase, "delegate") && phase.delegate === null) ||
    (Object.prototype.hasOwnProperty.call(phase, "role") && phase.role === null)
  ) {
    return "";
  }
  const raw = phase.agent || phase.subagent || phase.role || phase.delegate || phase.name || "";
  return String(raw).trim().replace(/^model-router:/i, "").toLowerCase();
}

function getMarketplaceVersions(mkt) {
  const found = [];
  if (!mkt || typeof mkt !== "object") return found;
  if (typeof mkt.version === "string" && mkt.version.trim()) {
    found.push({ path: "version", value: mkt.version.trim() });
  }
  if (mkt.metadata && typeof mkt.metadata.version === "string" && mkt.metadata.version.trim()) {
    found.push({ path: "metadata.version", value: mkt.metadata.version.trim() });
  }
  if (Array.isArray(mkt.plugins)) {
    for (let i = 0; i < mkt.plugins.length; i++) {
      const p = mkt.plugins[i];
      if (p && p.name === "model-router" && typeof p.version === "string" && p.version.trim()) {
        found.push({ path: `plugins[${i}].version`, value: p.version.trim() });
      }
    }
  }
  return found;
}

const CLASSIFY_REQUIRED_KEYS = [
  "class",
  "confidence",
  "temperament",
  "model",
  "effort",
  "delegate",
  "pipeline",
  "risky",
  "review",
  "reason",
  "escalation",
  "anti_patterns",
];

function normalizeClassification(obj, policyOpt) {
  assert(obj && typeof obj === "object" && !Array.isArray(obj), "Classification result must be a JSON object");
  for (const key of CLASSIFY_REQUIRED_KEYS) {
    assert(
      Object.prototype.hasOwnProperty.call(obj, key),
      `class row JSON missing required v3 key "${key}" (keys present: ${Object.keys(obj).join(", ")})`
    );
  }
  assert(
    typeof obj.risky === "boolean" || obj.risky === 0 || obj.risky === 1,
    `class row risky must be boolean or 0/1 (got ${fmt(obj.risky)})`
  );
  assert(
    typeof obj.review === "boolean" || obj.review === 0 || obj.review === 1,
    `class row review must be boolean or 0/1 (got ${fmt(obj.review)})`
  );
  assert(typeof obj.reason === "string" && obj.reason.trim().length > 0, "class row reason must be non-empty string");
  assert(Array.isArray(obj.escalation), "class row escalation must be an array");
  assert(Array.isArray(obj.anti_patterns), "class row anti_patterns must be an array");
  assert(
    ["low", "medium", "high"].includes(obj.confidence),
    `class row confidence invalid: ${fmt(obj.confidence)}`
  );
  assert(
    ["provable", "judgment", "mechanical"].includes(obj.temperament),
    `class row temperament invalid: ${fmt(obj.temperament)}`
  );
  assert(VALID_MODELS.has(obj.model), `class row model invalid: ${fmt(obj.model)}`);
  assert(VALID_EFFORTS.has(obj.effort), `class row effort invalid: ${fmt(obj.effort)}`);

  if (policyOpt) {
    if (policyOpt.classes) {
      assert(
        Object.prototype.hasOwnProperty.call(policyOpt.classes, obj.class),
        `class row class "${obj.class}" not found in policy.json.classes`
      );
    }
    if (obj.delegate !== null && policyOpt.agents) {
      const agentsMap = getAgentsMap(policyOpt);
      assert(
        Object.prototype.hasOwnProperty.call(agentsMap, obj.delegate),
        `class row delegate "${obj.delegate}" not found in policy.json.agents`
      );
    }
    if (obj.pipeline !== null && policyOpt.pipelines) {
      assert(
        Object.prototype.hasOwnProperty.call(policyOpt.pipelines, obj.pipeline),
        `class row pipeline "${obj.pipeline}" not found in policy.json.pipelines`
      );
    }
  }

  return {
    raw: obj,
    riskyBool: Boolean(obj.risky),
    reviewBool: Boolean(obj.review),
    escalationPairs: obj.escalation.map((e) => normalizePair(e)).filter(Boolean),
  };
}

// ---------------------------------------------------------------------------
// Repo Read Helpers (Read-Only)
// ---------------------------------------------------------------------------

function repoPath(...parts) {
  return path.join(REPO_ROOT, ...parts);
}

function readRepoText(relPath) {
  const abs = repoPath(relPath);
  if (!fs.existsSync(abs)) {
    throw new AssertionError(`Required file does not exist: ${relPath}`);
  }
  return fs.readFileSync(abs, "utf8");
}

function readRepoJson(relPath) {
  const txt = readRepoText(relPath);
  try {
    return JSON.parse(txt);
  } catch (err) {
    throw new AssertionError(`Invalid JSON in ${relPath}: ${err.message}`);
  }
}

function sha256File(absPath) {
  const h = crypto.createHash("sha256");
  h.update(fs.readFileSync(absPath));
  return h.digest("hex");
}

function readSkillBundleText(rootDir = REPO_ROOT) {
  const skillDir = path.join(rootDir, "skill", "model-router");
  const skillMd = path.join(skillDir, "SKILL.md");
  let combined = fs.existsSync(skillMd) ? fs.readFileSync(skillMd, "utf8") : "";
  const refDir = path.join(skillDir, "references");
  if (fs.existsSync(refDir) && fs.statSync(refDir).isDirectory()) {
    for (const f of fs.readdirSync(refDir).sort()) {
      if (f.endsWith(".md")) {
        combined += "\n\n" + fs.readFileSync(path.join(refDir, f), "utf8");
      }
    }
  }
  return combined;
}

function buildEvidenceLedger(parsedCsv) {
  const parts = [];
  if (parsedCsv && Array.isArray(parsedCsv.rows)) {
    parts.push(
      parsedCsv.rows
        .map((r) => `${r.source || ""} ${r.benchmark || ""} ${r.notes || ""}`)
        .join("\n")
    );
  }
  for (const rel of [
    "evidence/sources.md",
    "evidence/EVIDENCE.md",
    "evidence/community-synthesis.md",
  ]) {
    const abs = repoPath(rel);
    if (fs.existsSync(abs)) {
      parts.push(fs.readFileSync(abs, "utf8"));
    }
  }
  return parts.join("\n").toLowerCase();
}

function extractCitationStrings(citation) {
  if (citation === null || citation === undefined) return [];
  if (typeof citation === "string") {
    const s = citation.trim();
    return s ? [s] : [];
  }
  if (typeof citation === "object" && !Array.isArray(citation)) {
    const parts = [];
    for (const k of [
      "source",
      "source_id",
      "benchmark",
      "name",
      "title",
      "id",
      "url",
      "ref",
      "citation",
    ]) {
      if (typeof citation[k] === "string" && citation[k].trim()) {
        parts.push(citation[k].trim());
      }
    }
    if (parts.length > 0) return parts;
    for (const val of Object.values(citation)) {
      if (typeof val === "string" && val.trim()) parts.push(val.trim());
    }
    return parts;
  }
  return [];
}

function tokenizeCitation(str) {
  return String(str || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4);
}

function citationResolvesInLedger(citation, ledgerText) {
  if (typeof ledgerText !== "string" || !ledgerText.trim()) return false;
  const hay = ledgerText.toLowerCase();
  const hayNorm = hay.replace(/[_-]+/g, " ");
  const parts = extractCitationStrings(citation);
  if (parts.length === 0) return false;

  function escRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function tokenFoundInHay(tok) {
    if (tok.length < 2) return false;
    if (tok.length >= 4) {
      return hay.includes(tok) || hayNorm.includes(tok.replace(/[_-]+/g, " "));
    }
    return new RegExp(`(^|[^a-z0-9])${escRe(tok)}($|[^a-z0-9])`, "i").test(hay);
  }

  function singlePartResolves(rawPart) {
    const low = rawPart.trim().toLowerCase();
    if (low.length < 2) return false;
    const norm = low.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
    if (low.length >= 4) {
      if (hay.includes(low) || hayNorm.includes(norm)) return true;
    } else {
      if (tokenFoundInHay(low)) return true;
    }

    // Compound "<source_id>: <detail>" citation (e.g. "aa-v5: AA Intelligence Index v5")
    const colonM = low.match(/^([a-z0-9][a-z0-9_-]{1,}):\s+(.+)$/);
    if (colonM) {
      const prefix = colonM[1];
      const detail = colonM[2].trim();
      const prefixOk = tokenFoundInHay(prefix);
      if (prefixOk) {
        const detailNorm = detail.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
        if (detail.length >= 4 && (hay.includes(detail) || hayNorm.includes(detailNorm))) {
          return true;
        }
        const detailToks = tokenizeCitation(detail);
        if (detailToks.length > 0) {
          const hits = detailToks.filter((t) => hay.includes(t) || hayNorm.includes(t)).length;
          // Require ALL detail tokens for short details (1..3 tokens) and >=75% for longer titles (4+)
          if (hits >= Math.ceil(detailToks.length * 0.75)) return true;
        } else {
          const shortDetailToks = detail.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
          if (shortDetailToks.length > 0 && shortDetailToks.every(tokenFoundInHay)) {
            return true;
          }
        }
      }
    }

    // General token-subset match (requires non-empty token list to eliminate vacuous [].every() === true!)
    const toks = tokenizeCitation(low);
    if (toks.length === 0) {
      const shortToks = low.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
      if (shortToks.length === 0) return false;
      return shortToks.every(tokenFoundInHay);
    }
    return toks.every((tok) => hay.includes(tok) || hayNorm.includes(tok));
  }

  return parts.every(singlePartResolves);
}

const FABLE_MAX_RE =
  /\bfable(?:\s*5\.2)?(?:\s*[·•/|:(]+\s*|\s+)max\b(?!(?:-|\s+(?:plan|tier|subscription|profile|quota|cap|pool|limit|budget|weekly|headroom|users?|allowance|tokens?|turns?|rounds?)\b))/i;
const FABLE_STEP_RE =
  /\bfable(?:\s*5\.2)?(?:(?:\s*[·•/|:(]+\s*|\s+)(?:low|medium|high|xhigh|max)\b(?!(?:-|\s+(?:plan|tier|subscription|profile|quota|cap|pool|limit|budget|weekly|headroom|users?|allowance|tokens?|turns?|rounds?)\b))|\s*[·•])/i;
const FABLE_MAX_EXCLUSION_RE =
  /\b(avoid|exclude\w*|never(?!\s+(?:lower|below|step\s+down|under))|trap\w*|anti[- ]?pattern\w*|forbid\w*|ban(?:ned|s)?|do\s+not|don't|regress\w*|worse|overthink\w*|not\s+for\s+coding|non[- ]?coding\s+only|deny|denied|prohibit\w*|disallowed|harmful|degrad\w*|ceiling|warn\w*|blocked\s+by)\b/i;
const PRO_FABLE_EXCLUSION_RE =
  /\b(avoid|exclude\w*|never(?!\s+(?:lower|below|step\s+down|under))|trap\w*|anti[- ]?pattern\w*|unavailab\w*|not\s+available|no\s+(?:included\s+)?fable|does\s+not\s+include|lacks?\s+fable|zero\s+[^\n;]{0,20}fable|without\s+fable|forbid\w*|ban(?:ned|s)?|do\s+not|don't|cap(?:ped)?\s+at\s+opus|regress\w*|prohibit\w*|disallowed|not\s+on\s+pro|blocked\s+by)\b/i;
const PRO_LINE_DISCLAIMER_RE =
  /\b(?:pro(?:\s+(?:plan|profile|tier))?\s+(?:does\s+not\s+include|excludes?|has\s+no|lacks?|without|caps?\s+at\s+opus)|does\s+not\s+include\s+fable|no\s+(?:included\s+)?fable\s+(?:access|allowance|on\s+pro)|zero\s+[^\n;]{0,20}fable|capped\s+at\s+opus)\b/i;
const MULTI_CLASS_LADDER_RE =
  /;\s*(?:quick|lookup|search|write|edit|implement|digest|debug|research|architecture|plan|risky|review)\b/i;

function assertNoActiveFableMaxRecommendation(text, label) {
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const clause of lines[i].split(/;\s*/)) {
      if (FABLE_MAX_RE.test(clause) && !FABLE_MAX_EXCLUSION_RE.test(clause)) {
        throw new AssertionError(
          `${label} recommends Fable 5.2 · max on line ${i + 1} without exclusion/anti-pattern context: "${clause.trim()}"`
        );
      }
    }
  }
}

function assertProCardNoFableRecommendations(cardText, label) {
  const lines = String(cardText || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Allow explicit whole-line Pro-exclusion disclaimers spanning a semicolon
    // (e.g. "Note: Claude Pro does not include Fable 5.2 · medium; capped at Opus 5.5."),
    // while never exempting multi-class routing ladder lines.
    if (PRO_LINE_DISCLAIMER_RE.test(line) && !MULTI_CLASS_LADDER_RE.test(line)) {
      continue;
    }
    for (const clause of line.split(/;\s*/)) {
      if (FABLE_STEP_RE.test(clause) && !PRO_FABLE_EXCLUSION_RE.test(clause)) {
        throw new AssertionError(
          `${label} recommends Fable 5.2 on line ${i + 1} (pro profile has no Fable access): "${clause.trim()}"`
        );
      }
    }
  }
}

const SCOUT_RETIREMENT_RE =
  /\b(retir\w*|remov\w*|replac\w*|deprecat\w*|legacy|former\w*|migrat\w*|v0\.3|instead\s+of|no\s+longer|obsolete|eliminat\w*|never\s+(?:use|call|spawn|delegate|recommend)\w*|do\s+not\s+(?:use|call|spawn|delegate)|don't\s+(?:use|call|spawn|delegate))\b/i;

function assertNoActiveScoutMention(text, label) {
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const clause of lines[i].split(/;\s*|\.(?!\d)\s+/)) {
      if (/\bscout\b/i.test(clause) && !SCOUT_RETIREMENT_RE.test(clause)) {
        throw new AssertionError(
          `${label} references retired scout as an active agent/worker on line ${i + 1}: "${clause.trim().slice(0, 160)}"`
        );
      }
    }
  }
}

const WORKERS_REST_REJECTION_RE =
  /\b(instead\s+of|no\s+longer|never|avoid|eliminat\w*|remov\w*|replac\w*|anti[- ]?pattern|not\s+passive|don't|do\s+not|retir\w*|legacy|v0\.3)\b/i;

function assertNoActiveWorkersDoTheRest(text, label) {
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const clause of lines[i].split(/;\s*|\.(?!\d)\s+/)) {
      if (/workers\s+do\s+the\s+rest/i.test(clause) && !WORKERS_REST_REJECTION_RE.test(clause)) {
        throw new AssertionError(
          `${label} contains legacy passive 'workers do the rest' instruction on line ${i + 1}: "${clause.trim().slice(0, 160)}"`
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Opaque-Box Process & Hook Execution Helpers
// ---------------------------------------------------------------------------

function cleanEnv(overrides = {}) {
  const base = {
    PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
  };
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined || v === null) {
      delete base[k];
    } else {
      base[k] = String(v);
    }
  }
  return base;
}

function runNode(scriptPath, args = [], opts = {}) {
  const absScript = path.isAbsolute(scriptPath)
    ? scriptPath
    : path.resolve(opts.cwd || REPO_ROOT, scriptPath);
  const env = opts.env ? opts.env : cleanEnv();
  const startNs = process.hrtime.bigint();
  const proc = childProcess.spawnSync(process.execPath, [absScript, ...args], {
    cwd: opts.cwd || REPO_ROOT,
    env,
    input: opts.input !== undefined ? opts.input : undefined,
    encoding: "utf8",
    timeout: opts.timeout || 20000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
  const stdout = typeof proc.stdout === "string" ? proc.stdout : "";
  const stderr = typeof proc.stderr === "string" ? proc.stderr : "";
  return {
    status: proc.status,
    signal: proc.signal,
    stdout,
    stderr,
    combined: `${stdout}\n${stderr}`.trim(),
    durationMs,
    error: proc.error || null,
  };
}

function runCli(scriptRelOrAbs, args = [], opts = {}) {
  const scriptPath = path.isAbsolute(scriptRelOrAbs)
    ? scriptRelOrAbs
    : path.resolve(opts.cwd || REPO_ROOT, scriptRelOrAbs);
  const mergedEnv = opts.env ? cleanEnv(opts.env) : cleanEnv();
  return runNode(scriptPath, args, {
    cwd: opts.cwd || REPO_ROOT,
    env: mergedEnv,
    input: opts.stdin !== undefined ? opts.stdin : opts.input,
    timeout: opts.timeout,
  });
}

function classifyPromptRaw(prompt, opts = {}) {
  const routerPath = opts.routerPath || ROUTER_SCRIPT;
  const args = ["--classify", String(prompt)];
  if (opts.profile !== undefined) {
    args.push("--profile", String(opts.profile));
  }
  const res = runCli(routerPath, args, {
    cwd: opts.cwd || REPO_ROOT,
    env: opts.env || {},
  });
  let json = null;
  let parseError = null;
  if (res.stdout.trim()) {
    try {
      json = JSON.parse(res.stdout.trim());
    } catch (e) {
      parseError = e;
    }
  }
  return { res, json, parseError };
}

/**
 * v1.1.0: the hook no longer classifies prompts; Claude places each task from the routing card.
 * routeClass(cls) returns the policy row the card shows for a class Claude picked, in the old
 * --classify shape, so tests check the policy table rather than a regex classifier.
 * Applies profile model limits (with the fable_policy fallback) and the named-effort rule.
 */
function routeClass(cls, opts = {}) {
  const policy = opts.policy || readRepoJson("plugins/model-router/scripts/policy.json");
  const key = (policy.class_aliases && policy.class_aliases[cls]) || cls;
  const entry = policy.classes[key];
  assert(entry, `routeClass: unknown class "${cls}"`);
  const prof = opts.profile && policy.profiles[opts.profile] ? opts.profile : policy.default_profile || "max";
  const pick = (o) => (o && (o[prof] || o.max)) || null;
  const allowed = new Set(policy.profiles[prof].models);
  const fp = policy.guard_rules.fable_policy.profiles[prof] || {};
  const fb = fp.fallback || { model: "opus", effort: "high" };
  const fit = (p) => (allowed.has(p[0]) ? [p[0], p[1]] : [fb.model, fb.effort]);
  let pair = fit(pick(entry.start));
  let checked = fit(pick(entry.checked_start) || pair);
  const ladder = (pick(entry.ladder) || [pair]).filter((p) => allowed.has(p[0]));
  if (opts.effort) {
    const r = policy.effort_ranks;
    const keep = entry.no_step_down && r[opts.effort] < r[pair[1]];
    if (!keep) pair = [pair[0], opts.effort];
    checked = pair.slice();
  }
  const i = ladder.findIndex((p) => p[0] === pair[0] && p[1] === pair[1]);
  const escalation = i >= 0 ? ladder.slice(i + 1) : ladder.filter((p) => !(p[0] === pair[0] && p[1] === pair[1]));
  return {
    class: key,
    confidence: "high",
    temperament: entry.temperament,
    model: pair[0],
    effort: pair[1],
    checked,
    ladder,
    escalation,
    delegate: entry.delegate === undefined ? null : entry.delegate,
    verify_delegate: entry.verify_delegate === undefined ? null : entry.verify_delegate,
    pipeline: entry.pipeline === undefined ? null : entry.pipeline,
    risky: key === "risky",
    review: key === "review",
    plan_first: Boolean(entry.plan_first),
    no_step_down: Boolean(entry.no_step_down),
    reason: entry.reason || key,
    anti_patterns: (policy.anti_patterns || [])
      .filter((ap) => ap && ap.match && Array.isArray(ap.match.classes) && ap.match.classes.includes(key))
      .map((ap) => ap.id),
    profile: prof,
  };
}

/** Risk tripwire verdict from router.js --risk (the hook's only prompt reading). */
function riskCheck(prompt, opts = {}) {
  const res = runCli(opts.routerPath || ROUTER_SCRIPT, ["--risk", String(prompt)], { cwd: REPO_ROOT, env: opts.env || {} });
  assertExitZero(res, `router.js --risk failed for "${String(prompt).slice(0, 60)}"`);
  return JSON.parse(res.stdout);
}

function getRoutingCard(opts = {}) {
  const routerPath = opts.routerPath || ROUTER_SCRIPT;
  const args = ["--card"];
  if (opts.profile !== undefined) {
    args.push("--profile", String(opts.profile));
  }
  const res = runCli(routerPath, args, {
    cwd: opts.cwd || REPO_ROOT,
    env: opts.env || {},
  });
  assertExitZero(res, `router.js --card failed (profile=${opts.profile || "default"})`);
  return res.stdout;
}

function runHook(eventName, payload = {}, opts = {}) {
  const ownsSandbox = !opts.sandbox && !opts.dataDir;
  const sb = ownsSandbox ? createHookEnvSandbox() : opts.sandbox || null;

  try {
    const dataDir = opts.dataDir || (sb && sb.dataDir);
    const homeDir = opts.homeDir || (sb && sb.homeDir);
    const projectDir = opts.projectDir || (sb && sb.projectDir);
    const tmpDir = opts.tmpDir || (sb && sb.tmpDir);

    const envOverrides = {
      ...(opts.env || {}),
      HOME: homeDir,
      TMPDIR: tmpDir,
      CLAUDE_PLUGIN_DATA: dataDir,
      CLAUDE_PROJECT_DIR: projectDir,
    };

    const routerPath = opts.routerPath || ROUTER_SCRIPT;
    const useHookFlag = opts.useHookFlag !== false;
    const args = useHookFlag && eventName ? ["--hook", eventName] : [];

    let stdinStr;
    if (opts.rawStdin !== undefined) {
      stdinStr = opts.rawStdin;
    } else {
      const body = opts.omitEventName
        ? { ...payload }
        : {
            hook_event_name: eventName,
            ...payload,
          };
      stdinStr = JSON.stringify(body);
    }

    const res = runNode(routerPath, args, {
      cwd: opts.cwd || projectDir || REPO_ROOT,
      env: cleanEnv(envOverrides),
      input: stdinStr,
      timeout: opts.timeout || 15000,
    });

    const trimmed = res.stdout.trim();
    let json = null;
    if (trimmed !== "") {
      try {
        json = JSON.parse(trimmed);
      } catch (err) {
        if (!opts.allowInvalidStdout) {
          throw new AssertionError(
            `Hook ${eventName} emitted invalid JSON stdout: ${trimmed.slice(0, 300)} (${err.message})`
          );
        }
      }
    }

    return {
      status: res.status,
      signal: res.signal,
      rawStdout: res.stdout,
      stdout: res.stdout,
      stderr: res.stderr,
      combined: res.combined,
      durationMs: res.durationMs,
      json,
      error: res.error,
    };
  } finally {
    if (ownsSandbox && sb) {
      sb.cleanup();
    }
  }
}

function createHookSession(opts = {}) {
  const sb = createHookEnvSandbox();
  const sessionId =
    opts.sessionId || `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const baseEnv = { ...(opts.env || {}) };
  if (opts.profile) {
    baseEnv.MODEL_ROUTER_PROFILE = opts.profile;
  }
  const useHookFlag = opts.useHookFlag !== false;
  const routerPath = opts.routerPath || ROUTER_SCRIPT;

  function invoke(eventName, payload = {}, envOverrides = {}) {
    return runHook(
      eventName,
      { session_id: sessionId, ...payload },
      {
        sandbox: sb,
        env: { ...baseEnv, ...envOverrides },
        useHookFlag,
        routerPath,
      }
    );
  }

  return {
    sessionId,
    sandbox: sb,
    start(extra = {}, envOverrides = {}) {
      return invoke("SessionStart", { source: "startup", ...extra }, envOverrides);
    },
    prompt(promptText, extra = {}, envOverrides = {}) {
      return invoke("UserPromptSubmit", { prompt: promptText, ...extra }, envOverrides);
    },
    preToolUse(toolName, toolInput, extra = {}, envOverrides = {}) {
      return invoke(
        "PreToolUse",
        { tool_name: toolName, tool_input: toolInput, cwd: sb.projectDir, ...extra },
        envOverrides
      );
    },
    preSwitch(payload = {}, envOverrides = {}) {
      return invoke("PreModelSwitch", payload, envOverrides);
    },
    postSwitch(payload = {}, envOverrides = {}) {
      return invoke("PostModelSwitch", payload, envOverrides);
    },
    stop(extra = {}, envOverrides = {}) {
      return invoke("Stop", extra, envOverrides);
    },
    writeTranscript(records, filename) {
      return sb.writeTranscript(records, filename);
    },
    writeProjectAgent(name, md) {
      return sb.writeProjectAgent(name, md);
    },
    cleanup() {
      sb.cleanup();
    },
  };
}

function isPreToolUseDenied(res) {
  if (!res || res.status !== 0 || !res.json || typeof res.json !== "object") return false;
  const hso = res.json.hookSpecificOutput;
  return Boolean(
    hso &&
      hso.hookEventName === "PreToolUse" &&
      hso.permissionDecision === "deny" &&
      typeof hso.permissionDecisionReason === "string" &&
      hso.permissionDecisionReason.trim().length > 0
  );
}

function isPreToolUseAllowed(res) {
  if (!res || res.status !== 0) return false;
  if (res.json === null) return true;
  if (typeof res.json !== "object") return false;
  const hso = res.json.hookSpecificOutput;
  if (!hso) return true;
  return hso.permissionDecision !== "deny";
}

function assertHookDenied(res, reasonRegex, msg) {
  assertExitZero(res, msg || "PreToolUse hook must exit 0 even when denying");
  if (!isPreToolUseDenied(res)) {
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected PreToolUse DENY with non-empty permissionDecisionReason, got stdout=${fmt(res.json)}`
    );
  }
  const reason = res.json.hookSpecificOutput.permissionDecisionReason;
  if (reasonRegex instanceof RegExp && !reasonRegex.test(reason)) {
    throw new AssertionError(
      `${msg ? msg + ": " : ""}PreToolUse deny reason "${reason}" did not match ${reasonRegex}`
    );
  }
  return reason;
}

function assertHookAllowed(res, msg) {
  assertExitZero(res, msg || "PreToolUse hook must exit 0 on allow");
  if (!isPreToolUseAllowed(res)) {
    const reason =
      res.json &&
      res.json.hookSpecificOutput &&
      res.json.hookSpecificOutput.permissionDecisionReason;
    throw new AssertionError(
      `${msg ? msg + ": " : ""}expected PreToolUse ALLOW, but got DENY (reason: ${fmt(reason)})`
    );
  }
  return true;
}

// ---------------------------------------------------------------------------
// Runner Engine
// ---------------------------------------------------------------------------

function executeTests(selectedTests) {
  const sorted = selectedTests.slice().sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.id.localeCompare(b.id);
  });

  const results = [];
  const byTier = {
    1: { total: 0, passed: 0, failed: 0 },
    2: { total: 0, passed: 0, failed: 0 },
    3: { total: 0, passed: 0, failed: 0 },
    4: { total: 0, passed: 0, failed: 0 },
  };
  const byFeature = {};
  for (const f of ALL_FEATURES) {
    byFeature[f] = { total: 0, passed: 0, failed: 0, t1: 0, t2: 0, t3: 0, t4: 0 };
  }

  let passed = 0;
  let failed = 0;
  const suiteStartNs = process.hrtime.bigint();

  for (const tc of sorted) {
    const t0 = process.hrtime.bigint();
    let ok = true;
    let errorMsg = null;
    try {
      tc.fn();
    } catch (err) {
      ok = false;
      errorMsg = err && err.message ? err.message : String(err);
    }
    const durationMs = Number(process.hrtime.bigint() - t0) / 1e6;

    if (ok) passed++;
    else failed++;

    byTier[tc.tier].total++;
    if (ok) byTier[tc.tier].passed++;
    else byTier[tc.tier].failed++;

    for (const f of tc.features) {
      if (!byFeature[f]) {
        byFeature[f] = { total: 0, passed: 0, failed: 0, t1: 0, t2: 0, t3: 0, t4: 0 };
      }
      byFeature[f].total++;
      byFeature[f][`t${tc.tier}`]++;
      if (ok) byFeature[f].passed++;
      else byFeature[f].failed++;
    }

    results.push({
      id: tc.id,
      tier: tc.tier,
      features: tc.features,
      title: tc.title,
      passed: ok,
      durationMs: Math.round(durationMs * 100) / 100,
      error: errorMsg,
    });
  }

  const totalDurationMs = Math.round((Number(process.hrtime.bigint() - suiteStartNs) / 1e6) * 100) / 100;

  return {
    total: sorted.length,
    passed,
    failed,
    durationMs: totalDurationMs,
    byTier,
    byFeature,
    results,
  };
}

function formatTextReport(report, opts = {}) {
  const lines = [];
  lines.push("======================================================================");
  lines.push(
    `megamind-model-router Opaque-Box E2E Suite${opts.tier ? ` (Tier ${opts.tier})` : ""}${opts.feature ? ` (Feature ${opts.feature})` : ""}`
  );
  lines.push("======================================================================");

  const failures = report.results.filter((r) => !r.passed);
  if (failures.length > 0) {
    lines.push(`\nFAILED TESTS (${failures.length}/${report.total}):`);
    for (const f of failures) {
      lines.push(`  [FAIL] ${f.id} (T${f.tier}, ${f.features.join(",")}) — ${f.title}`);
      lines.push(`         ${f.error.split("\n").join("\n         ")}`);
    }
  }

  lines.push("\nPER-TIER SUMMARY:");
  for (const t of [1, 2, 3, 4]) {
    const s = report.byTier[t];
    if (s.total === 0) continue;
    lines.push(`  Tier ${t}: ${s.passed}/${s.total} passed (${s.failed} failed)`);
  }

  lines.push("\nPER-FEATURE SUMMARY:");
  for (const f of ALL_FEATURES) {
    const s = report.byFeature[f];
    if (s.total === 0) continue;
    lines.push(
      `  ${f.padEnd(3)} : ${String(s.passed).padStart(2)}/${String(s.total).padStart(2)} passed  (T1:${s.t1} T2:${s.t2} T3:${s.t3} T4:${s.t4})`
    );
  }

  lines.push("----------------------------------------------------------------------");
  lines.push(
    `TOTAL: ${report.passed}/${report.total} passed, ${report.failed} failed (${report.durationMs} ms)`
  );
  lines.push("======================================================================");
  return lines.join("\n");
}

module.exports = {
  REPO_ROOT,
  ROUTER_SCRIPT,
  BUILD_SCRIPT,
  FRONTIER_SCRIPT,
  PACKAGE_SCRIPT,
  ALL_FEATURES,
  VALID_MODELS,
  VALID_EFFORTS,
  AssertionError,
  registerTest,
  getRegisteredTests,
  resetRegistry,
  assert,
  assertEqual,
  assertNotEqual,
  assertDeepEqual,
  assertIncludes,
  assertNotIncludes,
  assertMatch,
  assertNotMatch,
  assertGte,
  assertLte,
  assertGt,
  assertLt,
  assertThrows,
  assertExitZero,
  assertExitNonZero,
  normalizeModelName,
  normalizeEffortName,
  normalizePair,
  getClassSpec,
  getLadder,
  getStart,
  getCheckedStart,
  getAllClassPairs,
  profileAllowsModel,
  getAgentsMap,
  getPipelinePhases,
  getPhaseAgentName,
  getMarketplaceVersions,
  normalizeClassification,
  repoPath,
  readRepoText,
  readRepoJson,
  sha256File,
  readSkillBundleText,
  buildEvidenceLedger,
  citationResolvesInLedger,
  assertNoActiveFableMaxRecommendation,
  assertProCardNoFableRecommendations,
  assertNoActiveScoutMention,
  assertNoActiveWorkersDoTheRest,
  cleanEnv,
  runNode,
  runCli,
  classifyPromptRaw,
  routeClass,
  riskCheck,
  getRoutingCard,
  runHook,
  createHookSession,
  isPreToolUseDenied,
  isPreToolUseAllowed,
  assertHookDenied,
  assertHookAllowed,
  executeTests,
  formatTextReport,
};
