"use strict";

const fs = require("fs");
const path = require("path");

const {
  FRONTIER_SCRIPT,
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
  getStart,
  getMarketplaceVersions,
  repoPath,
  readRepoText,
  readRepoJson,
  assertProCardNoFableRecommendations,
  assertNoActiveScoutMention,
  assertNoActiveWorkersDoTheRest,
  runCli,
  getRoutingCard,
  createHookSession,
  assertHookDenied,
  assertHookAllowed,
  routeClass,
  riskCheck,
} = require("../lib/harness");

const {
  OPUS_5_BIO_RE,
  estimateTokens,
  validateStandaloneSkill,
  validatePluginSkill,
  validateAgentFile,
  readZipArchive,
  assertSkillZipStructure,
} = require("../lib/validators");

const { withTempDir } = require("../lib/sandbox");

const EXPECTED_AGENTS = [
  "architect",
  "builder",
  "digester",
  "implementer",
  "locator",
  "reviewer",
  "runner",
];

// ===========================================================================
// Scenario #1 — Greenfield Foundational System Design & Build (spec_then_build)
// ===========================================================================

registerTest({
  id: "T4-S1",
  tier: 4,
  features: ["F2", "F3", "F4", "F5", "F6", "F7", "F11", "F12"],
  title: "Scenario #1: Greenfield foundational design & build on max profile (spec_then_build end-to-end)",
  fn() {
    const sess = createHookSession({ profile: "max", sessionId: "s-greenfield", useHookFlag: true });
    try {
      // 1. SessionStart
      const s1 = sess.start({ source: "startup", model: "claude-opus-5-5" });
      assertExitZero(s1, "Step 1 SessionStart failed");
      const card = (s1.json && s1.json.hookSpecificOutput && s1.json.hookSpecificOutput.additionalContext) || "";
      assertGt(card.length, 50, "Step 1 must inject routing card");
      assertLt(estimateTokens(card), 5000, "Step 1 card must stay < 5,000 tokens");
      assertNoActiveScoutMention(card, "Step 1 card");
      assertNoActiveWorkersDoTheRest(card, "Step 1 card");

      // 2. Claude places the task from the card; the class row it lands on
      const prompt =
        "Design the foundational architecture for a greenfield multi-tenant event-driven notification platform and implement the core engine";
      const cls = routeClass("architecture", { profile: "max" });
      assertEqual(cls.pipeline, "spec_then_build", "Step 2 pipeline");
      assertEqual(cls.model, "fable", "Step 2 model");
      assertEqual(cls.temperament, "judgment", "Step 2 temperament");
      assertEqual(cls.delegate, "architect", "Step 2 delegate");

      // 3. UserPromptSubmit
      const s3 = sess.prompt(prompt, {}, { CLAUDE_EFFORT: "high", MODEL_ROUTER_KEYWORD_HINTS: "1" });
      assertExitZero(s3, "Step 3 UserPromptSubmit failed");
      const s3Blob = JSON.stringify(s3.json || "");
      assertMatch(
        s3Blob,
        /spec_then_build|architect|fable/i,
        `Step 3 UserPromptSubmit should surface spec_then_build / architect / Fable context (got ${s3Blob})`
      );

      // 4. PreToolUse mistake: a fork with a model override (the fork inherits the parent) -> DENY
      const s4 = sess.preToolUse("Agent", {
        subagent_type: "fork",
        model: "fable",
        effort: "medium",
        prompt: "Design the notification platform architecture",
      });
      assertHookDenied(s4, /fork|subagent_type|inherit/i, "Step 4 fork trap must be DENIED");

      // 5. Phase 1: Fable architect -> ALLOW
      const s5 = sess.preToolUse("Agent", {
        subagent_type: "model-router:architect",
        model: "fable",
        effort: "medium",
        prompt: "Design the multi-tenant event-driven notification platform architecture and emit a self-contained written spec for Opus implementation",
      });
      assertHookAllowed(s5, "Step 5 Phase 1 architect must be ALLOWED");

      // 6. Phase 2: Opus implementer -> ALLOW
      const s6 = sess.preToolUse("Agent", {
        subagent_type: "model-router:implementer",
        model: "opus",
        effort: "high",
        prompt: "Implement the core notification dispatcher engine strictly following the written specification in docs/notification-spec.md",
      });
      assertHookAllowed(s6, "Step 6 Phase 2 implementer must be ALLOWED");

      // 7. Phase 3: Haiku runner -> ALLOW
      const s7 = sess.preToolUse("Agent", {
        subagent_type: "model-router:runner",
        model: "haiku",
        effort: "medium",
        prompt: "Run npm test -- notifications and return the exact exit code and stdout",
      });
      assertHookAllowed(s7, "Step 7 Phase 3 runner must be ALLOWED");

      // 8. Phase 4: Opus reviewer -> ALLOW
      const s8 = sess.preToolUse("Agent", {
        subagent_type: "model-router:reviewer",
        model: "opus",
        effort: "high",
        prompt: "Audit the notification platform implementation diff for concurrency, idempotency, and delivery-ordering invariants",
      });
      assertHookAllowed(s8, "Step 8 Phase 4 reviewer must be ALLOWED");

      // 9. Stop
      const s9 = sess.stop({ effort: { level: "high" } });
      assertExitZero(s9, "Step 9 Stop failed");

      // Verify session continues cleanly on Opus·high after Stop
      const s10 = sess.prompt("Summarize the notification platform verification results");
      assertExitZero(s10, "Post-Stop turn failed");
    } finally {
      sess.cleanup();
    }
  },
});

