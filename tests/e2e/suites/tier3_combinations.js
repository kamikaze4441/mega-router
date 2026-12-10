"use strict";

const fs = require("fs");

const {
  FRONTIER_SCRIPT,
  BUILD_SCRIPT,
  registerTest,
  assert,
  assertEqual,
  assertNotEqual,
  assertDeepEqual,
  assertIncludes,
  assertMatch,
  assertNotMatch,
  assertGte,
  assertLt,
  assertGt,
  assertExitZero,
  assertExitNonZero,
  getLadder,
  getAllClassPairs,
  getAgentsMap,
  getMarketplaceVersions,
  normalizeClassification,
  repoPath,
  readRepoText,
  readRepoJson,
  readSkillBundleText,
  buildEvidenceLedger,
  citationResolvesInLedger,
  assertNoActiveFableMaxRecommendation,
  assertProCardNoFableRecommendations,
  assertNoActiveScoutMention,
  assertNoActiveWorkersDoTheRest,
  runCli,
  getRoutingCard,
  runHook,
  createHookSession,
  assertHookDenied,
  assertHookAllowed,
  routeClass,
  riskCheck,
} = require("../lib/harness");

const {
  STANDALONE_ALLOWED_KEYS,
  CLAUDE_CODE_EXTENSION_KEYS,
  parseCsv,
  estimateTokens,
  parseFrontmatter,
  assertStandaloneSkillFrontmatter,
  validateAgentFile,
  readZipArchive,
  assertSkillZipStructure,
} = require("../lib/validators");

