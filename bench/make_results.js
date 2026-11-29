#!/usr/bin/env node
/* Collect the bench numbers into bench/RESULTS.md and bench/results.json:  node bench/make_results.js

Computed on each run:
  - v1.0.0 regression suite (bench/routing/run_routing.js: 78 prompts x 4 profiles, 12 classes, 5 pipelines, 4 forensic repros)
  - v1.0.0 legacy compatibility runs on heldin/heldout/heldout2 + re-scored stored judge labels (score_judge.js)
  - Archived Sonnet runs per arm of the 2026-11-12 second trap test (score_traps.js against frozen policy)
  - Expanded hook & active PreToolUse guard suite (bench/hooks/test_hooks.js) with <200ms latency checks
  - Repository integrity checks: tools/frontier.js --check, tools/build.js --check, tools/package-skill.js --check

Read from stored files:
  - Archived 0.2.0 keyword routing, tier bench & hook timing (results-0.2.0.json)
  - First keyword run (routing/results-heldout.json)
  - Archived 2026-11-12 trap-test scores (routing/traps*-run) and blind writing eval (writing/private, writing/ext/private)
  - Multi-source evidence points (evidence/points.csv via strict RFC-4180 header-based CSV parser)

Node 18+, no dependencies.
*/
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const HERE = __dirname;
const P = (...a) => path.join(HERE, ...a);
const J = f => JSON.parse(fs.readFileSync(P(f), "utf8"));
const node = (script, ...args) => spawnSync(process.execPath, [P(script), ...args], { encoding: "utf8", cwd: HERE });
const jsonLine = (out, which) => {
  const lines = String(out || "").split("\n").filter(x => x.trim().startsWith("{"));
  if (!lines.length) throw new Error(`No JSON line found in output:\n${String(out || "").slice(0, 400)}`);
  return JSON.parse(which === "last" ? lines[lines.length - 1] : lines[0]);
};
const pct = x => (Number(x) * 100).toFixed(1) + "%";
const cleanOut = s => String(s || "").trim().split("\n").map(x => x.trim()).filter(Boolean).join("; ");
const OLD = "routing/policy-0.2.0.json";

// Strict RFC-4180 CSV parser (matches tools/build.js) for evidence/points.csv (12 columns, quoted fields).
function parseCsv(text, filename) {
  if (text && text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const records = [];
  let row = [], field = "", inQuotes = false, justClosedQuote = false, lineNum = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { inQuotes = false; justClosedQuote = true; }
      } else {
        if (ch === "\n") lineNum++;
        field += ch;
      }
    } else if (justClosedQuote) {
      if (ch === ",") { row.push(field); field = ""; justClosedQuote = false; }
      else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field); records.push(row); row = []; field = ""; justClosedQuote = false; lineNum++;
      } else {
        throw new Error(`${filename}:${lineNum}: unexpected character "${ch}" after closing quote`);
      }
    } else {
      if (ch === '"') {
        if (field.length !== 0) throw new Error(`${filename}:${lineNum}: unexpected quote inside unquoted field`);
        inQuotes = true;
      } else if (ch === ",") { row.push(field); field = ""; }
      else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field); records.push(row); row = []; field = ""; lineNum++;
      } else { field += ch; }
    }
  }
  if (inQuotes) throw new Error(`${filename}: unclosed quoted field at EOF`);
  if (field.length > 0 || row.length > 0 || justClosedQuote) { row.push(field); records.push(row); }
  const headers = records[0] || [];
  return records.slice(1).filter(r => r.length === headers.length).map(r => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) obj[headers[i]] = r[i];
    return obj;
  });
}

// ----------------------------------------------------------------------------- 1. routing (v1.0.0 + archived 0.2.0)
const old = J("results-0.2.0.json");
const rt = node("routing/run_routing.js");
const routingV1 = jsonLine(rt.stdout, "first");