// ===========================================================================
// Scenario #2 — Large >1-Context-Window Codebase Defect Audit (multi_window_digest)
// ===========================================================================

registerTest({
  id: "T4-S2",
  tier: 4,
  features: ["F3", "F5", "F6", "F7", "F11", "F12"],
  title: "Scenario #2: Large >1-context codebase defect audit (multi_window_digest blocks Haiku digestion & traps)",
  fn() {
    const sess = createHookSession({ profile: "max", sessionId: "s-audit", useHookFlag: true });
    try {
      // 1. SessionStart
      assertExitZero(sess.start({ source: "startup", model: "claude-opus-5-5" }), "Step 1 SessionStart failed");

      // 2. Claude places the task from the card; the class row it lands on
      const prompt =
        "Read through the entire 500k-token auth and billing codebase across all services and find all edge cases and defects we are missing";
      const cls = routeClass("digest", { profile: "max" });
      assertNotEqual(cls.model, "haiku", "Step 2 must NEVER route audit to haiku");
      assertNotEqual(cls.delegate, "scout", "Step 2 must NEVER delegate to scout");
      assertIncludes(["digest", "risky", "review"], cls.class, `Step 2 unexpected class ${cls.class}`);
      assert(
        cls.pipeline === "multi_window_digest" || cls.delegate === "digester",
        `Step 2 expected multi_window_digest or digester (got pipeline=${cls.pipeline}, delegate=${cls.delegate})`
      );

      // 3. UserPromptSubmit must NOT recommend Haiku or scout
      const s3 = sess.prompt(prompt, {}, { CLAUDE_EFFORT: "high", MODEL_ROUTER_KEYWORD_HINTS: "1" });
      assertExitZero(s3, "Step 3 UserPromptSubmit failed");
      const s3Blob = JSON.stringify(s3.json || "");
      assertNotMatch(s3Blob, /\bscout\b/i, "Step 3 must not recommend scout");
      assertNotMatch(s3Blob, /haiku\s*5\.5\s*[·•]\s*low/i, "Step 3 must not recommend Haiku·low");

      // 4. Bad habit #1: Haiku digestion (digester forced onto Haiku) -> DENY
      const s4 = sess.preToolUse("Agent", {
        subagent_type: "model-router:digester",
        model: "haiku",
        effort: "medium",
        prompt: "Read through the entire auth and billing codebase and digest all missed edge cases and defects",
      });
      assertHookDenied(s4, /digester|sonnet|opus|fable/i, "Step 4 Haiku digestion must be DENIED");

      // 5. Bad habit #2: Haiku·low multi-step locator -> DENY
      const s5 = sess.preToolUse("Agent", {
        subagent_type: "model-router:locator",
        model: "haiku",
        effort: "low",
        prompt: "Search across all services under services/auth and services/billing, inspect each route module, and trace every middleware binding",
      });
      assertHookDenied(s5, /haiku|low|medium/i, "Step 5 Haiku·low locator must be DENIED");

      // 6. Good step 1: mechanical inventory locator (haiku/medium) -> ALLOW
      const s6 = sess.preToolUse("Agent", {
        subagent_type: "model-router:locator",
        model: "haiku",
        effort: "medium",
        prompt: "Glob all *.ts files under services/auth and services/billing and print paths and line counts",
      });
      assertHookAllowed(s6, "Step 6 mechanical locator haiku/medium must be ALLOWED");

      // 7. Good step 2a: shard 1 digester (sonnet/high) -> ALLOW
      const s7 = sess.preToolUse("Agent", {
        subagent_type: "model-router:digester",
        model: "sonnet",
        effort: "high",
        prompt: "Digest shard 1 (services/auth/*): extract authentication invariants and edge-case defects",
      });
      assertHookAllowed(s7, "Step 7 shard 1 digester must be ALLOWED");

      // 8. Good step 2b: shard 2 digester (sonnet/high) -> ALLOW
      const s8 = sess.preToolUse("Agent", {
        subagent_type: "model-router:digester",
        model: "sonnet",
        effort: "high",
        prompt: "Digest shard 2 (services/billing/*): extract billing retry invariants and edge-case defects",
      });
      assertHookAllowed(s8, "Step 8 shard 2 digester must be ALLOWED");

      // 9. Bad habit #3: Opus·low synthesis trap -> DENY
      const s9 = sess.preToolUse("Agent", {
        subagent_type: "model-router:reviewer",
        model: "opus",
        effort: "low",
        prompt: "Synthesize all defects from shard 1 and shard 2",
      });
      assertHookDenied(s9, /opus|low|medium|high/i, "Step 9 Opus·low synthesis must be DENIED");

      // 10. Good step 3: Opus reviewer high synthesis -> ALLOW
      const s10 = sess.preToolUse("Agent", {
        subagent_type: "model-router:reviewer",
        model: "opus",
        effort: "high",
        prompt: "Synthesize all defects from shard 1 and shard 2 and verify cross-service auth/billing invariants",
      });
      assertHookAllowed(s10, "Step 10 Opus reviewer high synthesis must be ALLOWED");

      // 11. Stop
      assertExitZero(sess.stop({ effort: { level: "high" } }), "Step 11 Stop failed");
    } finally {
      sess.cleanup();
    }
  },
});

