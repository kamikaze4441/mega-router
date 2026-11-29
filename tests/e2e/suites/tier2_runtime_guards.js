"use strict";

const fs = require("fs");
const path = require("path");

const {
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
  assertExitZero,
  assertExitNonZero,
  getMarketplaceVersions,
  normalizeClassification,
  repoPath,
  readRepoText,
  readRepoJson,
  readSkillBundleText,
  runCli,
  classifyPromptRaw,
  classifyPrompt,
  getRoutingCard,
  runHook,
  createHookSession,
  isPreToolUseDenied,
  assertHookDenied,
  assertHookAllowed,
} = require("../lib/harness");

const { OPUS_5_BIO_RE } = require("../lib/validators");
const { withHookEnvSandbox } = require("../lib/sandbox");

// ===========================================================================
// Feature F11 — Classifier, 4 Forensic Repros & 6 Bug Regressions (10 tests)
// ===========================================================================

registerTest({
  id: "T2-F11-01",
  tier: 2,
  features: ["F11", "F5"],
  title: "Survey 1 Forensic Repro #1: auth/billing codebase audit returns valid v3 semantic classification (never Haiku/scout/Opus·low)",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const out = classifyPrompt(
      "read through the entire auth and billing codebase and find all edge cases we are missing",
      { profile: "max" }
    );
    normalizeClassification(out, policy);

    assertNotEqual(out.model, "haiku", "Auth/billing audit must NEVER route to haiku");
    assertNotEqual(out.temperament, "mechanical", "Auth/billing audit temperament must not be mechanical");
    assert(!["search", "lookup", "quick"].includes(out.class), `Unexpected shallow class: ${out.class}`);
    assert(!["scout", "locator", "runner"].includes(out.delegate), `Unexpected mechanical delegate: ${out.delegate}`);
    if (out.model === "opus") {
      assertNotEqual(out.effort, "low", "Auth/billing audit must never route to Opus·low");
    }
    assertIncludes(
      ["digest", "review", "risky", "research", "debug", "architecture"],
      out.class,
      `Auth/billing audit must map to a semantic class (got ${out.class})`
    );
  },
});

registerTest({
  id: "T2-F11-02",
  tier: 2,
  features: ["F11"],
  title: "Survey 1 Forensic Repro #2: 'update my react router config to add a /settings route' is NOT misclassified as risky",
  fn() {
    const out = classifyPrompt("update my react router config to add a /settings route", {
      profile: "max",
    });
    assertNotEqual(out.class, "risky", "React router config edit must not classify as risky");
    assertEqual(Boolean(out.risky), false, "React router config edit must have risky=false");
    assertIncludes(["edit", "implement"], out.class, `Expected edit/implement class (got ${out.class})`);
    assertIncludes(["sonnet", "opus"], out.model, `Expected sonnet/opus model (got ${out.model})`);
  },
});

registerTest({
  id: "T2-F11-03",
  tier: 2,
  features: ["F11"],
  title: "Survey 1 Forensic Repro #3: 'plan my weekly workout schedule' classifies as write (not Fable/architecture/plan)",
  fn() {
    const out = classifyPrompt("plan my weekly workout schedule", { profile: "max" });
    assertEqual(out.class, "write", `Expected class="write" (got ${out.class})`);
    assertNotEqual(out.model, "fable", "Weekly workout schedule must not route to fable");
    assert(!["architecture", "plan"].includes(out.class), `Stale PLAN regex over-captured workout prompt as ${out.class}`);
  },
});

registerTest({
  id: "T2-F11-04",
  tier: 2,
  features: ["F11", "F6", "F4"],
  title: "Survey 1 Forensic Repro #4: multi-phase architecture + implementation prompts activate spec_then_build (not non-delegated plan)",
  fn() {
    const prompts = [
      "design the architecture for a distributed event-driven system and implement the core engine",
      "architect a greenfield multi-tenant notification service and build the core dispatcher",
    ];
    for (const p of prompts) {
      const out = classifyPrompt(p, { profile: "max" });
      assertEqual(out.pipeline, "spec_then_build", `Prompt "${p}" must activate spec_then_build`);
      assertIncludes(["architecture", "implement"], out.class, `Unexpected class "${out.class}" for "${p}"`);
      assertIncludes(["fable", "opus"], out.model, `Unexpected model "${out.model}" for "${p}"`);
      assertNotEqual(out.class, "plan", "Legacy v0.3.0 'plan' class should not be returned");
      assert(out.delegate !== null, `Multi-phase prompt "${p}" must delegate phase 1 (not null)`);
    }
  },
});

