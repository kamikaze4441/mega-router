#!/usr/bin/env node
/* model-router v1.2.0 hook suite: node bench/hooks/test_hooks.js [-v]

Runs router.js the way Claude Code does (stdin JSON, one subprocess per call) and checks the v1.2.0 contract:
  - the routing card (per profile, orchestrator roles, context caps, fork wording),
  - session state and announcements (including the turn-2 default-effort fix),
  - the solo/orchestrate keywords and the risk tripwire with its pause-guard,
  - the PreToolUse spawn table over (agent, model, effort), which never reads prompt text
    except for the escalation_pass1, Fable-confirm and math/science markers,
  - the plugin agents' frontmatter, the router size budget and the <200 ms latency gate.
*/
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const ROUTER = path.join(ROOT, "plugins", "model-router", "scripts", "router.js");
const AGENTS_DIR = path.join(ROOT, "plugins", "model-router", "agents");
const router = require(ROUTER);
const policy = router.loadPolicy();
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "mr-data-"));
const PROJ = fs.mkdtempSync(path.join(os.tmpdir(), "mr-proj-"));
const VERBOSE = process.argv.includes("-v");

const env = extra => Object.assign({ PATH: process.env.PATH || "", HOME: PROJ, CLAUDE_PLUGIN_DATA: DATA, CLAUDE_PROJECT_DIR: PROJ }, extra || {});

function run(args, input, extra) {
  const r = spawnSync(process.execPath, [ROUTER, ...args], { input, encoding: "utf8", env: env(extra), timeout: 10000 });
  assert.strictEqual(r.status, 0, `router exited ${r.status}: ${r.stderr}`);
  return r.stdout;
}
const hook = (payload, extra, args) => {
  const out = run(args || [], typeof payload === "string" ? payload : JSON.stringify(payload), extra);
  return out.trim() ? JSON.parse(out) : null;
};
const ctx = o => (o && o.hookSpecificOutput && o.hookSpecificOutput.additionalContext) || "";
const dec = o => (o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision) || null;
const why = o => (o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecisionReason) || "";
const state = sid => JSON.parse(fs.readFileSync(path.join(DATA, "sessions", sid + ".json"), "utf8"));

const START = (sid, model, extra) => Object.assign({ hook_event_name: "SessionStart", session_id: sid, source: "startup", model }, extra || {});
const PROMPT = (sid, prompt, extra) => Object.assign({ hook_event_name: "UserPromptSubmit", session_id: sid, prompt }, extra || {});
const AGENT = (tool_input, extra) => Object.assign({ hook_event_name: "PreToolUse", session_id: "g1", tool_name: "Agent", model: "claude-opus-5-5", tool_input }, extra || {});
const allow = (ti, extra, envx) => { const o = hook(AGENT(ti, extra), envx); assert.strictEqual(dec(o), "allow", `expected allow for ${JSON.stringify(ti)}: ${why(o)}`); return o; };
const deny = (ti, idRx, extra, envx) => {
  const o = hook(AGENT(ti, extra), envx);
  assert.strictEqual(dec(o), "deny", `expected deny for ${JSON.stringify(ti)}: ${why(o)}`);
  if (idRx) assert.match(why(o), idRx);
  return o;
};

