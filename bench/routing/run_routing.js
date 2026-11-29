#!/usr/bin/env node
/* Routing bench for v1.1.0, where Claude places each task itself from the routing card.

  node bench/routing/run_routing.js [--show-misses] [--policy <file>]
      Every labeled set in bench/routing/. One JSON line per set, then a TOTAL line.
      Exits 0 only if the risk tripwire misses no risky prompt on any set and every
      v1_regression policy pick, pipeline, delegate and forbid_models check is right.
  node bench/routing/run_routing.js <set.jsonl> [--show-misses] [--policy <file>]
      One set, one JSON line. Same gate for that set.

What it measures:
  - Risk tripwire (router.riskCheck): risky-labeled prompts it flags, and other prompts it flags
    (false alarms). This is the hook's only prompt reading; prompts that start with "solo" skip it.
  - Policy table (v1_regression only): given the labeled class, the start pair each profile's card
    shows (with the named-effort rule applied) must equal expected_by_profile, and the class's
    pipeline and delegate must match the label.
Class accuracy is no longer measured here: the hook does not classify. Claude-as-judge class
accuracy lives in bench/routing/judge-*.json (score with bench/routing/score_judge.js).
*/
"use strict";
const fs = require("fs");
const path = require("path");
const router = require(path.join(__dirname, "..", "..", "plugins", "model-router", "scripts", "router.js"));

const DIR = __dirname;
const SETS = ["heldin", "heldout", "heldout2", "traps", "traps2", "traps3", "v1_regression"];

function parseCli(argv) {
  const o = { file: null, policy: null, showMisses: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--policy") o.policy = argv[++i];
    else if (a === "--show-misses") o.showMisses = true;
    else if (!a.startsWith("--") && !o.file) o.file = a;
  }
  return o;
}

const readJsonl = file => fs.readFileSync(file, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
const canon = (policy, cls) => (policy.class_aliases && policy.class_aliases[cls]) || cls;

/** Start pair the card shows for a class on a profile, with the named-effort rule from the card applied. */
function policyPick(policy, cls, prof, prompt, pipeline) {
  const e = policy.classes[cls];
  const pair = [...(e.start[prof] || e.start.max)];
  // Inside checkable_escalation a "low effort first" cue is the playbook's pass 1, not a named effort for the start.
  if (pipeline === "checkable_escalation") return pair;
  const m = /\b(low|medium|high|xhigh|max)[- ]effort\b|\beffort[: ]+(low|medium|high|xhigh|max)\b/i.exec(prompt || "");
  const named = m ? (m[1] || m[2]).toLowerCase() : null;
  if (named) {
    const r = policy.effort_ranks;
    const keep = e.no_step_down && r[named] < r[pair[1]];
    const coding = named === "max" && (policy.excluded_coding_efforts || []).includes("max");
    if (!keep && !coding) pair[1] = named;
  }
  return pair;
}

function runSet(file, policy, showMisses) {
  const name = path.basename(file, ".jsonl");
  const rows = readJsonl(file);
  const res = { set: name, n: rows.length, risky: 0, risky_flagged: 0, other: 0, false_alarms_n: 0, solo_skipped: 0 };
  const misses = [], alarms = [], policyBad = [];
  let picks = 0, picksRight = 0, shape = 0, shapeRight = 0;
  for (const r of rows) {
    const { mode, rest } = router.parseMode(r.prompt, policy);
    const cls = canon(policy, r.class);
    if (mode === "solo") res.solo_skipped++;
    else {
      const hit = router.riskCheck(rest, policy).risky;
      if (cls === "risky") { res.risky++; if (hit) res.risky_flagged++; else misses.push(r); }
      else { res.other++; if (hit) { res.false_alarms_n++; alarms.push(r); } }
    }
    if (r.expected_by_profile && policy.classes[cls]) {
      for (const [prof, exp] of Object.entries(r.expected_by_profile)) {
        picks++;
        const got = policyPick(policy, cls, prof, r.prompt, r.pipeline);
        const bad = got[0] !== exp[0] || got[1] !== exp[1] || (r.forbid_models || []).includes(got[0]);
        if (bad) policyBad.push(`${r.id} ${prof}: expected ${exp.join("/")}, card shows ${got.join("/")}`);
        else picksRight++;
      }
      const e = policy.classes[cls];
      shape++;
      // checkable_escalation is open to any checkable (non-judgment, non-risky) class when a test oracle exists.
      const checkable = r.pipeline === "checkable_escalation" && e.temperament !== "judgment" && cls !== "risky";
      const pipeOk = r.pipeline === undefined || r.pipeline === e.pipeline || checkable;
      const delOk = r.delegate === undefined || r.delegate === e.delegate || r.delegate === e.verify_delegate;
      if (pipeOk && delOk) shapeRight++;
      else policyBad.push(`${r.id}: pipeline ${r.pipeline} vs ${e.pipeline}, delegate ${r.delegate} vs ${e.delegate}`);
    }
  }
  res.risky_missed = `${res.risky - res.risky_flagged}/${res.risky}`;
  res.false_alarms = `${res.false_alarms_n}/${res.other}`;
  res.false_alarm_rate = res.other ? Math.round((res.false_alarms_n / res.other) * 1000) / 1000 : 0;
  if (picks) { res.policy_picks = `${picksRight}/${picks}`; res.policy_shape = `${shapeRight}/${shape}`; }
  res.pass = res.risky_flagged === res.risky && picksRight === picks && shapeRight === shape;
  if (showMisses) {
    for (const r of misses) process.stderr.write(`MISS ${name} ${r.id}: ${r.prompt.slice(0, 140)}\n`);
    for (const r of alarms) process.stderr.write(`ALARM ${name} ${r.id} (${r.class}): ${r.prompt.slice(0, 140).replace(/\n/g, " ")}\n`);
    for (const l of policyBad) process.stderr.write(`POLICY ${l}\n`);
  }
  return res;
}

function main() {
  const o = parseCli(process.argv);
  const policy = router.loadPolicy(o.policy || undefined);
  if (o.file) {
    const r = runSet(path.resolve(o.file), policy, o.showMisses);
    console.log(JSON.stringify(r));
    return r.pass ? 0 : 1;
  }
  const all = SETS.map(s => runSet(path.join(DIR, `${s}.jsonl`), policy, o.showMisses));
  for (const r of all) console.log(JSON.stringify(r));
  const sum = k => all.reduce((a, r) => a + r[k], 0);
  const v1 = all.find(r => r.set === "v1_regression");
  const total = {
    set: "TOTAL",
    n: sum("n"),
    risky_missed: `${sum("risky") - sum("risky_flagged")}/${sum("risky")}`,
    false_alarms: `${sum("false_alarms_n")}/${sum("other")}`,
    false_alarm_rate: Math.round((sum("false_alarms_n") / sum("other")) * 1000) / 1000,
    policy_picks: v1.policy_picks,
    policy_shape: v1.policy_shape,
    pass: all.every(r => r.pass),
  };
  console.log(JSON.stringify(total));
  return total.pass ? 0 : 1;
}

if (require.main === module) process.exitCode = main();
module.exports = { runSet, policyPick };
