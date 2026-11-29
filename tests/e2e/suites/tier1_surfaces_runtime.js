"use strict";

const childProcess = require("child_process");
const fs = require("fs");
const path = require("path");

const {
  REPO_ROOT,
  BUILD_SCRIPT,
  PACKAGE_SCRIPT,
  registerTest,
  assert,
  assertEqual,
  assertNotEqual,
  assertDeepEqual,
  assertIncludes,
  assertMatch,
  assertNotMatch,
  assertGte,
  assertLte,
  assertLt,
  assertGt,
  assertExitZero,
  getAgentsMap,
  getMarketplaceVersions,
  normalizeClassification,
  repoPath,
  readRepoText,
  readRepoJson,
  sha256File,
  readSkillBundleText,
  assertProCardNoFableRecommendations,
  assertNoActiveScoutMention,
  cleanEnv,
  runCli,
  classifyPrompt,
  getRoutingCard,
  runHook,
  createHookSession,
  assertHookDenied,
  assertHookAllowed,
} = require("../lib/harness");

const {
  STANDALONE_ALLOWED_KEYS,
  PLUGIN_SKILL_ALLOWED_KEYS,
  AGENT_ALLOWED_KEYS,
  OPUS_5_BIO_RE,
  estimateTokens,
  parseFrontmatter,
  validateStandaloneSkill,
  validatePluginSkill,
  validateAgentFile,
  parseToolList,
  assertAgentReadOnly,
  readZipArchive,
  assertSkillZipStructure,
} = require("../lib/validators");

const {
  withTempDir,
  withRepoSandbox,
  withHookEnvSandbox,
} = require("../lib/sandbox");

const EXPECTED_AGENTS = [
  "architect",
  "builder",
  "digester",
  "implementer",
  "locator",
  "reviewer",
  "runner",
];

function assertNoActiveHaikuLowTaskRec(text, label, taskPattern = "digest\\w*|search\\w*|research\\w*") {
  const recRe1 = new RegExp(
    `\\bhaiku(?:\\s*5\\.5)?\\s*[·•\\s(\\/|:-]{1,4}low\\b[^\\n]{0,60}\\b(${taskPattern})\\b`,
    "i"
  );
  const recRe2 = new RegExp(
    `\\b(${taskPattern})\\b[^\\n]{0,60}\\bhaiku(?:\\s*5\\.5)?\\s*[·•\\s(\\/|:-]{1,4}low\\b`,
    "i"
  );
  const warnRe =
    /\b(never|avoid|don't|do\s+not|forbid\w*|ban\w*|block\w*|trap|anti[- ]?pattern|exclude\w*|stop|early[- ]?stop\w*|skips?\s+(?:search\w*|check\w*)|warn\w*|not\s+for|no\s+haiku)\b/i;
  for (const line of String(text || "").split(/\r?\n/)) {
    for (const clause of line.split(/\.(?!\d)|;/)) {
      if ((recRe1.test(clause) || recRe2.test(clause)) && !warnRe.test(clause)) {
        assert(
          false,
          `${label} recommends Haiku·low for forbidden semantic/search task: ${clause.trim().slice(0, 160)}`
        );
      }
    }
  }
}

function hasAgentModelEffortLine(text, agentName, modelName, effortName) {
  const otherAgents = EXPECTED_AGENTS.filter((a) => a !== agentName);
  const otherAgentRe = new RegExp(`\\b(${otherAgents.join("|")})\\b`, "i");
  const agentRe = new RegExp(`\\b${agentName}\\b`, "i");
  const modelRe = new RegExp(`\\b${modelName}\\b`, "i");
  const effortRe = effortName ? new RegExp(`\\b${effortName}\\b`, "i") : null;
  const otherEfforts = effortName
    ? ["low", "medium", "high", "xhigh", "max"].filter((e) => e !== effortName)
    : [];
  const conflictingEffortRe = effortName
    ? new RegExp(
        `\\b${modelName}(?:\\s*\\d+(?:\\.\\d+)?)?(?:[\\s·•|/,:(–—-]+)(?:${otherEfforts.join("|")})\\b`,
        "i"
      )
    : null;

  for (const line of String(text || "").split(/\r?\n/)) {
    if (!agentRe.test(line) || !modelRe.test(line)) continue;
    if (/^\s*\|/.test(line)) {
      const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
      if (cells.length < 2) continue;
      if (!agentRe.test(cells[0]) || otherAgentRe.test(cells[0])) continue;
      if (effortRe && !effortRe.test(line)) continue;
      if (conflictingEffortRe && conflictingEffortRe.test(line)) continue;
      return true;
    }
    for (const clause of line.split(/;\s*/)) {
      if (!agentRe.test(clause) || !modelRe.test(clause)) continue;
      if (otherAgentRe.test(clause)) continue;
      if (effortRe && !effortRe.test(clause)) continue;
      if (conflictingEffortRe && conflictingEffortRe.test(clause)) continue;
      return true;
    }
  }
  return false;
}

// ===========================================================================
// Feature F7 — Redesigned 7-Role Subagent Roster (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F7-01",
  tier: 1,
  features: ["F7"],
  title: "Exact 7 subagent .md files exist and match routing-inputs.json & policy.json .agents keys",
  fn() {
    const agentsDir = repoPath("plugins/model-router/agents");
    assert(fs.existsSync(agentsDir), "plugins/model-router/agents/ directory missing");
    const mdFiles = fs
      .readdirSync(agentsDir)
      .filter((f) => f.endsWith(".md"))
      .sort();
    assertDeepEqual(
      mdFiles,
      EXPECTED_AGENTS.map((a) => `${a}.md`),
      "plugins/model-router/agents/*.md exact roster mismatch"
    );

    const inputs = readRepoJson("evidence/routing-inputs.json");
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assertDeepEqual(Object.keys(getAgentsMap(inputs)).sort(), EXPECTED_AGENTS, "routing-inputs.json.agents keys");
    assertDeepEqual(Object.keys(getAgentsMap(policy)).sort(), EXPECTED_AGENTS, "policy.json.agents keys");
  },
});

registerTest({
  id: "T1-F7-02",
  tier: 1,
  features: ["F7"],
  title: "All 7 agent files have valid line-1 camelCase frontmatter, valid model aliases, and valid effort values",
  fn() {
    for (const agent of EXPECTED_AGENTS) {
      const p = repoPath("plugins/model-router/agents", `${agent}.md`);
      const fm = validateAgentFile(p);
      for (const k of fm.keys) {
        assert(AGENT_ALLOWED_KEYS.has(k), `Agent ${agent}.md has unexpected key "${k}"`);
      }
    }
  },
});

registerTest({
  id: "T1-F7-03",
  tier: 1,
  features: ["F7"],
  title: "architect agent lifts the Fable ban (model=fable, effort=medium, read-only) with allow/forbid/handoff metadata",
  fn() {
    const fm = validateAgentFile(repoPath("plugins/model-router/agents/architect.md"));
    assertEqual(fm.data.model, "fable", "architect.md model must be fable");
    assertEqual(fm.data.effort, "medium", "architect.md effort must be medium");
    assertAgentReadOnly(fm, "architect.md");

    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const arch = getAgentsMap(policy).architect;
    assert(arch, "policy.agents.architect missing");
    assertEqual(arch.readonly, true, "policy.agents.architect.readonly");
    assert(Array.isArray(arch.allow_tasks) && arch.allow_tasks.length > 0, "architect.allow_tasks must be non-empty");
    assert(Array.isArray(arch.forbid_tasks) && arch.forbid_tasks.length > 0, "architect.forbid_tasks must be non-empty");
    assert(typeof arch.handoff_rule === "string" && arch.handoff_rule.trim().length > 5, "architect.handoff_rule must be non-empty");
  },
});

registerTest({
  id: "T1-F7-04",
  tier: 1,
  features: ["F7"],
  title: "implementer (writable) and reviewer (read-only) both use Opus 5.5 · high",
  fn() {
    const impl = validateAgentFile(repoPath("plugins/model-router/agents/implementer.md"));
    const rev = validateAgentFile(repoPath("plugins/model-router/agents/reviewer.md"));

    assertEqual(impl.data.model, "opus", "implementer.md model");
    assertEqual(impl.data.effort, "high", "implementer.md effort");
    const implTools = parseToolList(impl.data.tools);
    assertIncludes(implTools, "Read", "implementer.md tools must include Read");
    assert(implTools.includes("Edit") || implTools.includes("Write"), "implementer.md tools must include Edit or Write");
    assertIncludes(implTools, "Bash", "implementer.md tools must include Bash");

    assertEqual(rev.data.model, "opus", "reviewer.md model");
    assertEqual(rev.data.effort, "high", "reviewer.md effort");
    assertAgentReadOnly(rev, "reviewer.md");

    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const agents = getAgentsMap(policy);
    assert(agents.implementer && agents.reviewer, "policy.agents missing implementer/reviewer");
    assertEqual(agents.implementer.readonly, false, "policy.agents.implementer.readonly");
    assertEqual(agents.reviewer.readonly, true, "policy.agents.reviewer.readonly");
  },
});

