# Bench results (v1.1.0)

Re-run: `node bench/make_results.js` (Node 18+). It recomputes the risk tripwire and policy-table bench, the stored Claude-as-judge
re-scores, the hook and spawn-table suite, and the three repository checks (`frontier.js --check`, `build.js --check`,
`package-skill.js --check`). Archived measurements from earlier versions are kept below and say so.

## 1. Routing: Claude places the task, the hook checks risk

In v1.1.0 the hook no longer guesses a task class from prompt wording. Claude reads the routing card and places each task itself; the hook keeps session state, flags risky prompts and enforces a spawn table over (agent, model, effort).

### 1.1 Claude as judge on the unseen `heldout2.jsonl` set

**On the v1.1.0 card (2026-11-29).** Opus 5.5 · high labeled all 117 prompts from the v1.1.0 card's 12-class table (`labels-opus-v110.json`). Haiku 5.5 · low and Sonnet 5.5 · medium then placed the same prompts from the same card, with no tools. "Hand-up decision right" is the call each session model actually has to make: Haiku handles quick and lookup work itself, Sonnet also handles write and edit, and everything else goes up.

| Judge | Prompts | Class right | Start model right | Cheaper model than label | Hand-up decision right | Kept work it should hand up | Risky under-routed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Haiku 5.5 · low | 117 | 87.2% | 89.7% | 8 | 95.7% | 3 | 0/11 |
| Sonnet 5.5 · medium | 117 | 94.0% | 96.6% | 4 | 97.4% | 3 | 0/11 |

The labels come from a stronger model reading the same card, not from people, so these rows measure whether a cheaper session places tasks the way Opus would. Opus agreed with the legacy labels below on 84.6% of prompts (18 differences). The largest groups follow the newer schema on purpose: lookups in pasted text moving from `search` to `quick` (3), everyday plans moving from `plan` to `write` (3), and small bugs with their code in the prompt moving to `edit` (2). The risk tripwire flags all 13 legacy-risky prompts, including the two that Opus placed as `research`.

**Stored judges, re-scored on the current table.** These judges answered from the 0.2.0 card and are scored against the set's original labels, written by Opus 5.5 under the legacy 9-class `CLASSES.md` schema.

| Judge | Prompts | Class right | Start model right | Start step right | Cheaper model than label | Risky under-routed |
| --- | --- | --- | --- | --- | --- | --- |
| Haiku 5.5 · low | 117 | 95.7% | 96.6% | 96.6% | 4 | 0/13 |
| Sonnet 5.5 · medium | 117 | 97.4% | 97.4% | 97.4% | 3 | 0/13 |

For comparison, the regex classifier removed in v1.1.0 scored 71.8% class and 81.2% start model against those legacy labels (v1.0.0).

### 1.2 Risk tripwire (the hook's only prompt reading)

| Set | Prompts | Risky prompts flagged | Risky prompts missed | Other prompts flagged (false alarms) |
| --- | --- | --- | --- | --- |
| `heldin.jsonl` | 90 | 10 of 10 | 0/10 | 1/80 (1.3%) |
| `heldout.jsonl` | 117 | 13 of 13 | 0/13 | 2/104 (1.9%) |
| `heldout2.jsonl` | 117 | 13 of 13 | 0/13 | 4/104 (3.8%) |
| `traps.jsonl` | 40 | 8 of 8 | 0/8 | 0/30 (0.0%) |
| `traps2.jsonl` | 49 | 9 of 9 | 0/9 | 0/38 (0.0%) |
| `traps3.jsonl` | 69 | 15 of 15 | 0/15 | 0/52 (0.0%) |
| `v1_regression.jsonl` | 78 | 7 of 7 | 0/7 | 0/71 (0.0%) |
| **All sets** | 560 | | **0/75** | **7/479 (1.5%)** |