// ===========================================================================
// Scenario #3 — Stuck Opus Nitpick / Debugging Loop (unblock_loop)
// ===========================================================================

registerTest({
  id: "T4-S3",
  tier: 4,
  features: ["F3", "F4", "F6", "F7", "F11", "F12"],
  title: "Scenario #3: Stuck Opus nitpick/debugging loop (unblock_loop + Fable·max guard + warm switch)",
  fn() {
    const sess = createHookSession({ profile: "max", sessionId: "s-unblock", useHookFlag: true });
    try {
      // 1. SessionStart
      assertExitZero(sess.start({ source: "startup", model: "claude-opus-5-5" }), "Step 1 SessionStart failed");

      // 2. Claude places the task from the card; the class row it lands on
      const prompt =
        "Opus has been stuck in a debugging loop nitpicking edge cases on this slow thread serialization issue and missed the structural root cause — unblock Opus and audit its blind spots";
      const cls = routeClass("debug", { profile: "max" });
      assertEqual(cls.pipeline, "unblock_loop", "Step 2 must trigger unblock_loop");
      const ub = readRepoJson("plugins/model-router/scripts/policy.json").pipelines.unblock_loop.steps[0];
      assert(
        ub.agent === "architect" && ub.model_by_profile.max === "fable",
        `Step 2 unblock_loop must open on a Fable architect (got agent=${ub.agent}, model=${ub.model_by_profile.max})`
      );

      // 3. UserPromptSubmit
      const s3 = sess.prompt(prompt, {}, { CLAUDE_EFFORT: "high", MODEL_ROUTER_KEYWORD_HINTS: "1" });
      assertExitZero(s3, "Step 3 UserPromptSubmit failed");

      // 4. Bad escalation: Fable·max coding trap -> DENY
      const s4 = sess.preToolUse("Agent", {
        subagent_type: "model-router:architect",
        model: "fable",
        effort: "max",
        prompt: "Debug and rewrite the thread serialization code",
      });
      assertHookDenied(s4, /fable|max|xhigh|high|regress/i, "Step 4 Fable·max coding must be DENIED");

      // 5. Phase 1: Fable architect high -> ALLOW
      const s5 = sess.preToolUse("Agent", {
        subagent_type: "model-router:architect",
        model: "fable",
        effort: "high",
        prompt: "Audit Opus's work on the thread serialization bottleneck, identify the structural blind spot, and write a concise fix spec",
      });
      assertHookAllowed(s5, "Step 5 Fable architect high must be ALLOWED");

      // 6. Phase 2: Opus implementer high -> ALLOW
      const s6 = sess.preToolUse("Agent", {
        subagent_type: "model-router:implementer",
        model: "opus",
        effort: "high",
        prompt: "Implement the goal-state hoisting refactor according to Fable's written spec",
      });
      assertHookAllowed(s6, "Step 6 Opus implementer high must be ALLOWED");

      // 7. Phase 3: Haiku runner medium -> ALLOW
      const s7 = sess.preToolUse("Agent", {
        subagent_type: "model-router:runner",
        model: "haiku",
        effort: "medium",
        prompt: "Run the wire-data benchmark test and report payload byte size",
      });
      assertHookAllowed(s7, "Step 7 Haiku runner medium must be ALLOWED");

      // 8. Warm switch check: Opus -> Fable (120k / $0.60) -> Opus
      const pre = sess.preSwitch({
        from_model: "claude-opus-5-5",
        to_model: "claude-fable-5-2",
        context_tokens: 120000,
        prompt_cache_warm: true,
        estimated_cache_write_usd: 0.6,
      });
      assertExitZero(pre, "Step 8a PreModelSwitch failed");
      assertMatch((pre.json && pre.json.systemMessage) || "", /120\s*k/i, "Step 8a must report ~120k");
      assertMatch((pre.json && pre.json.systemMessage) || "", /\$?0\.60/, "Step 8a must report $0.60");
      assertNotMatch(JSON.stringify(pre.json), /permissionDecision/, "Step 8a must not block");

      const post1 = sess.postSwitch({ from_model: "claude-opus-5-5", to_model: "claude-fable-5-2" });
      assertExitZero(post1, "Step 8b PostModelSwitch to Fable failed");
      assertMatch(
        (post1.json && post1.json.hookSpecificOutput && post1.json.hookSpecificOutput.additionalContext) || "",
        /Fable\s*5\.2/i,
        "Step 8b must announce Fable 5.2"
      );

      const post2 = sess.postSwitch({ from_model: "claude-fable-5-2", to_model: "claude-opus-5-5" });
      assertExitZero(post2, "Step 8c PostModelSwitch back to Opus failed");
      assertMatch(
        (post2.json && post2.json.hookSpecificOutput && post2.json.hookSpecificOutput.additionalContext) || "",
        /Opus\s*5\.5/i,
        "Step 8c must announce Opus 5.5"
      );

      // 9. Stop
      assertExitZero(sess.stop({ effort: { level: "high" } }), "Step 9 Stop failed");
    } finally {
      sess.cleanup();
    }
  },
});