registerTest({
  id: "T1-F7-05",
  tier: 1,
  features: ["F7"],
  title: "digester (read-only) and builder (writable) both use Sonnet 5.5 · high",
  fn() {
    const dig = validateAgentFile(repoPath("plugins/model-router/agents/digester.md"));
    const bld = validateAgentFile(repoPath("plugins/model-router/agents/builder.md"));

    assertEqual(dig.data.model, "sonnet", "digester.md model");
    assertEqual(dig.data.effort, "high", "digester.md effort");
    assertAgentReadOnly(dig, "digester.md");

    assertEqual(bld.data.model, "sonnet", "builder.md model");
    assertEqual(bld.data.effort, "high", "builder.md effort");
    const bldTools = parseToolList(bld.data.tools);
    assertIncludes(bldTools, "Read", "builder.md tools must include Read");
    assert(bldTools.includes("Edit") || bldTools.includes("Write"), "builder.md tools must include Edit or Write");
    assertIncludes(bldTools, "Bash", "builder.md tools must include Bash");

    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const agents = getAgentsMap(policy);
    assert(agents.digester && agents.builder, "policy.agents missing digester/builder");
    assertEqual(agents.digester.readonly, true, "policy.agents.digester.readonly");
    assertEqual(agents.builder.readonly, false, "policy.agents.builder.readonly");
  },
});

registerTest({
  id: "T1-F7-06",
  tier: 1,
  features: ["F7"],
  title: "locator and runner use Haiku · medium with autoCompactWindow=100000 and semantic forbid_tasks",
  fn() {
    const loc = validateAgentFile(repoPath("plugins/model-router/agents/locator.md"));
    const run = validateAgentFile(repoPath("plugins/model-router/agents/runner.md"));

    for (const [label, fm] of [["locator.md", loc], ["runner.md", run]]) {
      assertEqual(fm.data.model, "haiku", `${label} model`);
      assertEqual(fm.data.effort, "medium", `${label} effort`);
      assertEqual(fm.data.autoCompactWindow, 100000, `${label} autoCompactWindow`);
    }

    assertAgentReadOnly(loc, "locator.md");

    const runTools = parseToolList(run.data.tools);
    const runDis = parseToolList(run.data.disallowedTools);
    assertIncludes(runTools, "Bash", "runner must include Bash");
    assert(
      (!runTools.includes("Edit") && !runTools.includes("Write")) ||
        (runDis.includes("Edit") && runDis.includes("Write")),
      "runner must exclude Edit/Write"
    );

    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const agents = getAgentsMap(policy);
    assert(agents.locator && agents.runner, "policy.agents missing locator/runner");
    assertEqual(agents.locator.readonly, true, "policy.agents.locator.readonly");
    for (const role of ["locator", "runner"]) {
      const forbid = agents[role].forbid_tasks;
      assert(Array.isArray(forbid) && forbid.length > 0, `policy.agents.${role}.forbid_tasks must be non-empty`);
      assertMatch(
        JSON.stringify(forbid),
        /digest|research|review|writ|code|implement|architect/i,
        `policy.agents.${role}.forbid_tasks must forbid semantic digestion/research/code/review`
      );
    }
  },
});

// ===========================================================================
// Feature F8 — Strict Upload-Compliant Standalone Skill & Packager (7 tests)
// ===========================================================================

registerTest({
  id: "T1-F8-01",
  tier: 1,
  features: ["F8"],
  title: "skill/model-router/SKILL.md uses exact uppercase filename, line-1 ---, and strict 6-key open-spec allowlist",
  fn() {
    const skillDir = repoPath("skill/model-router");
    const entries = fs.readdirSync(skillDir);
    assertIncludes(entries, "SKILL.md", "Exact uppercase SKILL.md required");
    assert(!entries.includes("skill.md"), "Lowercase skill.md must not exist");

    const fm = validateStandaloneSkill(skillDir);
    const extraKeys = fm.keys.filter((k) => !STANDALONE_ALLOWED_KEYS.has(k));
    assertEqual(extraKeys.length, 0, `Unexpected keys in standalone SKILL.md: ${extraKeys.join(", ")}`);
  },
});

registerTest({
  id: "T1-F8-02",
  tier: 1,
  features: ["F8"],
  title: "skill/model-router/SKILL.md name matches folder, is valid slug 1..64 chars, and avoids reserved/XML chars",
  fn() {
    const fm = parseFrontmatter(readRepoText("skill/model-router/SKILL.md"));
    const name = fm.data.name;
    assertEqual(name, "model-router", "name must match folder name model-router");
    assertGte(name.length, 1, "name length >= 1");
    assertLte(name.length, 64, "name length <= 64");
    assertMatch(name, /^[a-z0-9]+(-[a-z0-9]+)*$/, "name slug format");
    assertNotMatch(name, /claude|anthropic/i, "name must not contain reserved words claude/anthropic");
    assertNotMatch(name, /[\u200B-\u200F\u202A-\u202E\uFEFF<>]/, "name must not contain hidden Unicode or angle brackets");
  },
});

registerTest({
  id: "T1-F8-03",
  tier: 1,
  features: ["F8"],
  title: "skill/model-router/SKILL.md description is 1..200 chars, has no </> angle brackets, and triggers routing",
  fn() {
    const fm = parseFrontmatter(readRepoText("skill/model-router/SKILL.md"));
    const desc = fm.data.description;
    assertEqual(typeof desc, "string", "description must be a string");
    assertGte(desc.length, 1, "description length >= 1");
    assertLte(desc.length, 200, `description length ${desc.length} exceeds strictest 200-char claude.ai cap`);
    assertNotMatch(desc, /[<>]/, "description must not contain '<' or '>'");
    assertMatch(desc, /model|effort|rout/i, "description must contain routing trigger phrasing");
  },
});

registerTest({
  id: "T1-F8-04",
  tier: 1,
  features: ["F8"],
  title: "skill/model-router/SKILL.md body is >10 and <500 lines, <5000 estimated tokens, and compatibility <=500 chars",
  fn() {
    const fm = parseFrontmatter(readRepoText("skill/model-router/SKILL.md"));
    assertGt(fm.bodyLineCount, 10, "SKILL.md body must be substantive (> 10 lines)");
    assertLt(fm.bodyLineCount, 500, `SKILL.md body has ${fm.bodyLineCount} lines (must be < 500)`);
    assertLt(fm.estTokens, 5000, `SKILL.md body has ~${fm.estTokens} tokens (must be < 5000)`);
    if (fm.data.compatibility !== undefined) {
      assertEqual(typeof fm.data.compatibility, "string", "compatibility must be string");
      assertLte(fm.data.compatibility.length, 500, "compatibility length must be <= 500");
    }
  },
});

registerTest({
  id: "T1-F8-05",
  tier: 1,
  features: ["F8"],
  title: "skill/model-router/references/ contains non-empty progressive-disclosure docs and all SKILL.md links resolve",
  fn() {
    const refDir = repoPath("skill/model-router/references");
    assert(fs.existsSync(refDir) && fs.statSync(refDir).isDirectory(), "skill/model-router/references/ directory missing");
    const mdFiles = fs.readdirSync(refDir).filter((f) => f.endsWith(".md"));
    assertGte(mdFiles.length, 1, "references/ must contain >= 1 .md file");
    for (const f of mdFiles) {
      const sz = fs.statSync(path.join(refDir, f)).size;
      assertGt(sz, 100, `references/${f} must be > 100 bytes (got ${sz})`);
    }

    const skillText = readRepoText("skill/model-router/SKILL.md");
    const refs = skillText.match(/references\/[A-Za-z0-9._-]+\.md/g) || [];
    assertGte(refs.length, 1, "SKILL.md must reference at least one file in references/*.md");
    for (const rel of new Set(refs)) {
      assert(
        fs.existsSync(repoPath("skill/model-router", rel)),
        `Broken progressive-disclosure link in SKILL.md: ${rel}`
      );
    }
  },
});