const {
  withTempDir,
  withRepoSandbox,
  mutateFrontmatter,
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

function setYamlTopLevelKey(yamlText, key, rawReplacementLineOrNull) {
  const lines = yamlText.split(/\r?\n/);
  const out = [];
  const keyRe = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`);
  let found = false;
  let skippingBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (skippingBlock) {
      if (line === "" || /^[ ]+/.test(line)) continue;
      skippingBlock = false;
    }
    if (keyRe.test(line)) {
      found = true;
      skippingBlock = true;
      if (rawReplacementLineOrNull !== null && rawReplacementLineOrNull !== undefined) {
        out.push(rawReplacementLineOrNull);
      }
      continue;
    }
    out.push(line);
  }
  if (!found && rawReplacementLineOrNull !== null && rawReplacementLineOrNull !== undefined) {
    out.push(rawReplacementLineOrNull);
  }
  return out.join("\n");
}

// ===========================================================================
// Explorer 2 Tier 3 Pairwise Combination Tests (T3-F1F7-01 .. T3-F1F7-10)
// ===========================================================================

registerTest({
  id: "T3-F1F7-01",
  tier: 3,
  features: ["F1", "F2", "F9"],
  title: "Evidence -> Frontier -> Build -> Policy full single-source-of-truth pipeline consistency",
  fn() {
    assertExitZero(runCli(FRONTIER_SCRIPT, ["--check"]), "tools/frontier.js --check failed");
    assertExitZero(runCli(BUILD_SCRIPT, ["--check"]), "tools/build.js --check failed");

    const inputs = readRepoJson("evidence/routing-inputs.json");
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");

    assertEqual(policy.schema_version, 3, "policy schema_version");
    assertEqual(policy.version, inputs.version, "policy version matches routing-inputs.json");
    assertDeepEqual(Object.keys(policy.profiles).sort(), Object.keys(inputs.profiles).sort(), "profiles keys match");
    assertDeepEqual(Object.keys(policy.pipelines).sort(), Object.keys(inputs.pipelines).sort(), "pipelines keys match");
    assertDeepEqual(Object.keys(getAgentsMap(policy)).sort(), Object.keys(getAgentsMap(inputs)).sort(), "agents keys match");

    for (const m of ["haiku", "sonnet", "opus", "fable"]) {
      assertEqual(policy.models[m].input_per_mtok, inputs.models[m].input_per_mtok, `${m} input pricing match`);
      assertEqual(policy.models[m].output_per_mtok, inputs.models[m].output_per_mtok, `${m} output pricing match`);
      assertEqual(policy.models[m].cache_read_per_mtok, inputs.models[m].cache_read_per_mtok, `${m} cache pricing match`);
    }
    assertDeepEqual(
      policy.models.haiku.long_context_cliff,
      inputs.models.haiku.long_context_cliff,
      "haiku long_context_cliff matches between routing-inputs.json and policy.json"
    );

    const parsedCsv = parseCsv(readRepoText("evidence/points.csv"));
    const ledger = buildEvidenceLedger(parsedCsv);

    for (const [cls, spec] of Object.entries(policy.classes || {})) {
      for (const b of spec.benchmarks || []) {
        if (b === null || b === undefined || (typeof b === "string" && !b.trim())) continue;
        assert(
          citationResolvesInLedger(b, ledger),
          `policy.classes.${cls} cites unknown benchmark ${JSON.stringify(b)} absent from evidence ledger`
        );
      }
    }

    const laddersMd = readRepoText("evidence/ladders.md");
    for (const p of ["max", "api", "pro", "lean", "ultra"]) {
      assertMatch(laddersMd, new RegExp(`\\b${p}\\b`, "i"), `evidence/ladders.md missing profile "${p}"`);
    }
  },
});

registerTest({
  id: "T3-F1F7-02",
  tier: 3,
  features: ["F2", "F4"],
  title: "5 Profiles x Provability Matrix (max/api/pro/lean/ultra x implement row vs architecture row)",
  fn() {
    const promptProvable =
      "Implement a B-tree index in Rust with full property-based test suite verifying invariants";
    const promptJudgment =
      "Design the foundational distributed architecture for a multi-region collaborative platform";

    for (const prof of ["max", "api", "pro", "lean", "ultra"]) {
      const a = routeClass("implement", { profile: prof });
      assertEqual(a.temperament, "provable", `Provable prompt temperament on ${prof}`);
      if (prof !== "api") {
        assertEqual(a.model, "opus", `Provable prompt must route to opus on ${prof} (got ${a.model})`);
      }

      const b = routeClass("architecture", { profile: prof });
      assertEqual(b.temperament, "judgment", `Judgment prompt temperament on ${prof}`);
      if (prof === "max" || prof === "ultra" || prof === "api") {
        assertEqual(b.model, "fable", `Judgment prompt must route to fable on ${prof}`);
      } else if (prof === "pro") {
        assertEqual(b.model, "opus", "Judgment prompt must cap at opus on pro (never fable)");
        assertNotMatch(JSON.stringify(b.escalation || []), /fable/i, "pro escalation must not contain fable");
      } else if (prof === "lean") {
        const conserved =
          b.model === "opus" ||
          /confirm|ask|budget|lean|conserv|cap|expensive/i.test(`${b.reason || ""} ${JSON.stringify(b.escalation || [])}`);
        assert(conserved, `lean profile must conserve Fable on judgment task (got ${JSON.stringify(b)})`);
      }
    }
  },
});

registerTest({
  id: "T3-F1F7-03",
  tier: 3,
  features: ["F2", "F3"],
  title: "Cache-parity (api) vs 4x headroom (max) vs pro x Effort scaling exclusions across complex classes",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const complex = ["debug", "research", "implement", "architecture"];

    for (const prof of ["api", "max", "pro", "lean", "ultra"]) {
      for (const cls of complex) {
        const pairs = getAllClassPairs(policy, cls, prof, { includeChecked: false });
        assertGte(pairs.length, 1, `Missing ladder/start for ${cls}/${prof}`);
        for (const { pair } of pairs) {
          assert(!(pair[0] === "fable" && pair[1] === "max"), `Fable·max leaked in ${cls}/${prof}`);
          assert(!(pair[0] === "sonnet" && pair[1] === "max"), `Sonnet·max leaked in ${cls}/${prof}`);
          assert(!(pair[0] === "opus" && pair[1] === "low"), `Opus·low leaked in ${cls}/${prof}`);
          if (prof === "pro") {
            assertNotEqual(pair[0], "fable", `Fable leaked in ${cls}/pro`);
          }
        }
      }
    }

    const apiWeight = policy.profiles.api.fable_weight ?? 1;
    assertEqual(apiWeight, 1, "api fable_weight (defaulting to 1 if omitted) must be 1");
    assert(
      typeof policy.profiles.max.fable_weight === "number" && policy.profiles.max.fable_weight > apiWeight,
      `max fable_weight (${policy.profiles.max.fable_weight}) must exceed api fable_weight (${apiWeight})`
    );

    // Verify genuine distinction between api and max (either in ladders or frontier)
    const ladderDiff = complex.some(
      (cls) => JSON.stringify(getLadder(policy, cls, "api")) !== JSON.stringify(getLadder(policy, cls, "max"))
    );
    const frontierDiff =
      readRepoText("evidence/frontier-api.md") !== readRepoText("evidence/frontier-fable-weight-2.md");
    assert(ladderDiff || frontierDiff, "api and max profiles must exhibit genuine cache-parity vs quota divergence");
  },
});

registerTest({
  id: "T3-F1F7-04",
  tier: 3,
  features: ["F3", "F5", "F12"],
  title: "Effort anti-patterns x semantic-vs-mechanical boundary x PreToolUse 5-call cross-product matrix",
  fn() {
    const matrix = [
      {
        expect: "allow",
        label: "Mechanical lookup + locator (haiku, medium)",
        input: { subagent_type: "model-router:locator", model: "haiku", effort: "medium", prompt: "Grep all references to AuthConfig in src/ and print file:line" },
      },
      {
        expect: "deny",
        label: "Mechanical lookup + locator (haiku, low) -> effort trap",
        input: { subagent_type: "model-router:locator", model: "haiku", effort: "low", prompt: "Search across all packages for AuthConfig references and trace exports" },
        re: /haiku|low|medium|early|skip/i,
      },
      {
        expect: "deny",
        label: "Semantic digestion + digester (haiku, medium) -> Haiku only on locator/runner",
        input: { subagent_type: "model-router:digester", model: "haiku", effort: "medium", prompt: "Digest the entire auth codebase and synthesize all edge cases" },
        re: /digester|sonnet|opus|fable|haiku/i,
      },
      {
        expect: "allow",
        label: "Semantic digestion + digester (sonnet, high)",
        input: { subagent_type: "model-router:digester", model: "sonnet", effort: "high", prompt: "Digest shard 1 of the auth codebase and extract invariant violations" },
      },
      {
        expect: "deny",
        label: "Semantic digestion + digester (sonnet, max) -> effort trap",
        input: { subagent_type: "model-router:digester", model: "sonnet", effort: "max", prompt: "Digest shard 1 and debug token refresh code" },
        re: /sonnet|max|high|opus|bloat/i,
      },
    ];

    for (let i = 0; i < matrix.length; i++) {
      const m = matrix[i];
      const res = runHook("PreToolUse", {
        session_id: `t3-matrix-${i}`,
        tool_name: "Agent",
        tool_input: m.input,
      });
      if (m.expect === "allow") {
        assertHookAllowed(res, m.label);
      } else {
        assertHookDenied(res, m.re, m.label);
      }
    }
  },
});

registerTest({
  id: "T3-F1F7-05",
  tier: 3,
  features: ["F4", "F6", "F7", "F12"],
  title: "The spec_then_build playbook, 4 agent files, and PreToolUse guard agree 100% end-to-end",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assert(policy.pipelines && policy.pipelines.spec_then_build, "spec_then_build missing from policy.json");

    const stages = [
      { agent: "architect", model: "fable", effort: "medium", prompt: "Design the multi-tenant ledger architecture and emit a written specification" },
      { agent: "implementer", model: "opus", effort: "high", prompt: "Implement the ledger core strictly following docs/spec.md" },
      { agent: "runner", model: "haiku", effort: "medium", prompt: "Run npm test -- ledger and return exact exit code and stdout" },
      { agent: "reviewer", model: "opus", effort: "high", prompt: "Audit the ledger diff for concurrency and idempotency bugs" },
    ];

    for (const st of stages) {
      const fm = validateAgentFile(repoPath("plugins/model-router/agents", `${st.agent}.md`));
      assertEqual(fm.data.model, st.model, `${st.agent}.md model mismatch`);
      assertEqual(fm.data.effort, st.effort, `${st.agent}.md effort mismatch`);

      const res = runHook("PreToolUse", {
        session_id: `t3-stb-${st.agent}`,
        tool_name: "Agent",
        tool_input: {
          subagent_type: `model-router:${st.agent}`,
          model: st.model,
          effort: st.effort,
          prompt: st.prompt,
        },
      });
      assertHookAllowed(res, `spec_then_build stage "${st.agent}" must be ALLOWED by PreToolUse`);
    }
  },
});

registerTest({
  id: "T3-F1F7-06",
  tier: 3,
  features: ["F5", "F6", "F7", "F12"],
  title: "multi_window_digest vertical alignment: digest row -> digester.md -> PreToolUse allows the digester and denies Haiku on it",
  fn() {
    const digestPrompt =
      "Read across our entire 600k-token monorepo and digest all cross-service auth invariants and edge cases";
    const out = routeClass("digest", { profile: "max" });
    assertEqual(out.class, "digest", "monorepo digestion class");
    assertEqual(out.pipeline, "multi_window_digest", "monorepo digestion pipeline");
    assertEqual(out.delegate, "digester", "monorepo digestion delegate");
    assertNotEqual(out.model, "haiku", "monorepo digestion must never route to haiku");

    const digFm = validateAgentFile(repoPath("plugins/model-router/agents/digester.md"));
    assertEqual(digFm.data.model, "sonnet", "digester.md model");
    assertEqual(digFm.data.effort, "high", "digester.md effort");

    const okDig = runHook("PreToolUse", {
      session_id: "t3-mwd-ok",
      tool_name: "Agent",
      tool_input: { subagent_type: "model-router:digester", model: "sonnet", effort: "high", prompt: digestPrompt },
    });
    assertHookAllowed(okDig, "digester sonnet/high must be ALLOWED on digestion prompt");

    const badDig = runHook("PreToolUse", {
      session_id: "t3-mwd-bad",
      tool_name: "Agent",
      tool_input: { subagent_type: "model-router:digester", model: "haiku", effort: "medium", prompt: digestPrompt },
    });
    assertHookDenied(badDig, /digester|sonnet|opus|fable/i, "digester on haiku/medium must be DENIED");
  },
});

registerTest({
  id: "T3-F1F7-07",
  tier: 3,
  features: ["F2", "F5", "F7"],
  title: "Haiku >100K 5x pricing cliff aligns identically with Haiku agents' autoCompactWindow and anti_patterns",
  fn() {
    const inputs = readRepoJson("evidence/routing-inputs.json");
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");

    const threshold = inputs.models && inputs.models.haiku && inputs.models.haiku.long_context_cliff && inputs.models.haiku.long_context_cliff.threshold_tokens;
    assertEqual(threshold, 100000, "Haiku cliff threshold_tokens must be 100000");

    const agentsMap = getAgentsMap(policy);
    let haikuAgentsFound = 0;
    for (const agent of EXPECTED_AGENTS) {
      const fm = validateAgentFile(repoPath("plugins/model-router/agents", `${agent}.md`));
      if (fm.data.model === "haiku") {
        haikuAgentsFound++;
        assertEqual(fm.data.autoCompactWindow, threshold, `${agent}.md autoCompactWindow must equal ${threshold}`);
        assert(agentsMap[agent], `policy.agents.${agent} missing`);
        assertEqual(
          agentsMap[agent].autoCompactWindow,
          threshold,
          `policy.agents.${agent}.autoCompactWindow must equal ${threshold}`
        );
      }
    }
    assertEqual(haikuAgentsFound, 2, "Expected exactly 2 Haiku agents (locator & runner)");

    assert(
      (policy.anti_patterns || []).some((ap) => {
        const s = JSON.stringify(ap).toLowerCase();
        return s.includes("haiku") && /(100000|100k|100,000)/.test(s);
      }),
      "policy.anti_patterns must link haiku to the 100000-token cliff"
    );
  },
});

registerTest({
  id: "T3-F1F7-08",
  tier: 3,
  features: ["F3", "F6", "F12"],
  title: "checkable_escalation x Opus·low boundary: untagged DENIED, tagged pass-1 ALLOWED, pass-2 Opus·high ALLOWED",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assert(
      policy.pipelines && policy.pipelines.checkable_escalation,
      "policy.json missing pipelines.checkable_escalation"
    );
    const chk = JSON.stringify(policy.pipelines.checkable_escalation).toLowerCase();
    assertMatch(chk, /opus/, "checkable_escalation references opus");
    assertMatch(chk, /\blow\b/, "checkable_escalation references low");
    assertMatch(chk, /\bhigh\b/, "checkable_escalation references high");
    assertMatch(chk, /check|test|verif/, "checkable_escalation references automated check");

    const untagged = runHook("PreToolUse", {
      session_id: "t3-ce-1",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:implementer",
        model: "opus",
        effort: "low",
        prompt: "Debug intermittent production latency spike with no repro script",
      },
    });
    assertHookDenied(untagged, /opus|low|medium|high/i, "Untagged Opus·low must be DENIED");

    const pass1 = runHook("PreToolUse", {
      session_id: "t3-ce-2",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:implementer",
        model: "opus",
        effort: "low",
        prompt: "[checkable_escalation pass-1] Fix URL query encoding bug in src/url.js and immediately run npm test -- url.test.js; escalate failures to opus high",
      },
    });
    assertHookAllowed(pass1, "Tagged checkable_escalation pass-1 Opus·low must be ALLOWED");

    const pass2 = runHook("PreToolUse", {
      session_id: "t3-ce-3",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:implementer",
        model: "opus",
        effort: "high",
        prompt: "Pass-1 test failed on unicode query params; fix encoding edge case and re-verify npm test -- url.test.js",
      },
    });
    assertHookAllowed(pass2, "Escalated pass-2 Opus·high must be ALLOWED");
  },
});

registerTest({
  id: "T3-F1F7-09",
  tier: 3,
  features: ["F4", "F6", "F11"],
  title: "Stateful Fable -> Opus spec-to-build handoff lifecycle: F4/F6 step-down hygiene, 1.2.0 SessionStart, PreToolUse handoff, PreModelSwitch & PostModelSwitch delegation continuity",
  fn() {
    // 1. Verify F4 temperament + F6 written-spec step-down hygiene in policy.json & skill docs
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assert(policy.pipelines && policy.pipelines.spec_then_build, "policy.json missing pipelines.spec_then_build");
    assert(
      policy.models &&
        policy.models.fable &&
        policy.models.fable.temperament &&
        policy.models.opus &&
        policy.models.opus.temperament,
      "policy.json models.{fable,opus} must define provability temperaments"
    );
    const handoffDocs = `${JSON.stringify(policy)}\n${readSkillBundleText()}`;
    assertMatch(handoffDocs, /written\s+spec|self[- ]contained\s+spec/i, "F6 written-spec handoff rule missing from policy/skill");
    assertMatch(handoffDocs, /thinking\s+block/i, "F6 step-down thinking-block loss guidance missing from policy/skill");

    const sess = createHookSession({ profile: "max", useHookFlag: true });
    try {
      // 2. SessionStart on Fable must emit v1.2.0 banner and non-empty routing card
      const s0 = sess.start({ source: "startup", model: "claude-fable-5-2" });
      assertExitZero(s0, "SessionStart on Fable failed");
      assert(s0.json && s0.json.hookSpecificOutput, "SessionStart missing hookSpecificOutput");
      assertEqual(s0.json.hookSpecificOutput.hookEventName, "SessionStart", "SessionStart hookEventName");
      assertMatch(s0.json.systemMessage || "", /1\.2\.0/, "SessionStart banner must reference v1.2.0");
      const s0Ctx = s0.json.hookSpecificOutput.additionalContext || "";
      assertGt(s0Ctx.length, 50, "SessionStart must inject non-empty routing card");
      assertMatch(s0Ctx, /Fable\s*5\.2/i, "SessionStart card on Fable must reflect Fable 5.2");

      // 3. Phase 1 Fable architect spawn (written spec) -> ALLOWED
      const archRes = sess.preToolUse("Agent", {
        subagent_type: "model-router:architect",
        model: "fable",
        effort: "medium",
        prompt: "Design the event store architecture and write a self-contained specification to docs/spec.md for Opus implementation",
      });
      assertHookAllowed(archRes, "Phase 1 Fable architect spec spawn must be ALLOWED");

      // 4. PreModelSwitch Fable -> Opus warm cache warning (non-blocking)
      const pre = sess.preSwitch({
        from_model: "claude-fable-5-2",
        to_model: "claude-opus-5-5",
        context_tokens: 140000,
        prompt_cache_warm: true,
        estimated_cache_write_usd: 0.7,
      });
      assertExitZero(pre, "PreModelSwitch failed");
      assert(pre.json && typeof pre.json.systemMessage === "string", "PreModelSwitch must emit systemMessage");
      assertMatch(pre.json.systemMessage, /140\s*k/i, "PreModelSwitch should report ~140k tokens");
      assertMatch(pre.json.systemMessage, /\$?0\.70/, "PreModelSwitch should report $0.70");
      assertNotMatch(JSON.stringify(pre.json), /permissionDecision/, "PreModelSwitch must never block");

      // 5. PostModelSwitch + follow-up turn must emit BOTH Opus 5.5 AND updated delegation/orchestration mode (Bug #2, non-vacuous)
      const post = sess.postSwitch({
        from_model: "claude-fable-5-2",
        to_model: "claude-opus-5-5",
      });
      assertExitZero(post, "PostModelSwitch failed");
      assert(post.json && post.json.hookSpecificOutput, "PostModelSwitch missing hookSpecificOutput");
      assertEqual(post.json.hookSpecificOutput.hookEventName, "PostModelSwitch", "PostModelSwitch hookEventName");
      const postCtx = post.json.hookSpecificOutput.additionalContext || "";
      assertMatch(postCtx, /Opus\s*5\.5/i, "PostModelSwitch must announce switch to Opus 5.5");

      const follow = sess.prompt("Implement the database migration specified in docs/spec.md", {}, { CLAUDE_EFFORT: "high" });
      assertExitZero(follow, "Follow-up turn after Fable->Opus switch failed");
      const followCtx = (follow.json && follow.json.hookSpecificOutput && follow.json.hookSpecificOutput.additionalContext) || "";
      const combinedPostFollow = `${postCtx}\n${followCtx}`;
      assertMatch(
        combinedPostFollow,
        /\b(delegat\w*|orchestrat\w*|subagents?|mode)\b/i,
        `PostModelSwitch / follow-up turn must explicitly emit updated delegation/orchestration mode (got "${combinedPostFollow}")`
      );
      assertNotMatch(
        combinedPostFollow,
        /now\s+runs\s+Fable\s*5\.2/i,
        "Session must remain on Opus 5.5 after PostModelSwitch (not revert to Fable)"
      );

      // 6. Phase 2 Opus implementer handoff from written spec -> ALLOWED
      const implRes = sess.preToolUse("Agent", {
        subagent_type: "model-router:implementer",
        model: "opus",
        effort: "high",
        prompt: "Implement the database migration strictly following the written specification in docs/spec.md",
      });
      assertHookAllowed(implRes, "Phase 2 Opus implementer handoff spawn must be ALLOWED");
    } finally {
      sess.cleanup();
    }
  },
});

registerTest({
  id: "T3-F1F7-10",
  tier: 3,
  features: ["F1", "F4", "F5", "F7", "F9"],
  title: "Cross-surface routing law parity across --card, standalone SKILL.md+references, plugin SKILL.md, and policy.json",
  fn() {
    const card = getRoutingCard({ profile: "max" });
    assertLt(estimateTokens(card), 5000, "--card exceeds 5,000 token budget");

    const surfaces = [
      ["--card", card],
      ["standalone skill bundle", readSkillBundleText()],
      ["plugin skill", readRepoText("plugins/model-router/skills/model-router/SKILL.md")],
    ];

    for (const [label, txt] of surfaces) {
      assertNoActiveScoutMention(txt, label);
      assertNotMatch(txt, /never give a helper a fable model|never a fable worker/i, `${label} still has Fable worker ban`);
      assertNoActiveWorkersDoTheRest(txt, label);
      assertMatch(txt, /digester/i, `${label} missing digester role`);
      assertMatch(txt, /architect/i, `${label} missing architect role`);
      assertMatch(txt, /implementer/i, `${label} missing implementer role`);
      assertNoActiveFableMaxRecommendation(txt, label);
    }
  },
});

// ===========================================================================
// Explorer 3 Tier 3 Pairwise Combination Tests (9 tests)
// ===========================================================================

registerTest({
  id: "T3-F8F10-01",
  tier: 3,
  features: ["F8", "F10"],
  title: "Dual-surface skill separation & routing policy parity between standalone skill and plugin skills",
  fn() {
    const standaloneFm = parseFrontmatter(readRepoText("skill/model-router/SKILL.md"));
    for (const k of standaloneFm.keys) {
      assert(STANDALONE_ALLOWED_KEYS.has(k), `Standalone SKILL.md contains non-open-spec key "${k}"`);
    }
    for (const ext of CLAUDE_CODE_EXTENSION_KEYS) {
      assert(!standaloneFm.keys.includes(ext), `Extension key "${ext}" leaked into standalone SKILL.md`);
    }

    const pluginMainFm = parseFrontmatter(readRepoText("plugins/model-router/skills/model-router/SKILL.md"));
    const pluginRouteFm = parseFrontmatter(readRepoText("plugins/model-router/skills/route/SKILL.md"));
    assertIncludes(pluginMainFm.keys, "when_to_use", "Plugin main skill missing when_to_use");
    assertEqual(pluginRouteFm.data["disable-model-invocation"], true, "Plugin route skill must disable model invocation");

    const standaloneAll = readSkillBundleText();
    const pluginAll = `${readRepoText("plugins/model-router/skills/model-router/SKILL.md")}\n${readRepoText("plugins/model-router/skills/route/SKILL.md")}`;

    for (const [label, txt] of [["standalone", standaloneAll], ["plugin", pluginAll]]) {
      for (const m of [/haiku\s*5\.5/i, /sonnet\s*5\.5/i, /opus\s*5\.5/i, /fable\s*5\.2/i]) {
        assertMatch(txt, m, `${label} skill surface missing current model ${m}`);
      }
      for (const ag of EXPECTED_AGENTS) {
        assertMatch(txt, new RegExp(`\\b${ag}\\b`, "i"), `${label} skill surface missing role "${ag}"`);
      }
      assertMatch(
        txt,
        /haiku[\s\S]{0,160}(never|don't|do not|forbid|stop|avoid|no\b|not\b)[\s\S]{0,160}(digest|research)|(never|don't|do not|forbid|stop|avoid|no\b|not\b)[\s\S]{0,160}haiku[\s\S]{0,160}(digest|research)|(never|don't|do not|forbid|stop|avoid)[\s\S]{0,160}(digest|research)[\s\S]{0,160}haiku/i,
        `${label} surface must forbid Haiku digestion/research`
      );
    }
  },
});

registerTest({
  id: "T3-F9F11F12-02",
  tier: 3,
  features: ["F9", "F11", "F12"],
  title: "Zero-drift contract from build.js --check -> policy.json -> every class row and the --card -> PreToolUse allowing all 7 canonical agents",
  fn() {
    assertExitZero(runCli(BUILD_SCRIPT, ["--check"]), "tools/build.js --check failed");
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");

    const card = getRoutingCard({ profile: "max" });
    assertLt(estimateTokens(card), 5000, "--card token budget");

    for (const cls of ["quick", "lookup", "edit", "implement", "digest", "architecture"]) {
      const out = routeClass(cls, { profile: "max", policy });
      normalizeClassification(out, policy);
    }

    const canonicalPrompts = {
      architect: "Design the foundational architecture and write a self-contained spec",
      implementer: "Implement the core service according to docs/spec.md",
      reviewer: "Review this PR diff for concurrency and security defects",
      digester: "Digest shard 1 of the payments codebase and list invariants",
      builder: "Migrate the 3 date utilities in src/utils to date-fns",
      locator: "List every file importing zod with line numbers",
      runner: "Run npm test and return exact exit code and stdout",
    };

    for (const [name, spec] of Object.entries(getAgentsMap(policy))) {
      const res = runHook("PreToolUse", {
        session_id: `t3-canon-${name}`,
        tool_name: "Agent",
        tool_input: {
          subagent_type: `model-router:${name}`,
          model: spec.model,
          effort: spec.effort,
          prompt: canonicalPrompts[name] || `Execute ${name} task`,
        },
      });
      assertHookAllowed(res, `Canonical policy.json agent "${name}" (${spec.model}/${spec.effort}) was unexpectedly DENIED`);
    }
  },
});

registerTest({
  id: "T3-F11F12-03",
  tier: 3,
  features: ["F11", "F12"],
  title: "Chronological 7-step session lifecycle across all 6 hooks on one isolated session_id",
  fn() {
    const sess = createHookSession({ profile: "max", useHookFlag: true });
    try {
      // 1. SessionStart
      const s1 = sess.start({ source: "startup", model: "claude-opus-5-5" });
      assertExitZero(s1, "Step 1 SessionStart failed");
      assertMatch((s1.json && s1.json.systemMessage) || "", /1\.2\.0/, "Step 1 banner must mention 1.2.0");
      assert(
        s1.json && s1.json.hookSpecificOutput && (s1.json.hookSpecificOutput.additionalContext || "").length > 50,
        "Step 1 must inject routing card"
      );

      // 2. UserPromptSubmit (multi-phase architecture + build)
      const s2 = sess.prompt(
        "Design the foundational architecture for our billing ledger and implement the core engine",
        {},
        { CLAUDE_EFFORT: "high", MODEL_ROUTER_KEYWORD_HINTS: "1" }
      );
      assertExitZero(s2, "Step 2 UserPromptSubmit failed");

      // 3. PreToolUse (valid architect fable/high -> ALLOW)
      const s3 = sess.preToolUse("Agent", {
        subagent_type: "model-router:architect",
        model: "fable",
        effort: "high",
        prompt: "Design the billing ledger architecture and produce a written spec",
      });
      assertHookAllowed(s3, "Step 3 valid architect must be ALLOWED");

      // 4. PreToolUse (bad locator haiku/low digestion -> DENY)
      const s4 = sess.preToolUse("Agent", {
        subagent_type: "model-router:locator",
        model: "haiku",
        effort: "low",
        prompt: "Digest the entire billing codebase and analyze all hidden invariants",
      });
      assertHookDenied(s4, null, "Step 4 haiku/low digestion must be DENIED");

      // 5. PreModelSwitch (warm 150k, $1.20 -> non-blocking warning)
      const s5 = sess.preSwitch({
        from_model: "claude-opus-5-5",
        to_model: "claude-fable-5-2",
        context_tokens: 150000,
        prompt_cache_warm: true,
        estimated_cache_write_usd: 1.2,
      });
      assertExitZero(s5, "Step 5 PreModelSwitch failed");
      assertMatch((s5.json && s5.json.systemMessage) || "", /150\s*k/i, "Step 5 must note ~150k");
      assertMatch((s5.json && s5.json.systemMessage) || "", /\$?1\.20/, "Step 5 must note $1.20");
      assertNotMatch(JSON.stringify(s5.json), /permissionDecision/, "Step 5 must not block");

      // 6. PostModelSwitch (opus -> fable -> announces Fable 5.2 + delegation update)
      const s6 = sess.postSwitch({ from_model: "claude-opus-5-5", to_model: "claude-fable-5-2" });
      assertExitZero(s6, "Step 6 PostModelSwitch failed");
      const s6Ctx = (s6.json && s6.json.hookSpecificOutput && s6.json.hookSpecificOutput.additionalContext) || "";
      assertMatch(s6Ctx, /Fable\s*5\.2/i, "Step 6 must announce Fable 5.2");

      // 7. Stop (xhigh) -> follow-up UserPromptSubmit persists effort cleanly
      const s7a = sess.stop({ effort: { level: "xhigh" } });
      assertExitZero(s7a, "Step 7a Stop failed");
      const s7b = sess.prompt("Audit the written billing specification for subtle accounting edge cases");
      assertExitZero(s7b, "Step 7b follow-up UserPromptSubmit failed");
      const s7Ctx = (s7b.json && s7b.json.hookSpecificOutput && s7b.json.hookSpecificOutput.additionalContext) || "";
      assertMatch(
        `${s6Ctx}\n${s7Ctx}`,
        /\b(role|delegat\w*|orchestrat\w*|subagents?|mode)\b/i,
        "Steps 6-7 must surface the new orchestrator role"
      );
    } finally {
      sess.cleanup();
    }
  },
});

registerTest({
  id: "T3-F12F6F2-04",
  tier: 3,
  features: ["F12", "F6", "F2"],
  title: "3-way interaction: spec_then_build x max vs pro profiles x PreToolUse table",
  fn() {
    const prompt =
      "design the architecture for a distributed event-driven system and implement the core engine";

    const maxCls = routeClass("architecture", { profile: "max" });
    assertEqual(maxCls.pipeline, "spec_then_build", "max profile must trigger spec_then_build");

    for (const [ag, m, e, p] of [
      ["architect", "fable", "medium", "Design architecture and emit written spec"],
      ["implementer", "opus", "high", "Implement engine from written spec"],
      ["runner", "haiku", "medium", "Run npm test and report exit code"],
      ["reviewer", "opus", "high", "Review diff for concurrency bugs"],
    ]) {
      const res = runHook(
        "PreToolUse",
        {
          session_id: `t3-3way-max-${ag}`,
          tool_name: "Agent",
          tool_input: { subagent_type: `model-router:${ag}`, model: m, effort: e, prompt: p },
        },
        { env: { MODEL_ROUTER_PROFILE: "max" } }
      );
      assertHookAllowed(res, `max profile PreToolUse must allow ${ag}`);
    }

    const proCls = routeClass("architecture", { profile: "pro" });
    assertNotEqual(proCls.model, "fable", "pro profile must never recommend fable");
    const proCard = getRoutingCard({ profile: "pro" });
    assertProCardNoFableRecommendations(proCard, "pro card");

    for (const [ag, m, e, p] of [
      ["implementer", "opus", "high", "Implement engine from spec"],
      ["reviewer", "opus", "high", "Review security diff"],
      ["digester", "sonnet", "high", "Digest shard 1 of payments service"],
      ["builder", "sonnet", "high", "Migrate 3 helpers in src/utils"],
      ["locator", "haiku", "medium", "List files importing zod"],
      ["runner", "haiku", "medium", "Run npm test"],
    ]) {
      const ok = runHook(
        "PreToolUse",
        {
          session_id: `t3-3way-pro-ok-${ag}`,
          tool_name: "Agent",
          tool_input: { subagent_type: `model-router:${ag}`, model: m, effort: e, prompt: p },
        },
        { env: { MODEL_ROUTER_PROFILE: "pro" } }
      );
      assertHookAllowed(ok, `pro profile PreToolUse must allow ${ag}`);
    }

    // Universal traps still blocked under pro
    const proTraps = [
      { subagent_type: "implementer", model: "opus", effort: "low", prompt: "Debug production deadlock" },
      { subagent_type: "builder", model: "sonnet", effort: "max", prompt: "Implement OAuth middleware" },
      { subagent_type: "locator", model: "haiku", effort: "low", prompt: "Search all packages for deprecated calls" },
      { subagent_type: "digester", model: "haiku", effort: "medium", prompt: "Digest entire auth codebase for edge cases" },
    ];
    for (let i = 0; i < proTraps.length; i++) {
      const bad = runHook(
        "PreToolUse",
        { session_id: `t3-3way-pro-bad-${i}`, tool_name: "Agent", tool_input: proTraps[i] },
        { env: { MODEL_ROUTER_PROFILE: "pro" } }
      );
      assertHookDenied(bad, null, `pro profile must still deny universal trap #${i + 1}`);
    }
  },
});