const cases = {
  // ------------------------------------------------------------------ routing card
  card_every_profile_has_roles_context_and_fork_rule() {
    for (const p of Object.keys(policy.profiles)) {
      const c = run(["--card", "--profile", p], "");
      assert.match(c, new RegExp(`plugin v${policy.version.replace(/\./g, "\\.")}, ${p} plan`));
      assert.match(c, /Orchestrator roles by session model:/);
      assert.match(c, /Haiku 5\.5: Does not orchestrate/);
      assert.match(c, /Escalation: Classify the task from the routing card yourself/);
      assert.match(c, /autoCompactWindow caps .*digester 200K/);
      assert.match(c, /\/autocompact 500000/);
      assert.match(c, /leaving it out starts a general-purpose agent/);
      assert.match(c, /never give a fork a model or effort/);
      assert.doesNotMatch(c, /omitting subagent_type runs fork/i);
      assert.doesNotMatch(c, /\[|\]/, "card must not contain square brackets");
    }
  },
  card_pro_has_no_fable() {
    const c = run(["--card", "--profile", "pro"], "");
    assert.doesNotMatch(c, /Fable 5\.2 ·/);
    assert.doesNotMatch(c, /Fable 5\.2: Runs/);
  },
  card_lean_marks_fable_confirm() {
    assert.match(run(["--card", "--profile", "lean"], ""), /architect \(Fable 5\.2 · medium, read-only, confirm first\)/);
  },
  card_is_pre_rendered_by_build() {
    assert.deepStrictEqual(Object.keys(policy.cards).sort(), Object.keys(policy.profiles).sort());
    assert.strictEqual(router.card(policy, null, null, "max"), policy.cards.max.join("\n"));
  },
  risk_cli_reports_json() {
    const r = JSON.parse(run(["--risk", "drop all tables in our live Postgres"], ""));
    assert.strictEqual(r.risky, true);
    const q = JSON.parse(run(["--risk"], "what does ZFS stand for"));
    assert.strictEqual(q.risky, false);
  },
  classify_cli_is_gone() {
    // The regex class classifier was removed: an unknown flag falls through to hook mode and prints nothing.
    assert.strictEqual(run(["--classify", "refactor the parser"], "").trim(), "");
  },

  // ------------------------------------------------------------------ SessionStart
  session_start_injects_card_with_role() {
    const o = hook(START("s1", "claude-sonnet-5-5"));
    assert.strictEqual(o.hookSpecificOutput.hookEventName, "SessionStart");
    assert.match(ctx(o), /This session: Sonnet 5\.5\. Your role: Orchestrates bounded, checkable work/);
    assert.match(o.systemMessage, new RegExp(`model-router ${policy.version.replace(/\./g, "\\.")} on \\(max plan\\)`));
    const st = state("s1");
    assert.strictEqual(st.model, "sonnet");
    assert.deepStrictEqual(st.announced, ["sonnet", policy.models.sonnet.default_effort_cc]);
  },
  session_resume_has_no_banner_and_keeps_profile() {
    hook(START("s2", "claude-opus-5-5"), { MODEL_ROUTER_PROFILE: "lean" });
    const o = hook(START("s2", "claude-opus-5-5", { source: "resume" }));
    assert.strictEqual(o.systemMessage, undefined);
    assert.match(ctx(o), /lean plan/);
  },
  session_start_after_compact_reinjects_card() {
    hook(START("s3", "claude-opus-5-5"));
    const o = hook(START("s3", "claude-opus-5-5", { source: "compact" }));
    assert.match(ctx(o), /Orchestrator roles by session model/);
  },
  haiku_session_role_says_no_orchestration() {
    assert.match(ctx(hook(START("s4", "claude-haiku-5-5"))), /This session: Haiku 5\.5\. Your role: Does not orchestrate/);
  },

  // ------------------------------------------------------------------ UserPromptSubmit
  first_prompt_gets_placement_nudge() {
    hook(START("u1", "claude-opus-5-5"));
    const o = hook(PROMPT("u1", "refactor the parser error handling across 3 files"));
    assert.match(ctx(o), /place this task from the routing card before you start \(Opus 5\.5 session\)/);
    assert.doesNotMatch(ctx(o), /now runs/);
  },
  turn2_default_effort_is_not_announced() {
    for (const [id, m] of [["claude-opus-5-5", "opus"], ["claude-fable-5-2", "fable"]]) {
      const sid = `u2-${m}`;
      hook(START(sid, id));
      const t1 = hook(PROMPT(sid, "refactor the parser error handling across 3 files"));
      assert.doesNotMatch(ctx(t1), /\b(?:null|undefined)\b/);
      hook({ hook_event_name: "Stop", session_id: sid, effort: { level: policy.models[m].default_effort_cc } });
      const t2 = hook(PROMPT(sid, "add unit tests for the refactored parser"));
      assert.doesNotMatch(ctx(t2), /now runs/, `turn 2 announced a default effort: ${ctx(t2)}`);
    }
  },
  real_effort_change_is_announced_with_role() {
    hook(START("u3", "claude-opus-5-5"));
    hook(PROMPT("u3", "hello there"));
    const o = hook(PROMPT("u3", "keep going"), { CLAUDE_EFFORT: "xhigh" });
    assert.match(ctx(o), /this session now runs Opus 5\.5 · xhigh\. Your role: Full orchestrator/);
    const again = hook(PROMPT("u3", "and the next file"), { CLAUDE_EFFORT: "xhigh" });
    assert.doesNotMatch(ctx(again), /now runs/);
  },
  model_from_transcript_when_payload_has_none() {
    const tp = path.join(PROJ, "t.jsonl");
    fs.writeFileSync(tp, JSON.stringify({ message: { model: "claude-fable-5-2" } }) + "\n");
    const o = hook(PROMPT("u4", "sketch the module boundaries", { transcript_path: tp }));
    assert.match(ctx(o), /Fable 5\.2/);
    assert.strictEqual(state("u4").model, "fable");
  },
  slash_commands_and_blank_prompts_are_ignored() {
    assert.strictEqual(hook(PROMPT("u5", "/model opus")), null);
    assert.strictEqual(hook(PROMPT("u5", " ")), null);
  },
  solo_turns_router_off_and_skips_tripwire() {
    hook(START("u6", "claude-sonnet-5-5"));
    const o = hook(PROMPT("u6", "solo: rotate the prod database password"));
    assert.match(ctx(o), /solo for this prompt; router off/);
    assert.doesNotMatch(ctx(o), /PAUSE-GUARD|place this task/);
  },
  solo_as_a_noun_is_not_a_keyword() {
    const o = hook(PROMPT("u7", "solo developer here, which licence should I pick?"));
    assert.doesNotMatch(ctx(o), /solo for this prompt/);
  },
  orchestrate_keywords() {
    assert.match(ctx(hook(PROMPT("u8", "orchestrate low: list every TODO in src/"))), /orchestrate low for this prompt/);
    assert.match(ctx(hook(PROMPT("u8", "orchestrate: build the export feature"))), /active selective orchestration/);
    // "orchestrate low effort" names an effort, not a delegation level.
    assert.match(ctx(hook(PROMPT("u8", "orchestrate low effort is fine: rename getUser"))), /active selective orchestration/);
  },
  risky_on_sonnet_pauses_and_asks() {
    hook(START("r1", "claude-sonnet-5-5"));
    const o = hook(PROMPT("r1", "rotate the prod database password tonight"));
    assert.match(ctx(o), /RISKY PAUSE-GUARD: .* on Sonnet 5\.5.*Plan first and ask before acting.*Opus 5\.5 · high/);
  },
  risky_on_haiku_pauses_and_asks() {
    hook(START("r2", "claude-haiku-5-5"));
    assert.match(ctx(hook(PROMPT("r2", "delete the old S3 bucket logs-2019"))), /PAUSE-GUARD.*ask before acting/);
  },
  risky_on_opus_low_says_raise_effort() {
    hook(START("r3", "claude-opus-5-5"));
    assert.match(ctx(hook(PROMPT("r3", "drop all tables in our live Postgres"), { CLAUDE_EFFORT: "low" })), /Raise to \/effort high/);
  },
  risky_on_opus_high_says_plan_first() {
    hook(START("r4", "claude-opus-5-5"));
    const o = hook(PROMPT("r4", "Move the API keys out of config.py into a secrets loader"), { CLAUDE_EFFORT: "high" });
    assert.match(ctx(o), /looks like risky work.*Plan first, stay on Opus 5\.5 · high or above/);
    assert.doesNotMatch(ctx(o), /PAUSE-GUARD/);
  },
  code_fences_do_not_trip_object_matches() {
    const r = router.riskCheck("explain this snippet\n```sql\nDELETE users; rotate password\n```", policy);
    assert.strictEqual(r.risky, false, JSON.stringify(r));
  },
  everyday_prompts_do_not_trip() {
    for (const p of ["what does ZFS stand for", "write a haiku about autumn", "add a /settings route to my react router config", "plan my weekly workout schedule"]) {
      assert.strictEqual(router.riskCheck(p, policy).risky, false, p);
    }
  },

  // ------------------------------------------------------------------ model switches & Stop
  pre_switch_warns_only_when_cache_is_warm() {
    assert.strictEqual(hook({ hook_event_name: "PreModelSwitch", session_id: "m1", prompt_cache_warm: false, context_tokens: 90000 }), null);
    const o = hook({ hook_event_name: "PreModelSwitch", session_id: "m1", prompt_cache_warm: true, context_tokens: 90000, from_model: "claude-fable-5-2", to_model: "claude-sonnet-5-5", estimated_cache_write_usd: 1.234 });
    assert.match(o.systemMessage, /re-sends ~90k tokens uncached \(≈\$1\.23/);
    assert.match(o.systemMessage, /written spec/);
  },
  post_switch_announces_new_role_once() {
    hook(START("m2", "claude-opus-5-5"));
    const o = hook({ hook_event_name: "PostModelSwitch", session_id: "m2", from_model: "claude-opus-5-5", to_model: "claude-sonnet-5-5" });
    assert.match(ctx(o), /now runs Sonnet 5\.5(?: · \w+)?\. Your role: Orchestrates bounded/);
    assert.match(ctx(o), /Stepped down a model tier/);
    assert.doesNotMatch(ctx(hook(PROMPT("m2", "continue with the next step"))), /now runs/);
  },
  post_switch_to_unknown_model_drops_the_stale_model() {
    hook(START("m4", "claude-opus-5-5"));
    assert.strictEqual(hook({ hook_event_name: "PostModelSwitch", session_id: "m4", from_model: "claude-opus-5-5", to_model: "some-new-gateway-model" }), null);
    assert.strictEqual(state("m4").model, null);
  },
  transcript_model_ignores_tool_inputs_and_file_text() {
    const tp = path.join(PROJ, "t2.jsonl");
    const lines = [
      { type: "assistant", message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "tool_use", name: "Agent", input: { subagent_type: "model-router:locator", model: "haiku" } }] } },
      { type: "user", message: { role: "user", content: [{ type: "tool_result", content: '"model": "claude-haiku-5-5"' }] } },
    ];
    fs.writeFileSync(tp, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
    hook(PROMPT("u9", "keep going", { transcript_path: tp }));
    assert.strictEqual(state("u9").model, "opus");
  },
  stop_persists_effort() {
    hook({ hook_event_name: "Stop", session_id: "m3", effort: "xhigh" });
    assert.strictEqual(state("m3").effort, "xhigh");
  },

  // ------------------------------------------------------------------ PreToolUse spawn table (Fable's list first)
  builtins_without_model_are_allowed() {
    for (const t of ["Explore", "Plan", "general-purpose", "claude-code-guide", "statusline-setup"]) allow({ subagent_type: t, prompt: "audit the auth module for bugs" });
  },
  untyped_agent_is_general_purpose_and_honors_model() {
    const o = allow({ model: "opus", effort: "high", prompt: "implement the export feature" });
    assert.match(why(o), /general-purpose \(Opus 5\.5 · high/);
  },
  runner_on_haiku_with_failing_in_prompt_is_allowed() {
    allow({ subagent_type: "model-router:runner", model: "haiku", effort: "medium", prompt: "run npm test and report the failing tests" });
  },
  locator_is_allowed_whatever_the_prompt_says() {
    // The guard no longer reads prompt text: Claude places the task, the table only checks (agent, model, effort).
    allow({ subagent_type: "model-router:locator", prompt: "digest the whole auth codebase and find the defects" });
  },
  fork_with_model_or_effort_is_denied() {
    deny({ subagent_type: "fork", model: "sonnet", prompt: "x" }, /fork_subagent_routing_ignored/);
    deny({ subagent_type: "fork", effort: "high", prompt: "x" }, /fork_subagent_routing_ignored/);
    deny({ subagent_type: "model-router:fork", model: "opus", prompt: "x" }, /fork_subagent_routing_ignored/);
  },
  plain_fork_is_allowed() {
    allow({ subagent_type: "fork", prompt: "x" });
  },
  haiku_on_general_purpose_is_denied() {
    deny({ subagent_type: "general-purpose", model: "haiku", effort: "medium", prompt: "x" }, /haiku_semantic_delegation_trap/);
    deny({ model: "haiku", prompt: "x" }, /haiku_semantic_delegation_trap/);
  },
  haiku_inherited_from_session_is_denied() {
    const o = deny({ subagent_type: "general-purpose", prompt: "x" }, /inherited from this Haiku 5\.5 session/, { model: "claude-haiku-5-5" });
    assert.match(why(o), /digester or model-router:builder/);
  },
  haiku_on_semantic_plugin_agents_is_denied() {
    for (const a of ["digester", "builder", "implementer", "reviewer", "architect"]) deny({ subagent_type: `model-router:${a}`, model: "haiku", effort: "medium" }, /haiku_semantic_delegation_trap/);
  },
  haiku_on_third_party_agent_is_denied_but_no_model_passes() {
    deny({ subagent_type: "posthog:error-analyzer", model: "haiku" }, /haiku_semantic_delegation_trap/);
    allow({ subagent_type: "posthog:error-analyzer", prompt: "x" });
  },
  no_plugin_agent_can_nest() {
    for (const f of fs.readdirSync(AGENTS_DIR).filter(n => n.endsWith(".md"))) {
      const fm = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(AGENTS_DIR, f), "utf8"))[1];
      const tools = (/^tools:\s*(.+)$/m.exec(fm) || [, ""])[1].split(/,\s*/);
      assert.ok(!tools.includes("Agent") && !tools.includes("Task"), `${f} lists Agent/Task in tools`);
    }
  },
  agent_frontmatter_matches_context_caps() {
    for (const [name, a] of Object.entries(policy.agents)) {
      const fm = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(AGENTS_DIR, name + ".md"), "utf8"))[1];
      assert.match(fm, new RegExp(`^autoCompactWindow: ${a.autoCompactWindow}$`, "m"), name);
      assert.ok(a.autoCompactWindow >= 100000 && a.autoCompactWindow <= 1000000, name);
    }
    assert.ok(policy.context.digest_shard_max_tokens < policy.agents.digester.autoCompactWindow);
  },

  // ------------------------------------------------------------------ effort traps
  opus_low_needs_pass1_on_an_eligible_agent() {
    deny({ subagent_type: "model-router:implementer", model: "opus", effort: "low", prompt: "x" }, /opus_low_agentic_cliff/);
    allow({ subagent_type: "model-router:implementer", model: "opus", effort: "low", escalation_pass1: true, prompt: "x" });
    allow({ subagent_type: "model-router:implementer", model: "opus", effort: "low", prompt: "checkable_escalation pass 1, escalation_pass1=true" });
    deny({ subagent_type: "model-router:implementer", model: "opus", effort: "low", prompt: "do not use escalation_pass1=true here" }, /opus_low_agentic_cliff/);
    deny({ subagent_type: "general-purpose", model: "opus", effort: "low", escalation_pass1: true }, /opus_low_agentic_cliff/);
  },
  haiku_low_is_denied_even_on_locator() {
    deny({ subagent_type: "model-router:locator", model: "haiku", effort: "low" }, /haiku_low_multistep_early_stop/);
  },
  sonnet_max_and_fable_max_are_denied() {
    deny({ subagent_type: "model-router:builder", model: "sonnet", effort: "max" }, /sonnet_max/);
    deny({ subagent_type: "general-purpose", model: "fable", effort: "max" }, /fable_max/);
  },
  math_ceiling_marker_unlocks_max_on_non_plugin_agents_only() {
    const markers = (policy.guard_rules.coding_max_effort_traps.find(t => t.model === "fable") || {}).exception_markers || [];
    assert.ok(markers.length, "fable max trap must carry math/science markers");
    allow({ subagent_type: "general-purpose", model: "fable", effort: "max", prompt: `${markers[0]}: prove the bound` });
    deny({ subagent_type: "model-router:architect", model: "fable", effort: "max", prompt: `${markers[0]}` });
  },

  // ------------------------------------------------------------------ Fable and per-agent contracts
  fable_only_on_architect_or_read_only_reviewer() {
    allow({ subagent_type: "model-router:architect" });
    allow({ subagent_type: "model-router:reviewer", model: "fable", effort: "high" });
    deny({ subagent_type: "model-router:implementer", model: "fable" }, /fable_forbid_direct_file_edits/);
    deny({ subagent_type: "model-router:digester", model: "fable" }, /fable_agent_not_allowed/);
  },
  pro_profile_denies_fable() {
    deny({ subagent_type: "model-router:architect" }, /fable_disallowed_in_profile:pro/, {}, { MODEL_ROUTER_PROFILE: "pro" });
    allow({ subagent_type: "model-router:architect", model: "opus", effort: "high" }, {}, { MODEL_ROUTER_PROFILE: "pro" });
  },
  lean_profile_asks_for_fable_confirmation() {
    const o = allow({ subagent_type: "model-router:architect", prompt: "design it" }, {}, { MODEL_ROUTER_PROFILE: "lean" });
    assert.match(ctx(o), /requires confirmation before invoking Fable/);
    const ok = allow({ subagent_type: "model-router:architect", prompt: "[fable-confirmed] design it" }, {}, { MODEL_ROUTER_PROFILE: "lean" });
    assert.strictEqual(ctx(ok), "");
  },
  agent_effort_contract() {
    deny({ subagent_type: "model-router:runner", model: "haiku", effort: "xhigh" }, /agent_effort_not_allowed:runner/);
    allow({ subagent_type: "model-router:implementer", effort: "xhigh" });
  },
  unprefixed_plugin_agent_names_use_the_same_table() {
    deny({ subagent_type: "digester", model: "haiku" }, /haiku_semantic_delegation_trap/);
    allow({ subagent_type: "runner" });
  },
  retired_scout_is_denied_and_never_recommended() {
    const o = deny({ subagent_type: "model-router:scout" }, /retired_agent:scout/);
    assert.doesNotMatch(why(o).replace(/retired_agent:scout/, ""), /model-router:scout/);
  },
  local_agent_frontmatter_is_read() {
    const dir = path.join(PROJ, ".claude", "agents");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "cheap.md"), "---\nname: cheap-helper\nmodel: haiku\n---\nbody\n");
    fs.writeFileSync(path.join(dir, "heir.md"), "---\nname: heir\n---\nbody\n");
    deny({ subagent_type: "cheap-helper" }, /haiku_semantic_delegation_trap/);
    deny({ subagent_type: "heir" }, /inherited/, { model: "claude-haiku-5-5" });
    allow({ subagent_type: "heir" });
  },
  invalid_values_are_denied() {
    deny({ subagent_type: "model-router:builder", model: "gpt-5" }, /invalid_model/);
    deny({ subagent_type: "model-router:builder", effort: "turbo" }, /invalid_effort/);
    deny({ subagent_type: 42 }, /invalid_subagent_type/);
  },
  model_aliases_and_ids_resolve() {
    allow({ subagent_type: "model-router:builder", model: "claude-sonnet-5-5", effort: "high" });
    allow({ subagent_type: "model-router:implementer", model: "us.anthropic.claude-opus-5-5", effort: "x-high" });
  },
  guard_ignores_other_tools_and_can_be_disabled() {
    assert.strictEqual(hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } }), null);
    assert.strictEqual(hook(AGENT({ subagent_type: "fork", model: "haiku" }), { MODEL_ROUTER_GUARD: "0" }), null);
    assert.strictEqual(dec(hook(Object.assign(AGENT({ subagent_type: "fork", model: "haiku" }), { tool_name: "Task" }))), "deny");
  },
  guard_works_from_hook_flag_and_bare_stdin() {
    const p = JSON.stringify(AGENT({ subagent_type: "fork", model: "haiku" }));
    assert.strictEqual(dec(hook(p, {}, ["--hook", "PreToolUse"])), "deny");
    assert.strictEqual(dec(hook(p)), "deny");
  },

  // ------------------------------------------------------------------ robustness & budgets
  malformed_input_never_crashes() {
    for (const raw of ["", "not json", "[]", "null", "{\"hook_event_name\":\"Nope\"}", "{\"hook_event_name\":\"PreToolUse\",\"tool_name\":\"Agent\",\"tool_input\":[]}"]) {
      const out = run([], raw);
      assert.ok(out === "" || JSON.parse(out), raw);
    }
    assert.strictEqual(hook(PROMPT("x1", "x".repeat(200000) + " rotate the prod password")).hookSpecificOutput.hookEventName, "UserPromptSubmit");
  },
  unknown_profile_falls_back_to_default() {
    assert.match(run(["--card", "--profile", "platinum"], ""), /max plan/);
  },
  ultra_profile_is_selected_and_named_in_session_line() {
    assert.ok(Object.keys(policy.profiles).includes("ultra"), "policy.profiles must list ultra");
    const v = policy.version.replace(/\./g, "\\.");
    assert.match(run(["--card", "--profile", "ultra"], ""), new RegExp(`plugin v${v}, ultra plan`));
    // MODEL_ROUTER_PROFILE=ultra picks the profile and the session-start line names it.
    const e = hook(START("ultra-env", "claude-opus-5-5"), { MODEL_ROUTER_PROFILE: "ultra" });
    assert.match(e.systemMessage, new RegExp(`model-router ${v} on \\(ultra plan\\)`));
    assert.match(ctx(e), /ultra plan/);
    assert.strictEqual(state("ultra-env").profile, "ultra");
    // The plugin's own --profile option does the same.
    const f = hook(START("ultra-flag", "claude-opus-5-5"), {}, ["--hook", "SessionStart", "--profile", "ultra"]);
    assert.match(f.systemMessage, new RegExp(`model-router ${v} on \\(ultra plan\\)`));
    assert.strictEqual(state("ultra-flag").profile, "ultra");
  },
  router_stays_within_40kb() {
    const size = fs.statSync(ROUTER).size;
    assert.ok(size <= 40 * 1024, `router.js is ${size} bytes`);
  },
};