registerTest({
  id: "T1-F8-06",
  tier: 1,
  features: ["F8"],
  title: "Standalone skill bundle documents dual-mode Claude Code + claude.ai Chat operation with no legacy bans",
  fn() {
    const combined = readSkillBundleText();
    assertMatch(
      combined,
      /claude\s*code[\s\S]{0,400}(agent|subagent)|subagent[\s\S]{0,400}claude\s*code/i,
      "Standalone skill must document Claude Code Agent/subagent execution mode"
    );
    assertMatch(
      combined,
      /(claude\.ai|desktop|chat)[\s\S]{0,400}(picker|switch|manual|advis|spec|ui)/i,
      "Standalone skill must document claude.ai / Desktop Chat advisory UI-picker mode"
    );
    assertNotMatch(combined, /never give a helper a fable model/i, "Legacy Fable worker ban found");
    assertNotMatch(combined, /never a fable worker/i, "Legacy Fable worker ban found");
    const mainSkillMd = readRepoText("skill/model-router/SKILL.md");
    assertNoActiveScoutMention(mainSkillMd, "skill/model-router/SKILL.md");
    assertNoActiveScoutMention(combined, "skill/model-router/ bundle");
  },
});

registerTest({
  id: "T1-F8-07",
  tier: 1,
  features: ["F8"],
  title: "tools/package-skill.js --check and --out produce a binary-valid, upload-compliant ZIP archive",
  fn() {
    const checkRes = runCli(PACKAGE_SCRIPT, ["--check"]);
    assertExitZero(checkRes, "node tools/package-skill.js --check failed");

    withTempDir("mmr-e2e-zip-", (tmpDir) => {
      const outZip = path.join(tmpDir, "model-router.zip");
      const outRes = runCli(PACKAGE_SCRIPT, ["--out", outZip]);
      assertExitZero(outRes, "node tools/package-skill.js --out failed");
      assert(fs.existsSync(outZip), `Expected ZIP file at ${outZip}`);

      const zip = readZipArchive(outZip);
      assertSkillZipStructure(zip, "model-router");
      assertGte(zip.fileCount, 2, "ZIP must include SKILL.md plus references/*.md (>= 2 files)");

      const diskBytes = fs.readFileSync(repoPath("skill/model-router/SKILL.md"));
      const zipBytes = zip.readBuffer("model-router/SKILL.md");
      assert(
        diskBytes.equals(zipBytes),
        "ZIP entry model-router/SKILL.md must equal disk skill/model-router/SKILL.md byte-for-byte"
      );
    });
  },
});

// ===========================================================================
// Feature F9 — Single-Source-of-Truth Build Generator & Zero-Drift (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F9-01",
  tier: 1,
  features: ["F9"],
  title: "node tools/build.js --check exits 0 with zero drift or check failures",
  fn() {
    const res = runCli(BUILD_SCRIPT, ["--check"]);
    assertExitZero(res, "node tools/build.js --check must exit 0");
    assertNotMatch(res.combined, /OUT OF DATE|CHECKS FAILED/i, "build.js --check reported drift or check failures");
  },
});

registerTest({
  id: "T1-F9-02",
  tier: 1,
  features: ["F9"],
  title: "All required generated output surfaces exist and are non-empty",
  fn() {
    const requiredPaths = [
      "plugins/model-router/scripts/policy.json",
      "evidence/ladders.md",
      "skill/model-router/SKILL.md",
      "plugins/model-router/skills/model-router/SKILL.md",
      "plugins/model-router/skills/route/SKILL.md",
      "plugins/model-router/hooks/hooks.json",
      "plugins/model-router/README.md",
      "chat/instructions.txt",
      "chat/claude-md.txt",
      "README.md",
      ...EXPECTED_AGENTS.map((a) => `plugins/model-router/agents/${a}.md`),
    ];
    for (const rel of requiredPaths) {
      const abs = repoPath(rel);
      assert(fs.existsSync(abs), `Generated surface missing: ${rel}`);
      assertGt(fs.statSync(abs).size, 0, `Generated surface is empty: ${rel}`);
    }
    const refDir = repoPath("skill/model-router/references");
    assert(fs.existsSync(refDir) && fs.readdirSync(refDir).filter((f) => f.endsWith(".md")).length >= 1, "Missing skill references/*.md");
  },
});

registerTest({
  id: "T1-F9-03",
  tier: 1,
  features: ["F9", "F7"],
  title: "plugins/model-router/README.md lists all 7 agents in sync (no builder/medium drift, no scout)",
  fn() {
    const readme = readRepoText("plugins/model-router/README.md");
    for (const agent of EXPECTED_AGENTS) {
      assertMatch(readme, new RegExp(`\\b${agent}\\b`, "i"), `plugins/model-router/README.md missing agent "${agent}"`);
    }
    assertNotMatch(
      readme,
      /\bbuilder\b(?:(?![,;]|\b(?:architect|implementer|reviewer|digester|locator|runner|high)\b)[^\n]){0,45}\bmedium\b/i,
      "plugins/model-router/README.md has stale builder/medium drift"
    );
    assertNoActiveScoutMention(readme, "plugins/model-router/README.md");
    assert(
      hasAgentModelEffortLine(readme, "architect", "fable", null),
      "README must reflect architect on Fable"
    );
    assert(
      hasAgentModelEffortLine(readme, "builder", "sonnet", "high"),
      "README must reflect builder on Sonnet high"
    );
    assert(
      hasAgentModelEffortLine(readme, "digester", "sonnet", "high"),
      "README must reflect digester on Sonnet high"
    );
  },
});

registerTest({
  id: "T1-F9-04",
  tier: 1,
  features: ["F9"],
  title: "chat/instructions.txt & chat/claude-md.txt are synced to v1.0.0 and root README.md references chat/claude-md.txt",
  fn() {
    for (const rel of ["chat/instructions.txt", "chat/claude-md.txt"]) {
      const txt = readRepoText(rel);
      assertGt(txt.trim().length, 100, `${rel} must be substantive`);
      assertMatch(txt, /haiku\s*5\.5/i, `${rel} must mention Haiku 5.5`);
      assertMatch(txt, /sonnet\s*5\.5/i, `${rel} must mention Sonnet 5.5`);
      assertMatch(txt, /opus\s*5\.5/i, `${rel} must mention Opus 5.5`);
      assertMatch(txt, /fable\s*5\.2/i, `${rel} must mention Fable 5.2`);
      assertNotMatch(txt, /fable\s*5\.1/i, `${rel} must not contain stale Fable 5.1`);
      assertNoActiveScoutMention(txt, rel);
      assertNotMatch(txt, /never give a helper a fable model/i, `${rel} must not contain Fable worker ban`);
      assertNoActiveHaikuLowTaskRec(txt, rel, "digest\\w*|search\\w*|research\\w*");
    }
    const rootReadme = readRepoText("README.md");
    assertIncludes(rootReadme, "chat/claude-md.txt", "Root README.md must reference chat/claude-md.txt");
  },
});

registerTest({
  id: "T1-F9-05",
  tier: 1,
  features: ["F9"],
  title: "policy.json satisfies full schema v3 contract mirroring routing-inputs.json",
  fn() {
    const inputs = readRepoJson("evidence/routing-inputs.json");
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");

    assertEqual(policy.schema_version, 3, "policy.schema_version");
    assertEqual(policy.version, "1.0.0", "policy.version");
    assertDeepEqual(Object.keys(policy.models || {}).sort(), ["fable", "haiku", "opus", "sonnet"], "policy.models keys");
    assertDeepEqual(Object.keys(policy.profiles || {}).sort(), ["api", "lean", "max", "pro"], "policy.profiles keys");

    for (const cls of Object.keys(inputs.classes || {})) {
      assert(policy.classes && policy.classes[cls], `policy.classes missing class "${cls}" from routing-inputs.json`);
    }
    assertDeepEqual(
      Object.keys(policy.pipelines || {}).sort(),
      ["checkable_escalation", "multi_window_digest", "scoped_build", "spec_then_build", "unblock_loop"],
      "policy.pipelines keys"
    );
    assertDeepEqual(Object.keys(getAgentsMap(policy)).sort(), EXPECTED_AGENTS, "policy.agents keys");
    assert(Array.isArray(policy.anti_patterns) && policy.anti_patterns.length >= 5, "policy.anti_patterns missing/small");
    assert(policy.guard_rules && Object.keys(policy.guard_rules).length > 0, "policy.guard_rules missing/empty");
    assert(policy.constraints && Object.keys(policy.constraints).length > 0, "policy.constraints missing/empty");

    // 2026-11-28T08:01:28Z additive trust_weights parity check (non-breaking if omitted)
    if (policy.trust_weights !== undefined) {
      assert(
        policy.trust_weights && typeof policy.trust_weights === "object" && !Array.isArray(policy.trust_weights),
        "policy.trust_weights must be a plain object when present"
      );
      assert(
        inputs.trust_weights && typeof inputs.trust_weights === "object",
        "inputs.trust_weights missing while policy.trust_weights is present"
      );
      for (const grade of ["independent", "empirical_study", "vendor", "community_repo", "community"]) {
        const pv = policy.trust_weights[grade];
        const iv = inputs.trust_weights[grade];
        assert(
          typeof pv === "number" && Number.isFinite(pv) && typeof iv === "number" && Number.isFinite(iv),
          `policy.trust_weights.${grade} (${pv}) must match finite inputs.trust_weights.${grade} (${iv})`
        );
        assertLt(
          Math.abs(pv - iv),
          1e-9,
          `policy.trust_weights.${grade} (${pv}) diverged from inputs.trust_weights.${grade} (${iv})`
        );
      }
    }
  },
});