registerTest({
  id: "T3-F8F7F10-05",
  tier: 3,
  features: ["F8", "F7", "F10"],
  title: "package-skill.js acts as multi-surface release gate independently catching standalone, agent, and plugin-skill faults",
  fn() {
    withRepoSandbox((sb) => {
      const pkg = sb.resolve("tools/package-skill.js");
      assert(fs.existsSync(pkg), "tools/package-skill.js missing in sandbox");

      // Unmutated baseline passes and produces valid ZIP
      const zipPath = sb.resolve("out.zip");
      const base = runCli(pkg, ["--check", "--out", zipPath], { cwd: sb.root });
      assertExitZero(base, "Baseline package-skill.js --check --out must exit 0");
      assertSkillZipStructure(readZipArchive(zipPath), "model-router");

      // Fault 1: standalone extra key
      const origStandalone = sb.read("skill/model-router/SKILL.md");
      mutateFrontmatter(sb, "skill/model-router/SKILL.md", (y) => `${y}\nversion: "1.1.0"`);
      assertExitNonZero(runCli(pkg, ["--check"], { cwd: sb.root }), "Fault 1 (standalone extra key) must fail");
      sb.write("skill/model-router/SKILL.md", origStandalone);

      // Fault 2: runner.md missing autoCompactWindow
      const origRunner = sb.read("plugins/model-router/agents/runner.md");
      mutateFrontmatter(sb, "plugins/model-router/agents/runner.md", (y) =>
        setYamlTopLevelKey(y, "autoCompactWindow", null)
      );
      assertExitNonZero(runCli(pkg, ["--check"], { cwd: sb.root }), "Fault 2 (runner.md missing autoCompactWindow) must fail");
      sb.write("plugins/model-router/agents/runner.md", origRunner);

      // Fault 3: plugin skill >1,536 listing chars
      const pluginRel = "plugins/model-router/skills/model-router/SKILL.md";
      const origPlugin = sb.read(pluginRel);
      const d = "Auto-routes Claude Code tasks.";
      const w = "u".repeat(1537 - d.length);
      mutateFrontmatter(sb, pluginRel, (y) => {
        let out = setYamlTopLevelKey(y, "description", `description: ${JSON.stringify(d)}`);
        out = setYamlTopLevelKey(out, "when_to_use", `when_to_use: ${JSON.stringify(w)}`);
        return out;
      });
      assertExitNonZero(runCli(pkg, ["--check"], { cwd: sb.root }), "Fault 3 (plugin skill 1537 listing chars) must fail");
      sb.write(pluginRel, origPlugin);
    });
  },
});

