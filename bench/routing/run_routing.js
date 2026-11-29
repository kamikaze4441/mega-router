#!/usr/bin/env node
/* Routing accuracy & v1.0.0 regression bench:
  node bench/routing/run_routing.js [--profile max|api|pro|lean|all] [--show-misses] [--show-confusion] [--json out.json]
    -> Default mode: runs gated v1_regression.jsonl (all 12 classes, 5 pipelines, 4 profiles, 4 forensic repros, edge rules)
       plus a compatibility report on archived heldout2.jsonl. Exits 0 iff 100% of v1_regression passes & 0 forbidden violations.

  node bench/routing/run_routing.js <set.jsonl> [--profile max|api|pro|lean|all] [--policy path] [--rules]
                                                [--show-confusion] [--show-misses] [--json out.json]
                                                [--expect stored.json] [--expect-key key]
    -> Explicit dataset mode: auto-detects v1 regression schema vs legacy JSONL schema (heldin/heldout/heldout2).
*/
"use strict";
const fs = require("fs");
const path = require("path");
const router = require(path.join(__dirname, "..", "..", "plugins", "model-router", "scripts", "router.js"));

const round3 = x => Math.round(x * 1000) / 1000;

function parseCli(argv) {
  const opts = { file: null, policy: null, profile: null, rules: false, showConfusion: false, showMisses: false, json: null, expect: null, expectKey: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--policy") { opts.policy = argv[++i]; continue; }
    if (a === "--profile") { opts.profile = argv[++i]; continue; }
    if (a.startsWith("--profile=")) { opts.profile = a.slice(10); continue; }
    if (a === "--rules") { opts.rules = true; continue; }
    if (a === "--show-confusion") { opts.showConfusion = true; continue; }
    if (a === "--show-misses") { opts.showMisses = true; continue; }
    if (a === "--json") { opts.json = argv[++i]; continue; }
    if (a === "--expect") { opts.expect = argv[++i]; continue; }
    if (a === "--expect-key") { opts.expectKey = argv[++i]; continue; }
    if (!a.startsWith("--") && !opts.file) opts.file = a;
  }
  return opts;
}

function resolveAlias(policy, cls) {
  return (policy.class_aliases && policy.class_aliases[cls]) || cls;
}

function classEntry(policy, cls) {
  const c = resolveAlias(policy, cls);
  return (policy.classes && (policy.classes[c] || policy.classes[cls])) || (policy.classes && policy.classes.unsure) || policy.unsure;
}

function startPair(policy, cls, prof = "max") {
  const e = classEntry(policy, cls);
  if (e && e.start) return e.start[prof] || e.start.max || Object.values(e.start)[0];
  return (e && (e[prof] || e.max)) || ["opus", "medium"];
}

function effortRank(policy, e) {
  if (policy.effort_ranks && typeof policy.effort_ranks === "object") return policy.effort_ranks[e] || 0;
  if (Array.isArray(policy.efforts)) return policy.efforts.indexOf(e) + 1;
  return (policy.efforts && policy.efforts[e]) || 0;
}