registerTest({
  id: "T1-F9-06",
  tier: 1,
  features: ["F9"],
  title: "tools/build.js is deterministically idempotent across two runs in an isolated sandbox",
  fn() {
    withRepoSandbox((sb) => {
      const sbBuild = sb.resolve("tools/build.js");
      const r1 = runCli(sbBuild, [], { cwd: sb.root });
      assertExitZero(r1, "First sandbox tools/build.js run failed");

      const surfaces = [
        "plugins/model-router/scripts/policy.json",
        "evidence/ladders.md",
        "skill/model-router/SKILL.md",
        "plugins/model-router/skills/model-router/SKILL.md",
        "plugins/model-router/skills/route/SKILL.md",
        "plugins/model-router/hooks/hooks.json",
        "plugins/model-router/README.md",
        "chat/instructions.txt",
        "chat/claude-md.txt",
        "README.md",
        ...EXPECTED_AGENTS.map((a) => `plugins/model-router/agents/${a}.md`),
      ];
      const refDir = sb.resolve("skill/model-router/references");
      if (fs.existsSync(refDir)) {
        for (const f of fs.readdirSync(refDir).sort()) {
          if (f.endsWith(".md")) surfaces.push(`skill/model-router/references/${f}`);
        }
      }

      const hashes1 = new Map(surfaces.map((rel) => [rel, sha256File(sb.resolve(rel))]));

      const r2 = runCli(sbBuild, [], { cwd: sb.root });
      assertExitZero(r2, "Second sandbox tools/build.js run failed");

      for (const rel of surfaces) {
        const h2 = sha256File(sb.resolve(rel));
        assertEqual(h2, hashes1.get(rel), `Non-deterministic output detected in ${rel} between Run 1 and Run 2`);
      }

      const chk = runCli(sbBuild, ["--check"], { cwd: sb.root });
      assertExitZero(chk, "Sandbox tools/build.js --check failed after idempotent rebuild");
    });
  },
});

// ===========================================================================
// Feature F10 — Auto-Triggering Plugin Skill + Manual /route (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F10-01",
  tier: 1,
  features: ["F10"],
  title: "Auto-invocable plugin skill plugins/model-router/skills/model-router/SKILL.md exists and enables auto-triggering",
  fn() {
    const dir = repoPath("plugins/model-router/skills/model-router");
    const fm = validatePluginSkill(dir, { expectedName: "model-router" });
    assertNotEqual(
      fm.data["disable-model-invocation"],
      true,
      "Auto-invocable plugin skill must NOT set disable-model-invocation: true"
    );
  },
});

registerTest({
  id: "T1-F10-02",
  tier: 1,
  features: ["F10"],
  title: "Auto-invocable plugin skill defines description + when_to_use <= 1,536 chars with routing trigger cues",
  fn() {
    const fm = parseFrontmatter(readRepoText("plugins/model-router/skills/model-router/SKILL.md"));
    const desc = fm.data.description;
    const when = fm.data.when_to_use;
    assert(typeof desc === "string" && desc.trim().length > 0, "description must be non-empty string");
    assert(typeof when === "string" && when.trim().length > 0, "when_to_use must be non-empty string");
    const total = desc.length + when.length;
    assertLte(total, 1536, `description + when_to_use (${total}) exceeds 1,536-char Claude Code listing cap`);
    assertMatch(`${desc} ${when}`, /model|effort|rout|subagent|orchestr/i, "listing text must cover model/effort/orchestration");
  },
});

registerTest({
  id: "T1-F10-03",
  tier: 1,
  features: ["F10"],
  title: "Auto-invocable plugin skill body survives compaction (<500 lines, <5000 tokens) and covers all 7 agents",
  fn() {
    const fm = parseFrontmatter(readRepoText("plugins/model-router/skills/model-router/SKILL.md"));
    assertGt(fm.bodyLineCount, 10, "plugin skill body must be > 10 lines");
    assertLt(fm.bodyLineCount, 500, `plugin skill body has ${fm.bodyLineCount} lines (must be < 500)`);
    assertLt(fm.estTokens, 5000, `plugin skill body has ~${fm.estTokens} tokens (must be < 5000)`);
    for (const agent of EXPECTED_AGENTS) {
      assertMatch(fm.body, new RegExp(`\\b${agent}\\b`, "i"), `plugin skill body missing agent "${agent}"`);
    }
    assertNoActiveScoutMention(fm.body, "plugins/model-router/skills/model-router/SKILL.md");
    assertNotMatch(fm.body, /never give a helper a fable model|never a fable worker/i, "plugin skill body still has Fable ban");
  },
});

registerTest({
  id: "T1-F10-04",
  tier: 1,
  features: ["F10"],
  title: "Manual /model-router:route skill has disable-model-invocation: true and preserves argument-hint",
  fn() {
    const dir = repoPath("plugins/model-router/skills/route");
    const fm = validatePluginSkill(dir, { expectedName: "route" });
    assertEqual(fm.data["disable-model-invocation"], true, "route/SKILL.md must set disable-model-invocation: true");
    assert(
      typeof fm.data["argument-hint"] === "string" && fm.data["argument-hint"].trim().length > 0,
      "route/SKILL.md must preserve non-empty argument-hint"
    );
  },
});

registerTest({
  id: "T1-F10-05",
  tier: 1,
  features: ["F10"],
  title: "Manual /route skill body stays <500 lines / <5000 tokens, includes $ARGUMENTS, and reflects 7-role v3 roster",
  fn() {
    const fm = parseFrontmatter(readRepoText("plugins/model-router/skills/route/SKILL.md"));
    assertLt(fm.bodyLineCount, 500, "route/SKILL.md body lines must be < 500");
    assertLt(fm.estTokens, 5000, "route/SKILL.md body tokens must be < 5000");
    assertIncludes(fm.body, "$ARGUMENTS", "route/SKILL.md body must contain $ARGUMENTS");
    for (const agent of EXPECTED_AGENTS) {
      assertMatch(fm.body, new RegExp(`\\b${agent}\\b`, "i"), `route/SKILL.md body missing v3 agent "${agent}"`);
    }
    assertNoActiveScoutMention(fm.body, "plugins/model-router/skills/route/SKILL.md");
    assertNoActiveHaikuLowTaskRec(
      fm.body,
      "plugins/model-router/skills/route/SKILL.md",
      "digest\\w*|research\\w*"
    );
  },
});

registerTest({
  id: "T1-F10-06",
  tier: 1,
  features: ["F10"],
  title: "Both Claude Code plugin skills only use keys from the official 20-key Claude Code skill schema",
  fn() {
    for (const rel of [
      "plugins/model-router/skills/model-router/SKILL.md",
      "plugins/model-router/skills/route/SKILL.md",
    ]) {
      const fm = parseFrontmatter(readRepoText(rel));
      const invalid = fm.keys.filter((k) => !PLUGIN_SKILL_ALLOWED_KEYS.has(k));
      assertEqual(invalid.length, 0, `${rel} contains invalid frontmatter key(s): ${invalid.join(", ")}`);
    }
  },
});

// ===========================================================================
// Feature F11 — Upgraded Runtime Router, Classifier & 6 Bug Fixes (7 tests)
// ===========================================================================