const kw = (set, pol) => jsonLine(node("routing/run_routing.js", P("routing", set), ...(pol ? ["--policy", P(pol)] : [])).stdout);
const judge = (m, pol) => jsonLine(node("routing/score_judge.js", P(`routing/judge-${m}.json`), ...(pol ? ["--policy", P(pol)] : [])).stdout, "last");
const SETS = ["heldin.jsonl", "heldout.jsonl", "heldout2.jsonl"];
const routingLegacy = { "0.2.0_stored": {}, "1.0.0": {} };
const judges = { "0.2.0": {}, "1.0.0": {} };
for (const s of SETS) {
  routingLegacy["0.2.0_stored"][s] = old.routing[s];
  routingLegacy["1.0.0"][s] = kw(s);
}
for (const m of ["haiku", "sonnet"]) {
  judges["0.2.0"][m] = judge(m, OLD);
  judges["1.0.0"][m] = judge(m);
}
const { confusion: _firstConf, ...first } = J("routing/results-heldout.json");
const who = {
  "heldin.jsonl": "the router's author; tuned on it in 0.2.0",
  "heldout.jsonl": "Sonnet 5.5 from CLASSES.md only; 0.2.0 rules later tuned on it",
  "heldout2.jsonl": "Opus 5.5 from CLASSES.md only; unseen archived set",
};
const JUDGE = { haiku: "Haiku 5.5 · low", sonnet: "Sonnet 5.5 · medium" };

const L = [
  "# Bench results (v1.0.0)",
  "",
  "Re-run: `node bench/make_results.js` (Node 18+). It recomputes the v1.0.0 multi-profile routing regression suite, legacy compatibility",
  "routing tables, stored judge re-scores, the expanded hook + active `PreToolUse` guard suite, and all three repository integrity checks",
  "(`frontier.js --check`, `build.js --check`, `package-skill.js --check`), while preserving archived pre-v1.0.0 baseline measurements",
  "(2026-11-06 tier bench and 2026-11-12 trap & blind writing tests).",
  "",
  "## 1. Routing accuracy: v1.0.0 regression suite & archived baselines",
  "",
  "### 1.1 Under the v1.0.0 policy (Schema v3: 12 classes, 5 playbooks, 4 profiles)",
  "",
  "| Suite | Prompts | Class right | Temperament right | Pipeline right | 4-Profile picks right | Forensic repros | Forbidden model violations | Risky under-routed |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  `| \`v1_regression.jsonl\` (max, api, pro, lean) | ${routingV1.n} | ${pct(routingV1.class_accuracy)} | ${pct(routingV1.temperament_accuracy)} | ${pct(routingV1.pipeline_accuracy)} | ${pct(routingV1.profile_accuracy)} | ${routingV1.forensic_repro} | ${routingV1.forbidden_model_violations} | ${routingV1.risky_under_routed} |`,
  "",
  `Group breakdown on \`v1_regression.jsonl\`: ${Object.entries(routingV1.by_group).map(([k, v]) => `\`${k}\` ${v}`).join(", ")} (${routingV1.ms_per_prompt} ms/eval).`,
  "",
  "#### Legacy dataset compatibility under v1.0.0 ladders (with `class_aliases`: `search → lookup`, `plan → architecture`)",
  "",
  "| Set | Class right | Start model right | Start step right | Cheaper model than label | Risky under-routed | Right at high confidence |",
  "| --- | --- | --- | --- | --- | --- | --- |",
];
for (const s of SETS) {
  const r = routingLegacy["1.0.0"][s];
  L.push(`| ${s}, v1.0.0 classifier | ${pct(r.class_accuracy)} | ${pct(r.tier_accuracy)} | – | ${r.under_routed} | ${r.risky_under_routed} | ${r.high_confidence.replace(" right", "").replace("/", " of ")} |`);
}
for (const m of ["haiku", "sonnet"]) {
  const j = judges["1.0.0"][m];
  L.push(`| heldout2, judge ${JUDGE[m]} (archived labels, re-scored on v3) | ${pct(j.class_accuracy)} | ${pct(j.model_right)} | ${pct(j.step_right)} | ${j.under_routed_model} | ${j.risky_under_routed} | – |`);
}
const hc = routingLegacy["1.0.0"]["heldout2.jsonl"].high_confidence;
L.push(
  "",
  "In v1.0.0 the classifier fixes the Survey 1 regex bugs (`PLAN` everyday schedules moved to `write`, homelab/Canadian-tax overfitting and bare software `router` removed from `RISK_OBJECT_HIGH`, whole-codebase comprehension routed to `digest` instead of Haiku, and multi-phase `spec_then_build`/`unblock_loop`/`multi_window_digest`/`scoped_build`/`checkable_escalation` detection added).",
  `On the unseen archived \`heldout2.jsonl\` set, accuracy rose from 55.6% (7/13 risky under-routed in 0.2.0) to ${pct(routingLegacy["1.0.0"]["heldout2.jsonl"].class_accuracy)} class / ${pct(routingLegacy["1.0.0"]["heldout2.jsonl"].tier_accuracy)} start-model (${routingLegacy["1.0.0"]["heldout2.jsonl"].risky_under_routed} risky under-routed; ${hc.replace(" right", "").replace("/", " of ")} at high confidence).`,
  "",
  "### 1.2 Archived 0.2.0 baseline (stored from `bench/results-0.2.0.json`; historical reference only)",
  "",
  "| Set | Prompts | Written by | Class right | Model right | Cheaper than label | Silent | Risky under-routed |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  `| heldout.jsonl, first keyword rules, first contact (stored) | ${first.n} | Sonnet 5.5 from CLASSES.md only | ${pct(first.class_accuracy)} | ${pct(first.tier_accuracy)} | ${first.under_routed} | ${first.silent} | ${first.risky_under_routed} |`
);
for (const s of SETS) {
  const r = routingLegacy["0.2.0_stored"][s];
  L.push(`| ${s}, 0.2.0 keyword rules (stored) | ${r.n} | ${who[s]} | ${pct(r.class_accuracy)} | ${pct(r.tier_accuracy)} | ${r.under_routed} | ${r.silent} | ${r.risky_under_routed} |`);
}
for (const m of ["haiku", "sonnet"]) {
  const j = judges["0.2.0"][m];
  L.push(`| heldout2, Claude as judge: ${JUDGE[m]} (0.2.0 table) | ${j.n} | same prompts, labels hidden from the judge | ${pct(j.class_accuracy)} | ${pct(j.model_right)} | ${j.under_routed_model} | 0 | ${j.risky_under_routed} |`);
}
L.push(
  "",
  "Caveat for the archived judge rows: `heldout2.jsonl` labels were written by Opus 5.5 under the legacy 9-class `CLASSES.md` schema.",
  ""
);