function runLegacyDataset(file, basePolicy, opts) {
  const policy = JSON.parse(JSON.stringify(basePolicy));
  if (!opts.rules) delete policy.rules;
  const prof = opts.profile && opts.profile !== "all" ? opts.profile : "max";
  const RANK = Object.fromEntries(Object.entries(policy.models).map(([k, v]) => [k, v.rank]));
  const tier = cls => startPair(policy, cls, prof)[0];
  const rows = fs.readFileSync(file, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
  const n = rows.length;
  let clsOk = 0, tierOk = 0, under = 0, over = 0, silent = 0, riskyTotal = 0, riskyUnder = 0, highN = 0, highOk = 0;
  const conf = {}, misses = [];
  const t0 = process.hrtime.bigint();
  for (const r of rows) {
    const out = router.route(r.prompt, policy, prof);
    const got = resolveAlias(policy, out.class);
    const want = resolveAlias(policy, r.class);
    const gm = tier(got), wm = tier(want);
    conf[want] = conf[want] || {};
    conf[want][got] = (conf[want][got] || 0) + 1;
    clsOk += got === want;
    tierOk += gm === wm;
    under += RANK[gm] < RANK[wm];
    over += RANK[gm] > RANK[wm];
    silent += got === "unsure" || out.confidence === "low";
    if (out.confidence === "high") { highN++; highOk += got === want; }
    if (want === "risky") { riskyTotal++; riskyUnder += RANK[gm] < RANK[wm]; }
    if (got !== want) misses.push([r.id, want, got, out.confidence, r.prompt.slice(0, 110)]);
  }
  const dt = Number(process.hrtime.bigint() - t0) / 1e6 / Math.max(n, 1);
  return {
    res: {
      set: path.basename(file),
      n,
      class_accuracy: round3(clsOk / n),
      tier_accuracy: round3(tierOk / n),
      under_routed: under,
      over_routed: over,
      silent,
      risky_under_routed: `${riskyUnder}/${riskyTotal}`,
      ms_per_prompt: round3(dt),
      confusion: conf,
    },
    high_confidence: `${highOk}/${highN} right`,
    misses,
  };
}

function runV1Suite(file, policy, opts) {
  const rows = fs.readFileSync(file, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
  const allProfiles = Object.keys(policy.profiles || { max: 1, api: 1, pro: 1, lean: 1 });
  const profiles = (!opts.profile || opts.profile === "all") ? allProfiles : [opts.profile];
  const RANK = Object.fromEntries(Object.entries(policy.models).map(([k, v]) => [k, v.rank]));
  const riskyFloor = startPair(policy, "risky", "max");
  const n = rows.length;
  let passed = 0, failed = 0, clsOk = 0, tempOk = 0, pipeTotal = 0, pipeOk = 0;
  let profTotal = 0, profOk = 0, forbiddenViolations = 0, riskyTotal = 0, riskyUnder = 0;
  const byGroup = {};
  const conf = {}, misses = [];
  const t0 = process.hrtime.bigint();

  for (const r of rows) {
    const grp = r.group || "other";
    byGroup[grp] = byGroup[grp] || { passed: 0, total: 0 };
    byGroup[grp].total++;
    const rowErrs = [];

    // Primary evaluation on first profile (or max)
    const primaryProf = profiles.includes("max") ? "max" : profiles[0];
    const primary = router.route(r.prompt, policy, primaryProf);
    conf[r.class] = conf[r.class] || {};
    conf[r.class][primary.class] = (conf[r.class][primary.class] || 0) + 1;

    if (primary.class === r.class) clsOk++;
    else rowErrs.push(`class got=${primary.class} want=${r.class}`);

    if (!r.temperament || primary.temperament === r.temperament) tempOk++;
    else rowErrs.push(`temperament got=${primary.temperament} want=${r.temperament}`);

    if ("pipeline" in r) {
      pipeTotal++;
      if (primary.pipeline === r.pipeline) pipeOk++;
      else rowErrs.push(`pipeline got=${primary.pipeline} want=${r.pipeline}`);
    }
    if ("delegate" in r) {
      if (primary.delegate !== r.delegate) rowErrs.push(`delegate got=${primary.delegate} want=${r.delegate}`);
    }

    for (const prof of profiles) {
      const out = prof === primaryProf ? primary : router.route(r.prompt, policy, prof);
      profTotal++;
      const exp = r.expected_by_profile && r.expected_by_profile[prof];
      let ok = true;
      if (exp) {
        if (out.model !== exp[0] || out.effort !== exp[1]) {
          ok = false;
          rowErrs.push(`${prof}: got [${out.model},${out.effort}] want [${exp[0]},${exp[1]}]`);
        }
      }
      if (prof === "pro" && (out.model === "fable" || (out.escalation || []).some(p => p[0] === "fable") || (out.ladder || []).some(p => p[0] === "fable"))) {
        ok = false;
        forbiddenViolations++;
        rowErrs.push(`pro leaked fable`);
      }
      if (Array.isArray(r.forbid_models) && r.forbid_models.includes(out.model)) {
        ok = false;
        forbiddenViolations++;
        rowErrs.push(`${prof}: forbidden model ${out.model}`);
      }
      if (r.class === "risky") {
        if (prof === primaryProf) riskyTotal++;
        const underRisky = RANK[out.model] < RANK[riskyFloor[0]]
          || (out.model === riskyFloor[0] && effortRank(policy, out.effort) < effortRank(policy, riskyFloor[1]));
        if (underRisky) {
          ok = false;
          if (prof === primaryProf) riskyUnder++;
          rowErrs.push(`${prof}: risky under-routed [${out.model},${out.effort}]`);
        }
      }
      if (ok) profOk++;
    }

    if (rowErrs.length === 0) {
      passed++;
      byGroup[grp].passed++;
    } else {
      failed++;
      misses.push({ id: r.id, group: grp, errors: rowErrs, prompt: r.prompt.slice(0, 110) });
    }
  }

  const dt = Number(process.hrtime.bigint() - t0) / 1e6 / Math.max(n * profiles.length, 1);
  return {
    summary: {
      suite: path.basename(file),
      profiles,
      n,
      passed,
      failed,
      class_accuracy: round3(clsOk / Math.max(n, 1)),
      temperament_accuracy: round3(tempOk / Math.max(n, 1)),
      pipeline_accuracy: round3(pipeOk / Math.max(pipeTotal, 1)),
      profile_accuracy: round3(profOk / Math.max(profTotal, 1)),
      by_group: Object.fromEntries(Object.entries(byGroup).map(([k, v]) => [k, `${v.passed}/${v.total}`])),
      forensic_repro: byGroup.forensic_repro ? `${byGroup.forensic_repro.passed}/${byGroup.forensic_repro.total}` : "0/0",
      forbidden_model_violations: forbiddenViolations,
      risky_under_routed: `${riskyUnder}/${riskyTotal}`,
      ms_per_prompt: round3(dt),
    },
    confusion: conf,
    misses,
  };
}

function main() {
  const opts = parseCli(process.argv);
  const policy = router.loadPolicy(opts.policy || undefined);
  if (opts.profile !== null && opts.profile !== undefined) {
    const validProfiles = ["all", ...Object.keys(policy.profiles || { max: 1, api: 1, pro: 1, lean: 1 })];
    if (!validProfiles.includes(opts.profile)) {
      console.error(`Invalid --profile "${opts.profile}". Valid options: ${validProfiles.join(", ")}`);
      process.exitCode = 1;
      return;
    }
  }

  // Default zero-arg mode: gated v1_regression.jsonl + archived heldout2 compatibility report
  if (!opts.file) {
    const v1Path = path.join(__dirname, "v1_regression.jsonl");
    const h2Path = path.join(__dirname, "heldout2.jsonl");
    const v1 = runV1Suite(v1Path, policy, opts);
    const h2 = runLegacyDataset(h2Path, policy, { ...opts, rules: false });
    const { confusion: _h2c, ...h2Flat } = h2.res;
    const out = {
      ...v1.summary,
      legacy_heldout2: { ...h2Flat, high_confidence: h2.high_confidence },
    };
    console.log(JSON.stringify(out));
    if (opts.showConfusion) {
      console.log("v1_regression confusion:");
      for (const want of [...router.PRIORITY, "unsure"]) {
        if (v1.confusion[want]) console.log(`  ${want.padEnd(13)}`, JSON.stringify(v1.confusion[want]));
      }
    }
    if (opts.showMisses) {
      for (const m of v1.misses) console.log("  MISS", JSON.stringify(m));
    }
    if (opts.json) fs.writeFileSync(opts.json, JSON.stringify({ ...out, confusion: v1.confusion, misses: v1.misses }, null, 1));
    if (v1.summary.failed > 0 || v1.summary.forbidden_model_violations > 0) {
      if (!opts.showMisses) {
        for (const m of v1.misses.slice(0, 15)) console.error("  FAIL", JSON.stringify(m));
      }
      process.exitCode = 1;
    }
    return;
  }

  const firstLine = fs.readFileSync(opts.file, "utf8").split("\n").find(l => l.trim());
  const sample = firstLine ? JSON.parse(firstLine) : {};
  const isV1Dataset = Boolean(sample.temperament || sample.expected_by_profile);

  if (isV1Dataset) {
    const v1 = runV1Suite(opts.file, policy, opts);
    console.log(JSON.stringify(v1.summary));
    if (opts.showConfusion) {
      for (const want of [...router.PRIORITY, "unsure"]) {
        if (v1.confusion[want]) console.log(`  ${want.padEnd(13)}`, JSON.stringify(v1.confusion[want]));
      }
    }
    if (opts.showMisses) for (const m of v1.misses) console.log("  MISS", JSON.stringify(m));
    if (opts.json) fs.writeFileSync(opts.json, JSON.stringify({ ...v1.summary, confusion: v1.confusion, misses: v1.misses }, null, 1));
    if (v1.summary.failed > 0 || v1.summary.forbidden_model_violations > 0) process.exitCode = 1;
    return;
  }

  // Legacy dataset mode (heldin.jsonl, heldout.jsonl, heldout2.jsonl)
  const { res, high_confidence, misses } = runLegacyDataset(opts.file, policy, opts);
  const { confusion, ...flat } = res;
  console.log(JSON.stringify({ ...flat, high_confidence }));
  if (opts.showConfusion) {
    const order = [...(router.PRIORITY || policy.class_order || [])];
    for (const k of Object.keys(confusion)) if (!order.includes(k)) order.push(k);
    for (const want of order) {
      if (confusion[want]) console.log(`  ${want.padEnd(13)}`, JSON.stringify(confusion[want]));
    }
  }
  if (opts.showMisses) for (const m of misses) console.log("  MISS", JSON.stringify(m));
  if (opts.json) fs.writeFileSync(opts.json, JSON.stringify(res, null, 1));

  if (opts.expect) {
    let want = JSON.parse(fs.readFileSync(opts.expect, "utf8"));
    if (want.routing) want = want.routing[opts.expectKey || res.set];
    const diffs = [];
    for (const k of ["n", "class_accuracy", "tier_accuracy", "under_routed", "over_routed", "silent", "risky_under_routed"]) {
      if (want[k] !== res[k]) diffs.push(`${k}: stored ${want[k]}, got ${res[k]}`);
    }
    if (want.confusion) {
      for (const w of new Set([...Object.keys(want.confusion), ...Object.keys(confusion)])) {
        for (const g of new Set([...Object.keys(want.confusion[w] || {}), ...Object.keys(confusion[w] || {})])) {
          const a = (want.confusion[w] || {})[g] || 0, b = (confusion[w] || {})[g] || 0;
          if (a !== b) diffs.push(`confusion ${w} -> ${g}: stored ${a}, got ${b}`);
        }
      }
    }
    console.log(diffs.length
      ? `PARITY FAIL (${diffs.length}):\n  ` + diffs.join("\n  ")
      : `PARITY OK with ${path.basename(opts.expect)}${want.confusion ? " (counts and confusion table)" : " (counts)"}`);
    if (diffs.length) process.exitCode = 1;
  }
}

main();