registerTest({
  id: "T3-F9F13-06",
  tier: 3,
  features: ["F9", "F13"],
  title: "Build pipeline, v1.2.0 release manifests, 6-hook wiring, and unit hook suite stay mutually consistent",
  fn() {
    assertExitZero(runCli(BUILD_SCRIPT, ["--check"]), "tools/build.js --check failed");

    const pj = readRepoJson("plugins/model-router/.claude-plugin/plugin.json");
    const mkt = readRepoJson(".claude-plugin/marketplace.json");
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assertEqual(pj.version, "1.2.0", "plugin.json version");
    assertEqual(policy.version, "1.2.0", "policy.json version");
    const mktVers = getMarketplaceVersions(mkt);
    assertGte(mktVers.length, 1, "marketplace.json missing version");
    for (const v of mktVers) assertEqual(v.value, "1.2.0", `marketplace.json ${v.path}`);

    const hj = readRepoJson("plugins/model-router/hooks/hooks.json");
    assertEqual(Object.keys(hj.hooks || {}).length, 6, "hooks.json must register 6 hooks");

    const hookTests = withTempDir("mmr-e2e-hooks-", (tmpDir) =>
      runCli("bench/hooks/test_hooks.js", [], {
        timeout: 120000,
        env: { TMPDIR: tmpDir, HOME: tmpDir },
      })
    );
    assertExitZero(hookTests, "bench/hooks/test_hooks.js must pass 100%");
  },
});