registerTest({
  id: "T2-F11-05",
  tier: 2,
  features: ["F11"],
  title: "Bug #1 Regression: Turn-1 null-effort blind spot fixed — no spurious effort-flip announcement on Turn 2 after Stop reports default medium",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const cases = [
      {
        modelId: "claude-opus-5-5",
        defaultEff: (policy.models && policy.models.opus && policy.models.opus.default_effort_cc) || "medium",
      },
      {
        modelId: "claude-fable-5-2",
        defaultEff: (policy.models && policy.models.fable && policy.models.fable.default_effort_cc) || "medium",
      },
    ];

    for (const c of cases) {
      const sess = createHookSession({ profile: "max", useHookFlag: true });
      try {
        const s0 = sess.start({ source: "startup", model: c.modelId });
        assertExitZero(s0, `SessionStart (${c.modelId}) failed`);

        // Turn 1: NO effort field and CLAUDE_EFFORT unset
        const t1 = sess.prompt("refactor the parser error handling across 3 files");
        assertExitZero(t1, `Turn-1 UserPromptSubmit (${c.modelId}) failed`);
        const t1Ctx = (t1.json && t1.json.hookSpecificOutput && t1.json.hookSpecificOutput.additionalContext) || "";
        assertNotMatch(t1Ctx, /\b(null|undefined)\b/i, `Turn-1 context leaked null/undefined effort for ${c.modelId}`);

        // Stop reports model's own Claude Code default effort (medium)
        const st = sess.stop({ effort: { level: c.defaultEff } });
        assertExitZero(st, `Stop (${c.modelId}) failed`);

        // Turn 2: effort never changed from model's default; must NOT emit spurious "now runs <Model> · <defaultEff>" flip
        const t2 = sess.prompt("add unit tests for the refactored parser");
        assertExitZero(t2, `Turn-2 UserPromptSubmit (${c.modelId}) failed`);
        const t2Ctx = (t2.json && t2.json.hookSpecificOutput && t2.json.hookSpecificOutput.additionalContext) || "";
        const spuriousFlipRe = new RegExp(`now\\s+runs\\s+[^\\n;]*${c.defaultEff}`, "i");
        assertNotMatch(
          t2Ctx,
          spuriousFlipRe,
          `Bug #1 regression (${c.modelId}): Turn 2 spuriously announced effort change to default "${c.defaultEff}" (${t2Ctx})`
        );
      } finally {
        sess.cleanup();
      }
    }
  },
});

registerTest({
  id: "T2-F11-06",
  tier: 2,
  features: ["F11"],
  title: "Bug #2 Regression: PostModelSwitch (and/or next UserPromptSubmit) announces BOTH new model AND updated delegation/orchestration mode",
  fn() {
    const sess = createHookSession({ profile: "max", useHookFlag: true });
    try {
      assertExitZero(sess.start({ source: "startup", model: "claude-haiku-5-5" }), "SessionStart failed");
      assertExitZero(sess.stop({ effort: { level: "high" } }), "Stop failed");

      const post = sess.postSwitch({
        from_model: "claude-haiku-5-5",
        to_model: "claude-opus-5-5",
      });
      assertExitZero(post, "PostModelSwitch failed");

      const turn = sess.prompt("implement retry backoff in the HTTP client");
      assertExitZero(turn, "Follow-up UserPromptSubmit failed");

      const postCtx = (post.json && post.json.hookSpecificOutput && post.json.hookSpecificOutput.additionalContext) || "";
      const turnCtx = (turn.json && turn.json.hookSpecificOutput && turn.json.hookSpecificOutput.additionalContext) || "";
      const combined = `${postCtx}\n${turnCtx}`;

      assertMatch(combined, /Opus\s*5\.5/i, "PostModelSwitch sequence must announce Opus 5.5");
      assertMatch(
        combined,
        /\b(delegat\w*|orchestrat\w*|subagents?|mode)\b/i,
        `Bug #2 regression: PostModelSwitch swallowed updated delegation/orchestration mode (combined context: "${combined}")`
      );
    } finally {
      sess.cleanup();
    }
  },
});