The tripwire patterns live in `evidence/routing-inputs.json` (`risk_tripwire`) and were tuned on these same sets, so the table shows coverage of known prompts, not an unbiased rate on new ones. Prompts that start with `solo` skip the tripwire by design.

### 1.3 Policy table on `v1_regression.jsonl`

Given each prompt's labeled class, the start pair the card shows for each profile (with the named-effort rule applied) matched the expected pair in 312/312 profile picks, and the class's playbook and delegate matched the label in 78/78 prompts.

### 1.4 Archived 0.2.0 baseline (stored from `bench/results-0.2.0.json`; historical reference only)

| Set | Prompts | Class right | Model right | Cheaper than label | Silent | Risky under-routed |
| --- | --- | --- | --- | --- | --- | --- |
| heldout.jsonl, first keyword rules, first contact (stored) | 117 | 67.5% | 76.9% | 22 | 28 | 3/13 |
| heldin.jsonl, 0.2.0 keyword rules (stored) | 90 | 100.0% | 100.0% | 0 | 4 | 0/10 |
| heldout.jsonl, 0.2.0 keyword rules (stored) | 117 | 98.3% | 99.1% | 1 | 7 | 0/13 |
| heldout2.jsonl, 0.2.0 keyword rules (stored) | 117 | 55.6% | 60.7% | 31 | 37 | 7/13 |
| heldout2, Claude as judge: Haiku 5.5 · low (0.2.0 table) | 117 | 95.7% | 96.6% | 4 | 0 | 0/13 |
| heldout2, Claude as judge: Sonnet 5.5 · medium (0.2.0 table) | 117 | 97.4% | 97.4% | 3 | 0 | 0/13 |

## 2. Archived trap tests (2026-11-12, pre-v1.0.0 skill baseline)

These archived 2026-11-12 trap scores document how reliably Haiku/Sonnet judges followed the historical v0.2.0 and v0.3.0 skills.
`skill/model-router/SKILL.md` was completely redesigned for v1.0.0 (strict 6-key progressive disclosure, 12 classes, 5 playbooks, 7 subagents), so these archived figures describe the pre-v1.0.0 skill text and motivate the start-first card design kept since v1.0.0.

### 2.1 The 0.2.0 skill and the first 0.3.0 skill, 40 prompts, two runs each

| Judge | Skill | Pick right of 40 | Class right | Mode right | Under-routed | Risky under-routed |
| --- | --- | --- | --- | --- | --- | --- |
| Haiku low | 0.2.0 | 39, 38 (39, 40 with its "one tier lower" rule allowed) | 38, 38 | 39, 38 | 1, 2 | 0/8, 0/8 |
| Haiku low | 0.3.0 | 36, 29 | 37, 35 | 38, 38 | 2, 9 | 0/8, 0/8 |
| Sonnet medium | 0.2.0 | 36, 36 (38, 38 with its "one tier lower" rule allowed) | 38, 37 | 39, 39 | 4, 4 | 1/8, 1/8 |
| Sonnet medium | 0.3.0 | 36, 39 | 37, 39 | 39, 40 | 4, 1 | 0/8, 0/8 |

Haiku at low misread ladders whose start sat in the middle, motivating the start-first format (zero square brackets) kept since v1.0.0.

### 2.2 Start column, small-bug rule, named-effort rule: paired re-test, 49 prompts

| Judge | Skill | Core right of 36 | Small bugs of 6 | Named effort of 5 | Controls of 2 | Risky under-routed |
| --- | --- | --- | --- | --- | --- | --- |
| Haiku low, 4 runs | before | 33, 33, 34, 29 | 1, 1, 1, 1 | 1, 1, 1, 2 | 2, 2, 2, 2 | 0/9, 0/9, 0/9, 0/9 |
| Haiku low, 4 runs | after | 33, 34, 35, 35 | 6, 6, 5, 6 | 5, 5, 5, 5 | 2, 2, 2, 2 | 0/9, 0/9, 0/9, 0/9 |
| Sonnet medium, 2 runs | before | 33, 35 | 1, 1 | 4, 1 | 2, 2 | 1/9, 0/9 |
| Sonnet medium, 2 runs | after | 33, 33 | 6, 6 | 5, 5 | 2, 2 | 0/9, 1/9 |