registerTest({
  id: "T3-F11F5F12-07",
  tier: 3,
  features: ["F11", "F5", "F12"],
  title: "Router self-consistency: every non-null delegate of the class rows is ALLOWED by PreToolUse",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const agentsMap = getAgentsMap(policy);
    const prompts = [
      ["lookup", "List every file under src/ that imports zod and print line numbers"],
      ["debug", "Run pytest tests/unit and report exact failing test names and exit code"],
      ["edit", "Migrate the 3 date formatting utilities in src/utils from moment to date-fns"],
      ["digest", "Audit our entire 450k-token monorepo auth and billing layer to find missing edge cases"],
      ["architecture", "Design the foundational architecture for a distributed event-driven system and implement the core engine"],
      ["review", "Review this checkout pull request diff for race conditions and authorization bypasses"],
      ["implement", "Implement the export feature from docs/spec.md"],
    ];

    let delegatesTested = 0;
    for (let i = 0; i < prompts.length; i++) {
      const [cls, p] = prompts[i];
      const raw = routeClass(cls, { profile: "max", policy });
      const out = Object.assign({}, raw, { delegate: raw.delegate || raw.verify_delegate });
      normalizeClassification(out, policy);
      if (out.delegate) {
        const ag = agentsMap[out.delegate];
        assert(ag, `class row recommended unknown delegate "${out.delegate}"`);
        const res = runHook("PreToolUse", {
          session_id: `t3-selfcons-${i}`,
          tool_name: "Agent",
          tool_input: {
            subagent_type: `model-router:${out.delegate}`,
            model: ag.model,
            effort: ag.effort,
            prompt: p,
          },
        });
        assertHookAllowed(
          res,
          `Self-consistency violation: the class row recommended delegate "${out.delegate}" (${ag.model}/${ag.effort}) for "${p}", but PreToolUse DENIED it`
        );
        delegatesTested++;
      }
    }
    assertGte(delegatesTested, 4, `Expected >= 4 prompts to return non-null delegates (got ${delegatesTested})`);
  },
});

