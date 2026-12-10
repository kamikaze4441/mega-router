# mega-router

A Claude Code plugin and claude.ai skill that puts each task on the right model, effort and subagent. Version 1.2.0.

Claude reads a routing card at the start of a session and places every task in one of 12 classes. Each class has a start model and effort, climb steps for when the first try fails, a delegate subagent and, for multi-phase work, a playbook. The hooks keep the routing honest: they track the session model, flag risky prompts, and check every subagent spawn against a table. The table comes from 1,361 graded benchmark rows in `evidence/`, not from launch charts.

## What it does

- **Places the task.** Quick lookups start on Haiku, prose on Sonnet, builds, debugging and reviews on Opus, and architecture on Fable. Risky work (security, auth, secrets, payments, destructive migrations, live production) never runs below Opus 5.5 · high.
- **Picks the orchestrator by session model.** Haiku never orchestrates. Sonnet runs bounded, checkable work and hands judgment work up whole. Opus is the full orchestrator and the default. Fable runs design sessions and hands builds down through a written spec.
- **Applies the provability rule.** Opus 5.5 does provable, verifiable work: building from a spec, multi-file refactors, test harnesses, audits. It also has about 4x the Max-plan headroom. Fable 5.2 does judgment work that tests can't settle: architecture, taste, blind-spot audits, and breaking a stuck Opus loop.
- **Guards subagent spawns.** It blocks the known traps: Haiku on anything but mechanical lookups and commands, Opus · low outside a checked first pass, Sonnet · max and Fable · max on code, Haiku · low, and a fork that passes a model it will ignore.
- **Caps context instead of watching it.** Each subagent has a fixed `autoCompactWindow`: 300K for the builders, architect and reviewer, 200K for the digester, and 100K for the Haiku workers. Long jobs move to a fresh agent through a handoff file instead of compacting.

| Surface | How it works there |
| --- | --- |
| **Claude Code plugin** | Hooks inject the routing card, flag risky prompts and guard `Agent`/`Task` spawns. You also get the auto-invoked [`model-router`](plugins/model-router/skills/model-router/SKILL.md) skill, `/model-router:route <task>` for the full ladders, and 7 subagents (`architect`, `implementer`, `reviewer`, `digester`, `builder`, `locator`, `runner`). |
| **Claude Code without the plugin** | Paste [`chat/claude-md.txt`](chat/claude-md.txt) into `~/.claude/CLAUDE.md` or a project `CLAUDE.md`. |
| **claude.ai, Desktop, Skills API** | Upload the skill ZIP. Claude can't switch models from chat, so it tells you when another model or effort fits better (`⚙ Better on <model> · <effort>: <reason>`) and writes a spec when work should move to a fresh chat. |

## Install

**Claude Code plugin.** Needs Claude Code 2.1.321 or later for Fable 5.2, `Agent.effort` and `autoCompactWindow` (2.1.293 is the floor on Pro without Fable), and Node 18 or later as `node`.

1. Run `/plugin marketplace add kamikaze4441/mega-router`.
2. Run `/plugin install model-router@megamind-model-router` and choose **user** scope. The marketplace keeps its earlier name, so installs made before the repo was renamed keep updating.
3. Start a new session. It should print `⚙ model-router 1.2.0 on (max plan)`, and `/model-router:route design a multi-tenant auth architecture` should show the `architecture` ladder with `model-router:architect` and `spec_then_build`.

Settings:

- `MODEL_ROUTER_PROFILE=max|api|pro|lean|ultra` picks the billing profile. `max` is the default; `api` prices cache reads at API rates; `pro` has no Fable; `lean` asks before using Fable; `ultra` routes exactly like `max` under its own name, because Anthropic's published Ultra limits give Fable the same 50% weekly share as Max (source and quotes: `anthropic-ultra-plan` in [`evidence/sources.md`](evidence/sources.md)).
- `MODEL_ROUTER_GUARD=0` turns the spawn guard off.
- Start a prompt with `solo` to skip routing for that prompt.

**claude.ai, Desktop or the Skills API.**

1. Build and check the ZIP: `node tools/package-skill.js --out dist/model-router.zip`.
2. Upload it under **Customize › Skills › + › Create skill › Upload a skill**.
3. Optional: add a line to **Settings › Your Claude › Instructions** telling Claude to place each task with the model-router skill. [`chat/instructions.txt`](chat/instructions.txt) is a standalone version for accounts without the skill.

<!-- table:start -->
## The table

Each class defines a **Start (Max)**, a **Checked Start** (when a fast deterministic test/check exists), an escalation **Climb**, and profile starts for **`api`** (direct API cache-read parity), **`pro`** (no Fable allowance), and **`lean`** (Fable conservation with confirmation). `ultra` uses the `max` tables.