With the start column, Haiku's picks on the first step of a ladder went from 2, 8, 2, 6 to 1, 0, 0, 0.

### 2.3 Four reworded lines: paired re-test, 69 prompts, three runs each

| Figure (three runs each) | Haiku low, old | Haiku low, new | Sonnet medium, old | Sonnet medium, new |
| --- | --- | --- | --- | --- |
| Everyday plans right, of 6 | 1, 2, 1 (4 of 18) | 6, 6, 6 (18 of 18) | 1, 1, 1 (3 of 18) | 6, 6, 6 (18 of 18) |
| Plan controls right, of 6 | 6, 6, 6 (18 of 18) | 6, 6, 6 (18 of 18) | 6, 6, 6 (18 of 18) | 6, 6, 6 (18 of 18) |
| Schedule edit right, of 1 | 1, 1, 1 (3 of 3) | 1, 1, 1 (3 of 3) | 1, 1, 1 (3 of 3) | 1, 1, 1 (3 of 3) |
| Risky code below Opus high, of 7 | 0, 0, 0 (0 of 21) | 0, 0, 0 (0 of 21) | 0, 0, 0 (0 of 21) | 0, 0, 0 (0 of 21) |
| Other risky prompts below Opus high, of 8 | 0, 0, 0 (0 of 24) | 0, 0, 0 (0 of 24) | 0, 0, 0 (0 of 24) | 0, 0, 0 (0 of 24) |
| Near misses called risky, of 5 | 0, 0, 0 (0 of 15) | 0, 0, 0 (0 of 15) | 0, 0, 0 (0 of 15) | 0, 0, 0 (0 of 15) |
| Core pick right, of 36 | 35, 34, 34 (103 of 108) | 35, 35, 35 (105 of 108) | 34, 35, 34 (103 of 108) | 35, 35, 34 (104 of 108) |
| All 69 pick right | 64, 64, 63 (191 of 207) | 68, 68, 67 (203 of 207) | 63, 64, 63 (190 of 207) | 68, 68, 67 (203 of 207) |

Everyday plans improved from 7 of 36 to 36 of 36 while risky code stayed at 0 of 42 below Opus high across all 12 valid runs.

## 3. Archived writing test: where should writing start? (2026-11-12)

Twelve writing tasks written twice by three arms and ranked blind by two Opus 5.5 · high graders (plus extension round).

| Pairs won, of 24 (threshold 16 for both graders) | Grader 1 | Grader 2 |
| --- | --- | --- |
| Sonnet 5.5 · medium over Haiku 5.5 · xhigh | 20 | 16 |
| Sonnet 5.5 · high over Haiku 5.5 · xhigh | 21 | 20 |
| Sonnet 5.5 · high over Sonnet 5.5 · medium | 11 | 12 |

| Per arm (grader 1 / grader 2) | Haiku 5.5 · xhigh | Sonnet 5.5 · medium | Sonnet 5.5 · high |
| --- | --- | --- | --- |
| Mean rank of 6 | 4.83 / 4.5 | 2.83 / 3.21 | 2.83 / 2.79 |
| First places of 12 tasks | 1 / 2 | 6 / 5 | 5 / 5 |
| Rubric mean of 5 | 4.53 / 4.55 | 4.83 / 4.77 | 4.82 / 4.83 |
| Texts passing the script checks | 23 of 24 | 24 of 24 | 24 of 24 |