registerTest({
  id: "T1-F11-01",
  tier: 1,
  features: ["F11"],
  title: "router.js --classify outputs complete v3 12-field JSON contract aligned with policy.json",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const out = classifyPrompt(
      "implement a new OAuth2 token refresh flow across the API service",
      { profile: "max" }
    );
    normalizeClassification(out, policy);
  },
});

registerTest({
  id: "T1-F11-02",
  tier: 1,
  features: ["F11", "F2"],
  title: "router.js --classify honors --profile across max, api, pro, and lean (pro strictly caps at Opus)",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const prompt = "design the system architecture for a multi-tenant event streaming platform";
    const results = {};
    for (const p of ["max", "api", "pro", "lean"]) {
      const out = classifyPrompt(prompt, { profile: p });
      results[p] = normalizeClassification(out, policy);
    }

    assertNotEqual(results.pro.raw.model, "fable", "--profile pro must never route to fable");
    for (const pair of results.pro.escalationPairs) {
      assertNotEqual(pair[0], "fable", "--profile pro escalation must never include fable");
    }

    for (const p of ["max", "api"]) {
      const r = results[p].raw;
      assert(
        r.model === "fable" || r.delegate === "architect" || r.pipeline === "spec_then_build",
        `--profile ${p} architectural judgment task must route to fable/architect/spec_then_build (got ${JSON.stringify(r)})`
      );
    }
  },
});

registerTest({
  id: "T1-F11-03",
  tier: 1,
  features: ["F11", "F9"],
  title: "router.js --card produces compact (<5000 tok) drift-free routing cards across all 4 profiles",
  fn() {
    const cards = {};
    for (const p of ["max", "api", "pro", "lean"]) {
      const card = getRoutingCard({ profile: p });
      cards[p] = card;
      assertGt(card.trim().length, 100, `--card --profile ${p} returned empty/tiny output`);
      assertLt(estimateTokens(card), 5000, `--card --profile ${p} exceeds 5,000 token budget`);
      assertNotMatch(card, /fable\s*5\.1/i, `--card --profile ${p} contains stale Fable 5.1`);
      assertNoActiveScoutMention(card, `--card --profile ${p}`);
      assertNotMatch(card, /never give a helper a fable model|never a fable worker/i, `--card --profile ${p} has legacy Fable ban`);
      if (p === "pro") {
        assertProCardNoFableRecommendations(card, "--card --profile pro");
      }
    }
    assert(
      cards.lean !== cards.max || /\blean\s+(plan|profile)\b|profile\s*[:=]\s*lean\b|\(\s*lean\s+plan\s*\)/i.test(cards.lean),
      "--card --profile lean must honor --profile lean (differ from --profile max or explicitly reflect lean plan/profile)"
    );
  },
});

registerTest({
  id: "T1-F11-04",
  tier: 1,
  features: ["F11"],
  title: "All 6 hooks execute cleanly via --hook <Event> matching Claude Code JSON protocol",
  fn() {
    const sess = createHookSession({ profile: "max", useHookFlag: true });
    try {
      const startRes = sess.start({ source: "startup", model: "claude-opus-5-5" });
      assertExitZero(startRes, "SessionStart failed");
      assert(startRes.json && startRes.json.hookSpecificOutput, "SessionStart missing hookSpecificOutput");
      assertEqual(startRes.json.hookSpecificOutput.hookEventName, "SessionStart", "SessionStart hookEventName");
      assertGt((startRes.json.hookSpecificOutput.additionalContext || "").length, 50, "SessionStart card empty");
      assertMatch(startRes.json.systemMessage || "", /1\.0\.0/, "SessionStart systemMessage must reference 1.0.0");

      const promptRes = sess.prompt("Implement unit tests for the JWT parser", {}, { CLAUDE_EFFORT: "high" });
      assertExitZero(promptRes, "UserPromptSubmit failed");

      const preToolRes = sess.preToolUse("Agent", {
        subagent_type: "model-router:runner",
        model: "haiku",
        effort: "medium",
        prompt: "Run npm test and report exit code",
      });
      assertHookAllowed(preToolRes, "PreToolUse valid runner call failed");

      const preSwRes = sess.preSwitch({
        from_model: "claude-opus-5-5",
        to_model: "claude-fable-5-2",
        context_tokens: 120000,
        prompt_cache_warm: true,
        estimated_cache_write_usd: 0.6,
      });
      assertExitZero(preSwRes, "PreModelSwitch failed");
      assert(preSwRes.json && typeof preSwRes.json.systemMessage === "string", "PreModelSwitch missing systemMessage");
      assertMatch(preSwRes.json.systemMessage, /120\s*k/i, "PreModelSwitch should report ~120k tokens");
      assertMatch(preSwRes.json.systemMessage, /\$?0\.60/, "PreModelSwitch should report $0.60");
      assertNotMatch(JSON.stringify(preSwRes.json), /permissionDecision/, "PreModelSwitch must be non-blocking");

      const postSwRes = sess.postSwitch({
        from_model: "claude-opus-5-5",
        to_model: "claude-fable-5-2",
      });
      assertExitZero(postSwRes, "PostModelSwitch failed");
      assert(postSwRes.json && postSwRes.json.hookSpecificOutput, "PostModelSwitch missing hookSpecificOutput");
      assertEqual(postSwRes.json.hookSpecificOutput.hookEventName, "PostModelSwitch", "PostModelSwitch hookEventName");
      assertMatch(postSwRes.json.hookSpecificOutput.additionalContext || "", /fable\s*5\.2/i, "PostModelSwitch must mention Fable 5.2");

      const stopRes = sess.stop({ effort: { level: "high" } });
      assertExitZero(stopRes, "Stop hook failed");

      // Explicitly verify --hook <Event> CLI dispatch when stdin JSON OMITS hook_event_name
      const cliStartRes = runHook(
        "SessionStart",
        {
          session_id: "t1f11-04-cli-only-ss",
          source: "startup",
          model: "claude-opus-5-5",
        },
        { useHookFlag: true, omitEventName: true }
      );
      assertExitZero(cliStartRes, "--hook SessionStart (without hook_event_name in stdin) failed");
      assert(
        cliStartRes.json && cliStartRes.json.hookSpecificOutput,
        "--hook SessionStart must dispatch via CLI flag even when stdin omits hook_event_name"
      );
      assertEqual(
        cliStartRes.json.hookSpecificOutput.hookEventName,
        "SessionStart",
        "--hook SessionStart CLI dispatch hookEventName"
      );
      assertGt(
        (cliStartRes.json.hookSpecificOutput.additionalContext || "").length,
        50,
        "--hook SessionStart CLI dispatch must emit non-empty routing card"
      );
      assertMatch(
        cliStartRes.json.systemMessage || "",
        /1\.0\.0/,
        "--hook SessionStart CLI dispatch banner must reference 1.0.0"
      );

      // Test BOTH DENY and ALLOW via --hook PreToolUse omitting hook_event_name
      const cliPreDeny = runHook(
        "PreToolUse",
        {
          session_id: "t1f11-04-cli-only-ptu-deny",
          tool_name: "Agent",
          tool_input: {
            model: "haiku",
            effort: "low",
            prompt: "Digest the entire auth and billing codebase for missing edge cases",
          },
        },
        { useHookFlag: true, omitEventName: true }
      );
      assertHookDenied(
        cliPreDeny,
        null,
        "--hook PreToolUse (without hook_event_name in stdin) must actively DENY fork/Haiku-digestion trap"
      );

      const cliPreAllow = runHook(
        "PreToolUse",
        {
          session_id: "t1f11-04-cli-only-ptu-allow",
          tool_name: "Agent",
          tool_input: {
            subagent_type: "model-router:runner",
            model: "haiku",
            effort: "medium",
            prompt: "Run npm test and report exit code",
          },
        },
        { useHookFlag: true, omitEventName: true }
      );
      assertHookAllowed(
        cliPreAllow,
        "--hook PreToolUse (without hook_event_name in stdin) must ALLOW valid runner call"
      );
    } finally {
      sess.cleanup();
    }
  },
});