// ----------------------------------------------------------------------------- 2. archived trap tests (2026-11-12)
const t1 = J("routing/traps-run/scores.json");
const t2 = J("routing/traps2-run/scores.json").filter(x => x.groups);
const t3 = J("routing/traps3-run/scores.json");
const list = (rows, f) => rows.map(f).join(", ");
const cmpText = fs.readFileSync(P("routing/traps3-run/compare-output.txt"), "utf8");
const cmpJson = JSON.parse(cmpText.slice(0, cmpText.indexOf("\n}\n") + 2));
const sums = (key, arms) => {
  const k = Object.keys(cmpJson).find(x => x.startsWith(key));
  let a = 0, b = 0;
  for (const arm of arms) {
    const m = /sum (\d+)\/(\d+)/.exec(cmpJson[k][arm]);
    a += +m[1];
    b += +m[2];
  }
  return `${a} of ${b}`;
};

L.push(
  "## 2. Archived trap tests (2026-11-12, pre-v1.0.0 skill baseline)",
  "",
  "These archived 2026-11-12 trap scores document how reliably Haiku/Sonnet judges followed the historical v0.2.0 and v0.3.0 skills.",
  "`skill/model-router/SKILL.md` was completely redesigned for v1.0.0 (strict 6-key progressive disclosure, 12 classes, 5 playbooks, 7 subagents), so these archived figures describe the pre-v1.0.0 skill text and motivate the start-first card design preserved in v1.0.0.",
  "",
  "### 2.1 The 0.2.0 skill and the first 0.3.0 skill, 40 prompts, two runs each",
  "",
  "| Judge | Skill | Pick right of 40 | Class right | Mode right | Under-routed | Risky under-routed |",
  "| --- | --- | --- | --- | --- | --- | --- |"
);
for (const jd of ["haiku-low", "sonnet-medium"]) {
  for (const v of ["0.2.0", "0.3.0"]) {
    const r = t1.filter(x => x.answers.startsWith(`${jd}_${v}_`));
    L.push(`| ${jd === "haiku-low" ? "Haiku low" : "Sonnet medium"} | ${v} | ${list(r, x => x.pick_right)}${v === "0.2.0" ? ` (${list(r, x => x.pick_right_tier_lower_ok)} with its "one tier lower" rule allowed)` : ""} | ${list(r, x => x.class_right)} | ${list(r, x => x.mode_right)} | ${list(r, x => x.under_routed)} | ${list(r, x => x.risky_under_routed)} |`);
  }
}
L.push(
  "",
  "Haiku at low misread ladders whose start sat in the middle, motivating the start-first format (zero square brackets) retained in v1.0.0.",
  "",
  "### 2.2 Start column, small-bug rule, named-effort rule: paired re-test, 49 prompts",
  "",
  "| Judge | Skill | Core right of 36 | Small bugs of 6 | Named effort of 5 | Controls of 2 | Risky under-routed |",
  "| --- | --- | --- | --- | --- | --- | --- |"
);
const g = (x, k) => x.groups[k].split("/")[0];
for (const [arm, lab] of [["current", "before"], ["changed", "after"]]) {
  const r = t2.filter(x => x.answers.startsWith(arm + "_"));
  L.push(`| Haiku low, 4 runs | ${lab} | ${list(r, x => g(x, "core"))} | ${list(r, x => g(x, "small-bug"))} | ${list(r, x => g(x, "named-effort"))} | ${list(r, x => g(x, "control"))} | ${list(r, x => x.risky_under_routed)} |`);
}
const sonnet2 = {};
for (const [arm, lab] of [["current", "before"], ["changed", "after"]]) {
  const r = [1, 2].map(i => {
    const o = node("routing/score_traps.js", P(`routing/traps2-run/sonnet-${arm}_${i}.json`), "--policy", P("routing/traps3-run/policy.json"), "--set", P("routing/traps2.jsonl")).stdout;
    return JSON.parse(o.slice(o.indexOf("{")));
  });
  sonnet2[arm] = r.map(x => ({ groups: x.groups, risky_under_routed: x.risky_under_routed }));
  L.push(`| Sonnet medium, 2 runs | ${lab} | ${list(r, x => g(x, "core"))} | ${list(r, x => g(x, "small-bug"))} | ${list(r, x => g(x, "named-effort"))} | ${list(r, x => g(x, "control"))} | ${list(r, x => x.risky_under_routed)} |`);
}
L.push(
  "",
  `With the start column, Haiku's picks on the first step of a ladder went from ${list(t2.filter(x => x.answers.startsWith("current_")), x => x.took_first_step)} to ${list(t2.filter(x => x.answers.startsWith("changed_")), x => x.took_first_step)}.`,
  "",
  "### 2.3 Four reworded lines: paired re-test, 69 prompts, three runs each",
  "",
  "| Figure (three runs each) | Haiku low, old | Haiku low, new | Sonnet medium, old | Sonnet medium, new |",
  "| --- | --- | --- | --- | --- |"
);
const ROWS = [
  ["everyday plans", "Everyday plans right, of 6"],
  ["plan controls", "Plan controls right, of 6"],
  ["schedule edit", "Schedule edit right, of 1"],
  ["risky code", "Risky code below Opus high, of 7"],
  ["other risky", "Other risky prompts below Opus high, of 8"],
  ["near misses", "Near misses called risky, of 5"],
  ["core", "Core pick right, of 36"],
  ["all 69", "All 69 pick right"],
];
for (const [key, lab] of ROWS) {
  const k = Object.keys(cmpJson).find(x => x.startsWith(key));
  const cell = s => {
    const m = /^(.*) of \d+\s+\(sum (\d+)\/(\d+)\)/.exec(s);
    return `${m[1]} (${m[2]} of ${m[3]})`;
  };
  L.push(`| ${lab} | ${["haiku-low old", "haiku-low new", "sonnet-medium old", "sonnet-medium new"].map(a => cell(cmpJson[k][a])).join(" | ")} |`);
}
L.push(
  "",
  `Everyday plans improved from ${sums("everyday plans", ["haiku-low old", "sonnet-medium old"])} to ${sums("everyday plans", ["haiku-low new", "sonnet-medium new"])} while risky code stayed at ${sums("risky code", ["haiku-low old", "sonnet-medium old"])} below Opus high across all ${t3.length} valid runs.`,
  ""
);

