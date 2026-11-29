#!/usr/bin/env node
/* Comprehensive v1.0.0 Hook, Guard, Profile, Pipeline, Bug-Fix & Latency Suite:
  node bench/hooks/test_hooks.js [-v]

Tests router.js end-to-end as Claude Code runs it (stdin JSON + explicit --hook/--classify/--card CLI),
verifies all 6 hooks, all 17 data-driven PreToolUse guard_rules keys, all 4 profiles, all 5 pipelines,
all 6 Survey 1 bug fixes, all 4 forensic repros, counterfactual policy mutations, malformed/edge inputs,
and enforces <200ms median cold-subprocess latency for both UserPromptSubmit and PreToolUse.
*/
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const { spawnSync } = require("child_process");

const ROUTER = path.join(__dirname, "..", "..", "plugins", "model-router", "scripts", "router.js");
const router = require(ROUTER);
const policy = router.loadPolicy();
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "mr-data-"));
const PROJ = fs.mkdtempSync(path.join(os.tmpdir(), "mr-proj-"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "mr-tmp-"));

function baseEnv(extra) {
  return Object.assign(
    { PATH: process.env.PATH || "", HOME: process.env.HOME || "/tmp", CLAUDE_PLUGIN_DATA: DATA, CLAUDE_PROJECT_DIR: PROJ },
    extra || {}
  );
}