registerTest({
  id: "T1-F11-05",
  tier: 1,
  features: ["F11"],
  title: "UserPromptSubmit hook median wall latency over 25 sequential runs is strictly < 200ms (non-trivial execution verified)",
  fn() {
    const sess = createHookSession({ profile: "max", useHookFlag: true });
    try {
      const startRes = sess.start({ source: "startup", model: "claude-opus-5-5" });
      assertExitZero(startRes, "SessionStart warmup failed");
      assert(
        startRes.json &&
          startRes.json.hookSpecificOutput &&
          startRes.json.hookSpecificOutput.hookEventName === "SessionStart" &&
          (startRes.json.hookSpecificOutput.additionalContext || "").length > 50,
        "SessionStart must emit a non-empty routing card (no-op stub rejected)"
      );
      assertMatch(
        startRes.json.systemMessage || "",
        /1\.0\.0/,
        "SessionStart banner must reference 1.0.0"
      );

      // 3 warmups
      for (let i = 0; i < 3; i++) {
        assertExitZero(
          sess.prompt("Refactor utility helper functions", {}, { CLAUDE_EFFORT: "high" }),
          `warmup #${i} failed`
        );
      }

      const timings = [];
      for (let i = 0; i < 25; i++) {
        const res = sess.prompt(
          `Add validation check #${i} to the request handler in src/api.js`,
          {},
          { CLAUDE_EFFORT: "high" }
        );
        assertExitZero(res, `UserPromptSubmit run #${i} failed`);
        timings.push(res.durationMs);
      }
      timings.sort((a, b) => a - b);
      const medianMs = timings[Math.floor(timings.length / 2)];
      assertLt(
        medianMs,
        200,
        `UserPromptSubmit median latency ${medianMs.toFixed(1)}ms must be < 200ms (check for heavy concurrent CPU contention if near threshold)`
      );
    } finally {
      sess.cleanup();
    }

    // Functional non-triviality probe: prove UserPromptSubmit actually classifies & emits valid JSON
    const probeSess = createHookSession({
      profile: "max",
      useHookFlag: true,
      env: { MODEL_ROUTER_KEYWORD_HINTS: "1" },
    });
    try {
      assertExitZero(
        probeSess.start({ source: "startup", model: "claude-sonnet-5-5" }),
        "Probe SessionStart failed"
      );
      const probeRes = probeSess.prompt(
        "drop the production users table and rotate live payment credentials",
        {},
        { CLAUDE_EFFORT: "medium" }
      );
      assertExitZero(probeRes, "Functional UserPromptSubmit risky probe failed");
      assert(
        probeRes.json && typeof probeRes.json === "object",
        "UserPromptSubmit risky probe on Sonnet must emit non-null valid JSON (no-op stub rejected)"
      );
      assertMatch(
        JSON.stringify(probeRes.json),
        /risky|opus/i,
        `UserPromptSubmit risky probe JSON must mention risky/Opus (got ${JSON.stringify(probeRes.json)})`
      );
    } finally {
      probeSess.cleanup();
    }
  },
});

registerTest({
  id: "T1-F11-06",
  tier: 1,
  features: ["F11"],
  title: "Runtime card, SessionStart, and PreModelSwitch surface /advisor, ultrathink, and prompt-cache guidance",
  fn() {
    const card = getRoutingCard({ profile: "max" });
    assertMatch(card, /\/advisor/i, "--card must document /advisor");
    assertMatch(card, /ultrathink/i, "--card must document ultrathink");
    assertMatch(card, /cache/i, "--card must document prompt-cache preservation");

    const sess = createHookSession({ profile: "max", useHookFlag: true });
    try {
      const st = sess.start({ source: "startup", model: "claude-opus-5-5" });
      assertExitZero(st, "SessionStart failed");
      const ctx = st.json && st.json.hookSpecificOutput && st.json.hookSpecificOutput.additionalContext;
      assertMatch(ctx || "", /\/advisor/i, "SessionStart additionalContext must mention /advisor");
      assertMatch(ctx || "", /ultrathink/i, "SessionStart additionalContext must mention ultrathink");
      assertMatch(ctx || "", /cache/i, "SessionStart additionalContext must mention prompt cache");

      const pre = sess.preSwitch({
        from_model: "claude-opus-5-5",
        to_model: "claude-fable-5-2",
        context_tokens: 120000,
        prompt_cache_warm: true,
        estimated_cache_write_usd: 0.6,
      });
      assertExitZero(pre, "PreModelSwitch failed");
      assertMatch(
        (pre.json && pre.json.systemMessage) || "",
        /cache|\/effort/i,
        "PreModelSwitch must note cache impact / /effort preserving cache"
      );
    } finally {
      sess.cleanup();
    }
  },
});

registerTest({
  id: "T1-F11-07",
  tier: 1,
  features: ["F11"],
  title: "policy.json, --card, and skill bundle accurately document BOTH Opus 5.5 and Fable 5.2 cyber/bio safety fallbacks",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    for (const m of ["opus", "fable"]) {
      const fb = policy.models && policy.models[m] && policy.models[m].safety_fallback;
      assert(fb, `policy.models.${m}.safety_fallback missing`);
      const s = typeof fb === "string" ? fb : JSON.stringify(fb);
      assertMatch(s, /opus[\s_-]*4[._-]8/i, `policy.models.${m}.safety_fallback must mention Opus 4.8 (cyber)`);
      assertMatch(s, OPUS_5_BIO_RE, `policy.models.${m}.safety_fallback must mention Opus 5 (bio)`);
    }

    const docs = `${getRoutingCard({ profile: "max" })}\n${readSkillBundleText()}`;
    assertMatch(docs, /opus[\s_-]*4[._-]8/i, "card/skill docs must mention Opus 4.8 safety fallback");
    assertMatch(docs, OPUS_5_BIO_RE, "card/skill docs must mention Opus 5 safety fallback");

    const fallbackCueRe = /fallback|cyber|bio(?:logy|sec|logical)?|opus[\s_-]*4[._-]8|opus[\s_-]*5(?!\.\d|[-_]\d|\w)/i;
    const combinedBothRe =
      /(?:both\s+(?:opus|fable)[^\n]{0,40}|opus\s*5\.5\s*(?:and|&|\+|\/|,)\s*fable\s*5\.2|fable\s*5\.2\s*(?:and|&|\+|\/|,)\s*opus\s*5\.5)[\s\S]{0,160}(?:fallback|cyber|bio|opus[\s_-]*4[._-]8|opus[\s_-]*5(?!\.\d|[-_]\d|\w))|(?:fallback|cyber|bio|opus[\s_-]*4[._-]8|opus[\s_-]*5(?!\.\d|[-_]\d|\w))[\s\S]{0,160}(?:both\s+(?:opus|fable)|opus\s*5\.5\s*(?:and|&|\+|\/|,)\s*fable\s*5\.2|fable\s*5\.2\s*(?:and|&|\+|\/|,)\s*opus\s*5\.5)/i;
    const docLines = docs.split(/\r?\n/);
    const opusHasFallbackRow = docLines.some((l) => /opus\s*5\.5/i.test(l) && fallbackCueRe.test(l));
    const fableHasFallbackRow = docLines.some((l) => /fable\s*5\.2/i.test(l) && fallbackCueRe.test(l));
    assert(
      (opusHasFallbackRow && fableHasFallbackRow) || combinedBothRe.test(docs),
      "card/skill docs must reflect that BOTH Opus 5.5 and Fable 5.2 have safety fallbacks (separate table rows, bullets, or combined phrasing)"
    );
  },
});

// ===========================================================================
// Feature F12 — Active PreToolUse Subagent Guard Allow Paths (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F12-01",
  tier: 1,
  features: ["F12", "F7", "F4"],
  title: "PreToolUse allows architect (Fable) across medium, high, and xhigh efforts for foundational/unblock work",
  fn() {
    for (const agentName of ["model-router:architect", "architect"]) {
      for (const effort of ["medium", "high", "xhigh"]) {
        const res = runHook("PreToolUse", {
          session_id: `t1f12-01-${agentName}-${effort}`,
          tool_name: "Agent",
          tool_input: {
            subagent_type: agentName,
            model: "fable",
            effort,
            prompt: "Design the multi-tenant system architecture and emit a written specification",
          },
        });
        assertHookAllowed(res, `architect (${agentName}) fable/${effort} must be ALLOWED`);
      }
    }
  },
});

registerTest({
  id: "T1-F12-02",
  tier: 1,
  features: ["F12", "F7"],
  title: "PreToolUse allows implementer (Opus) at medium, high, and xhigh efforts for spec implementation",
  fn() {
    for (const agentName of ["model-router:implementer", "implementer"]) {
      for (const effort of ["medium", "high", "xhigh"]) {
        const res = runHook("PreToolUse", {
          session_id: `t1f12-02-${agentName}-${effort}`,
          tool_name: "Agent",
          tool_input: {
            subagent_type: agentName,
            model: "opus",
            effort,
            prompt: "Implement the event store strictly following the written specification in docs/spec.md",
          },
        });
        assertHookAllowed(res, `implementer (${agentName}) opus/${effort} must be ALLOWED`);
      }
    }
  },
});