registerTest({
  id: "T3-F8F9-08",
  tier: 3,
  features: ["F8", "F9"],
  title: "Clean-slate build.js -> package-skill.js roundtrip regenerates deleted artifacts into a valid Anthropic ZIP",
  fn() {
    withRepoSandbox((sb) => {
      const buildScript = sb.resolve("tools/build.js");
      const pkgScript = sb.resolve("tools/package-skill.js");
      assert(fs.existsSync(pkgScript), "tools/package-skill.js missing in sandbox");

      sb.remove("skill/model-router/SKILL.md");
      sb.remove("plugins/model-router/scripts/policy.json");
      assert(!sb.exists("skill/model-router/SKILL.md"), "SKILL.md should be deleted before clean rebuild");
      assert(!sb.exists("plugins/model-router/scripts/policy.json"), "policy.json should be deleted before clean rebuild");

      const bRes = runCli(buildScript, [], { cwd: sb.root });
      assertExitZero(bRes, "Clean-slate tools/build.js failed");
      assert(sb.exists("skill/model-router/SKILL.md"), "build.js did not regenerate skill/model-router/SKILL.md");
      assert(sb.exists("plugins/model-router/scripts/policy.json"), "build.js did not regenerate policy.json");

      const zipPath = sb.resolve("fresh.zip");
      const pRes = runCli(pkgScript, ["--check", "--out", zipPath], { cwd: sb.root });
      assertExitZero(pRes, "package-skill.js --check --out failed on freshly built outputs");

      const zip = readZipArchive(zipPath);
      assertSkillZipStructure(zip, "model-router");
      assertStandaloneSkillFrontmatter(zip.readText("model-router/SKILL.md"), "model-router");
    });
  },
});