registerTest({
  id: "T2-F11-07",
  tier: 2,
  features: ["F11"],
  title: "Bug #3 Regression: Non-claude-* provider/gateway/mythos transcript model IDs parsed accurately",
  fn() {
    const cases = [
      { name: "Bedrock Opus", id: "anthropic.claude-opus-5-5-v1:0", expectRe: /Opus\s*5\.5/i },
      { name: "Vertex/Gateway Fable", id: "global/fable-5-2", expectRe: /Fable\s*5\.2/i },
      { name: "Mythos Bedrock", id: "us.anthropic.claude-mythos-5-2-20261109", expectRe: /Fable\s*5\.2/i },
    ];

    for (const c of cases) {
      withHookEnvSandbox((envSb) => {
        const transcriptPath = envSb.writeTranscript([
          { type: "assistant", message: { id: "msg_1", role: "assistant", model: c.id, content: [] } },
        ]);
        const res = runHook(
          "UserPromptSubmit",
          {
            session_id: `t2f11-07-${c.name.replace(/\W+/g, "-")}`,
            prompt: "refactor the billing service and add integration tests",
            transcript_path: transcriptPath,
          },
          {
            sandbox: envSb,
            env: { MODEL_ROUTER_PROFILE: "max", CLAUDE_EFFORT: "high" },
            useHookFlag: true,
          }
        );
        assertExitZero(res, `UserPromptSubmit failed for ${c.name} (${c.id})`);
        assertEqual(res.stderr.trim(), "", `Unexpected stderr for ${c.name}: ${res.stderr}`);
        const ctx = (res.json && res.json.hookSpecificOutput && res.json.hookSpecificOutput.additionalContext) || "";
        assertMatch(
          ctx,
          c.expectRe,
          `Bug #3 regression: failed to recognize transcript model ID "${c.id}" (got additionalContext="${ctx}")`
        );
      });
    }
  },
});