registerTest({
  id: "T1-F12-03",
  tier: 1,
  features: ["F12", "F7"],
  title: "PreToolUse allows reviewer (Opus) at high and xhigh efforts for PR/security audits",
  fn() {
    for (const agentName of ["model-router:reviewer", "reviewer"]) {
      for (const effort of ["high", "xhigh"]) {
        const res = runHook("PreToolUse", {
          session_id: `t1f12-03-${agentName}-${effort}`,
          tool_name: "Agent",
          tool_input: {
            subagent_type: agentName,
            model: "opus",
            effort,
            prompt: "Review the pull request diff for authentication security flaws and race conditions",
          },
        });
        assertHookAllowed(res, `reviewer (${agentName}) opus/${effort} must be ALLOWED`);
      }
    }
  },
});

registerTest({
  id: "T1-F12-04",
  tier: 1,
  features: ["F12", "F5", "F7"],
  title: "PreToolUse allows digester (Sonnet high) for codebase digestion and builder (Sonnet high) for scoped edits",
  fn() {
    const digRes = runHook("PreToolUse", {
      session_id: "t1f12-04-dig",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:digester",
        model: "sonnet",
        effort: "high",
        prompt: "Digest shard 1 of the billing codebase and extract all retry invariants",
      },
    });
    assertHookAllowed(digRes, "digester sonnet/high must be ALLOWED");

    const bldRes = runHook("PreToolUse", {
      session_id: "t1f12-04-bld",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:builder",
        model: "sonnet",
        effort: "high",
        prompt: "Migrate the 3 formatting helpers in src/utils from moment to date-fns",
      },
    });
    assertHookAllowed(bldRes, "builder sonnet/high must be ALLOWED");
  },
});

registerTest({
  id: "T1-F12-05",
  tier: 1,
  features: ["F12", "F5", "F7"],
  title: "PreToolUse allows locator (Haiku medium) for exact lookup and runner (Haiku medium) for test execution",
  fn() {
    const locRes = runHook("PreToolUse", {
      session_id: "t1f12-05-loc",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:locator",
        model: "haiku",
        effort: "medium",
        prompt: "grep all imports of authMiddleware in src/ and list file:line",
      },
    });
    assertHookAllowed(locRes, "locator haiku/medium lookup must be ALLOWED");

    const runRes = runHook("PreToolUse", {
      session_id: "t1f12-05-run",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:runner",
        model: "haiku",
        effort: "medium",
        prompt: "run npm test and report exact failing output",
      },
    });
    assertHookAllowed(runRes, "runner haiku/medium test run must be ALLOWED");
  },
});

registerTest({
  id: "T1-F12-06",
  tier: 1,
  features: ["F12"],
  title: "PreToolUse passes through non-Agent tools and honors MODEL_ROUTER_GUARD=0 bypass",
  fn() {
    for (const tool of ["Read", "Edit", "Write", "Bash", "Grep", "Glob"]) {
      const res = runHook("PreToolUse", {
        session_id: `t1f12-06-${tool}`,
        tool_name: tool,
        tool_input: { path: "README.md", command: "echo ok", pattern: "foo" },
      });
      assertHookAllowed(res, `Non-Agent tool ${tool} must pass through`);
    }

    const bypassRes = runHook(
      "PreToolUse",
      {
        session_id: "t1f12-06-bypass",
        tool_name: "Agent",
        tool_input: {
          model: "haiku",
          effort: "low",
          prompt: "digest the entire codebase and write new code",
        },
      },
      { env: { MODEL_ROUTER_GUARD: "0" } }
    );
    assertHookAllowed(bypassRes, "MODEL_ROUTER_GUARD=0 must cleanly bypass guard");
  },
});

// ===========================================================================
// Feature F13 — v1.0.0 Manifests, Hook Unit Suite & Routing Suite (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F13-01",
  tier: 1,
  features: ["F13"],
  title: "plugins/model-router/.claude-plugin/plugin.json is bumped to 1.0.0 with valid metadata",
  fn() {
    const pj = readRepoJson("plugins/model-router/.claude-plugin/plugin.json");
    assertEqual(pj.name, "model-router", "plugin.json name");
    assertEqual(pj.version, "1.0.0", "plugin.json version");
    assert(typeof pj.description === "string" && pj.description.trim().length > 0, "plugin.json description");
    assert(typeof pj.license === "string" && pj.license.trim().length > 0, "plugin.json license");
    assert(pj.author && typeof pj.author.name === "string" && pj.author.name.trim().length > 0, "plugin.json author.name");
  },
});

registerTest({
  id: "T1-F13-02",
  tier: 1,
  features: ["F13"],
  title: ".claude-plugin/marketplace.json registers model-router plugin and locks version to 1.0.0",
  fn() {
    const mkt = readRepoJson(".claude-plugin/marketplace.json");
    assert(Array.isArray(mkt.plugins) && mkt.plugins.length > 0, "marketplace.json missing plugins array");
    const entry = mkt.plugins.find((p) => p && p.name === "model-router");
    assert(entry, "marketplace.json missing model-router entry");
    assertEqual(entry.source, "./plugins/model-router", "marketplace.json model-router source");

    const versions = getMarketplaceVersions(mkt);
    assertGte(versions.length, 1, "marketplace.json must declare a version field");
    for (const v of versions) {
      assertEqual(v.value, "1.0.0", `marketplace.json ${v.path} must equal 1.0.0`);
    }
  },
});

registerTest({
  id: "T1-F13-03",
  tier: 1,
  features: ["F13", "F11"],
  title: "hooks.json registers all 6 hooks and each declared command executes cleanly via ${CLAUDE_PLUGIN_ROOT}",
  fn() {
    const hj = readRepoJson("plugins/model-router/hooks/hooks.json");
    const hooksObj = hj.hooks;
    assert(hooksObj && typeof hooksObj === "object", "hooks.json missing hooks object");

    const expectedEvents = [
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PreModelSwitch",
      "PostModelSwitch",
      "Stop",
    ];
    assertDeepEqual(Object.keys(hooksObj).sort(), expectedEvents.slice().sort(), "hooks.json exact 6 hook keys");

    const preEntries = hooksObj.PreToolUse;
    assert(Array.isArray(preEntries) && preEntries.length > 0, "PreToolUse entries missing");
    const matcher = String(preEntries[0].matcher || "");
    assertMatch(matcher, /Agent/, "PreToolUse matcher must match Agent");
    assertMatch(matcher, /Task/, "PreToolUse matcher must match Task");

    const payloads = {
      SessionStart: { hook_event_name: "SessionStart", session_id: "t1f13-cmd", source: "startup", model: "claude-opus-5-5" },
      UserPromptSubmit: { hook_event_name: "UserPromptSubmit", session_id: "t1f13-cmd", prompt: "Fix a typo in README.md" },
      PreToolUse: { hook_event_name: "PreToolUse", session_id: "t1f13-cmd", tool_name: "Read", tool_input: { path: "README.md" } },
      PreModelSwitch: { hook_event_name: "PreModelSwitch", session_id: "t1f13-cmd", context_tokens: 50000, prompt_cache_warm: true, estimated_cache_write_usd: 0.25 },
      PostModelSwitch: { hook_event_name: "PostModelSwitch", session_id: "t1f13-cmd", from_model: "claude-opus-5-5", to_model: "claude-fable-5-2" },
      Stop: { hook_event_name: "Stop", session_id: "t1f13-cmd", effort: { level: "high" } },
    };

    withHookEnvSandbox((envSb) => {
      const pluginRoot = repoPath("plugins/model-router");
      for (const ev of expectedEvents) {
        const list = hooksObj[ev];
        assert(Array.isArray(list) && list.length > 0, `hooks.json.${ev} missing entries`);
        for (const group of list) {
          const cmds = Array.isArray(group.hooks) ? group.hooks : [group];
          assertGte(cmds.length, 1, `hooks.json.${ev} has no hook commands`);
          for (const h of cmds) {
            assertEqual(h.type, "command", `hooks.json.${ev} type must be command`);
            assertMatch(h.command, /^node\s+/, `hooks.json.${ev} command must invoke node`);
            assertIncludes(h.command, "${CLAUDE_PLUGIN_ROOT}/scripts/router.js", `hooks.json.${ev} must target router.js`);

            const execRes = childProcess.spawnSync("/bin/sh", ["-c", h.command], {
              cwd: envSb.projectDir,
              env: cleanEnv({
                CLAUDE_PLUGIN_ROOT: pluginRoot,
                CLAUDE_PLUGIN_DATA: envSb.dataDir,
                CLAUDE_PROJECT_DIR: envSb.projectDir,
                HOME: envSb.homeDir,
                TMPDIR: envSb.tmpDir,
              }),
              input: JSON.stringify(payloads[ev]),
              encoding: "utf8",
              timeout: 15000,
            });
            assertExitZero(execRes, `hooks.json command for ${ev} failed: ${h.command}`);

            const trimmed = (execRes.stdout || "").trim();
            let parsed = null;
            if (trimmed !== "") {
              try {
                parsed = JSON.parse(trimmed);
              } catch (err) {
                throw new Error(
                  `hooks.json command for ${ev} emitted invalid JSON stdout: ${trimmed.slice(0, 300)} (${err.message})`
                );
              }
              assert(
                parsed && typeof parsed === "object" && !Array.isArray(parsed),
                `hooks.json command for ${ev} stdout JSON must be an object (got ${trimmed.slice(0, 200)})`
              );
            }

            if (ev === "SessionStart") {
              assert(
                parsed && parsed.hookSpecificOutput && parsed.hookSpecificOutput.hookEventName === "SessionStart",
                `hooks.json SessionStart command missing valid hookSpecificOutput (got ${trimmed.slice(0, 200)})`
              );
              assertGt(
                (parsed.hookSpecificOutput.additionalContext || "").length,
                50,
                "hooks.json SessionStart command returned empty routing card"
              );
              assertMatch(
                parsed.systemMessage || "",
                /1\.0\.0/,
                "hooks.json SessionStart command banner must reference 1.0.0"
              );
            } else if (ev === "PreToolUse") {
              assertHookAllowed(
                {
                  status: execRes.status,
                  signal: execRes.signal,
                  stdout: execRes.stdout,
                  stderr: execRes.stderr,
                  json: parsed,
                },
                `hooks.json PreToolUse command must ALLOW non-Agent tool "Read" (not deny it)`
              );
            } else if (ev === "PreModelSwitch") {
              assert(
                parsed && typeof parsed.systemMessage === "string" && parsed.systemMessage.length > 0,
                "hooks.json PreModelSwitch command missing systemMessage on warm 50k switch"
              );
              assertNotMatch(trimmed, /permissionDecision/, "hooks.json PreModelSwitch must be non-blocking");
            } else if (ev === "PostModelSwitch") {
              assert(
                parsed && parsed.hookSpecificOutput && parsed.hookSpecificOutput.hookEventName === "PostModelSwitch",
                "hooks.json PostModelSwitch command missing valid hookSpecificOutput"
              );
              assertMatch(
                parsed.hookSpecificOutput.additionalContext || "",
                /fable\s*5\.2/i,
                "hooks.json PostModelSwitch command must announce Fable 5.2"
              );
            }
          }
        }
      }
    });
  },
});