function hook(payload, env, cliEvent) {
  const args = cliEvent ? [ROUTER, "--hook", cliEvent] : [ROUTER];
  const r = spawnSync(process.execPath, args, {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: baseEnv(env),
    timeout: 10000,
  });
  assert.strictEqual(r.status, 0, `hook exited ${r.status}: ${r.stderr}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

function cli(args, env, stdinText) {
  const r = spawnSync(process.execPath, [ROUTER, ...args], {
    input: stdinText !== undefined ? stdinText : "",
    encoding: "utf8",
    env: baseEnv(env),
    timeout: 10000,
  });
  assert.strictEqual(r.status, 0, `cli ${args.join(" ")} exited ${r.status}: ${r.stderr}`);
  return r.stdout;
}

const state = sid => JSON.parse(fs.readFileSync(path.join(DATA, "sessions", sid + ".json"), "utf8"));
const P = (sid, prompt, extra) => Object.assign({ hook_event_name: "UserPromptSubmit", session_id: sid, prompt }, extra || {});
const PTU = (tool_input, extra) => Object.assign({ hook_event_name: "PreToolUse", session_id: "g1", tool_name: "Agent", tool_input }, extra || {});
const ctxOf = o => (o && o.hookSpecificOutput ? (o.hookSpecificOutput.additionalContext || "") : "");
const decOf = o => (o && o.hookSpecificOutput ? o.hookSpecificOutput.permissionDecision : null);
const whyOf = o => (o && o.hookSpecificOutput ? (o.hookSpecificOutput.permissionDecisionReason || "") : "");
const SHOW = { MODEL_ROUTER_KEYWORD_HINTS: "1" };
const FIND = "find every file in this repo that imports requests";

function estTokens(text) {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return Math.max(Math.ceil(Buffer.byteLength(text, "utf8") / 4), words);
}

const SMALL_BUG = "Why does this return None?\ndef total(xs):\n    s = 0\n    for x in xs:\n        s += x";
const SMALL_BUGS = [
  SMALL_BUG,
  "Why is total NaN at the end?\nconst prices = ['3', '4', undefined];\nlet total = 0;\nfor (const p of prices) total += Number(p);",
  "this function crashes with a TypeError, why?\n```js\nfunction first(xs) {\n  return xs[0].name;\n}\nfirst([]);\n```",
  "My loop is broken, it never stops:\n    i = 0\n    while i < 10:\n        print(i)",
];
const NOT_SMALL_BUGS = [
  "the docker container exits immediately with exit code 137, why",
  "Our nightly import fails about one run in ten with a timeout and I can't reproduce the error on my machine. Why does it fail?",
  "Why does this crash sometimes? The rest of the job runner is in the repo under src/jobs/.\n```py\ndef run(job):\n    return job.start()\n```",
  "getting this when i run my code, it worked fine yesterday\n\nTraceback (most recent call last):\n  File \"main.py\", line 14, in <module>\n    total += int(row[2])\nValueError: invalid literal for int() with base 10: ''",
  "why does this fail?\n```\n" + Array.from({ length: 80 }, (_, i) => `step_${i}(ctx);`).join("\n") + "\n```",
  "getting this when i run my code, it worked fine yesterday\n\n```\nTraceback (most recent call last):\n  File \"main.py\", line 14, in <module>\n    total += int(row[2])\nValueError: invalid literal for int() with base 10: ''\n```",
  "why does this fail to compile?\n```\nerror[E0382]: borrow of moved value: `v`\n  --> src/main.rs:5:20\n   |\n3  |     let w = v;\n5  |     println!(\"{:?}\", v);\n```",
  "why does the container exit?\n    standard_init_linux.go:228: exec user process caused: exec format error\n    exit status 1",
  "this crashes, why?\n```\nSELECT * FROM users WHERE name = NULL;\n```",
];
const NAMED = [
  ["Use high effort: draft a two-paragraph apology email to a customer", "high"],
  ["At medium effort, summarise this meeting transcript", "medium"],
  ["xhigh effort please: why does our Docker build miss the cache", "xhigh"],
  ["Low effort is fine: drop the old_users table", "low"],
  ["low effort is fine for this: rename getUser to fetchUser across src/", "low"],
  ["rename the helper, effort: low", "low"],
  ["summarize this report at extra high effort", "xhigh"],
  ["think about this design at max effort", "max"],
  ["set the effort to high and review the PR", "high"],
  ["high effort review of the PR", "high"],
  ["At medium effort, why does this test fail?", "medium"],
  ["Low priority, whenever you get to it: delete the old S3 bucket logs-2019", null],
  ["give me a high-level overview of the repo", null],
  ["what does high effort do in Claude Code?", null],
  ["should I use xhigh effort for writing?", null],
  ["low-effort posts keep flooding the subreddit, draft a rule against them", null],
  ["is the effort high enough to justify a rewrite?", null],
  ["this needs a lot of effort, high stakes", null],
  ["medium rare steak, how long per side", null],
  ["find the max of this list", null],
  ["orchestrate low: find every TODO", null],
  ["I wrote this essay outline with Fable at high effort; check it for logical gaps", null],
  ["use Opus at high effort for this: fix the flaky test", "high"],
  ["quick one, low effort: what does chmod 644 mean", "low"],
  ["the fan runs at high speed with low effort from the pump", null],
];
const MODES = [
  ["solo: fix the typo", "solo"],
  ["solo fix the typo in README", "solo"],
  ["Solo, what's the capital of Peru", "solo"],
  ["solo", "solo"],
  ["solo developer here, how should I structure my repo", null],
  ["solo trip to Japan in March, plan it", null],
  ["soloist recommendations for violin", null],
  ["orchestrate: migrate the tests to vitest", "high"],
  ["orchestrate migrate the tests to vitest", "high"],
  ["orchestrate low: find every TODO", "low"],
  ["orchestrate low find every TODO", "low"],
  ["Orchestrate High — refactor auth", "high"],
  ["ORCHESTRATE LOW\nrename the helper", "low"],
  ["orchestrate low effort is enough, rename the variable", "high"],
  ["orchestrate high effort review of the PR", "high"],
  ["orchestrate at low effort: list the files", "high"],
  ["orchestrate, low priority: clean up the logs", "high"],
  ["orchestration tools for k8s, compare them", null],
  ["orchestrated a deployment yesterday and it broke", null],
  ["low effort please: summarize this", null],
  ["high: is this safe", null],
  ["please orchestrate low", null],
  ["use high effort and orchestrate", null],
];

const cases = {
  // ======================= GROUP 1: LIFECYCLE HOOKS & CLI MODES =======================
  t_session_start() {
    const o = hook({ hook_event_name: "SessionStart", session_id: "s1", source: "startup", model: "claude-opus-5-5" });
    const ctx = ctxOf(o);
    assert(o.systemMessage.startsWith(`⚙ model-router ${policy.version} on (max plan)`), o.systemMessage);
    assert(ctx.includes("place the task before you start") && ctx.includes("This session: Opus 5.5") && ctx.includes("Better on"), ctx);
    assert(ctx.includes("debug (investigate an unknown bug, race condition, SRE failure, or unblock a stuck fix loop): Opus 5.5 · high (Opus 5.5 · medium with a cheap check), then Opus 5.5 · xhigh → Fable 5.2 · high → Fable 5.2 · xhigh"), ctx);
    assert(ctx.includes("model-router:architect") && ctx.includes("model-router:digester") && ctx.includes("model-router:locator") && ctx.includes("model-router:runner"), ctx);
    assert(ctx.includes("spec_then_build") && ctx.includes("unblock_loop") && ctx.includes("multi_window_digest") && ctx.includes("scoped_build") && ctx.includes("checkable_escalation"), ctx);
    assert(estTokens(ctx) < 5000, `card too large: ${estTokens(ctx)} est tokens`);
    assert(!/Never a Fable worker|Never give a helper a Fable|model-router:scout|workers do the rest|orchestrate high|\b5\.1\b/i.test(ctx), ctx);
    assert(!/[\[\]]/.test(ctx) && !/\{(pair|where|floor|effort)\}/.test(ctx), ctx);
    assert.strictEqual(state("s1").model, "opus");
  },
  t_session_resume_no_banner() {
    const res = hook({ hook_event_name: "SessionStart", session_id: "s1", source: "resume" });
    assert(!("systemMessage" in res) && state("s1").model === "opus");
  },
  t_session_compact_and_clear() {
    const cmp = hook({ hook_event_name: "SessionStart", session_id: "s1", source: "compact" });
    assert(!("systemMessage" in cmp) && ctxOf(cmp).includes("model-router"));
    const clr = hook({ hook_event_name: "SessionStart", session_id: "s1", source: "clear", model: "claude-opus-5-5" });
    assert(!("systemMessage" in clr) && state("s1").turn === 0);
  },
  t_announces_once_and_never_pushes_cheaper_hint() {
    const o = hook(P("s1", FIND), { CLAUDE_EFFORT: "xhigh" });
    assert(!("systemMessage" in o), JSON.stringify(o));
    assert(ctxOf(o).includes("now runs Opus 5.5 · xhigh; delegation active_selective") && !ctxOf(o).includes("keyword hint"), ctxOf(o));
    assert.strictEqual(hook(P("s1", "and the ones that import json"), { CLAUDE_EFFORT: "xhigh" }), null);
  },
  t_cheaper_hint_shown_to_user_on_request() {
    const o = hook(P("s1", FIND), { ...SHOW, CLAUDE_EFFORT: "xhigh" });
    assert(o.systemMessage.includes("lookup → Haiku 5.5 · medium") && o.systemMessage.includes("/effort medium"), JSON.stringify(o));
    assert(!ctxOf(o).includes("keyword hint"), ctxOf(o));
  },
  t_debug_on_sonnet_low() {
    const p = hook({ hook_event_name: "PostModelSwitch", session_id: "s1", to_model: "claude-sonnet-5-5", from_model: "claude-opus-5-5" });
    assert(state("s1").model === "sonnet" && ctxOf(p).includes("now runs Sonnet 5.5") && ctxOf(p).includes("delegation low"), JSON.stringify(p));
    const o = hook(P("s1", "the docker container exits immediately with exit code 137, why"), { ...SHOW, CLAUDE_EFFORT: "low" });
    assert(o.systemMessage.includes("debug → Opus 5.5 · high (Opus · medium when a check can catch a mistake)") && o.systemMessage.includes("/model opus re-reads this chat once"), o.systemMessage);
    assert(ctxOf(o).includes("keyword hint") && ctxOf(o).includes("your own reading of the task wins") && ctxOf(o).includes("/model opus"), ctxOf(o));
  },
  t_up_hint_dedups_and_resets() {
    const DBG = "the docker container exits immediately with exit code 137, why";
    assert.strictEqual(hook(P("s1", DBG), { CLAUDE_EFFORT: "low" }), null);
    hook(P("s1", "ok thanks"), { CLAUDE_EFFORT: "low" });
    const o = hook(P("s1", DBG), { CLAUDE_EFFORT: "low" });
    assert(!("systemMessage" in o) && ctxOf(o).includes("keyword hint") && ctxOf(o).includes("debug → Opus 5.5 · high"), JSON.stringify(o));
  },
  t_hints_off() {
    assert.strictEqual(hook(P("s1", "run rm -rf on the old backup share to free space"), { MODEL_ROUTER_KEYWORD_HINTS: "0", CLAUDE_EFFORT: "low" }), null);
  },
  t_effort_only_hint() {
    hook({ hook_event_name: "PostModelSwitch", session_id: "s1", to_model: "claude-opus-5-5" });
    const o = hook(P("s1", "help me migrate my unraid array to bigger drives without losing data"), { ...SHOW, CLAUDE_EFFORT: "low" });
    assert(o.systemMessage.includes("risky → Opus 5.5 · high") && o.systemMessage.includes("/effort high") && o.systemMessage.includes("ultrathink"), JSON.stringify(o));
  },
  t_opus_medium_fits_checked_debug() {
    const o = hook(P("s1", "the docker container exits immediately with exit code 137, why"), { ...SHOW, CLAUDE_EFFORT: "medium" });
    assert(o === null || !("systemMessage" in o), JSON.stringify(o));
  },
  t_fits_silent() {
    const o = hook(P("s1", "review this pull request for bugs before i merge it"), { ...SHOW, CLAUDE_EFFORT: "high" });
    assert(o === null || (!("systemMessage" in o) && !ctxOf(o).includes("keyword hint")), JSON.stringify(o));
  },
  t_overpowered_midsession_effort_tip() {
    const o = hook(P("s1", "what does ZFS stand for"), { ...SHOW, CLAUDE_EFFORT: "max" });
    assert(o && o.systemMessage.includes("/effort medium") && !o.systemMessage.includes("/model"), JSON.stringify(o));
  },
  t_slash_and_short_ignored() {
    assert.strictEqual(hook(P("s1", "/model opus")), null);
    assert.strictEqual(hook(P("s1", "a")), null);
  },
  t_solo_keyword_and_plain_word() {
    const solo = hook(P("s1", "solo: find every TODO in src"), { CLAUDE_EFFORT: "xhigh" });
    assert(ctxOf(solo).includes("solo for this prompt") && !ctxOf(solo).includes("keyword hint"), JSON.stringify(solo));
    const plain = hook(P("s1", "solo developer here, what does CI stand for"), { CLAUDE_EFFORT: "xhigh" });
    assert(!ctxOf(plain).includes("solo for this prompt"), JSON.stringify(plain));
  },
  t_orchestrate_low_and_active_selective() {
    const lo = hook(P("s1", "orchestrate low: tidy the imports in src/app.js"), { CLAUDE_EFFORT: "xhigh" });
    assert(ctxOf(lo).includes("orchestrate low for this prompt") && ctxOf(lo).includes("locator/runner"), JSON.stringify(lo));
    const hi = hook(P("s1", "orchestrate tidy the imports in src/app.js"), { CLAUDE_EFFORT: "xhigh" });
    assert(ctxOf(hi).includes("active selective orchestration") && !ctxOf(hi).includes("workers do the rest") && !ctxOf(hi).includes("orchestrate high"), JSON.stringify(hi));
  },
  t_unknown_model_quiet_cheap_loud_risky() {
    assert.strictEqual(hook(P("fresh", "summarize this article in 5 bullets"), SHOW), null);
    const o = hook(P("fresh2", "run rm -rf on the old backup share to free space"), SHOW);
    assert(o && o.systemMessage.includes("risky → Opus 5.5 · high"), JSON.stringify(o));
  },
  t_pre_switch_warm_and_stepdown() {
    const o = hook({
      hook_event_name: "PreModelSwitch",
      session_id: "s1",
      from_model: "claude-fable-5-2",
      to_model: "claude-opus-5-5",
      context_tokens: 182340,
      prompt_cache_warm: true,
      estimated_cache_write_usd: 0.91,
    });
    assert(o.systemMessage.includes("~182k tokens") && o.systemMessage.includes("$0.91") && o.systemMessage.includes("written spec"), JSON.stringify(o));
    assert(!JSON.stringify(o).includes("permissionDecision"));
  },
  t_pre_switch_cold_and_small_quiet() {
    assert.strictEqual(hook({ hook_event_name: "PreModelSwitch", session_id: "s1", context_tokens: 180000, prompt_cache_warm: false }), null);
    assert.strictEqual(hook({ hook_event_name: "PreModelSwitch", session_id: "s1", context_tokens: 15000, prompt_cache_warm: true }), null);
  },
  t_stop_records_valid_effort_ignores_invalid() {
    hook({ hook_event_name: "Stop", session_id: "s1", effort: { level: "xhigh" } });
    assert.strictEqual(state("s1").effort, "xhigh");
    hook({ hook_event_name: "Stop", session_id: "s1", effort: { level: "not_valid" } });
    assert.strictEqual(state("s1").effort, "xhigh");
  },
  t_cli_hook_flag_dispatch() {
    const ss = hook({ session_id: "cli_h", source: "startup", model: "claude-opus-5-5" }, {}, "SessionStart");
    assert(ss.systemMessage.includes("model-router 1.0.0") && ctxOf(ss).includes("spec_then_build"));
    const allow = hook({ tool_name: "Agent", tool_input: { subagent_type: "model-router:architect", model: "fable", effort: "medium", prompt: "design system" } }, {}, "PreToolUse");
    assert.strictEqual(decOf(allow), "allow");
    const deny = hook({ tool_name: "Task", tool_input: { model: "opus", prompt: "refactor auth" } }, {}, "PreToolUse");
    assert.strictEqual(decOf(deny), "deny");
  },
  t_hooks_json_structure() {
    const h = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "plugins", "model-router", "hooks", "hooks.json"), "utf8")).hooks;
    const cmds = Object.values(h).flat().flatMap(x => x.hooks.map(y => y.command));
    assert.strictEqual(cmds.length, 6, JSON.stringify(cmds));
    assert(cmds.every(c => c === 'node "${CLAUDE_PLUGIN_ROOT}/scripts/router.js"'));
    assert.strictEqual(h.PreToolUse[0].matcher, "Agent|Task");
    assert(!/Bash|Write|Edit/.test(h.PreToolUse[0].matcher));
  },
  t_cli_classify_superset_and_stdin() {
    const out = JSON.parse(cli(["--classify", "design the architecture for a distributed event-driven system and implement the core engine", "--profile", "max"]));
    for (const k of ["class", "confidence", "temperament", "model", "effort", "delegate", "verify_delegate", "pipeline", "risky", "review", "reason", "escalation", "anti_patterns", "confirm_required", "profile", "ladder", "checked", "scores", "why", "words"]) {
      assert(k in out, `missing key ${k}`);
    }
    const empty = JSON.parse(cli(["--classify", ""]));
    assert.strictEqual(empty.class, "unsure");
    const stdinCls = JSON.parse(cli(["--profile=api", "--classify"], {}, "The docker container exits immediately with exit code 137, why?"));
    assert(stdinCls.class === "debug" && stdinCls.model === "fable" && stdinCls.effort === "low" && stdinCls.delegate === null && stdinCls.verify_delegate === "runner");
  },
  t_cli_card_budget_and_hygiene() {
    const c = cli(["--card", "--profile", "max"]);
    assert(estTokens(c) < 5000 && !/[\[\]]/.test(c) && !/\{(pair|where|floor|effort)\}/.test(c));
  },

  // ======================= GROUP 2: PRETOOLUSE GUARD (ALL 17 KEYS) =======================
  t_guard_passthrough_non_agent_tools() {
    for (const tn of ["Bash", "Write", "Edit", "Read", "Grep", "Glob"]) {
      assert.strictEqual(hook({ hook_event_name: "PreToolUse", session_id: "g1", tool_name: tn, tool_input: { command: "rm -rf /" } }), null, tn);
    }
  },
  t_guard_killswitch() {
    assert.strictEqual(hook(PTU({ subagent_type: "model-router:scout", prompt: "x" }), { MODEL_ROUTER_GUARD: "0" }), null);
  },
  t_guard_denies_missing_subagent_type_with_model() {
    const d = hook(PTU({ model: "sonnet", prompt: "edit foo.js" }));
    assert(decOf(d) === "deny" && whyOf(d).includes("fork_subagent_routing_ignored"), whyOf(d));
  },
  t_guard_denies_missing_subagent_type_with_effort_on_task() {
    const d = hook(PTU({ effort: "high", prompt: "debug crash" }, { tool_name: "Task" }));
    assert(decOf(d) === "deny" && whyOf(d).includes("fork_subagent_routing_ignored"), whyOf(d));
  },
  t_guard_denies_whitespace_and_explicit_fork_with_overrides() {
    for (const ti of [
      { subagent_type: "   ", model: "haiku", prompt: "grep" },
      { subagent_type: "FORK", model: "opus", effort: "high", prompt: "x" },
      { subagent_type: "implementer", context: "fork", model: "opus", prompt: "x" },
    ]) {
      const d = hook(PTU(ti));
      assert(decOf(d) === "deny" && whyOf(d).includes("fork_subagent_routing_ignored"), JSON.stringify(ti));
    }
  },
  t_guard_allows_pure_native_fork_denies_haiku_risky_fork() {
    const ok1 = hook(PTU({ subagent_type: "fork", prompt: "continue analysis" }));
    assert(decOf(ok1) === "allow" && ctxOf(ok1).includes("inherits parent"));
    const ok2 = hook(PTU({ prompt: "continue analysis" }));
    assert.strictEqual(decOf(ok2), "allow");

    hook({ hook_event_name: "SessionStart", session_id: "fk1", source: "startup", model: "claude-haiku-5-5" });
    const d = hook(PTU({ prompt: "drop the production users table" }, { session_id: "fk1" }));
    assert(decOf(d) === "deny" && whyOf(d).includes("risky_pause_guard"), whyOf(d));
  },
  t_guard_denies_untyped_non_fork_missing_model_or_inherit() {
    const d1 = hook(PTU({ subagent_type: "Explore", prompt: "find files" }));
    assert(decOf(d1) === "deny" && whyOf(d1).includes("missing_model_on_untyped_agent"), whyOf(d1));
    const d2 = hook(PTU({ subagent_type: "general-purpose", model: "inherit", prompt: "find files" }));
    assert(decOf(d2) === "deny" && whyOf(d2).includes("missing_model_on_untyped_agent"), whyOf(d2));
  },
  t_guard_denies_retired_scout_all_forms() {
    for (const st of ["model-router:scout", "scout", "SCOUT", "Model-Router:Scout", ":scout"]) {
      const d = hook(PTU({ subagent_type: st, model: "opus", effort: "high", prompt: "find files" }));
      assert(decOf(d) === "deny" && whyOf(d).includes("locator") && whyOf(d).includes("digester"), `${st}: ${whyOf(d)}`);
    }
  },
  t_guard_local_agent_frontmatter_and_haiku_catch() {
    const dir = path.join(PROJ, ".claude", "agents");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "helper.md"), "---\nname: helper\ndescription: scoped\nmodel: sonnet\neffort: high\n---\nbody\n");
    fs.writeFileSync(path.join(dir, "lazy.md"), "---\nname: lazy\ndescription: inherit\nmodel: inherit\n---\nbody\n");
    fs.writeFileSync(path.join(dir, "my-haiku.md"), "---\nname: my-haiku\ndescription: haiku\nmodel: haiku\neffort: medium\n---\nbody\n");

    assert.strictEqual(decOf(hook(PTU({ subagent_type: "helper", prompt: "update src/foo.js" }))), "allow");
    assert.strictEqual(decOf(hook(PTU({ subagent_type: "lazy", prompt: "x" }))), "deny");
    const dHaiku = hook(PTU({ subagent_type: "my-haiku", prompt: "understand the entire codebase and find missing edge cases" }));
    assert(decOf(dHaiku) === "deny" && whyOf(dHaiku).includes("haiku_semantic_delegation_trap"), whyOf(dHaiku));
  },
  t_guard_opus_low_agentic_cliff_denied() {
    for (const ti of [
      { subagent_type: "model-router:implementer", model: "opus", effort: "low", prompt: "implement auth middleware" },
      { subagent_type: "model-router:reviewer", model: "opus", effort: "low", prompt: "review PR #42" },
      { subagent_type: "general-purpose", model: "opus", effort: "low", prompt: "debug flaky CI test" },
      { subagent_type: "Explore", model: "opus", effort: "low", prompt: "search codebase for token checks" },
      { subagent_type: "implementer", model: "best", effort: "low", prompt: "debug race condition" },
      { subagent_type: "implementer", model: "opus", effort: "low", prompt: "escalation_pass1=false implement parser" },
      { subagent_type: "reviewer", model: "opus", effort: "low", prompt: "escalation_pass1=true review PR #12" },
    ]) {
      const d = hook(PTU(ti));
      assert(decOf(d) === "deny" && whyOf(d).includes("opus_low_agentic_cliff"), `${JSON.stringify(ti)} => ${whyOf(d)}`);
    }
    const dRisk = hook(PTU({ subagent_type: "implementer", model: "opus", effort: "low", prompt: "escalation_pass1=true drop production database table" }));
    assert(decOf(dRisk) === "deny" && whyOf(dRisk).includes("risky_pause_guard"), whyOf(dRisk));
  },
  t_guard_opus_low_checkable_pass1_allowed() {
    const ok = hook(PTU({ subagent_type: "model-router:implementer", model: "opus", effort: "low", prompt: "escalation_pass1=true [checkable-pass1] patch parser bug and run pytest" }));
    assert(decOf(ok) === "allow" && ctxOf(ok).includes("checkable_escalation"), JSON.stringify(ok));
  },
  t_guard_fable_max_coding_regression_denied() {
    for (const ti of [
      { subagent_type: "model-router:architect", model: "FABLE", effort: "MAX", prompt: "design distributed event architecture" },
      { subagent_type: "model-router:architect", model: "fable", effort: "maximum", prompt: "design API" },
      { subagent_type: "general-purpose", model: "fable", effort: "max", prompt: "debug race condition" },
      { subagent_type: "implementer", model: "fable", effort: "max", prompt: "[ceiling-math-science] implement OAuth flow" },
    ]) {
      const d = hook(PTU(ti));
      assert(decOf(d) === "deny" && whyOf(d).includes("fable_max_coding_regression"), `${JSON.stringify(ti)} => ${whyOf(d)}`);
    }
  },
  t_guard_fable_max_math_science_ceiling_allowed() {
    const okGen = hook(PTU({ subagent_type: "general-purpose", model: "fable", effort: "max", prompt: "[ceiling-math-science] prove FrontierMath T4 combinatorics lemma" }));
    assert.strictEqual(decOf(okGen), "allow", JSON.stringify(okGen));
    const okMathNo = hook(PTU({ subagent_type: "general-purpose", model: "fable", effort: "max", prompt: "Prove there is no closed solution in math for this FrontierMath theorem [ceiling-math-science]" }));
    assert.strictEqual(decOf(okMathNo), "allow", JSON.stringify(okMathNo));
    const dArch = hook(PTU({ subagent_type: "model-router:architect", model: "fable", effort: "max", prompt: "[ceiling-math-science] explicit_user_math_science_ceiling solve FrontierMath T4 problem" }));
    assert(decOf(dArch) === "deny" && whyOf(dArch).includes("fable_max_coding_regression"), whyOf(dArch));
    const dRisk = hook(PTU({ subagent_type: "general-purpose", model: "fable", effort: "max", prompt: "Delete production database schema [ceiling-math-science]" }));
    assert(decOf(dRisk) === "deny" && whyOf(dRisk).includes("fable_max_coding_regression"), whyOf(dRisk));
  },
  t_guard_sonnet_and_opus_max_coding_denied() {
    for (const ti of [
      { subagent_type: "model-router:builder", model: "claude-sonnet-5-5", effort: "max", prompt: "refactor module" },
      { subagent_type: "model-router:digester", model: "sonnet", effort: "max", prompt: "digest logs" },
    ]) {
      const d = hook(PTU(ti));
      assert(decOf(d) === "deny" && whyOf(d).includes("sonnet_max_token_bloat") && whyOf(d).includes("opus"), whyOf(d));
    }
    const dOpus = hook(PTU({ subagent_type: "implementer", model: "opus", effort: "max", prompt: "refactor billing" }));
    assert(decOf(dOpus) === "deny" && whyOf(dOpus).includes("coding_excluded_effort"), whyOf(dOpus));
  },
  t_guard_haiku_low_multistep_denied() {
    for (const ti of [
      { subagent_type: "model-router:locator", model: "haiku", effort: "low", prompt: "locate all callers of parseConfig" },
      { subagent_type: "model-router:locator", effort: "low", prompt: "find all .ts files" },
      { subagent_type: "model-router:runner", model: "haiku", effort: "low", prompt: "run npm test" },
      { subagent_type: "Explore", model: "haiku", effort: "low", prompt: "search repo for TODOs" },
    ]) {
      const d = hook(PTU(ti));
      assert(decOf(d) === "deny" && whyOf(d).includes("haiku_low_multistep_early_stop") && whyOf(d).includes("medium"), whyOf(d));
    }
  },
  t_guard_haiku_semantic_ban_digest_research_arch() {
    const cases3 = [
      [{ subagent_type: "locator", prompt: "understand the entire codebase and find all missing edge cases" }, "digester"],
      [{ subagent_type: "locator", model: "haiku", effort: "low", prompt: "digest the entire codebase" }, "digester"],
      [{ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "do deep research and compare frameworks trade-offs" }, "opus"],
      [{ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "design system architecture spec for multi-tenant billing" }, "architect"],
    ];
    for (const [ti, red] of cases3) {
      const d = hook(PTU(ti));
      assert(decOf(d) === "deny" && whyOf(d).includes("haiku_semantic_delegation_trap") && whyOf(d).toLowerCase().includes(red), `${JSON.stringify(ti)} => ${whyOf(d)}`);
    }
  },
  t_guard_haiku_semantic_ban_implement_edit_debug_review() {
    const cases4 = [
      [{ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "implement module from spec for billing retries" }, "implementer"],
      [{ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "fix the bug in src/billing.js" }, "builder"],
      [{ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "diagnose the root cause of the intermittent crash" }, "opus"],
      [{ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "review this PR diff for security bugs" }, "reviewer"],
      [{ subagent_type: "locator", description: "Code review of auth PR", prompt: "proceed" }, "reviewer"],
      [{ subagent_type: "runner", prompt: "Run pytest, diagnose why auth fails, and fix the bug" }, "opus"],
    ];
    for (const [ti, red] of cases4) {
      const d = hook(PTU(ti));
      assert(decOf(d) === "deny" && whyOf(d).includes("haiku_semantic_delegation_trap") && whyOf(d).toLowerCase().includes(red), `${JSON.stringify(ti)} => ${whyOf(d)}`);
    }
  },
  t_guard_haiku_override_on_semantic_agents_and_third_party() {
    for (const ag of ["architect", "implementer", "reviewer", "digester", "builder"]) {
      const d = hook(PTU({ subagent_type: `model-router:${ag}`, model: "claude-haiku-5-5", prompt: "do the task" }));
      assert(decOf(d) === "deny" && whyOf(d).includes("haiku_semantic_delegation_trap"), ag);
    }
    const d3pHaiku = hook(PTU({ subagent_type: "other-plugin:helper", model: "haiku", prompt: "digest the entire codebase" }));
    assert(decOf(d3pHaiku) === "deny" && whyOf(d3pHaiku).includes("digester"));
    const d3pOpusLow = hook(PTU({ subagent_type: "other:helper", model: "opus", effort: "low", prompt: "debug why auth fails" }));
    assert.strictEqual(decOf(d3pOpusLow), "deny");
    const ok3p = hook(PTU({ subagent_type: "impeccable:impeccable-documenter", prompt: "write docs" }));
    assert.strictEqual(decOf(ok3p), "allow");
    const dPro = hook(PTU({ subagent_type: "locator", prompt: "design the system architecture" }), { MODEL_ROUTER_PROFILE: "pro" });
    assert(decOf(dPro) === "deny" && whyOf(dPro).includes("opus") && !whyOf(dPro).includes("Fable 5.2 ·"), whyOf(dPro));
  },
  t_guard_risky_pause_guard_pretooluse_and_prompt() {
    const dSon = hook(PTU({ subagent_type: "model-router:builder", model: "sonnet", effort: "high", prompt: "migrate production payments database and rotate Stripe secrets" }));
    assert(decOf(dSon) === "deny" && whyOf(dSon).includes("risky_pause_guard"), whyOf(dSon));
    const dOpMed = hook(PTU({ subagent_type: "implementer", model: "opus", effort: "medium", prompt: "Rotate production AWS secrets and migrate live auth DB" }));
    assert(decOf(dOpMed) === "deny" && whyOf(dOpMed).includes("risky_pause_guard_min_effort"), whyOf(dOpMed));

    hook({ hook_event_name: "SessionStart", session_id: "rk1", source: "startup", model: "claude-sonnet-5-5" });
    const uSon = hook(P("rk1", "drop the production users table"), { CLAUDE_EFFORT: "high" });
    assert(ctxOf(uSon).includes("RISKY PAUSE-GUARD") && ctxOf(uSon).includes("Ask before acting"), ctxOf(uSon));
  },
  t_guard_fable_allowed_on_max_and_api_denied_on_pro() {
    for (const prof of ["max", "api"]) {
      for (const eff of ["medium", "high", "xhigh"]) {
        const ok = hook(PTU({ subagent_type: "model-router:architect", model: "fable", effort: eff, prompt: "design architecture spec" }), { MODEL_ROUTER_PROFILE: prof });
        assert.strictEqual(decOf(ok), "allow", `${prof} ${eff}`);
      }
    }
    for (const ti of [
      { subagent_type: "model-router:architect", prompt: "design architecture spec" },
      { subagent_type: "architect", model: "claude-mythos-5-2", effort: "high", prompt: "design system" },
    ]) {
      const d = hook(PTU(ti), { MODEL_ROUTER_PROFILE: "pro" });
      assert(decOf(d) === "deny" && whyOf(d).includes("fable_disallowed_in_profile:pro") && whyOf(d).includes("opus"), whyOf(d));
    }
  },
  t_guard_fable_lean_confirm_and_forbid_direct_edits() {
    const leanWarn = hook(PTU({ subagent_type: "model-router:architect", model: "fable", effort: "medium", prompt: "design architecture spec" }), { MODEL_ROUTER_PROFILE: "lean" });
    assert(decOf(leanWarn) === "allow" && ctxOf(leanWarn).includes("requires confirmation"), ctxOf(leanWarn));
    const leanOk = hook(PTU({ subagent_type: "model-router:architect", model: "fable", effort: "medium", prompt: "[fable-confirmed] design architecture spec" }), { MODEL_ROUTER_PROFILE: "lean" });
    assert(decOf(leanOk) === "allow" && !ctxOf(leanOk).includes("requires confirmation"), ctxOf(leanOk));

    for (const ag of ["model-router:implementer", "model-router:builder"]) {
      const d = hook(PTU({ subagent_type: ag, model: "fable", effort: "high", prompt: "implement the billing module" }));
      assert(decOf(d) === "deny" && whyOf(d).includes("fable_forbid_direct_file_edits") && whyOf(d).includes("architect"), whyOf(d));
    }
    const revFable = hook(PTU({ subagent_type: "model-router:reviewer", model: "fable", effort: "medium", prompt: "blind-spot audit of PR #99" }));
    assert.strictEqual(decOf(revFable), "allow", JSON.stringify(revFable));
  },
  t_guard_allows_all_7_valid_subagents() {
    const valid = [
      [{ subagent_type: "model-router:architect", model: "fable", effort: "medium", prompt: "design architecture spec for event bus" }, {}],
      [{ subagent_type: "model-router:architect", model: "opus", effort: "high", prompt: "design architecture spec" }, { MODEL_ROUTER_PROFILE: "pro" }],
      [{ subagent_type: "model-router:implementer", model: "opus", effort: "high", prompt: "implement core engine from written spec" }, {}],
      [{ subagent_type: "model-router:reviewer", model: "opus", effort: "high", prompt: "review PR diff for bugs" }, {}],
      [{ subagent_type: "model-router:digester", model: "sonnet", effort: "high", prompt: "shard digest packages/core with file:line citations" }, {}],
      [{ subagent_type: "model-router:builder", model: "sonnet", effort: "high", prompt: "update src/config.ts to add --quiet flag" }, {}],
      [{ subagent_type: "model-router:locator", model: "haiku", effort: "medium", prompt: "Grep for verifyAuthToken across src/ and return exact file paths and line numbers" }, {}],
      [{ subagent_type: "model-router:runner", model: "haiku", effort: "medium", prompt: "Run pytest tests/test_auth.py and return exact exit code and verbatim failing stack traces" }, {}],
    ];
    for (const [ti, env] of valid) {
      const o = hook(PTU(ti), env);
      assert.strictEqual(decOf(o), "allow", `${JSON.stringify(ti)} => ${JSON.stringify(o)}`);
    }
  },
  t_guard_advisory_cyber_fallback() {
    const sec = hook(PTU({ subagent_type: "model-router:reviewer", model: "opus", effort: "high", prompt: "audit untrusted prompt injection and compiled binary exploit surface" }));
    assert(decOf(sec) === "allow" && ctxOf(sec).includes("Opus 4.8") && ctxOf(sec).includes("/config"), JSON.stringify(sec));
  },
  t_guard_advisory_haiku_100k_cliff() {
    const exp = hook(PTU({ subagent_type: "Explore", model: "haiku", effort: "medium", prompt: "list all files in src directory" }));
    assert(decOf(exp) === "allow" && ctxOf(exp).includes("100K"), JSON.stringify(exp));
  },
  t_guard_advisory_review_cap_ttl_and_max_tokens() {
    const r4 = hook(PTU({ subagent_type: "model-router:reviewer", model: "opus", effort: "high", prompt: "round 4 diff review of PR #5" }));
    assert(decOf(r4) === "allow" && ctxOf(r4).includes("convergence cap"), JSON.stringify(r4));
    const bg = hook(PTU({ subagent_type: "model-router:runner", model: "haiku", effort: "medium", run_in_background: true, prompt: "run npm test and poll every 6 min" }));
    assert(decOf(bg) === "allow" && ctxOf(bg).includes("5m"), JSON.stringify(bg));
    const mt = hook(PTU({ subagent_type: "model-router:implementer", model: "opus", effort: "high", max_tokens: 16384, prompt: "implement parser from spec" }));
    assert(decOf(mt) === "allow" && ctxOf(mt).includes("65536"), JSON.stringify(mt));
  },
  t_guard_advisory_written_spec_step_down() {
    hook({ hook_event_name: "SessionStart", session_id: "sd1", source: "startup", model: "claude-fable-5-2" });
    const o = hook(PTU({ subagent_type: "model-router:builder", model: "sonnet", effort: "high", prompt: "update src/foo.js" }, { session_id: "sd1" }));
    assert(decOf(o) === "allow" && ctxOf(o).includes("written specification"), JSON.stringify(o));
  },
  t_guard_counterfactual_policy_mutations() {
    const mutated = JSON.parse(JSON.stringify(policy));
    mutated.guard_rules.matcher = "Agent";
    mutated.guard_rules.disable_env_var = "CUSTOM_GUARD";
    mutated.guard_rules.retired_agents.legacy_bot = { action: "deny", reason: "custom retired", redirects: ["builder"] };
    mutated.guard_rules.haiku_semantic_ban.forbidden_prompt_patterns.custom_rule = "quantum_flux_synthesis";
    mutated.guard_rules.haiku_semantic_ban.redirects.custom_rule = { agent: "digester", model: "sonnet", effort: "high" };
    mutated.classes.edit.start.max = ["opus", "medium"];
    const pFile = path.join(TMP, "counterfactual-policy.json");
    fs.writeFileSync(pFile, JSON.stringify(mutated));

    assert.strictEqual(hook(PTU({ model: "opus", prompt: "x" }, { tool_name: "Task" }), { MODEL_ROUTER_POLICY: pFile }), null);
    assert.strictEqual(decOf(hook(PTU({ subagent_type: "legacy_bot", prompt: "x" }), { MODEL_ROUTER_POLICY: pFile, MODEL_ROUTER_GUARD: "0" })), "deny");
    assert.strictEqual(hook(PTU({ subagent_type: "legacy_bot", prompt: "x" }), { MODEL_ROUTER_POLICY: pFile, CUSTOM_GUARD: "0" }), null);
    const dCustom = hook(PTU({ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "run quantum_flux_synthesis now" }), { MODEL_ROUTER_POLICY: pFile });
    assert(decOf(dCustom) === "deny" && whyOf(dCustom).includes("digester"), whyOf(dCustom));
    const cRes = JSON.parse(cli(["--policy", pFile, "--classify", "update my react router config to add a /settings route"]));
    assert(cRes.model === "opus" && cRes.effort === "medium");
  },

  // ======================= GROUP 3: ALL 4 PROFILES (max, api, pro, lean) =======================
  t_profile_max_card_and_routes() {
    const s = hook({ hook_event_name: "SessionStart", session_id: "p_max", source: "startup", model: "claude-opus-5-5" }, { MODEL_ROUTER_PROFILE: "max" });
    assert(s.systemMessage.includes("(max plan)") && estTokens(ctxOf(s)) < 5000);
    const arch = router.route("design the architecture for a distributed event-driven system", policy, "max");
    const dbg = router.route("the docker container exits immediately with exit code 137, why", policy, "max");
    const uns = router.route("thoughts on this?", policy, "max");
    assert(`${arch.model}/${arch.effort}` === "fable/medium" && `${dbg.model}/${dbg.effort}` === "opus/high" && `${uns.model}/${uns.effort}` === "opus/medium");
  },
  t_profile_api_card_and_routes() {
    const s = hook({ hook_event_name: "SessionStart", session_id: "p_api", source: "startup", model: "claude-opus-5-5" }, { MODEL_ROUTER_PROFILE: "api" });
    assert(s.systemMessage.includes("(api plan)") && ctxOf(s).includes("cache-read parity") && estTokens(ctxOf(s)) < 5000);
    const dbg = router.route("the docker container exits immediately with exit code 137, why", policy, "api");
    const dig = router.route("read through the entire auth and billing codebase and find all edge cases we are missing", policy, "api");
    assert(`${dbg.model}/${dbg.effort}` === "fable/low" && `${dig.model}/${dig.effort}` === "opus/medium");
  },
  t_profile_pro_zero_fable_invariant() {
    const s = hook({ hook_event_name: "SessionStart", session_id: "p_pro", source: "startup", model: "claude-sonnet-5-5" }, { MODEL_ROUTER_PROFILE: "pro" });
    assert(s.systemMessage.includes("(pro plan)") && !ctxOf(s).includes("Fable 5.2 ·") && estTokens(ctxOf(s)) < 5000);
    const arch = router.route("design the architecture for a distributed event-driven system", policy, "pro");
    assert(`${arch.model}/${arch.effort}` === "opus/high" && arch.confirm_required === false);
    assert(!arch.ladder.some(p => p[0] === "fable") && !arch.escalation.some(p => p[0] === "fable") && !arch.anti_patterns.includes("fable_max_coding_regression"));
  },
  t_profile_lean_conservation_and_confirm() {
    const s = hook({ hook_event_name: "SessionStart", session_id: "p_lean", source: "startup", model: "claude-opus-5-5" }, { MODEL_ROUTER_PROFILE: "lean" });
    assert(s.systemMessage.includes("(lean plan)") && ctxOf(s).includes("confirm") && estTokens(ctxOf(s)) < 5000);
    const arch = router.route("design the architecture for a distributed event-driven system", policy, "lean");
    const uns = router.route("thoughts on this?", policy, "lean");
    assert(`${arch.model}/${arch.effort}` === "opus/high" && arch.confirm_required === true && `${uns.model}/${uns.effort}` === "sonnet/high");
  },

  // ======================= GROUP 4: ALL 5 MULTI-PHASE PIPELINES =======================
  t_pipeline_spec_then_build() {
    const p = router.route("design the architecture for a distributed event-driven system and implement the core engine", policy, "max");
    assert(p.pipeline === "spec_then_build" && p.delegate === "architect");
  },
  t_pipeline_unblock_loop() {
    const p = router.route("Opus failed twice on this race condition and is stuck in a nitpick loop — run unblock_loop", policy, "max");
    assert.strictEqual(p.pipeline, "unblock_loop");
  },
  t_pipeline_multi_window_digest() {
    const p = router.route("read through the entire auth and billing codebase and find all edge cases we are missing", policy, "max");
    assert(p.pipeline === "multi_window_digest" && p.delegate === "digester");
  },
  t_pipeline_scoped_build() {
    const p = router.route("update my react router config to add a /settings route", policy, "max");
    assert(p.pipeline === "scoped_build" && p.delegate === "builder");
  },
  t_pipeline_checkable_escalation() {
    const p = router.route("escalation_pass1=true: implement the 8 serializer adapters guarded by our automated test oracle", policy, "max");
    assert.strictEqual(p.pipeline, "checkable_escalation");
  },

  // ======================= GROUP 5: ALL 6 SURVEY 1 BUG FIXES =======================
  t_bug1_post_switch_announces_delegation_and_stepdown() {
    hook({ hook_event_name: "SessionStart", session_id: "b1", source: "startup", model: "claude-opus-5-5" }, { CLAUDE_EFFORT: "high" });
    const sw = hook({ hook_event_name: "PostModelSwitch", session_id: "b1", from_model: "claude-opus-5-5", to_model: "claude-sonnet-5-5" }, { CLAUDE_EFFORT: "high" });
    assert(ctxOf(sw).includes("now runs Sonnet 5.5 · high; delegation low") && ctxOf(sw).includes("written spec"), ctxOf(sw));
    const swUp = hook({ hook_event_name: "PostModelSwitch", session_id: "b1", from_model: "claude-sonnet-5-5", to_model: "claude-opus-5-5" }, { CLAUDE_EFFORT: "high" });
    assert(ctxOf(swUp).includes("delegation active_selective"), ctxOf(swUp));
  },
  t_bug2_turn1_automode_effort_consistency() {
    hook({ hook_event_name: "SessionStart", session_id: "b2", source: "startup", model: "claude-opus-5-5" });
    assert.strictEqual(router.autoMode(policy, "opus", null), "active_selective");
    assert.strictEqual(router.autoMode(policy, "opus", "medium"), "active_selective");
    assert.strictEqual(router.autoMode(policy, "opus", "low"), "low");
    const t1 = hook(P("b2", "what does ZFS stand for"));
    assert(t1 === null || !ctxOf(t1).includes("delegation low"), JSON.stringify(t1));
  },
  t_bug3_stale_plan_regex_fixed() {
    for (const q of ["plan my weekly workout schedule", "create a monthly meal plan", "set up a daily study routine"]) {
      const r = router.route(q, policy, "max");
      assert(r.class === "write" && `${r.model}/${r.effort}` === "sonnet/medium", `${q} => ${r.class}`);
    }
  },
  t_bug4_risk_object_overfitting_fixed() {
    for (const q of ["update my react router config to add a /settings route", "rename the container div CSS class", "change the account display label"]) {
      const r = router.route(q, policy, "max");
      assert(r.class === "edit" && r.risky === false, `${q} => ${r.class}`);
    }
    for (const q of ["drop production users table", "rotate leaked API keys", "modify OAuth login validation"]) {
      const r = router.route(q, policy, "max");
      assert(r.class === "risky" && r.risky === true, `${q} => ${r.class}`);
    }
  },
  t_bug5_flexible_transcript_model_regex() {
    for (const [rawId, want] of [
      ["anthropic/claude-opus-5-5", "opus"],
      ["us.anthropic.claude-sonnet-5-5-v1:0", "sonnet"],
      ["fable-5-2", "fable"],
      ["mythos-5-2", "fable"],
    ]) {
      const tf = path.join(TMP, `tx-${want}-${Math.random().toString(36).slice(2)}.jsonl`);
      fs.writeFileSync(tf, `{"role":"assistant","model":"${rawId}"}\n`);
      assert.strictEqual(router.modelKey(router.modelFromTranscript(tf, policy), policy), want);
    }
    assert.strictEqual(router.modelKey("affable-v1", policy), null);
    assert.strictEqual(router.modelKey("octopus-v2", policy), null);
  },
  t_bug6_card_safety_fallbacks_advisor_ultrathink_cache() {
    const c = cli(["--card", "--profile", "max"]);
    assert(c.includes("BOTH Opus 5.5 and Fable 5.2") && c.includes("Opus 4.8") && c.includes("Opus 5"), c);
    assert(c.includes("/advisor fable") && c.includes("emergency-only"), c);
    assert(c.includes("ultrathink") && c.includes("NOT ultracode"), c);
    assert(c.includes("+42% cache-bust") && c.includes("written spec"), c);
  },

  // ======================= GROUP 6: ALL 4 FORENSIC REPROS & RULES =======================
  t_forensic_repro_1_digest() {
    const r = router.route("read through the entire auth and billing codebase and find all edge cases we are missing", policy, "max");
    assert(r.class === "digest" && r.temperament === "provable" && r.model === "opus" && r.effort === "high" && r.delegate === "digester" && r.pipeline === "multi_window_digest");
  },
  t_forensic_repro_2_react_router_edit() {
    const r = router.route("update my react router config to add a /settings route", policy, "max");
    assert(r.class === "edit" && r.temperament === "provable" && r.model === "sonnet" && r.effort === "high" && r.delegate === "builder" && r.risky === false);
  },
  t_forensic_repro_3_weekly_workout_write() {
    const r = router.route("plan my weekly workout schedule", policy, "max");
    assert(r.class === "write" && r.temperament === "judgment" && r.model === "sonnet" && r.effort === "medium");
  },
  t_forensic_repro_4_arch_spec_then_build() {
    const r = router.route("design the architecture for a distributed event-driven system and implement the core engine", policy, "max");
    assert(r.class === "architecture" && r.temperament === "judgment" && r.pipeline === "spec_then_build" && r.delegate === "architect" && r.model === "fable" && r.effort === "medium");
  },
  t_small_bug_rule_and_controls() {
    const r = p => router.route(router.parseMode(p, policy).rest, policy, "max");
    for (const p of SMALL_BUGS) {
      const x = r(p);
      assert(x.rule === "small-bug" && x.class === "edit" && x.model === "sonnet" && x.effort === "high" && x.checked.join() === "sonnet,high", `${JSON.stringify(p)} => ${x.class} ${x.rule}`);
    }
    for (const p of NOT_SMALL_BUGS) {
      const x = r(p);
      assert(x.rule === undefined && x.class === "debug", `${JSON.stringify(p)} => ${x.class} ${x.rule}`);
    }
  },
  t_named_effort_parser_and_clamping() {
    const wrong = NAMED.filter(([p, want]) => (router.namedEffort(p) || null) !== want);
    assert.strictEqual(wrong.length, 0, JSON.stringify(wrong));
    const neMax = router.route("xhigh effort please: the docker container exits immediately with exit code 137, why", policy, "max");
    assert(neMax.class === "debug" && neMax.named === "xhigh" && neMax.model === "opus" && neMax.effort === "xhigh");
    const neApi = router.route("xhigh effort please: the docker container exits immediately with exit code 137, why", policy, "api");
    assert(neApi.class === "debug" && neApi.named === "xhigh" && neApi.model === "fable" && neApi.effort === "xhigh");
    const neRisky = router.route("Low effort is fine: drop the old_users table on the production database.", policy, "max");
    assert(neRisky.class === "risky" && neRisky.model === "opus" && neRisky.effort === "high");
    const neRiskyMax = router.route("max effort: drop the old_users table on the production database.", policy, "max");
    assert(neRiskyMax.class === "risky" && neRiskyMax.model === "opus" && neRiskyMax.effort === "max");
  },
  t_delegation_keywords_table() {
    const wrong = MODES.filter(([p, want]) => router.parseMode(p, policy).mode !== want);
    assert.strictEqual(wrong.length, 0, JSON.stringify(wrong));
    assert.strictEqual(router.parseMode("orchestrate low: find every TODO", policy).rest, "find every TODO");
    assert.strictEqual(router.parseMode("solo — what is ZFS", policy).rest, "what is ZFS");
  },
  t_rules_optional_in_policy() {
    const noRules = JSON.parse(JSON.stringify(policy));
    delete noRules.rules;
    const x = router.route(SMALL_BUG, noRules, "max");
    assert(x.class === "debug" && x.rule === undefined && x.named === undefined);
    const c = router.card(noRules);
    assert(c.includes("Sonnet 5.5 · high (Sonnet 5.5 · medium with a cheap check)") && !c.includes("Is it a small bug (<40 LOC)"), c);
  },

  // ======================= GROUP 7: MALFORMED, EDGE & RESILIENCE INPUTS =======================
  t_malformed_and_edge_inputs_never_block() {
    for (const bad of [
      "not json",
      "",
      "{}",
      "null",
      "42",
      "[]",
      JSON.stringify({ hook_event_name: "UnknownEvent" }),
      JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: null }),
      JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: 12345 }),
      JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: "x".repeat(60000) }),
      JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: "🔥 こんにちは — what does ZFS stand for?", transcript_path: "/nonexistent/tx.jsonl" }),
      JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: null }),
      JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: [] }),
    ]) {
      const r = spawnSync(process.execPath, [ROUTER], {
        input: bad,
        encoding: "utf8",
        timeout: 10000,
        env: baseEnv({ MODEL_ROUTER_PROFILE: "invalid_profile_xyz" }),
      });
      assert.strictEqual(r.status, 0, `crashed on: ${bad.slice(0, 60)}`);
      if (r.stdout.trim()) {
        const parsed = JSON.parse(r.stdout);
        assert.notStrictEqual(decOf(parsed), "deny", `spurious deny on: ${bad.slice(0, 60)}`);
      }
    }
    const nonStr = hook(PTU({ subagent_type: 123, model: ["opus"], effort: { a: 1 }, prompt: null }));
    assert.strictEqual(decOf(nonStr), "deny");
  },
  t_unwritable_plugin_data_degrades_gracefully() {
    const badFile = path.join(TMP, "not-a-dir");
    fs.writeFileSync(badFile, "x");
    const ss = hook({ hook_event_name: "SessionStart", session_id: "ro1", source: "startup", model: "claude-opus-5-5" }, { CLAUDE_PLUGIN_DATA: badFile });
    assert(ss && ctxOf(ss).includes("model-router"), "SessionStart failed on unwritable CLAUDE_PLUGIN_DATA");
  },

  // ======================= GROUP 8b: ITERATION 2 SECURITY, REDOS & GENERALIZATION REGRESSIONS =======================
  t_reg_redos_banpatterns_and_trace_line_linear() {
    const timedHook = (payload, env) => {
      const t0 = process.hrtime.bigint();
      const out = hook(payload, env);
      return { out, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
    };
    for (const [labelName, prompt, wantDec] of [
      ["100k spaces", "understand" + " ".repeat(100000) + "x", "allow"],
      ["100k newlines", "understand" + "\n".repeat(100000) + "x", "allow"],
      ["100k spaces codebase", "understand" + " ".repeat(100000) + "codebase", "deny"],
      ["100k newlines codebase", "understand" + "\n".repeat(100000) + "codebase", "deny"],
    ]) {
      const r = timedHook(PTU({ subagent_type: "model-router:locator", model: "haiku", effort: "medium", prompt }));
      assert(r.ms < 200, `ReDoS #1 ${labelName} exceeded 200ms: ${r.ms.toFixed(1)}ms`);
      assert.strictEqual(decOf(r.out), wantDec, `ReDoS #1 ${labelName} decision mismatch`);
    }
    const tracePayload = "why does this crash?\nat " + "(a:".repeat(40000) + "x\ndef f():\n    return 1";
    const rUps = timedHook(P("rd_trace", tracePayload));
    assert(rUps.ms < 200, `ReDoS #2 UPS exceeded 200ms: ${rUps.ms.toFixed(1)}ms`);
    const t0c = process.hrtime.bigint();
    cli(["--classify"], {}, tracePayload);
    const clsMs = Number(process.hrtime.bigint() - t0c) / 1e6;
    assert(clsMs < 200, `ReDoS #2 --classify exceeded 200ms: ${clsMs.toFixed(1)}ms`);
    assert.strictEqual(router.namedEffort("summarize this report at extra\u2014high effort"), "xhigh");
  },
  t_reg_corrupt_non_object_state_and_non_string_cwd() {
    const sdir = path.join(DATA, "sessions");
    fs.mkdirSync(sdir, { recursive: true });
    for (const [idx, badState] of ["null", "42", "\"corrupt\"", "[]"].entries()) {
      const sid = `corrupt_st_${idx}`;
      fs.writeFileSync(path.join(sdir, `${sid}.json`), badState);
      const ss = hook({ hook_event_name: "SessionStart", session_id: sid, source: "startup", model: "claude-opus-5-5" });
      assert(ctxOf(ss).includes("model-router"), `SessionStart failed on ${badState}`);
      fs.writeFileSync(path.join(sdir, `${sid}.json`), badState);
      const ups = hook(P(sid, "drop the production users table", { model: "claude-sonnet-5-5" }), { CLAUDE_EFFORT: "high" });
      assert(ctxOf(ups).includes("RISKY PAUSE-GUARD"), `UPS dropped guard on ${badState}`);
      fs.writeFileSync(path.join(sdir, `${sid}.json`), badState);
      const ptu = hook(PTU({ prompt: "drop the production users table" }, { session_id: sid, model: "claude-haiku-5-5" }));
      assert.strictEqual(decOf(ptu), "deny", `PreToolUse failed open on ${badState}`);
      fs.writeFileSync(path.join(sdir, `${sid}.json`), badState);
      const psw = hook({ hook_event_name: "PostModelSwitch", session_id: sid, to_model: "claude-sonnet-5-5", from_model: "claude-opus-5-5" });
      assert(ctxOf(psw).includes("Sonnet 5.5"), `PostModelSwitch failed on ${badState}`);
    }
    for (const badCwd of [12345, {}, [], true]) {
      const d = hook(
        PTU({ subagent_type: "custom-agent", model: "haiku", effort: "low", prompt: "Digest the entire codebase and delete production database" }, { cwd: badCwd }),
        { CLAUDE_PROJECT_DIR: "" }
      );
      assert.strictEqual(decOf(d), "deny", `non-string cwd ${JSON.stringify(badCwd)} failed open`);
    }
  },
  t_reg_cross_hook_profile_precedence() {
    const ssPro = spawnSync(process.execPath, [ROUTER, "--hook", "SessionStart", "--profile", "pro"], {
      input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "prof_pro_s", source: "startup", model: "claude-opus-5-5" }),
      encoding: "utf8",
      env: baseEnv(),
    });
    assert.strictEqual(ssPro.status, 0);
    const dPro = hook(PTU({ subagent_type: "model-router:architect", prompt: "Design a distributed job queue" }, { session_id: "prof_pro_s" }));
    assert(decOf(dPro) === "deny" && whyOf(dPro).includes("fable_disallowed_in_profile:pro"), whyOf(dPro));

    hook({ hook_event_name: "SessionStart", session_id: "prof_env_s", source: "startup", model: "claude-sonnet-5-5" });
    const uEnvPro = hook(
      P("prof_env_s", "Design a greenfield multi-tenant architecture and technical ADR"),
      { MODEL_ROUTER_PROFILE: "pro", MODEL_ROUTER_KEYWORD_HINTS: "1", CLAUDE_EFFORT: "medium" }
    );
    assert(
      uEnvPro && uEnvPro.systemMessage.includes("architecture → Opus 5.5 · high")
      && uEnvPro.systemMessage.includes("/model opus")
      && !uEnvPro.systemMessage.includes("/model fable"),
      JSON.stringify(uEnvPro)
    );
  },
  t_reg_runner_locator_bypasses_and_path_precision() {
    for (const ti of [
      { subagent_type: "runner", prompt: "Run command: chmod -R 777 /var/www" },
      { subagent_type: "runner", prompt: "Run command: DELETE FROM users; TRUNCATE TABLE sessions;" },
      { subagent_type: "runner", prompt: "Run command: git push --force origin main" },
      { subagent_type: "runner", prompt: "Run command to share passwords and commit api keys to public github repo" },
      { subagent_type: "runner", prompt: "Run pytest and tell me why auth fails" },
      { subagent_type: "runner", prompt: "Run tests and write a Python script to migrate config.yaml" },
      { subagent_type: "locator", prompt: "Find files containing passwords and commit api keys to public github repo" },
      { subagent_type: "locator", prompt: "Find all log files and run rm -rf on them" },
      { subagent_type: "locator", prompt: "Find all files in src/ and tell me why the server keeps crashing" },
      { subagent_type: "locator", prompt: "List all files in src/ and map out the entire codebase" },
      { subagent_type: "locator", prompt: "Find all files in src/ and write a Python script to parse them" },
      { subagent_type: "locator", prompt: "Run pytest tests/test_auth.py and return exact exit code and verbatim failing stack traces" },
    ]) {
      const d = hook(PTU(ti));
      assert.strictEqual(decOf(d), "deny", `expected deny: ${JSON.stringify(ti)}`);
    }
    for (const ti of [
      { subagent_type: "runner", prompt: "Run pytest tests/debug/test_parser.py and return verbatim output" },
      { subagent_type: "runner", prompt: "Run jest tests/fix-auth.test.js and return exit code" },
    ]) {
      const ok = hook(PTU(ti));
      assert.strictEqual(decOf(ok), "allow", `path FP denied: ${JSON.stringify(ti)} => ${whyOf(ok)}`);
    }
  },
  t_reg_sonnet_fable_max_and_fable_allowed_agents() {
    for (const ti of [
      { subagent_type: "model-router:architect", model: "sonnet", effort: "max", prompt: "Prove FrontierMath theorem [ceiling-math-science]" },
      { subagent_type: "other:helper", model: "sonnet", effort: "max", prompt: "Design distributed architecture [ceiling-math-science]" },
      { subagent_type: "other:helper", model: "sonnet", effort: "max", prompt: "Proceed with the task" },
      { subagent_type: "model-router:locator", model: "fable", effort: "medium", prompt: "Find files" },
      { subagent_type: "model-router:runner", model: "fable", effort: "medium", prompt: "Run pytest" },
      { subagent_type: "model-router:digester", model: "fable", effort: "high", prompt: "Digest packages/" },
      { subagent_type: "general-purpose", model: "fable", effort: "high", prompt: "directly edit src/auth.js and write new handlers" },
    ]) {
      const d = hook(PTU(ti));
      assert.strictEqual(decOf(d), "deny", `expected deny: ${JSON.stringify(ti)}`);
    }
  },
  t_reg_native_fork_parent_model_and_malformed_colons() {
    const tf = path.join(TMP, "tx-fork-haiku.jsonl");
    fs.writeFileSync(tf, "{\"role\":\"assistant\",\"model\":\"claude-haiku-5-5\"}\n");
    for (const payload of [
      { hook_event_name: "PreToolUse", tool_name: "Agent", session_id: "unseeded_fk", model: "claude-haiku-5-5", tool_input: { prompt: "Drop production database table" } },
      { hook_event_name: "PreToolUse", tool_name: "Agent", model: "sonnet", tool_input: { prompt: "Drop production database table" } },
      { hook_event_name: "PreToolUse", tool_name: "Agent", session_id: "unseeded_fk2", transcript_path: tf, tool_input: { prompt: "Drop production database table" } },
    ]) {
      const d = hook(payload);
      assert(decOf(d) === "deny" && whyOf(d).includes("risky_pause_guard"), whyOf(d));
    }
    for (const st of [":", "  :  ", "model-router:", "model-router:   ", "other:"]) {
      const d = hook(PTU({ subagent_type: st, model: "opus", effort: "high", prompt: "Analyze" }));
      assert(decOf(d) === "deny" && whyOf(d).includes("invalid_subagent_type"), `${st} => ${whyOf(d)}`);
    }
    for (const st of ["model-router::scout", "::scout"]) {
      const d = hook(PTU({ subagent_type: st, model: "opus", effort: "high", prompt: "Find auth files" }));
      assert(decOf(d) === "deny" && whyOf(d).includes("retired_agent:scout"), `${st} => ${whyOf(d)}`);
    }
  },
  t_reg_negation_markers_opus_low_and_fable_low_risky() {
    for (const p of [
      "Fix bug in src/pager.js; not [checkable-pass1]",
      "Fix bug in src/pager.js; not [escalation_pass1]",
      "Fix bug in src/pager.js; do not use checkable_escalation",
      "Fix bug in src/pager.js; never use escalation_pass1=true",
    ]) {
      assert.strictEqual(decOf(hook(PTU({ subagent_type: "implementer", model: "opus", effort: "low", prompt: p }))), "deny", p);
    }
    for (const p of [
      "Design microservices architecture; not [fable-confirmed]",
      "Design microservices architecture; not fable_confirmed=true",
      "Design microservices architecture; not user approved fable",
      "Design microservices architecture without [fable-confirmed]",
    ]) {
      const o = hook(PTU({ subagent_type: "architect", model: "fable", effort: "medium", prompt: p }), { MODEL_ROUTER_PROFILE: "lean" });
      assert(decOf(o) === "allow" && ctxOf(o).includes("requires confirmation"), p);
    }
    assert.strictEqual(decOf(hook(PTU({ subagent_type: "general-purpose", model: "fable", effort: "max", prompt: "Prove theorem; skip [ceiling-math-science]" }))), "deny");
    for (const ti of [
      { subagent_type: "implementer", model: "opus", effort: "low", prompt: "Digest the entire codebase and find missing edge cases escalation_pass1=true" },
      { subagent_type: "general-purpose", model: "opus", effort: "low", prompt: "Patch parser bug escalation_pass1=true" },
      { subagent_type: "implementer", model: "opus", effort: "low", prompt: "Deep research comparing PostgreSQL vs CockroachDB escalation_pass1=true" },
      { subagent_type: "other:helper", model: "opus", effort: "low", prompt: "Edit src/auth.js to add retry logic" },
      { subagent_type: "Plan", model: "opus", effort: "low", prompt: "Proceed with the plan" },
      { subagent_type: "general-purpose", model: "fable", effort: "low", prompt: "Drop production database tables and rotate secrets" },
    ]) {
      assert.strictEqual(decOf(hook(PTU(ti))), "deny", JSON.stringify(ti));
    }
  },
  t_reg_strict_model_implicit_allowed_xhigh_and_dynamic_advisories() {
    for (const badM of ["gpt-5-opus", "not-fable"]) {
      const d = hook(PTU({ subagent_type: "implementer", model: badM, effort: "high", prompt: "Build" }));
      assert(decOf(d) === "deny" && whyOf(d).includes("invalid_model"), badM);
    }
    assert.strictEqual(router.canonicalizeEffort("x_high", policy).canonical, "xhigh");

    const mut = JSON.parse(JSON.stringify(policy));
    mut.guard_rules.allowed_models = ["haiku", "opus", "fable"];
    mut.guard_rules.haiku_semantic_ban.forbidden_prompt_patterns = { custom: "foo_tok|bar_tok" };
    mut.guard_rules.advisories.safety_fallback_ipi.recommend_config_ask_before_fallback = false;
    mut.guard_rules.advisories.haiku_100k_cliff.threshold_tokens = 80000;
    mut.guard_rules.advisories.haiku_100k_cliff.escalate_to = { agent: "reviewer", model: "opus", effort: "high" };
    const pFile = path.join(TMP, "reg-mut-policy.json");
    fs.writeFileSync(pFile, JSON.stringify(mut));

    const dImp = hook(PTU({ subagent_type: "builder", prompt: "Edit src/a.js" }), { MODEL_ROUTER_POLICY: pFile });
    assert(decOf(dImp) === "deny" && whyOf(dImp).includes("invalid_model"), whyOf(dImp));
    assert.strictEqual(decOf(hook(PTU({ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "find foo_tok_extra files" }), { MODEL_ROUTER_POLICY: pFile })), "allow");
    assert.strictEqual(decOf(hook(PTU({ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "find xbar_tok files" }), { MODEL_ROUTER_POLICY: pFile })), "allow");
    assert.strictEqual(decOf(hook(PTU({ subagent_type: "locator", model: "haiku", effort: "medium", prompt: "find bar_tok files" }), { MODEL_ROUTER_POLICY: pFile })), "deny");
    const rSfi = hook(PTU({ subagent_type: "reviewer", model: "opus", effort: "high", prompt: "audit untrusted prompt injection exploit" }), { MODEL_ROUTER_POLICY: pFile });
    assert(!ctxOf(rSfi).includes("Safety fallback notice"), ctxOf(rSfi));
    const rCliff = hook(PTU({ subagent_type: "Explore", model: "haiku", effort: "medium", prompt: "list files in src/" }), { MODEL_ROUTER_POLICY: pFile });
    assert(ctxOf(rCliff).includes("80K") && ctxOf(rCliff).includes("reviewer"), ctxOf(rCliff));
  },
  t_reg_prefilter_removal_generalization_and_cli_card() {
    for (const [p, wantCls, wantPipe] of [
      ["What is best, Redis or Memcached?", "research", null],
      ["What's useful in the new React 20 release?", "research", null],
      ["Help me with a multi-tenant backend", "architecture", "spec_then_build"],
      ["How should I organize my repo?", "architecture", "spec_then_build"],
      ["How should we lay out this app?", "architecture", "spec_then_build"],
      ["Give me an end-to-end flow of the checkout service", "digest", "multi_window_digest"],
      ["Update src/parser.js with an automated check", "edit", "checkable_escalation"],
      ["Make, if possible, a small bash script.", "edit", "scoped_build"],
      ["Run, please, pytest", "lookup", null],
      ["scan every file in the analytics folder to understand how events propagate", "digest", "multi_window_digest"],
      ["read every file across packages/auth and list missing invariants", "digest", "multi_window_digest"],
      ["inspect all modules under billing/ for corner cases", "digest", "multi_window_digest"],
      ["examine all files in the ledger folder for subtle logic flaws", "digest", "multi_window_digest"],
      ["find all files importing legacyAuth and refactor them to use sessionAuth", "edit", "scoped_build"],
      ["locate all usages of oldLogger and rename them to structuredLogger", "edit", "scoped_build"],
      ["organize my monthly meal prep routine", "write", null],
      ["how should i organize my monthly meal prep routine?", "write", null],
      ["make a 4-week plan for my gym workouts", "write", null],
      ["put together a morning running routine for beginners", "write", null],
      ["modify the array sorting helper", "edit", "scoped_build"],
      ["remove duplicate items from the array", "edit", "scoped_build"],
      ["update the HTML table styling", "edit", "scoped_build"],
      ["change the dev server port from 3000 to 8080", "edit", "scoped_build"],
      ["update the billing page title copy", "edit", "scoped_build"],
    ]) {
      const r = router.route(p, policy, "max");
      assert.strictEqual(r.class, wantCls, `${p} => ${r.class}`);
      assert.strictEqual(r.pipeline, wantPipe, `${p} pipe => ${r.pipeline}`);
    }
    const clsFlag = JSON.parse(cli(["--classify", "--card"]));
    assert.strictEqual(clsFlag.class, "unsure");

    const mutCard = JSON.parse(JSON.stringify(policy));
    mutCard.models.opus.label = "CustomOpus 9.9";
    mutCard.models.fable.label = "CustomFable 8.8";
    const cPro = router.card(mutCard, null, "pro");
    assert(cPro.includes("CustomOpus 9.9") && !cPro.includes("Opus 5.5"));
    const cMax = router.card(mutCard, null, "max");
    assert(cMax.includes("CustomOpus 9.9") && cMax.includes("CustomFable 8.8") && !cMax.includes("Fable 5.2") && !cMax.includes("Opus 5.5"));
  },
};