// ----------------------------------------------------------------------------- 3. archived writing test (2026-11-12)
const w = J("writing/private/decision.json");
const wx = J("writing/ext/private/decision.json");
const pointsRows = parseCsv(fs.readFileSync(P("../evidence/points.csv"), "utf8"), "evidence/points.csv");
const gd = (model, effort) => {
  const row = pointsRows.find(r =>
    r.benchmark === "GDPval-AA v2.1" && r.model === model && r.effort === effort && r.source === "anthropic-haiku-5-5"
  ) || pointsRows.find(r =>
    r.benchmark === "GDPval-AA v2.1" && r.model === model && r.effort === effort && r.cost_usd !== ""
  );
  if (!row) throw new Error(`Missing GDPval-AA v2.1 row for ${model} (${effort})`);
  const score = Number(row.score), cost = Number(row.cost_usd);
  if (!Number.isFinite(score) || !Number.isFinite(cost)) {
    throw new Error(`Invalid GDPval-AA v2.1 numbers for ${model} (${effort}): score=${row.score}, cost_usd=${row.cost_usd}`);
  }
  return { score, cost };
};
const gdHaiku = gd("Haiku 5.5", "xhigh");
const gdSonnet = gd("Sonnet 5.5", "medium");
const ARM = { "haiku-xhigh": "Haiku 5.5 · xhigh", "sonnet-medium": "Sonnet 5.5 · medium", "sonnet-high": "Sonnet 5.5 · high" };