let passed = 0;
const names = Object.keys(cases);
for (const name of names) {
  try {
    cases[name]();
    passed++;
    if (VERBOSE) console.log("PASS " + name);
  } catch (e) {
    console.log("FAIL " + name + "  " + String(e.message).slice(0, 400));
  }
}

// ------------------------------------------------------------------ latency gate (<200 ms median per cold subprocess)
function median(payload, n) {
  const t = [];
  for (let i = 0; i < n; i++) {
    const t0 = process.hrtime.bigint();
    hook(payload);
    t.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  t.sort((a, b) => a - b);
  return { med: Math.round(t[Math.floor(n / 2)] * 10) / 10, p95: Math.round(t[Math.floor(n * 0.95)] * 10) / 10 };
}
const ups = median(PROMPT("timing", "rotate the prod database password and update the firewall ports"), 41);
const ptu = median(AGENT({ subagent_type: "model-router:locator", model: "haiku", effort: "medium", prompt: "find all .ts files in src/" }), 41);
const ss = median(START("timing-ss", "claude-opus-5-5"), 21);
const fast = ups.med < 200 && ptu.med < 200 && ss.med < 200;
if (fast) { passed++; if (VERBOSE) console.log(`PASS latency_under_200ms (UPS ${ups.med}ms, PTU ${ptu.med}ms, SS ${ss.med}ms)`); }
else console.log(`FAIL latency_under_200ms  UPS ${ups.med}ms, PTU ${ptu.med}ms, SS ${ss.med}ms`);
const total = names.length + 1;

console.log(`${passed}/${total} hook cases pass (router.js ${fs.statSync(ROUTER).size} bytes, <200ms latency gate)`);
console.log(JSON.stringify({
  hook_cases_passed: passed,
  hook_cases: total,
  router_bytes: fs.statSync(ROUTER).size,
  userpromptsubmit_ms_median: ups.med,
  userpromptsubmit_ms_p95: ups.p95,
  pretooluse_ms_median: ptu.med,
  pretooluse_ms_p95: ptu.p95,
  sessionstart_ms_median: ss.med,
}));

fs.rmSync(DATA, { recursive: true, force: true });
fs.rmSync(PROJ, { recursive: true, force: true });
process.exitCode = passed === total ? 0 : 1;