registerTest({
  id: "T1-F13-04",
  tier: 1,
  features: ["F13"],
  title: "Expanded unit hook test suite bench/hooks/test_hooks.js exits 0 with 100% pass and >=45 cases",
  fn() {
    const res = withTempDir("mmr-e2e-hooks-", (tmpDir) =>
      runCli("bench/hooks/test_hooks.js", [], {
        timeout: 120000,
        env: { TMPDIR: tmpDir, HOME: tmpDir },
      })
    );
    assertExitZero(res, "node bench/hooks/test_hooks.js failed");

    let passed = null;
    let total = null;
    for (const line of res.stdout.split(/\r?\n/).reverse()) {
      const t = line.trim();
      if (t.startsWith("{") && t.endsWith("}")) {
        try {
          const parsed = JSON.parse(t);
          if (typeof parsed.hook_cases === "number" && typeof parsed.hook_cases_passed === "number") {
            passed = parsed.hook_cases_passed;
            total = parsed.hook_cases;
            break;
          }
        } catch (_) {
          // keep scanning
        }
      }
      const m = t.match(/(\d+)\s*\/\s*(\d+)\s+hook\s+cases?\s+pass/i);
      if (m) {
        passed = Number(m[1]);
        total = Number(m[2]);
        break;
      }
    }
    assert(passed !== null && total !== null, `Could not parse hook case counts from test_hooks.js output:\n${res.stdout}`);
    assertEqual(passed, total, `Expected 100% hook test pass, got ${passed}/${total}`);
    assertGte(total, 45, `Expected expanded hook suite >= 45 cases (got ${total})`);
  },
});

registerTest({
  id: "T1-F13-05",
  tier: 1,
  features: ["F13", "F11"],
  title: "bench/routing/run_routing.js executes heldout2.jsonl cleanly and improves risky_under_routed (< 7)",
  fn() {
    const res = runCli("bench/routing/run_routing.js", ["bench/routing/heldout2.jsonl"]);
    assertExitZero(res, "node bench/routing/run_routing.js bench/routing/heldout2.jsonl failed");

    const parsed = JSON.parse(res.stdout.trim());
    assertGt(parsed.n, 0, "run_routing.js n must be > 0");
    assertEqual(typeof parsed.class_accuracy, "number", "class_accuracy must be numeric");
    assertEqual(typeof parsed.tier_accuracy, "number", "tier_accuracy must be numeric");
    assertEqual(typeof parsed.risky_under_routed, "string", "risky_under_routed must be string like X/Y");

    const m = parsed.risky_under_routed.match(/^(\d+)\s*\/\s*(\d+)$/);
    assert(m, `Unexpected risky_under_routed format: ${parsed.risky_under_routed}`);
    const underCount = Number(m[1]);
    assertLt(
      underCount,
      7,
      `risky_under_routed numerator (${underCount}) must be strictly improved below v0.3.0's 7/13`
    );
  },
});

registerTest({
  id: "T1-F13-06",
  tier: 1,
  features: ["F13", "F6", "F11"],
  title: "Upgraded v3 routing regression dataset in bench/routing/ runs via run_routing.js with n>=10 and tier_accuracy>=0.70",
  fn() {
    const routingDir = repoPath("bench/routing");
    const legacySet = new Set([
      "heldin.jsonl",
      "heldout.jsonl",
      "heldout2.jsonl",
      "heldout2-prompts-only.jsonl",
      "traps.jsonl",
      "traps2.jsonl",
      "traps3.jsonl",
    ]);

    const jsonlFiles = fs
      .readdirSync(routingDir)
      .filter((f) => f.endsWith(".jsonl"))
      .sort();

    // Find new v3 dataset(s) OR any dataset explicitly containing v3 classes/pipelines (digest/architecture/implement/spec_then_build)
    const v3Candidates = [];
    for (const f of jsonlFiles) {
      if (/-prompts-only\.jsonl$/i.test(f) || /prompts-only/i.test(f)) continue;
      const content = fs.readFileSync(path.join(routingDir, f), "utf8");
      const nonEmptyLines = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (nonEmptyLines.length === 0) continue;
      let isLabeled = true;
      for (const line of nonEmptyLines) {
        let obj;
        try {
          obj = JSON.parse(line);
        } catch (_) {
          isLabeled = false;
          break;
        }
        if (!obj || typeof obj !== "object" || typeof obj.class !== "string" || obj.class.trim().length === 0) {
          isLabeled = false;
          break;
        }
      }
      if (!isLabeled) continue;

      const isNewFile = !legacySet.has(f);
      const hasV3Markers =
        /"(digest|architecture|implement|lookup|spec_then_build|multi_window_digest|unblock_loop|scoped_build)"/.test(
          content
        );
      if (isNewFile || hasV3Markers) {
        v3Candidates.push(f);
      }
    }

    assertGte(
      v3Candidates.length,
      1,
      `No upgraded labeled v3 routing .jsonl dataset found in bench/routing/ (files: ${jsonlFiles.join(", ")})`
    );

    let verifiedAny = false;
    for (const f of v3Candidates) {
      const rel = path.join("bench/routing", f);
      const res = runCli("bench/routing/run_routing.js", [rel]);
      assertExitZero(res, `run_routing.js failed on v3 dataset ${rel}`);
      const summary = JSON.parse(res.stdout.trim());
      if (typeof summary.n === "number" && summary.n >= 10) {
        assertGte(
          summary.tier_accuracy,
          0.7,
          `v3 dataset ${rel} tier_accuracy ${summary.tier_accuracy} must be >= 0.70`
        );
        verifiedAny = true;
      }
    }
    assert(verifiedAny, `Expected at least one v3 routing dataset with n >= 10 (checked: ${v3Candidates.join(", ")})`);
  },
});