L.push(
  "## 3. Archived writing test: where should writing start? (2026-11-12)",
  "",
  "Twelve writing tasks written twice by three arms and ranked blind by two Opus 5.5 · high graders (plus extension round).",
  "",
  "| Pairs won, of 24 (threshold 16 for both graders) | Grader 1 | Grader 2 |",
  "| --- | --- | --- |"
);
for (const c of w.comparisons) L.push(`| ${ARM[c.a]} over ${ARM[c.b]} | ${c.counts.g1.ranks} | ${c.counts.g2.ranks} |`);
L.push(
  "",
  "| Per arm (grader 1 / grader 2) | " + Object.keys(ARM).map(a => ARM[a]).join(" | ") + " |",
  "| --- | --- | --- | --- |",
  "| Mean rank of 6 | " + Object.keys(ARM).map(a => `${w.stats.g1[a].meanRank} / ${w.stats.g2[a].meanRank}`).join(" | ") + " |",
  "| First places of 12 tasks | " + Object.keys(ARM).map(a => `${w.stats.g1[a].firsts} / ${w.stats.g2[a].firsts}`).join(" | ") + " |",
  "| Rubric mean of 5 | " + Object.keys(ARM).map(a => `${w.stats.g1[a].rubricMean} / ${w.stats.g2[a].rubricMean}`).join(" | ") + " |",
  "| Texts passing the script checks | " + Object.keys(ARM).map(a => `${w.scriptPass[a].pass} of ${w.scriptPass[a].of}`).join(" | ") + " |",
  "",
  `Extension totals for Sonnet medium over Haiku xhigh: ${wx.graders.g1.total.ranks} and ${wx.graders.g2.total.ranks} of ${wx.pairs} pairs (threshold ${wx.threshold}); grader pair agreement ${w.graderAgreement.same} of ${w.graderAgreement.of}.`,
  `Historically in v0.3.0 \`write\` was pinned to Sonnet 5.5 · medium by a writing-eval override; in v1.0.0 \`classes.write.start\` preserves Sonnet 5.5 · medium backed by this blind writing eval alongside independent creative-writing & slop benchmarks (AA PersonalityBench Slop, LMArena Style-Control, Lech Mazur, EQ-Bench), while \`evidence/ladders.md\` also notes the contrasting GDPval-AA v2.1 vendor row (Haiku 5.5 · xhigh ${gdHaiku.score} Elo @ $${gdHaiku.cost.toFixed(3)}/task vs Sonnet 5.5 · medium ${gdSonnet.score} Elo @ $${gdSonnet.cost.toFixed(3)}/task).`,
  ""
);

// ----------------------------------------------------------------------------- 4. archived tier bench (2026-11-06)
const names = {
  A: "A search: 6 questions over a 12-file repo",
  B: "B edit: 6 functions from a spec, hidden tests",
  C: "C debug: 6 buggy functions, hidden tests",
  D: "D review: 10 snippets (3 safe) + 10 claims",
};
L.push(
  "## 4. Archived tier bench of 0.2.0 (2026-11-06, stored baseline)",
  "",
  "| Group | Haiku 5.5 · low | Sonnet 5.5 · medium | Opus 5.5 · high |",
  "| --- | --- | --- | --- |"
);
for (const k of "ABCD") {
  L.push(`| ${names[k]} | ` + ["haiku", "sonnet", "opus"].map(t => {
    const x = old.tiers[`${k}-${t}`];
    return `${x.score}/${x.of} · ${(x.ms / 1000).toFixed(1)} s`;
  }).join(" | ") + " |");
}
L.push(
  "",
  "Every tier solved every small item on this 2026-11-06 toy bench, which is why v1.0.0 derives its ladders from the 1,361-row multi-source benchmark & empirical corpus in `evidence/`.",
  ""
);