registerTest({
  id: "T3-F11F3F12-09",
  tier: 3,
  features: ["F11", "F3", "F12"],
  title: "Precedence: the risky floor and the effort traps override casual user-named 'low effort' / 'max effort' cues",
  fn() {
    const prompt = "low effort is fine: drop the production payments table and migrate user auth keys";
    assertEqual(riskCheck(prompt).risky, true, "risk tripwire must flag the production drop despite 'low effort'");
    const out = routeClass("risky", { profile: "max", effort: "low" });
    assert(Boolean(out.risky), "Must stay risky despite 'low effort'");
    assertEqual(out.model, "opus", "Risky work must stay on opus");
    assertIncludes(["high", "xhigh"], out.effort, `Risky work must not step down to ${out.effort}`);

    const lowDbg = runHook("PreToolUse", {
      session_id: "t3-prec-1",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "implementer",
        model: "opus",
        effort: "low",
        prompt: "low effort please: debug race condition in worker",
      },
    });
    assertHookDenied(lowDbg, /opus|low|medium|high/i, "Casual 'low effort please' must NOT bypass Opus·low guard");

    const maxCode = runHook("PreToolUse", {
      session_id: "t3-prec-2",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "architect",
        model: "fable",
        effort: "max",
        prompt: "max effort please: code the payment parser",
      },
    });
    assertHookDenied(maxCode, /fable|max|xhigh|high|regress/i, "Casual 'max effort please' must NOT bypass Fable·max coding guard");
  },
});