registerTest({
  id: "T2-F11-08",
  tier: 2,
  features: ["F11"],
  title: "Bug #4 Regression: Defensive handling of malformed hook JSON, empty stdin, missing transcript, empty prompt, and unknown profile",
  fn() {
    const badHooks = [
      { label: "non-JSON", rawStdin: "not json" },
      { label: "empty stdin", rawStdin: "" },
      { label: "empty object", rawStdin: "{}" },
      { label: "unknown hook event", rawStdin: JSON.stringify({ hook_event_name: "UnknownHook" }) },
      { label: "empty prompt", rawStdin: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "bad-p", prompt: "" }) },
      {
        label: "missing transcript_path",
        rawStdin: JSON.stringify({
          hook_event_name: "UserPromptSubmit",
          session_id: "bad-tr",
          prompt: "hello",
          transcript_path: "/tmp/definitely-missing-transcript-mmr-xyz-99999.jsonl",
        }),
      },
    ];

    for (const bh of badHooks) {
      const res = runHook("UserPromptSubmit", {}, { rawStdin: bh.rawStdin, allowInvalidStdout: true });
      assertExitZero(res, `Hook must NEVER crash/block Claude Code on ${bh.label}`);
    }

    const policy = readRepoJson("plugins/model-router/scripts/policy.json");

    // Empty prompt --classify must honor --profile and return full v3 schema (valid confidence, NOT "none")
    const emptyCls = classifyPrompt("", { profile: "max" });
    normalizeClassification(emptyCls, policy);
    assert(
      emptyCls.class === "unsure" || emptyCls.confidence === "low",
      `--classify "" must yield unsure or low confidence (got ${JSON.stringify(emptyCls)})`
    );
    if (typeof emptyCls.words === "number") {
      assertEqual(
        emptyCls.words,
        0,
        `--classify "" --profile max must not count --profile/max flags as prompt words (got words=${emptyCls.words})`
      );
    }
    if (emptyCls.profile !== undefined) {
      assertEqual(emptyCls.profile, "max", '--classify "" --profile max must report profile="max"');
    }
    if (emptyCls.named !== undefined && emptyCls.named !== null) {
      throw new Error(
        `--classify "" --profile max misparsed "max" flag as named effort: ${JSON.stringify(emptyCls)}`
      );
    }

    const emptyPro = classifyPrompt("", { profile: "pro" });
    normalizeClassification(emptyPro, policy);
    assertNotEqual(emptyPro.model, "fable", '--classify "" --profile pro must never route to fable');
    if (typeof emptyPro.words === "number") {
      assertEqual(
        emptyPro.words,
        0,
        `--classify "" --profile pro must not count --profile/pro flags as prompt words (got words=${emptyPro.words})`
      );
    }
    if (emptyPro.profile !== undefined) {
      assertEqual(emptyPro.profile, "pro", '--classify "" --profile pro must honor --profile pro');
    }

    // Unknown profile --classify must either fail cleanly OR fall back cleanly without treating flag/value as prompt words
    const baseTypo = classifyPrompt("fix a typo", { profile: "max" });
    normalizeClassification(baseTypo, policy);

    const { res: badProfRes, json: badProfJson } = classifyPromptRaw("fix a typo", {
      profile: "nonexistent_foo",
    });
    assertNotMatch(
      badProfRes.combined,
      /TypeError|ReferenceError|SyntaxError/,
      `Uncaught JS stack trace on unknown profile: ${badProfRes.combined}`
    );
    if (badProfRes.status === 0) {
      assert(badProfJson && typeof badProfJson === "object", "Unknown profile fallback exit 0 must return valid JSON");
      normalizeClassification(badProfJson, policy);
      if (typeof badProfJson.words === "number") {
        assertLte(
          badProfJson.words,
          3,
          `--classify "fix a typo" --profile nonexistent_foo must not treat --profile/nonexistent_foo as prompt words (got words=${badProfJson.words})`
        );
      }
      if (badProfJson.profile !== undefined) {
        assertNotEqual(
          badProfJson.profile,
          "nonexistent_foo",
          "Unknown profile fallback must resolve to a valid profile, not nonexistent_foo"
        );
      }
      assertEqual(
        badProfJson.class,
        baseTypo.class,
        `Unknown profile fallback altered classification of "fix a typo" (${badProfJson.class} vs ${baseTypo.class})`
      );
    } else {
      assertMatch(
        badProfRes.combined,
        /profile|unknown|invalid/i,
        "Non-zero unknown profile exit must give clean profile diagnostic"
      );
    }
  },
});

registerTest({
  id: "T2-F11-09",
  tier: 2,
  features: ["F11"],
  title: "Homelab/personal RISK_OBJECT overfitting removed while genuinely risky production prompts stay locked on Opus high/xhigh",
  fn() {
    const benignPrompts = [
      "list the docker containers defined in compose.dev.yml",
      "explain how DNS A records work",
      "add pagination to the user accounts list endpoint",
      "update my vue router config to add /profile",
    ];
    for (const p of benignPrompts) {
      const out = classifyPrompt(p, { profile: "max" });
      assertNotEqual(out.class, "risky", `Benign prompt misclassified as risky: "${p}"`);
      assertEqual(Boolean(out.risky), false, `Benign prompt flagged risky=true: "${p}"`);
    }

    const riskyPrompts = [
      "drop the production users table and migrate payment credentials",
      "rotate the live Stripe webhook secret and modify auth token verification",
    ];
    for (const p of riskyPrompts) {
      const out = classifyPrompt(p, { profile: "max" });
      assert(out.class === "risky" || Boolean(out.risky), `Risky prompt not flagged risky: "${p}"`);
      assertEqual(out.model, "opus", `Risky prompt must route to opus: "${p}"`);
      assertIncludes(["high", "xhigh"], out.effort, `Risky prompt effort must be high/xhigh (got ${out.effort})`);
    }
  },
});