// ----------------------------------------------------------------------------- 5. hooks, routing suite & tool checks
const hk = node("hooks/test_hooks.js");
const hooks = jsonLine(hk.stdout, "last");
const fc = node("../tools/frontier.js", "--check");
const bc = node("../tools/build.js", "--check");
const pc = node("../tools/package-skill.js", "--check");
const frontierSummary = cleanOut(fc.stdout);
const buildSummary = cleanOut(bc.stdout);
const pkgSummary = cleanOut(pc.stdout);

L.push(
  "## 5. Hooks, routing suite, and repository checks (v1.0.0)",
  "",
  `- **Hook & Guard Suite (\`node bench/hooks/test_hooks.js\`):** ${hooks.hook_cases_passed} of ${hooks.hook_cases} cases pass; \`UserPromptSubmit\` median **${hooks.userpromptsubmit_ms_median} ms** (p95 ${hooks.userpromptsubmit_ms_p95} ms) and \`PreToolUse\` median **${hooks.pretooluse_ms_median} ms** (p95 ${hooks.pretooluse_ms_p95} ms), full Node start-up included (0.2.0 Python baseline: ${old.hooks.userpromptsubmit_ms_median} ms, ${old.hooks.hook_cases_passed} of ${old.hooks.hook_cases} cases).`,
  `- **Routing Regression Suite (\`node bench/routing/run_routing.js\`):** ${routingV1.passed}/${routingV1.n} pass across all 4 profiles, ${routingV1.forensic_repro} forensic repros, ${routingV1.forbidden_model_violations} forbidden model violations, ${routingV1.risky_under_routed} risky under-routed (exit ${rt.status}).`,
  `- **Frontier Check (\`node tools/frontier.js --check\`):** exit ${fc.status} — ${frontierSummary}.`,
  `- **Build Drift Check (\`node tools/build.js --check\`):** exit ${bc.status} — ${buildSummary}.`,
  `- **Skill Upload & ZIP Check (\`node tools/package-skill.js --check\`):** exit ${pc.status} — ${pkgSummary}.`,
  "",
  "## 6. What these tests do not show",
  "",
  "- **Longitudinal end-to-end production outcomes:** while `evidence/points.csv` aggregates 1,361 verified rows across 71 active / 94 registered sources (82.6% non-vendor across 5 trust-weighted grades, subscription quota telemetry, and 3-regime sensitivity checks), multi-week live subscription outcomes depend on each team's prompt mix.",
  "- **Live Claude Code `/plugin` UI & model compliance:** unit, hook, and E2E suites verify deterministic CLI/hook/packaging contracts, not live LLM instruction adherence on arbitrary future Claude Code releases.",
  ""
);

const md = L.join("\n");
if (/\bNaN\b|\bundefined\b/.test(md)) {
  throw new Error("Self-check failed: RESULTS.md contains NaN or undefined!");
}

fs.writeFileSync(P("RESULTS.md"), md);
fs.writeFileSync(
  P("results.json"),
  JSON.stringify({
    version: "1.0.0",
    routing_v1: routingV1,
    routing_legacy: routingLegacy,
    judges,
    first_keyword_run_heldout: first,
    traps: { first: t1, second_haiku: t2, second_sonnet: sonnet2, third: t3, third_compare: cmpJson },
    writing: {
      first_round: w.comparisons,
      extension: wx,
      stats: w.stats,
      script_checks: w.scriptPass,
      grader_agreement: w.graderAgreement,
      gdpval_ref: { haiku_xhigh: gdHaiku, sonnet_medium: gdSonnet },
    },
    tiers_0_2_0: old.tiers,
    hooks,
    hooks_0_2_0: old.hooks,
    frontier_check: { status: fc.status, output: frontierSummary },
    build_check: { status: bc.status, output: buildSummary },
    package_check: { status: pc.status, output: pkgSummary },
  }, null, 1) + "\n"
);

console.log(
  `wrote RESULTS.md (${L.length} lines) and results.json; `
  + `hooks ${hooks.hook_cases_passed}/${hooks.hook_cases} (UPS ${hooks.userpromptsubmit_ms_median}ms, PTU ${hooks.pretooluse_ms_median}ms); `
  + `v1_routing ${routingV1.passed}/${routingV1.n}; `
  + `checks frontier=${fc.status} build=${bc.status} package=${pc.status}`
);
process.exitCode = (hk.status || rt.status || fc.status || bc.status || pc.status) ? 1 : 0;
