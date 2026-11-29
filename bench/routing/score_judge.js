#!/usr/bin/env node
/* Score a judge's labels (id -> class) against heldout2.jsonl: node score_judge.js judge-<model>.json [--policy policy.json]
   [--labels <id->class json>]  score against these labels instead of heldout2.jsonl's own (legacy 9-class) labels
   [--self quick,lookup]        also report how often judge and labels agree on "handle it here" vs "hand it up"

Supports both legacy v1/v2 policies (policy.classes[c].max, policy.unsure, policy.efforts map)
and Schema v3 policies (policy.classes[c].start.max, policy.classes.unsure, policy.class_aliases, policy.effort_ranks).
*/
"use strict";
const fs = require("fs");
const path = require("path");
const router = require(path.join(__dirname, "..", "..", "plugins", "model-router", "scripts", "router.js"));

const i = process.argv.indexOf("--policy");
const pol = router.loadPolicy(i > 0 ? process.argv[i + 1] : undefined);
const R = Object.fromEntries(Object.entries(pol.models).map(([k, v]) => [k, v.rank]));
const effortRank = e => {
  if (pol.effort_ranks && typeof pol.effort_ranks === "object") return pol.effort_ranks[e] || 0;
  if (Array.isArray(pol.efforts)) return pol.efforts.indexOf(e) + 1;
  return (pol.efforts && pol.efforts[e]) || 0;
};
const resolveAlias = c => (pol.class_aliases && pol.class_aliases[c]) || c;
const classEntry = c => {
  const canon = resolveAlias(c);
  return (pol.classes && (pol.classes[canon] || pol.classes[c])) || (pol.classes && pol.classes.unsure) || pol.unsure;
};
const pair = c => {
  const e = classEntry(c);
  return e.start ? (e.start.max || Object.values(e.start)[0]) : (e.max || ["opus", "medium"]);
};
const below = (a, b) => R[a[0]] < R[b[0]] || (a[0] === b[0] && effortRank(a[1]) < effortRank(b[1]));

const opt = k => { const j = process.argv.indexOf(k); return j > 0 ? process.argv[j + 1] : null; };
const labels = opt("--labels") ? JSON.parse(fs.readFileSync(opt("--labels"), "utf8")) : null;
const self = opt("--self") ? new Set(opt("--self").split(",")) : null;
const rows = fs.readFileSync(path.join(__dirname, "heldout2.jsonl"), "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l))
  .map(r => (labels && labels[r.id] ? { ...r, class: labels[r.id] } : r));
const got = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let selfAgree = 0, keptWrongly = 0;
const n = rows.length;
let cls = 0, model = 0, step = 0, under = 0, underStep = 0, risky = 0, riskyUnder = 0, missing = 0;
for (const r of rows) {
  const rawG = got[r.id] || "unsure";
  const g = resolveAlias(rawG);
  const w = resolveAlias(r.class);
  const a = pair(g), b = pair(w);
  missing += !(r.id in got);
  if (self) { const ks = self.has(g), kw = self.has(w); selfAgree += ks === kw; keptWrongly += ks && !kw; }
  cls += g === w;
  model += a[0] === b[0];
  step += a[0] === b[0] && a[1] === b[1];
  under += R[a[0]] < R[b[0]];
  underStep += below(a, b);
  if (w === "risky") { risky++; riskyUnder += below(a, pair("risky")); }
}
const r3 = x => Math.round(x * 1000) / 1000;
const polLabel = Number(pol.schema_version) >= 3 ? String(pol.version) : `v${pol.version}`;
console.log(JSON.stringify({
  judge: path.basename(process.argv[2]),
  policy: polLabel,
  n,
  missing,
  class_accuracy: r3(cls / n),
  model_right: r3(model / n),
  step_right: r3(step / n),
  under_routed_model: under,
  under_routed_step: underStep,
  risky_under_routed: `${riskyUnder}/${risky}`,
  ...(labels ? { labels: path.basename(opt("--labels")) } : {}),
  ...(self ? { handup_agreement: r3(selfAgree / n), kept_but_should_hand_up: keptWrongly } : {}),
}));