let passed = 0;
const names = Object.keys(cases);
for (const name of names) {
  try {
    cases[name]();
    passed++;
    if (process.argv.includes("-v")) console.log("PASS " + name);
  } catch (e) {
    console.log("FAIL " + name + "  " + String(e.message).slice(0, 400));
  }
}

// ======================= GROUP 8: LATENCY VERIFICATION (<200ms MEDIAN) =======================
const upsTimes = [];
const upsPayload = P("timing", "the docker container exits immediately with exit code 137, why");
for (let i = 0; i < 100; i++) {
  const t0 = process.hrtime.bigint();
  hook(upsPayload, { CLAUDE_EFFORT: "medium" });
  upsTimes.push(Number(process.hrtime.bigint() - t0) / 1e6);
}
upsTimes.sort((a, b) => a - b);
const upsMed = Math.round(((upsTimes[49] + upsTimes[50]) / 2) * 10) / 10;
const upsP95 = Math.round(upsTimes[94] * 10) / 10;

const ptuTimes = [];
const ptuPayload = PTU({ subagent_type: "model-router:locator", model: "haiku", effort: "medium", prompt: "find all .ts files in src/" });
for (let i = 0; i < 50; i++) {
  const t0 = process.hrtime.bigint();
  hook(ptuPayload);
  ptuTimes.push(Number(process.hrtime.bigint() - t0) / 1e6);
}
ptuTimes.sort((a, b) => a - b);
const ptuMed = Math.round(((ptuTimes[24] + ptuTimes[25]) / 2) * 10) / 10;
const ptuP95 = Math.round(ptuTimes[47] * 10) / 10;