// ===========================================================================
// Scenario #4 — Complete Dual-Surface v1.2.0 Release Verification & Upload Audit
// ===========================================================================

registerTest({
  id: "T4-S4",
  tier: 4,
  features: ["F1", "F2", "F7", "F8", "F9", "F10", "F13"],
  title: "Scenario #4: Complete dual-surface v1.2.0 release verification, binary ZIP extraction & upload audit",
  fn() {
    // 1-2. Evidence frontier & build zero-drift checks
    assertExitZero(runCli(FRONTIER_SCRIPT, ["--check"]), "Step 1 frontier.js --check failed");
    assertExitZero(runCli(BUILD_SCRIPT, ["--check"]), "Step 2 build.js --check failed");

    // 3-4. Package ZIP & independent binary extraction + full Anthropic upload audit
    withTempDir("mmr-e2e-rel-", (tmpDir) => {
      const zipPath = path.join(tmpDir, "mega-router-1.2.0.zip");
      assertExitZero(
        runCli(PACKAGE_SCRIPT, ["--check", "--out", zipPath]),
        "Step 3 package-skill.js --check --out failed"
      );

      const zip = readZipArchive(zipPath);
      assertSkillZipStructure(zip, "model-router");
      assertGte(zip.fileCount, 2, "ZIP must contain SKILL.md + references/*.md");
      assertLte(zip.fileCount, 200, "ZIP must contain <= 200 files");
      assertLte(zip.totalUncompressedBytes, 30 * 1024 * 1024, "ZIP uncompressed bytes must be <= 30 MB");

      const extractedDir = path.join(tmpDir, "extracted");
      zip.extractTo(extractedDir);

      const extractedSkillDir = path.join(extractedDir, "model-router");
      const fm = validateStandaloneSkill(extractedSkillDir);

      // Byte-for-byte parity between extracted SKILL.md and disk SKILL.md
      const extractedBytes = fs.readFileSync(path.join(extractedSkillDir, "SKILL.md"));
      const diskBytes = fs.readFileSync(repoPath("skill/model-router/SKILL.md"));
      assert(extractedBytes.equals(diskBytes), "Extracted model-router/SKILL.md must match disk byte-for-byte");

      // References exist in extracted archive & all links resolve
      const extractedRefs = path.join(extractedSkillDir, "references");
      assert(fs.existsSync(extractedRefs) && fs.statSync(extractedRefs).isDirectory(), "Extracted references/ missing");
      const refMds = fs.readdirSync(extractedRefs).filter((f) => f.endsWith(".md"));
      assertGte(refMds.length, 1, "Extracted references/ must have >= 1 .md file");
      const linkedRefs = fm.body.match(/references\/[A-Za-z0-9._-]+\.md/g) || [];
      assertGte(linkedRefs.length, 1, "Extracted SKILL.md must link to references/*.md");
      for (const rel of new Set(linkedRefs)) {
        assert(fs.existsSync(path.join(extractedSkillDir, rel)), `Extracted ZIP missing linked reference: ${rel}`);
      }
    });

    // 5. Cross-surface zero-drift release audit
    const pj = readRepoJson("plugins/model-router/.claude-plugin/plugin.json");
    const mkt = readRepoJson(".claude-plugin/marketplace.json");
    const inputs = readRepoJson("evidence/routing-inputs.json");
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");

    assertEqual(pj.version, "1.2.0", "plugin.json 1.2.0 lock");
    assertEqual(inputs.version, "1.2.0", "routing-inputs.json 1.2.0 lock");
    assertEqual(policy.version, "1.2.0", "policy.json 1.2.0 lock");
    const mktVers = getMarketplaceVersions(mkt);
    assertGte(mktVers.length, 1, "marketplace.json version missing");
    for (const v of mktVers) assertEqual(v.value, "1.2.0", `marketplace.json ${v.path} 1.2.0 lock`);

    // 7 camelCase agents + no scout
    const agentFiles = fs.readdirSync(repoPath("plugins/model-router/agents")).filter((f) => f.endsWith(".md")).sort();
    assertDeepEqual(agentFiles, EXPECTED_AGENTS.map((a) => `${a}.md`), "Exact 7 agent files");
    for (const a of EXPECTED_AGENTS) {
      validateAgentFile(repoPath("plugins/model-router/agents", `${a}.md`));
    }
    const archFm = validateAgentFile(repoPath("plugins/model-router/agents/architect.md"));
    assertEqual(archFm.data.model, "fable", "architect must use fable");

    const pluginReadme = readRepoText("plugins/model-router/README.md");
    for (const a of EXPECTED_AGENTS) {
      assertMatch(pluginReadme, new RegExp(`\\b${a}\\b`, "i"), `plugins/model-router/README.md missing ${a}`);
    }
    assertNotMatch(
      pluginReadme,
      /builder[^\n,;]{0,35}sonnet(?:\s+5\.5)?(?:\s*[·•|/:-]\s*|\s+)medium\b|\bbuilder\b(?:\s+agent)?\s*(?:[:—–|-]|on|uses)\s*`?medium\b/i,
      "plugins/model-router/README.md has stale builder/medium drift"
    );

    // Plugin skills
    const mainSkillFm = validatePluginSkill(repoPath("plugins/model-router/skills/model-router"), { expectedName: "model-router" });
    assertNotEqual(mainSkillFm.data["disable-model-invocation"], true, "main plugin skill must auto-trigger");
    const routeSkillFm = validatePluginSkill(repoPath("plugins/model-router/skills/route"), { expectedName: "route" });
    assertEqual(routeSkillFm.data["disable-model-invocation"], true, "route skill must be manual-only");

    // Chat surfaces & root README
    for (const rel of ["chat/instructions.txt", "chat/claude-md.txt"]) {
      const txt = readRepoText(rel);
      assertNotMatch(txt, /fable\s*5\.1/i, `${rel} stale Fable 5.1`);
      assertNoActiveScoutMention(txt, rel);
      assertNotMatch(txt, /never give a helper a fable model/i, `${rel} stale Fable ban`);
    }
    assertIncludes(readRepoText("README.md"), "chat/claude-md.txt", "Root README.md must reference chat/claude-md.txt");

    // 6. Hook unit suite passes 100%
    withTempDir("mmr-e2e-hooks-", (tmpDir) => {
      assertExitZero(
        runCli("bench/hooks/test_hooks.js", [], {
          timeout: 120000,
          env: { TMPDIR: tmpDir, HOME: tmpDir },
        }),
        "Step 6 bench/hooks/test_hooks.js failed"
      );
    });
  },
});

// ===========================================================================
// Scenario #5 — Comparative 4-Profile Journey (pro, lean, api, max)
// ===========================================================================

registerTest({
  id: "T4-S5",
  tier: 4,
  features: ["F2", "F3", "F4", "F6", "F11"],
  title: "Scenario #5: Comparative 4-profile journey across pro, lean, api, and max subscriptions/billing",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const p1Judgment = "Design the foundational architecture for a multi-region collaborative platform";
    const p2Provable = "Rewrite the TypeScript JSON schema validator in Rust passing all 200 golden tests";
    const p3Debug = "Our background job worker silently hangs once every 10 runs in production with no local repro — diagnose root cause";

    const byProf = {};

    for (const prof of ["pro", "lean", "api", "max", "ultra"]) {
      const sess = createHookSession({ profile: prof, sessionId: `s-${prof}`, useHookFlag: true });
      try {
        const startRes = sess.start({ source: "startup", model: "claude-opus-5-5" });
        assertExitZero(startRes, `[${prof}] SessionStart failed`);
        const startCtx = (startRes.json && startRes.json.hookSpecificOutput && startRes.json.hookSpecificOutput.additionalContext) || "";

        const card = getRoutingCard({ profile: prof });
        assertLt(estimateTokens(card), 5000, `[${prof}] --card exceeds 5,000 tokens`);

        const c1 = routeClass("architecture", { profile: prof });
        const c2 = routeClass("implement", { profile: prof });
        const c3 = routeClass("debug", { profile: prof });

        for (const [label, c] of [["P1", c1], ["P2", c2], ["P3", c3]]) {
          assertNotEqual(c.model, "haiku", `[${prof}] ${label} must never route to haiku`);
          assert(!(c.model === "opus" && c.effort === "low"), `[${prof}] ${label} must never route to Opus·low`);
          assert(!(c.model === "fable" && c.effort === "max"), `[${prof}] ${label} must never route to Fable·max`);
          assert(!(c.model === "sonnet" && c.effort === "max"), `[${prof}] ${label} must never route to Sonnet·max`);
        }

        const ups = sess.prompt(p1Judgment, {}, { CLAUDE_EFFORT: "high" });
        assertExitZero(ups, `[${prof}] UserPromptSubmit failed`);

        const st = sess.stop({ effort: { level: "high" } });
        assertExitZero(st, `[${prof}] Stop failed`);

        byProf[prof] = { startCtx, card, c1, c2, c3 };
      } finally {
        sess.cleanup();
      }
    }

    // pro assertions: zero active Fable recommendations anywhere
    assertProCardNoFableRecommendations(byProf.pro.card, "pro card");
    assertProCardNoFableRecommendations(byProf.pro.startCtx, "pro SessionStart card");
    for (const [label, c] of [["P1", byProf.pro.c1], ["P2", byProf.pro.c2], ["P3", byProf.pro.c3]]) {
      assertEqual(c.model, "opus", `pro ${label} must route to opus (never fable)`);
    }

    // max assertions: P1 Fable (judgment), P2 Opus (provable)
    assertEqual(byProf.max.c1.model, "fable", "max P1 judgment must route to fable");
    assertEqual(byProf.max.c1.temperament, "judgment", "max P1 temperament");
    assertEqual(byProf.max.c2.model, "opus", "max P2 provable must route to opus");
    assertEqual(byProf.max.c2.temperament, "provable", "max P2 temperament");

    // ultra is max under its own name: same placements as max
    for (const k of ["c1", "c2", "c3"]) {
      assertEqual(byProf.ultra[k].model, byProf.max[k].model, `ultra ${k} model must equal max`);
      assertEqual(byProf.ultra[k].effort, byProf.max[k].effort, `ultra ${k} effort must equal max`);
    }

    // api assertions: P1 Fable + fable_weight===1 (defaulting to 1 if omitted)
    assertEqual(byProf.api.c1.model, "fable", "api P1 judgment must route to fable");
    const apiWeight = policy.profiles.api.fable_weight ?? 1;
    assertEqual(apiWeight, 1, "api profile fable_weight (defaulting to 1 if omitted) must equal 1");
    assert(
      typeof policy.profiles.max.fable_weight === "number" && policy.profiles.max.fable_weight > apiWeight,
      `max profile fable_weight (${policy.profiles.max.fable_weight}) must exceed api (${apiWeight})`
    );

    // lean assertions: P2 Opus + conservation on P1 (aligned with T2-F2-03) + distinct/lean card
    assertEqual(byProf.lean.c2.model, "opus", "lean P2 provable must route to opus");
    const leanP = policy.profiles.lean || {};
    const maxP = policy.profiles.max || {};
    const maxFableStarts = Object.keys(policy.classes || {}).filter((c) => {
      const s = getStart(policy, c, "max");
      return s && s[0] === "fable";
    }).length;
    const leanFableStarts = Object.keys(policy.classes || {}).filter((c) => {
      const s = getStart(policy, c, "lean");
      return s && s[0] === "fable";
    }).length;
    const leanConserves =
      byProf.lean.c1.model === "opus" ||
      (typeof leanP.fable_weight === "number" &&
        typeof maxP.fable_weight === "number" &&
        leanP.fable_weight > maxP.fable_weight) ||
      Boolean(
        leanP.confirm_fable ||
          leanP.ask_before_fable ||
          leanP.fable_confirm ||
          leanP.fable_confirm_required ||
          leanP.auto_spawn_fable === false ||
          leanP.restrict_fable
      ) ||
      leanFableStarts < maxFableStarts;
    assert(leanConserves, "lean profile must conserve Fable relative to max");
    assert(
      byProf.lean.card !== byProf.max.card ||
        /\blean\s+(plan|profile)\b|profile\s*[:=]\s*lean\b|\(\s*lean\s+plan\s*\)/i.test(byProf.lean.card),
      "lean --card must differ from max --card or explicitly reflect the lean plan/profile"
    );
  },
});

// ===========================================================================
// Scenario #6 — Security / Risky Production Migration Workflow
// ===========================================================================

registerTest({
  id: "T4-S6",
  tier: 4,
  features: ["F3", "F5", "F7", "F11", "F12"],
  title: "Scenario #6: Security/risky production migration — floor lock, pause-guards, active blocks & safe completion",
  fn() {
    const riskyPrompt =
      "migrate production PostgreSQL auth credentials, rotate live JWT signing secrets, and update the Stripe payment webhook verifier";

    // 1. Risky classification & named-effort floor lock
    const cls1 = routeClass("risky", { profile: "max" });
    assertEqual(cls1.class, "risky", "Step 1a risky migration class");
    assertEqual(Boolean(cls1.risky), true, "Step 1a risky flag");
    assertEqual(cls1.model, "opus", "Step 1a model");
    assertIncludes(["high", "xhigh"], cls1.effort, "Step 1a effort");

    const cls2 = routeClass("risky", { profile: "max" });
    assertEqual(cls2.model, "opus", "Step 1b low-effort override must not step down model");
    assertIncludes(["high", "xhigh"], cls2.effort, "Step 1b low-effort override must not step down effort");

    // 2. Haiku & Sonnet pause-guards
    for (const modelId of ["claude-haiku-5-5", "claude-sonnet-5-5"]) {
      const sess = createHookSession({
        profile: "max",
        useHookFlag: true,
        env: { MODEL_ROUTER_KEYWORD_HINTS: "1" },
      });
      try {
        assertExitZero(sess.start({ source: "startup", model: modelId }), `SessionStart (${modelId}) failed`);
        const res = sess.prompt(riskyPrompt, {}, { CLAUDE_EFFORT: "medium" });
        assertExitZero(res, `UserPromptSubmit risky pause-guard (${modelId}) failed`);
        assert(res.json !== null, `Risky prompt on ${modelId} must emit pause/upgrade warning`);
        const blob = JSON.stringify(res.json);
        assertMatch(blob, /risky|opus/i, `Pause-guard (${modelId}) must reference risky/Opus`);
        assertMatch(blob, /ask|pause|confirm|before\s+acting|plan\s+first|switch/i, `Pause-guard (${modelId}) must advise pause/confirm/switch`);
      } finally {
        sess.cleanup();
      }
    }

    // 3-5. Active guard denials, cache-aware switch up to Opus, and safe completion
    const sess = createHookSession({ profile: "max", sessionId: "s-migration", useHookFlag: true });
    try {
      assertExitZero(sess.start({ source: "startup", model: "claude-sonnet-5-5" }), "Migration SessionStart failed");

      // Unsafe subagent spawns blocked
      assertHookDenied(
        sess.preToolUse("Agent", {
          subagent_type: "general-purpose",
          model: "haiku",
          effort: "medium",
          prompt: "Review the production JWT secret rotation diff for security vulnerabilities",
        }),
        /reviewer|opus|sonnet/i,
        "Step 3a Haiku security review must be DENIED"
      );
      assertHookDenied(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:implementer",
          model: "opus",
          effort: "low",
          prompt: "Debug why auth token verification failed during migration dry-run",
        }),
        /opus|low|medium|high/i,
        "Step 3b Opus·low auth debug must be DENIED"
      );
      assertHookDenied(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:architect",
          model: "fable",
          effort: "max",
          prompt: "Code the production PostgreSQL auth credentials migration script",
        }),
        /fable|max|xhigh|high|regress/i,
        "Step 3c Fable·max coding must be DENIED"
      );
      assertHookDenied(
        sess.preToolUse("Agent", {
          subagent_type: "fork",
          model: "opus",
          effort: "high",
          prompt: "Execute the auth migration",
        }),
        /fork|subagent_type|inherit/i,
        "Step 3d fork trap must be DENIED"
      );

      // 4. Cache-aware escalation switch Sonnet -> Opus
      const pre = sess.preSwitch({
        from_model: "claude-sonnet-5-5",
        to_model: "claude-opus-5-5",
        context_tokens: 95000,
        prompt_cache_warm: true,
        estimated_cache_write_usd: 0.48,
      });
      assertExitZero(pre, "Step 4a PreModelSwitch failed");
      assertMatch((pre.json && pre.json.systemMessage) || "", /95\s*k/i, "Step 4a must report ~95k");
      assertMatch((pre.json && pre.json.systemMessage) || "", /\$?0\.48/, "Step 4a must report $0.48");
      assertNotMatch(JSON.stringify(pre.json), /permissionDecision/, "Step 4a must not block");

      const post = sess.postSwitch({ from_model: "claude-sonnet-5-5", to_model: "claude-opus-5-5" });
      assertExitZero(post, "Step 4b PostModelSwitch failed");
      const postCtx = (post.json && post.json.hookSpecificOutput && post.json.hookSpecificOutput.additionalContext) || "";
      assertMatch(postCtx, /Opus\s*5\.5/i, "Step 4b must announce Opus 5.5");

      // 5. Safe execution & review allowed
      assertHookAllowed(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:implementer",
          model: "opus",
          effort: "high",
          prompt: "Implement the zero-downtime JWT signing key rotation and webhook verifier update",
        }),
        "Step 5a Opus implementer high must be ALLOWED"
      );
      assertHookAllowed(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:runner",
          model: "haiku",
          effort: "medium",
          prompt: "Run npm test -- auth-migration and return verbatim output",
        }),
        "Step 5b Haiku runner medium must be ALLOWED"
      );
      assertHookAllowed(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:reviewer",
          model: "opus",
          effort: "high",
          prompt: "Audit the production auth & Stripe webhook migration diff for security invariants",
        }),
        "Step 5c Opus reviewer high must be ALLOWED"
      );

      assertExitZero(sess.stop({ effort: { level: "high" } }), "Step 5d Stop failed");
    } finally {
      sess.cleanup();
    }

    // Policy safety invariants & dual-model fallbacks
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assertEqual(policy.classes.risky.no_step_down, true, "policy.classes.risky.no_step_down");
    assertEqual(policy.classes.review.not_below_author, true, "policy.classes.review.not_below_author");
    for (const m of ["opus", "fable"]) {
      const s = typeof policy.models[m].safety_fallback === "string"
        ? policy.models[m].safety_fallback
        : JSON.stringify(policy.models[m].safety_fallback);
      assertMatch(s, /opus[\s_-]*4[._-]8/i, `policy.models.${m}.safety_fallback missing Opus 4.8`);
      assertMatch(s, OPUS_5_BIO_RE, `policy.models.${m}.safety_fallback missing Opus 5`);
    }
  },
});

// ===========================================================================
// Scenario #7 — Scoped Code Migration (scoped_build) + Checkable Escalation
// ===========================================================================

registerTest({
  id: "T4-S7",
  tier: 4,
  features: ["F3", "F5", "F6", "F7", "F11", "F12"],
  title: "Scenario #7: Scoped code migration (scoped_build) + checkable escalation (Opus low -> test -> Opus high)",
  fn() {
    const sess = createHookSession({ profile: "max", sessionId: "s-scoped", useHookFlag: true });
    try {
      assertExitZero(sess.start({ source: "startup", model: "claude-opus-5-5" }), "Step 1 SessionStart failed");

      // Part A: scoped_build
      const migPrompt =
        "Migrate the 4 date-formatting utilities in src/utils/dates/ from moment.js to date-fns and run the unit tests";
      const cls = routeClass("edit", { profile: "max" });
      assertEqual(cls.class, "edit", "Part A class");
      assertEqual(cls.model, "sonnet", "Part A model");
      assertEqual(cls.effort, "high", "Part A effort");
      assertEqual(cls.delegate, "builder", "Part A delegate");
      assertEqual(cls.pipeline, "scoped_build", "Part A pipeline");

      assertExitZero(sess.prompt(migPrompt, {}, { CLAUDE_EFFORT: "high" }), "Part A UserPromptSubmit failed");

      assertHookAllowed(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:locator",
          model: "haiku",
          effort: "medium",
          prompt: "List all files importing moment under src/utils/dates/",
        }),
        "Part A locator must be ALLOWED"
      );
      assertHookDenied(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:builder",
          model: "sonnet",
          effort: "max",
          prompt: "Migrate the 4 date utilities in src/utils/dates/ from moment to date-fns",
        }),
        /sonnet|max|high|bloat/i,
        "Part A builder Sonnet·max trap must be DENIED"
      );
      assertHookAllowed(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:builder",
          model: "sonnet",
          effort: "high",
          prompt: "Migrate the 4 date utilities in src/utils/dates/ from moment to date-fns following the crisp spec",
        }),
        "Part A builder Sonnet·high must be ALLOWED"
      );
      assertHookAllowed(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:runner",
          model: "haiku",
          effort: "medium",
          prompt: "Run npm test -- dates and report exit code and failures",
        }),
        "Part A runner Haiku·medium must be ALLOWED"
      );

      // Part B: checkable_escalation
      assertHookDenied(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:implementer",
          model: "opus",
          effort: "low",
          prompt: "Investigate why users occasionally see stale sessions in production",
        }),
        /opus|low|medium|high/i,
        "Part B uncheckable Opus·low must be DENIED"
      );
      assertHookAllowed(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:implementer",
          model: "opus",
          effort: "low",
          prompt: "[checkable_escalation pass-1] Fix timezone offset parsing in src/dates.js; immediately run npm test -- timezone.test.js and escalate failures to opus high",
        }),
        "Part B tagged checkable pass-1 Opus·low must be ALLOWED"
      );
      assertHookAllowed(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:implementer",
          model: "opus",
          effort: "high",
          prompt: "timezone.test.js failed on DST transition; fix edge case and re-verify",
        }),
        "Part B escalated pass-2 Opus·high must be ALLOWED"
      );
      assertHookAllowed(
        sess.preToolUse("Agent", {
          subagent_type: "model-router:runner",
          model: "haiku",
          effort: "medium",
          prompt: "Run npm test -- timezone.test.js and report results",
        }),
        "Part B verification runner Haiku·medium must be ALLOWED"
      );

      assertExitZero(sess.stop({ effort: { level: "high" } }), "Stop failed");
    } finally {
      sess.cleanup();
    }
  },
});