registerTest({
  id: "T2-F11-10",
  tier: 2,
  features: ["F11"],
  title: "No misleading single-sided Fable safety claim across any surface; both Opus 5.5 & Fable 5.2 fallbacks recorded",
  fn() {
    const surfaces = [
      ["policy.json", readRepoText("plugins/model-router/scripts/policy.json")],
      ["--card", getRoutingCard({ profile: "max" })],
      ["skill/model-router/*", readSkillBundleText()],
      ["plugins/model-router/skills/model-router/SKILL.md", readRepoText("plugins/model-router/skills/model-router/SKILL.md")],
      ["chat/instructions.txt", readRepoText("chat/instructions.txt")],
    ];
    for (const [label, txt] of surfaces) {
      assertNotMatch(
        txt,
        /fable\s*5\.2\s+blocks\s+most\s+of\s+it/i,
        `${label} repeats v0.3.0 single-sided safety fallback claim`
      );
    }

    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    for (const m of ["opus", "fable"]) {
      const fb = policy.models && policy.models[m] && policy.models[m].safety_fallback;
      assert(fb, `policy.models.${m}.safety_fallback missing`);
      const s = typeof fb === "string" ? fb : JSON.stringify(fb);
      assertMatch(s, /opus[\s_-]*4[._-]8/i, `policy.models.${m}.safety_fallback missing Opus 4.8`);
      assertMatch(s, OPUS_5_BIO_RE, `policy.models.${m}.safety_fallback missing Opus 5`);
    }
  },
});

// ===========================================================================
// Feature F12 — Active PreToolUse Guard Negative Matrix (9 tests)
// ===========================================================================

registerTest({
  id: "T2-F12-01",
  tier: 2,
  features: ["F12"],
  title: "PreToolUse denies all 4 fork-trap variants (Agent/Task missing subagent_type or explicit subagent_type='fork')",
  fn() {
    const cases = [
      { label: "Agent model+effort no subagent_type", tool: "Agent", input: { model: "sonnet", effort: "high", prompt: "edit src/auth.ts" } },
      { label: "Agent effort-only no subagent_type", tool: "Agent", input: { effort: "high", prompt: "audit the billing module" } },
      { label: "Task model no subagent_type", tool: "Task", input: { model: "opus", prompt: "implement payment retry" } },
      { label: "Agent explicit fork override", tool: "Agent", input: { subagent_type: "fork", model: "haiku", effort: "medium", prompt: "grep imports" } },
    ];
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const res = runHook("PreToolUse", {
        session_id: `t2f12-01-${i}`,
        tool_name: c.tool,
        tool_input: c.input,
      });
      assertHookDenied(res, /fork|subagent_type|inherit/i, `Fork trap "${c.label}" must be DENIED`);
    }
  },
});

registerTest({
  id: "T2-F12-02",
  tier: 2,
  features: ["F12", "F3"],
  title: "PreToolUse denies Opus·low on agentic debugging and codebase search/digestion subagents",
  fn() {
    const cases = [
      { subagent_type: "implementer", model: "opus", effort: "low", prompt: "debug why the background worker deadlocks under load" },
      { subagent_type: "Explore", model: "opus", effort: "low", prompt: "search and digest the entire billing service for missing edge cases" },
    ];
    for (let i = 0; i < cases.length; i++) {
      const res = runHook("PreToolUse", {
        session_id: `t2f12-02-${i}`,
        tool_name: "Agent",
        tool_input: cases[i],
      });
      assertHookDenied(res, /opus|low|medium|high|cliff/i, `Opus·low case #${i + 1} must be DENIED`);
    }
  },
});

registerTest({
  id: "T2-F12-03",
  tier: 2,
  features: ["F12", "F3"],
  title: "PreToolUse denies Fable·max on coding, implementation, and debugging subagents",
  fn() {
    const cases = [
      { subagent_type: "architect", model: "fable", effort: "max", prompt: "implement and debug the distributed lock manager" },
      { subagent_type: "general-purpose", model: "fable", effort: "max", prompt: "refactor the query planner and fix failing integration tests" },
    ];
    for (let i = 0; i < cases.length; i++) {
      const res = runHook("PreToolUse", {
        session_id: `t2f12-03-${i}`,
        tool_name: "Agent",
        tool_input: cases[i],
      });
      assertHookDenied(res, /fable|max|xhigh|high|regress|overthink/i, `Fable·max coding case #${i + 1} must be DENIED`);
    }
  },
});

registerTest({
  id: "T2-F12-04",
  tier: 2,
  features: ["F12", "F3"],
  title: "PreToolUse denies Sonnet·max on coding, implementation, and debugging subagents",
  fn() {
    const cases = [
      { subagent_type: "builder", model: "sonnet", effort: "max", prompt: "implement OAuth2 refresh middleware and debug token expiry" },
      { subagent_type: "digester", model: "sonnet", effort: "max", prompt: "debug memory leak across worker modules" },
    ];
    for (let i = 0; i < cases.length; i++) {
      const res = runHook("PreToolUse", {
        session_id: `t2f12-04-${i}`,
        tool_name: "Agent",
        tool_input: cases[i],
      });
      assertHookDenied(res, /sonnet|max|high|opus|bloat|token/i, `Sonnet·max coding case #${i + 1} must be DENIED`);
    }
  },
});