| Class | Temperament | Start (Max) | Checked Start | Climb To (Max) | API / Pro / Lean Starts | Delegate / Playbook |
| --- | --- | --- | --- | --- | --- | --- |
| **`quick`**: short factual question, syntax lookup, or small formatting transform | mechanical | Haiku 5.5 · medium | Haiku 5.5 · low | Haiku 5.5 · high → Sonnet 5.5 · medium | same | — |
| **`lookup`**: find exact file paths, grep symbols, list files, or run test commands verbatim | mechanical | Haiku 5.5 · medium | — | Haiku 5.5 · high → Sonnet 5.5 · high | same | `locator` |
| **`write`**: drafting prose, docs, emails, copy, explanations, or day-to-day schedules | judgment | Sonnet 5.5 · medium | — | Opus 5.5 · medium → Opus 5.5 · high → Fable 5.2 · medium | same | — |
| **`edit`**: bounded single-module edit, small bugfix, migration, or script with clear verification | provable | Sonnet 5.5 · high | Sonnet 5.5 · medium | Opus 5.5 · medium → Opus 5.5 · high | same | `builder` · `scoped_build` |
| **`implement`**: multi-file feature build, implementing from a spec, complex refactor, or test harness | provable | Opus 5.5 · high | Opus 5.5 · medium | Opus 5.5 · xhigh → Fable 5.2 · high | Opus · medium / Opus · high / Opus · medium | `implementer` · `spec_then_build` |
| **`digest`**: understand a codebase, synthesize many files, find missing edge cases, or audit large logs | provable | Opus 5.5 · high | Opus 5.5 · medium | Opus 5.5 · xhigh → Fable 5.2 · high | Opus · medium / Opus · high / Opus · medium | `digester` · `multi_window_digest` |
| **`debug`**: investigate an unknown bug, race condition, SRE failure, or unblock a stuck fix loop | provable | Opus 5.5 · high | Opus 5.5 · medium | Opus 5.5 · xhigh → Fable 5.2 · high → Fable 5.2 · xhigh | Fable · low / Opus · high / Opus · high | verify: `runner` · `unblock_loop` |
| **`research`**: multi-source research, technical comparison, fact-checking, or scientific analysis | judgment | Opus 5.5 · high | Opus 5.5 · medium | Fable 5.2 · medium → Fable 5.2 · high → Fable 5.2 · xhigh | Fable · low / Opus · high / Opus · high | — |
| **`architecture`**: foundational system architecture, technical spec design, major refactor plan, or creative options | judgment | Fable 5.2 · medium | — | Fable 5.2 · high → Fable 5.2 · xhigh | Fable · medium / Opus · high / Opus · high | `architect` · `spec_then_build` |
| **`risky`**: security, auth, secrets, payments, data deletion/migration, live prod infra, legal or medical stakes | provable | Opus 5.5 · high | — | Opus 5.5 · xhigh | same | `reviewer` |
| **`review`**: review diffs, audit PRs, verify correctness, or hunt architectural blind spots | provable | Opus 5.5 · high | — | Opus 5.5 · xhigh → Fable 5.2 · medium → Fable 5.2 · high | same | `reviewer` |
| **`unsure`**: ambiguous or unclassified tasks that could go either way | provable | Opus 5.5 · medium | — | Opus 5.5 · high → Fable 5.2 · medium | Opus · medium / Opus · medium / Sonnet · high | — |

**Overrides & Controls:** When unsure, start on **Opus 5.5 · medium** (`Sonnet 5.5 · high` on `lean`). Small bugs (`<40 LOC`, code in prompt, clear check) route as `edit` (**Sonnet 5.5 · high**). Explicit named effort wins except `risky` never drops below **Opus 5.5 · high** (plan first; **ask before acting** on Haiku or Sonnet) and `max` effort is excluded from all coding ladders. Mid-session, prefer `/effort` or one-turn `ultrathink` (preserves prompt cache) or typed non-fork subagents over `/model` (+42% cache-bust tax). Both Opus 5.5 and Fable 5.2 run cyber/bio safety classifiers (`Opus 4.8` / `Opus 5` fallback — set `/config` to ask on untrusted security inputs). Cap automated code review loops at **3 rounds**, and reserve `/advisor fable` strictly as an emergency fallback after Fable's 50% Max cap hits 100%.

### Multi-Phase Playbooks (5) & Specialized Subagents (7)

- **`spec_then_build`** (Foundational Spec -> Build (Fable Specs / Opus Builds)): Greenfield project, foundational architecture, multi-module redesign, or complex feature with ambiguous design decisions (>=2 modules or >15 min work; keep small 1-module tasks solo to avoid DannyMac180/1xuqnnc overhead tax!)
- **`unblock_loop`** (Unblock Opus Loop / Structural Blind-Spot Audit): Opus fails twice on the same root cause, spirals on hypothetical nitpicks ('gaslighting itself'), or passes narrow unit tests while systemic performance/architecture problems persist.
- **`multi_window_digest`** (Multi-Window Codebase Digestion (>1 Context Window Only)): Reading, auditing, or synthesizing corpora exceeding a single context window (>200K-1M+ tokens). For <=1-context codebases, DO NOT spawn subagents — read primary files directly in main Opus/Fable!
- **`scoped_build`** (Scoped Single-Module Build / Migration): Unambiguous single-module edit, <40-LOC bugfix, or deterministic migration with a fast local check.
- **`checkable_escalation`** (Checkable Pass-1 Escalation (Opus low -> Verify -> Opus high)): Batch or repeatable provable coding tasks protected by a fast, rock-solid deterministic test suite or compiler oracle.