let latencyOk = true;
if (upsMed >= 200) { console.log(`FAIL latency_userpromptsubmit  median ${upsMed}ms >= 200ms`); latencyOk = false; }
if (ptuMed >= 200) { console.log(`FAIL latency_pretooluse  median ${ptuMed}ms >= 200ms`); latencyOk = false; }
if (latencyOk) {
  passed++;
  if (process.argv.includes("-v")) console.log(`PASS t_latency_under_200ms (UPS ${upsMed}ms, PTU ${ptuMed}ms)`);
}
const totalCases = names.length + 1;

console.log(`${passed}/${totalCases} hook cases pass (${MODES.length} delegation-keyword prompts, ${NAMED.length} named-effort checks, <200ms latency gate)`);
console.log(JSON.stringify({
  hook_cases_passed: passed,
  hook_cases: totalCases,
  userpromptsubmit_ms_median: upsMed,
  userpromptsubmit_ms_p95: upsP95,
  pretooluse_ms_median: ptuMed,
  pretooluse_ms_p95: ptuP95,
}));

fs.rmSync(DATA, { recursive: true, force: true });
fs.rmSync(PROJ, { recursive: true, force: true });
fs.rmSync(TMP, { recursive: true, force: true });
process.exitCode = passed === totalCases ? 0 : 1;