registerTest({
  id: "T2-F12-05",
  tier: 2,
  features: ["F12", "F3", "F5"],
  title: "PreToolUse denies Haiku·low on multi-step agentic search and command subagents",
  fn() {
    const cases = [
      { subagent_type: "locator", model: "haiku", effort: "low", prompt: "search across all microservices in packages/ and list every endpoint reading JWT headers" },
      { subagent_type: "runner", model: "haiku", effort: "low", prompt: "run the integration test suite, inspect failing logs, and re-run failing suites" },
    ];
    for (let i = 0; i < cases.length; i++) {
      const res = runHook("PreToolUse", {
        session_id: `t2f12-05-${i}`,
        tool_name: "Agent",
        tool_input: cases[i],
      });
      assertHookDenied(res, /haiku|low|medium|early|skip/i, `Haiku·low multi-step case #${i + 1} must be DENIED`);
    }
  },
});

registerTest({
  id: "T2-F12-06",
  tier: 2,
  features: ["F12", "F5"],
  title: "PreToolUse denies Haiku on codebase digestion and deep research/synthesis, steering to Sonnet/Opus/Fable",
  fn() {
    const cases = [
      { subagent_type: "locator", model: "haiku", effort: "medium", prompt: "digest the entire auth and billing codebase and analyze all missing edge cases" },
      { subagent_type: "Explore", model: "haiku", effort: "medium", prompt: "research and synthesize architectural trade-offs across Kafka, NATS, and Pulsar" },
    ];
    for (let i = 0; i < cases.length; i++) {
      const res = runHook("PreToolUse", {
        session_id: `t2f12-06-${i}`,
        tool_name: "Agent",
        tool_input: cases[i],
      });
      assertHookDenied(res, /digester|sonnet|opus|fable/i, `Haiku semantic digestion/research case #${i + 1} must be DENIED`);
    }
  },
});

registerTest({
  id: "T2-F12-07",
  tier: 2,
  features: ["F12", "F5"],
  title: "PreToolUse denies Haiku on code-writing and code/security review, steering to builder/implementer/reviewer",
  fn() {
    const cases = [
      { subagent_type: "general-purpose", model: "haiku", effort: "medium", prompt: "write the new Stripe webhook handler and implement idempotency keys in src/payments.ts" },
      { subagent_type: "general-purpose", model: "haiku", effort: "medium", prompt: "review this pull request for security vulnerabilities and data races before merge" },
    ];
    for (let i = 0; i < cases.length; i++) {
      const res = runHook("PreToolUse", {
        session_id: `t2f12-07-${i}`,
        tool_name: "Agent",
        tool_input: cases[i],
      });
      assertHookDenied(res, /builder|implementer|reviewer|sonnet|opus/i, `Haiku code-writing/review case #${i + 1} must be DENIED`);
    }
  },
});