**Subagents (`plugins/model-router/agents/`):** `architect` (Fable 5.2 · medium, read-only, autoCompactWindow: 300000, Pro -> Opus · high); `implementer` (Opus 5.5 · high, autoCompactWindow: 300000); `reviewer` (Opus 5.5 · high, read-only, autoCompactWindow: 300000); `digester` (Sonnet 5.5 · high, read-only, autoCompactWindow: 200000); `builder` (Sonnet 5.5 · high, autoCompactWindow: 300000); `locator` (Haiku 5.5 · medium, read-only, autoCompactWindow: 100000); `runner` (Haiku 5.5 · medium, read-only, autoCompactWindow: 100000).

**Single-Source Build & Provenance:** Grounded in **1361** verified rows across **71** CSV sources / **94** registered sources (**82.6%** non-vendor; trust weights `independent: 1.00`, `empirical_study: 1.00`, `vendor: 0.85`, `community_repo: 0.55`, `community: 0.25`). Run `node tools/frontier.js --check`, `node tools/build.js --check`, and `node tools/package-skill.js --check` to verify zero drift across [`evidence/ladders.md`](evidence/ladders.md), [`evidence/EVIDENCE.md`](evidence/EVIDENCE.md), [`evidence/frontier.md`](evidence/frontier.md), and [`evidence/community-synthesis.md`](evidence/community-synthesis.md).
<!-- table:end -->

## Router CLI

`plugins/model-router/scripts/router.js` is the whole runtime (about 38 KB, no dependencies).

- `node plugins/model-router/scripts/router.js --card [--profile max|api|pro|lean|ultra]` prints the routing card.
- `node plugins/model-router/scripts/router.js --risk "<prompt>"` prints the risk tripwire's verdict.
- `node plugins/model-router/scripts/router.js --hook <Event>` runs one hook on stdin JSON, the way Claude Code calls it.

## How it's built

Everything Claude reads is generated. `evidence/routing-inputs.json` and `evidence/points.csv` are the single source of truth, and `node tools/build.js` writes the policy, skills, agents, hooks, chat texts and the table above from them. Never edit a generated file by hand. The design and the interface contracts are in [`PROJECT.md`](PROJECT.md).

Checks (all exit 0 on a clean tree):

```bash
node tools/frontier.js --check
node tools/build.js --check
node tools/package-skill.js --check
node bench/hooks/test_hooks.js        # hook and spawn-table suite
node bench/routing/run_routing.js     # risk tripwire and policy table
node tests/e2e/run.js                 # opaque-box E2E suite
node bench/make_results.js            # regenerates bench/RESULTS.md
```

## Results

Full numbers are in [`bench/RESULTS.md`](bench/RESULTS.md).

- **Cheaper sessions place tasks the way Opus would.** On 117 unseen prompts placed from the v1.1.0 card, Sonnet 5.5 · medium matched Opus 5.5's class 94.0% of the time and its start model 96.6% of the time, and it made the right keep-or-hand-up call on 97.4%. Haiku 5.5 · low made the right hand-up call on 95.7%. No risky prompt was under-routed. Against the set's original labels, the regex classifier that v1.1.0 removed scored 71.8%.
- **The risk tripwire caught all 75 risky prompts** across 7 prompt sets, with 7 false alarms in 479 other prompts. It was tuned on those same sets, so read that as coverage, not an unbiased rate.
- **Hooks are fast.** The median hook run takes about 30 ms.
- **Writing starts on Sonnet.** In a blind A/B on 12 writing prompts graded by Opus 5.5, Sonnet 5.5 · medium beat Haiku 5.5 · xhigh in 30 of 36 and 27 of 36 comparisons.
- **Haiku stays mechanical.** Field tests showed Haiku matching Opus on exact file search (44/48 vs 45/48 files at 1/14th the cost) but logging 30 false positives on semantic fact-checking, against 0 for Opus (`r/ClaudeAI 1x1nsaz`).
- The `*.sha256` files under `bench/` freeze the original November 2026 test artifacts.

## Credits

Worker framing and spawn-guard lineage adapted from [donimas/ai-routing](https://github.com/donimas/ai-routing) @ 4a8312f (MIT). The brief-and-check verification loop draws on the Omega guide on murphmaxxing.com. See [`NOTICE.md`](NOTICE.md). Licence: MIT.