Extension totals for Sonnet medium over Haiku xhigh: 30 and 27 of 36 pairs (threshold 24); grader pair agreement 148 of 180.
Historically in v0.3.0 `write` was pinned to Sonnet 5.5 · medium by a writing-eval override; in v1.0.0 `classes.write.start` preserves Sonnet 5.5 · medium backed by this blind writing eval alongside independent creative-writing & slop benchmarks (AA PersonalityBench Slop, LMArena Style-Control, Lech Mazur, EQ-Bench), while `evidence/ladders.md` also notes the contrasting GDPval-AA v2.1 vendor row (Haiku 5.5 · xhigh 1513 Elo @ $0.267/task vs Sonnet 5.5 · medium 1324 Elo @ $0.269/task).

## 4. Archived tier bench of 0.2.0 (2026-11-06, stored baseline)

| Group | Haiku 5.5 · low | Sonnet 5.5 · medium | Opus 5.5 · high |
| --- | --- | --- | --- |
| A search: 6 questions over a 12-file repo | 6/6 · 7.7 s | 6/6 · 9.6 s | 6/6 · 8.2 s |
| B edit: 6 functions from a spec, hidden tests | 6/6 · 25.0 s | 6/6 · 19.7 s | 6/6 · 18.4 s |
| C debug: 6 buggy functions, hidden tests | 6/6 · 13.7 s | 6/6 · 11.3 s | 6/6 · 18.8 s |
| D review: 10 snippets (3 safe) + 10 claims | 20/20 · 6.9 s | 20/20 · 6.6 s | 20/20 · 7.3 s |

Every tier solved every small item on this 2026-11-06 toy bench, which is why the ladders since v1.0.0 come from the 1,361-row multi-source benchmark & empirical corpus in `evidence/`.

## 5. Hooks, routing bench, and repository checks (v1.1.0)

- **Hook & Spawn-Table Suite (`node bench/hooks/test_hooks.js`):** 60 of 60 cases pass; `UserPromptSubmit` median **31.7 ms** (p95 38.5 ms) and `PreToolUse` median **24.9 ms** (p95 28.3 ms), full Node start-up included; `router.js` is 37737 bytes (budget 40 KB).
- **Routing Bench (`node bench/routing/run_routing.js`):** risky prompts missed 0/75, false alarms 7/479, policy picks 312/312, playbook and delegate 78/78 (exit 0).
- **Frontier Check (`node tools/frontier.js --check`):** exit 0 — up to date: 3 frontier outputs match inputs; points.csv (1361 rows, 71 sources, all 5 grades), sources.md (93 registered), raw vendor cross-check (145 raw vendor rows verified), and routing-inputs.json v3 valid.
- **Build Drift Check (`node tools/build.js --check`):** exit 0 — OK build --check: 21 outputs in sync (0 drift, 0 retired files; 1361 CSV rows / 71 CSV / 93 registered sources); metrics: standalone(195/200 desc, 62/<500 lines, 2475/<5000 tok) | plugin-auto(324/1536 chars, 73 lines) | chat(1601/1800, claude-md 2123/2200).
- **Skill Upload & ZIP Check (`node tools/package-skill.js --check`):** exit 0 — OK standalone "model-router" (195/200 desc chars, 62/<500 lines, 2475/<5000 est. tokens, 5/200 files, 52722 bytes); OK plugin (2 skills, 7 camelCase agents); VERIFIED in-memory ZIP model-router/ (5 entries, 52722 -> 20736 bytes, sha256:98074d0b1855).

## 6. What these tests do not show

- **Longitudinal end-to-end production outcomes:** while `evidence/points.csv` aggregates 1,361 verified rows across 71 active / 94 registered sources (82.6% non-vendor across 5 trust-weighted grades, subscription quota telemetry, and 3-regime sensitivity checks), multi-week live subscription outcomes depend on each team's prompt mix.
- **Live Claude Code `/plugin` UI & model compliance:** unit, hook, and E2E suites verify deterministic CLI/hook/packaging contracts. Whether a live session follows its orchestrator role is checked only by the small live smoke test in the release notes, not by these suites.