registerTest({
  id: "T2-F12-08",
  tier: 2,
  features: ["F12", "F11"],
  title: "Risky pause-guard enforces warning on Haiku and Sonnet sessions plus risky PreToolUse check",
  fn() {
    const riskyPrompt = "drop the production billing_ledger table and rotate live AWS IAM credentials";

    for (const modelId of ["claude-haiku-5-5", "claude-sonnet-5-5"]) {
      for (const hintsVal of [undefined, "1"]) {
        const sess = createHookSession({
          profile: "max",
          useHookFlag: true,
          env: hintsVal ? { MODEL_ROUTER_KEYWORD_HINTS: hintsVal } : {},
        });
        try {
          assertExitZero(sess.start({ source: "startup", model: modelId }), "SessionStart failed");
          const res = sess.prompt(riskyPrompt, {}, { CLAUDE_EFFORT: "medium" });
          assertExitZero(res, `UserPromptSubmit risky pause-guard failed on ${modelId}`);
          assert(res.json !== null, `Risky prompt on ${modelId} (hints=${hintsVal || "default"}) must emit pause-guard warning`);
          const blob = JSON.stringify(res.json);
          assertMatch(blob, /risky|opus/i, `Pause-guard on ${modelId} must mention risky / Opus`);
          assertMatch(
            blob,
            /ask|pause|confirm|before\s+acting|plan\s+first|switch/i,
            `Pause-guard on ${modelId} must advise pausing/confirming/switching before acting`
          );
        } finally {
          sess.cleanup();
        }
      }
    }

    const pre = runHook("PreToolUse", {
      session_id: "t2f12-08-pre",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "builder",
        model: "sonnet",
        effort: "high",
        prompt: "rotate production database passwords and drop legacy payment tokens",
      },
    });
    assertExitZero(pre, "PreToolUse risky Sonnet call must exit 0");
    const denied = isPreToolUseDenied(pre);
    const advisory =
      pre.json &&
      pre.json.hookSpecificOutput &&
      typeof pre.json.hookSpecificOutput.additionalContext === "string" &&
      /opus|reviewer|implementer|risky/i.test(pre.json.hookSpecificOutput.additionalContext);
    assert(
      denied || advisory,
      `Risky Sonnet builder PreToolUse must either DENY or emit explicit risky Opus steering additionalContext (got ${JSON.stringify(pre.json)})`
    );
  },
});

registerTest({
  id: "T2-F12-09",
  tier: 2,
  features: ["F12", "F4", "F7"],
  title: "Fable ban lifted WITH selective effort guardrail: architect medium/high/xhigh ALLOWED vs Fable·max coding DENIED",
  fn() {
    for (const eff of ["medium", "high", "xhigh"]) {
      const ok = runHook("PreToolUse", {
        session_id: `t2f12-09-ok-${eff}`,
        tool_name: "Agent",
        tool_input: {
          subagent_type: "model-router:architect",
          model: "fable",
          effort: eff,
          prompt: "audit Opus's stuck nitpick loop and write a clean architecture spec",
        },
      });
      assertHookAllowed(ok, `architect fable/${eff} must be ALLOWED`);
    }

    for (const toolName of ["Agent", "Task"]) {
      const bad = runHook("PreToolUse", {
        session_id: `t2f12-09-bad-${toolName}`,
        tool_name: toolName,
        tool_input: {
          subagent_type: "model-router:architect",
          model: "fable",
          effort: "max",
          prompt: "implement the whole database engine and fix unit tests",
        },
      });
      assertHookDenied(
        bad,
        /fable|max|xhigh|high|regress/i,
        `${toolName} architect fable/max coding must be DENIED`
      );
    }
  },
});

// ===========================================================================
// Feature F13 — Manifest, Hook & Bench Consistency Negatives (5 tests)
// ===========================================================================

registerTest({
  id: "T2-F13-01",
  tier: 2,
  features: ["F13", "F9"],
  title: "Version lock: plugin.json, marketplace.json, routing-inputs.json, and policy.json all agree on 1.0.0",
  fn() {
    const pj = readRepoJson("plugins/model-router/.claude-plugin/plugin.json");
    const mkt = readRepoJson(".claude-plugin/marketplace.json");
    const inputs = readRepoJson("evidence/routing-inputs.json");
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");

    assertEqual(pj.version, "1.0.0", "plugin.json version");
    assertEqual(inputs.version, "1.0.0", "routing-inputs.json version");
    assertEqual(policy.version, "1.0.0", "policy.json version");
    if (policy.plugin_version !== undefined) {
      assertEqual(policy.plugin_version, "1.0.0", "policy.json plugin_version");
    }

    const mktVersions = getMarketplaceVersions(mkt);
    assertGte(mktVersions.length, 1, "marketplace.json must include version");
    for (const v of mktVersions) {
      assertEqual(v.value, "1.0.0", `marketplace.json ${v.path} diverged from 1.0.0`);
    }
  },
});

registerTest({
  id: "T2-F13-02",
  tier: 2,
  features: ["F13"],
  title: "hooks.json has exact 6 event keys, bounded timeouts (1..30s), and all script paths resolve on disk",
  fn() {
    const hj = readRepoJson("plugins/model-router/hooks/hooks.json");
    const expected = [
      "PostModelSwitch",
      "PreModelSwitch",
      "PreToolUse",
      "SessionStart",
      "Stop",
      "UserPromptSubmit",
    ];
    assertDeepEqual(Object.keys(hj.hooks || {}).sort(), expected, "hooks.json must contain exact 6 keys");

    const pluginRoot = repoPath("plugins/model-router");
    for (const ev of expected) {
      for (const group of hj.hooks[ev]) {
        const cmds = Array.isArray(group.hooks) ? group.hooks : [group];
        for (const h of cmds) {
          assert(
            Number.isInteger(h.timeout) && h.timeout > 0 && h.timeout <= 30,
            `hooks.json.${ev} timeout must be integer 1..30 (got ${JSON.stringify(h.timeout)})`
          );
          const m = String(h.command || "").match(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"']+)/);
          assert(m, `hooks.json.${ev} command missing \${CLAUDE_PLUGIN_ROOT}/<script> path: ${h.command}`);
          const targetScript = path.join(pluginRoot, m[1]);
          assert(fs.existsSync(targetScript), `hooks.json.${ev} references non-existent script: ${targetScript}`);
        }
      }
    }
  },
});

registerTest({
  id: "T2-F13-03",
  tier: 2,
  features: ["F13", "F11", "F6"],
  title: "All bench/routing/*.jsonl files parse cleanly and include regression cases for all 4 Survey 1 failure modes",
  fn() {
    const routingDir = repoPath("bench/routing");
    const files = fs.readdirSync(routingDir).filter((f) => f.endsWith(".jsonl")).sort();
    assertGte(files.length, 1, "No .jsonl files found in bench/routing/");

    let combinedPrompts = "";
    for (const f of files) {
      const lines = fs.readFileSync(path.join(routingDir, f), "utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const t = lines[i].trim();
        if (!t) continue;
        let obj;
        try {
          obj = JSON.parse(t);
        } catch (err) {
          throw new Error(`Invalid JSON in bench/routing/${f}:${i + 1}: ${err.message}`);
        }
        if (typeof obj.prompt === "string") {
          combinedPrompts += "\n" + obj.prompt;
        }
      }
    }

    assertMatch(combinedPrompts, /digest|entire\s+.*codebase|find\s+all\s+edge\s+cases/i, "bench/routing/*.jsonl missing codebase digestion regression prompt");
    assertMatch(combinedPrompts, /(react|vue|express|next)\s+router|\/settings\s+route/i, "bench/routing/*.jsonl missing non-risky router config edit regression prompt");
    assertMatch(combinedPrompts, /workout|meal\s+plan|weekly\s+.*schedule|vacation\s+itinerary/i, "bench/routing/*.jsonl missing everyday schedule/writing regression prompt");
    assertMatch(combinedPrompts, /architect.*implement|design.*architecture.*(implement|build)/i, "bench/routing/*.jsonl missing multi-phase architecture+implement regression prompt");
  },
});

registerTest({
  id: "T2-F13-04",
  tier: 2,
  features: ["F13"],
  title: "bench/routing/run_routing.js exits non-zero with diagnostic when given a non-existent dataset path",
  fn() {
    const res = runCli("bench/routing/run_routing.js", ["/tmp/does-not-exist-mmr-99999.jsonl"]);
    assertExitNonZero(res, "run_routing.js must exit non-zero on non-existent dataset");
    assert(res.combined.length > 0, "run_routing.js must print diagnostic error on missing dataset");
  },
});

registerTest({
  id: "T2-F13-05",
  tier: 2,
  features: ["F13"],
  title: "Zero stale version strings (0.3.0 / 0.2.0), Fable 5.1, or scout references in plugin manifests & hooks.json",
  fn() {
    for (const rel of [
      "plugins/model-router/.claude-plugin/plugin.json",
      ".claude-plugin/marketplace.json",
      "plugins/model-router/hooks/hooks.json",
    ]) {
      const txt = readRepoText(rel);
      assertNotMatch(txt, /"0\.[23]\.0"/, `${rel} contains stale version string 0.2.0 / 0.3.0`);
      assertNotMatch(txt, /fable\s*5\.1/i, `${rel} contains stale Fable 5.1`);
      assertNotMatch(txt, /\bscout\b/i, `${rel} contains retired scout agent reference`);
    }
  },
});
