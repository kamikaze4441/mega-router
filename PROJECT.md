# Project: megamind-model-router Overhaul (v1.0.0)

## Mission
Completely overhaul `megamind-model-router` into an evidence-driven, phase-aware, multi-surface Claude model & effort routing and subagent orchestration system that:
1. Automatically triggers and actively orchestrates the optimal `(model, effort, subagent)` topology across **Claude Code** (native plugin with hooks, auto-invocable skill, and 7 specialized subagents) and **claude.ai / Desktop / Skills API** (strictly upload-compliant progressive-disclosure skill bundle + ZIP packager + `chat/` fallbacks).
2. Eliminates the catastrophic Haiku-swarm digestion/research failure empirically proven across 5 independent sources (Anthropic 22M-token defect search, AA `SWE-Atlas-QnA`, Epoch `SimpleQA`, Vals `SRE Bench`, and Anthropic's `Haiku 5.5 · low` early-stopping warning).
3. Embeds Theo Browne's (`@theo`, `"I think I figured it out"`, Nov 13, 2026) Opus 5.5 ("teacher's pet" / "Allen" — provable, verifiable, hill-climbable work + ~4× Max subscription headroom) vs. Fable 5.2 ("smart kid in the back row" / "Brad" — unprovable architectural judgment, creative variety, structural blind-spot auditing, unblocking Opus nitpick loops) framework, including automated multi-phase **Fable specs → Opus builds** workflows with written-spec handoff hygiene.
4. Grounds every routing rule and effort knee in a transparent, citation-backed, internet-wide aggregated benchmark dataset (independent leaderboards + Anthropic empirical studies + vendor curves + subscription quota telemetry) rather than single-vendor launch charts.
5. Strictly enforces and programmatically validates official Anthropic Claude skill upload, frontmatter, listing-budget, compaction-budget, and subagent constraints.

---

## Architecture

### Dual-Track Pipeline & Module Boundaries
```
[evidence/ (M1)]
  points.csv (multi-source), sources.md, EVIDENCE.md, routing-inputs.json (v3), tools/frontier.js
        │
        ▼ (Single-Source-of-Truth Codegen)
[tools/build.js + tools/package-skill.js (M2)]
  ├── skill/model-router/ (Strict 6-key open-spec standalone upload bundle + references/ + ZIP validator)
  ├── plugins/model-router/scripts/policy.json (v3 runtime policy)
  ├── plugins/model-router/agents/*.md (7 specialized camelCase subagents)
  ├── plugins/model-router/skills/{model-router,route}/SKILL.md (auto-invocable + manual /route)
  ├── plugins/model-router/hooks/hooks.json & plugins/model-router/README.md
  ├── chat/{instructions.txt,claude-md.txt}
  ├── evidence/ladders.md & root README.md (generated tables)
        │
        ▼ (Runtime Hooks, Classifier & Guard)
[plugins/model-router/scripts/router.js + manifests + bench/ (M3)]
  ├── SessionStart / UserPromptSubmit / PreToolUse / PreModelSwitch / PostModelSwitch / Stop
  ├── Phase-aware classifier & multi-phase pipeline detector
  ├── Active PreToolUse guard (model + effort + role-fit + non-fork enforcement)
  └── Expanded unit/hook tests (bench/hooks/test_hooks.js) & classifier suite (bench/routing/)
        │
        ▼ (Verified against Independent Parallel E2E Track)
[tests/e2e/ (E2E Track) → Final Milestone M4 (Tiers 1–4 Pass + Tier 5 Adversarial Hardening)]
```

### Authoritative Survey References (Read-Only Context for All Sub-Orchestrators)
- Original User Request: `/home/antigravity/kamikaze4441/megamind-model-router/.agents/teamwork/ORIGINAL_REQUEST.md`
- Survey 1 (Codebase Forensics & 6 Bugs): `/home/antigravity/kamikaze4441/megamind-model-router/.agents/teamwork/teamwork_preview_explorer_survey_1/handoff.md`
- Survey 2 (Theo Video & Official Claude Skill/Subagent/Effort Specs): `/home/antigravity/kamikaze4441/megamind-model-router/.agents/teamwork/teamwork_preview_spec_miner_survey_2/handoff.md`
- Survey 3 (Models, Pricing, Effort Scaling & Benchmarks): `/home/antigravity/kamikaze4441/megamind-model-router/.agents/teamwork/teamwork_preview_spec_miner_survey_3/handoff.md`
- Survey 3 Raw Benchmark Tables: `/home/antigravity/kamikaze4441/megamind-model-router/.agents/teamwork/teamwork_preview_spec_miner_survey_3/benchmarks_raw.md`

---

## Code Layout (Exclusive File Ownership by Milestone)

| Milestone | Owned Paths (Exclusive Write Scope) |
|---|---|
| **M1** (Evidence & Benchmark Engine) | `evidence/points.csv`, `evidence/sources.md`, `evidence/EVIDENCE.md`, `evidence/community-synthesis.md`, `evidence/routing-inputs.json`, `evidence/frontier.md`, `evidence/frontier-api.md`, `evidence/frontier-fable-weight-2.md`, `evidence/raw/*`, `tools/frontier.js` |
| **M2** (Build Pipeline, Standalone Skill, Subagents & Packager) | `tools/build.js`, `tools/package-skill.js`, `skill/model-router/SKILL.md`, `skill/model-router/references/*`, `plugins/model-router/scripts/policy.json`, `plugins/model-router/hooks/hooks.json`, `plugins/model-router/agents/*` (creates 7 new agents, removes retired `scout.md`), `plugins/model-router/skills/*`, `plugins/model-router/README.md`, `chat/instructions.txt`, `chat/claude-md.txt`, `evidence/ladders.md`, `README.md`, `.gitignore` |
| **M3** (Runtime Router, Guards, Manifests & Unit/Classifier Suite) | `plugins/model-router/scripts/router.js`, `plugins/model-router/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `bench/hooks/test_hooks.js`, `bench/routing/*`, `bench/RESULTS.md`, `bench/make_results.js` |
| **E2E Track** (Opaque-Box E2E Suite) | `TEST_INFRA.md`, `TEST_READY.md`, `tests/e2e/*` |
| **M4** (Final Milestone: Tiers 1–4 Fix & Tier 5 Hardening) | Any repo file requiring cross-cutting E2E defect fixes or Tier 5 adversarial tests (executed sequentially after M1–M3 and E2E Track complete) |

*Note: `.agents/teamwork/` holds agent metadata only — NEVER place source code, tests, scripts, or data files inside `.agents/teamwork/`.*

---

## Feature Inventory

Every Survey and User Request feature is explicitly assigned to a Milestone (0 unassigned).

| # | Feature | Description | Milestone | Source |
|---|---|---|---|---|
| F1 | Expanded Multi-Source Benchmark, Public Router Repo & Community Aggregation | Deep swarm aggregation across (1) public GitHub model-router repos & their proof datasets/heuristics (Claude Code router repos, `donimas/ai-routing`, RouteLLM, OpenRouter/LiteLLM routing data, community routing skills/plugins), (2) community empirical field proofs & practitioner consensus (Reddit `r/ClaudeAI`/`r/ClaudeCode`/`r/LocalLLaMA`/`r/MachineLearning`/`r/cursor`, X/Twitter, Hacker News, dev blogs/Substacks, YouTube creator deep dives), (3) broad independent benchmarks & telemetry (AA v5 20-config, AA Claude Code, GDPx, Epoch AI, ARC-AGI 1/2/3, Vals AI, Arena/WebDev Arena, SWE-bench Verified/Pro, Aider Polyglot, Terminal-Bench, LiveBench, LiveCodeBench, BigCodeBench, Scale SEAL, HLE, Tau-bench, OSWorld, BrowseComp, OpenRouter telemetry), and (4) Anthropic empirical studies & System Cards — captured with strict source provenance distinguishing quantitative benchmarks, empirical/repo proofs, and practitioner consensus in `evidence/points.csv`, `evidence/sources.md`, `evidence/community-synthesis.md`, and `evidence/EVIDENCE.md`. | M1 | ORIGINAL_REQUEST L12 & Follow-up 07:16Z; Survey 1 & 3 |
| F2 | Cache-Parity, Haiku >100K Cliff & Subscription-Aware Pricing/Frontier Engine | Model accurate Nov 2026 economics (`Fable 5.2` $8/$40 & $0.20 cache == `Opus 5.5` $4/$20 & $0.20 cache; `Sonnet 5.5` $2/$10 & $0.10 cache; `Haiku 5.5` $0.10/$0.50 ≤100K jumping 5× to $0.50/$2.50 >100K; ~4× Opus Max subscription headroom due to Fable 50% weekly cap) across 4 profiles (`max`, `api`, `pro`, `lean`) in `routing-inputs.json` v3 & `tools/frontier.js`. | M1 | Survey 2 & 3 |
| F3 | Effort-Level Scaling Laws & Anti-Pattern Exclusions | Encode empirical effort knees (`medium`/`high` daily drivers; `xhigh` for large logs/harnesses/"turn every stone") and exclude/guard proven traps (`Fable · max` regression, `Sonnet · max` 285k token bloat, `Opus · low` agentic/search cliff except checkable pass-1 escalation, `Haiku · low` early-stopping/search-skipping, `max_tokens=16K` cliff). | M1, M2, M3 | Survey 2 & 3 |
| F4 | Theo's "I Think I Figured It Out" Opus↔Fable Temperament & Provability Framework | Embed Theo's Nov 13 axis: `Opus 5.5` ("teacher's pet" / "Allen": meticulous, provable/verifiable/hill-climbable engineering, test harnesses, spec implementation, audits + 4× Max headroom) vs `Fable 5.2` ("smart kid in the back row" / "Brad": unprovable architectural judgment, taste, creative variety, structural blind-spot auditing like T3 Code's 150× fix, unblocking Opus nitpick loops). | M1, M2, M3 | ORIGINAL_REQUEST L10; Survey 2 |
| F5 | Eliminate Haiku Digestion Failure & Enforce Semantic-vs-Mechanical Boundary | Remove passive `orchestrate high` ("workers do the rest") and stop delegating research/codebase digestion/code-writing/review to Haiku. Keep ≤1-context research in Opus/Fable; route >1-context codebase digestion to `digester` (`Sonnet 5.5 · high`, proven 0.831 F1 @ -31% cost vs Haiku 0.677 F1); confine Haiku (`medium`, `autoCompactWindow: 100000`) to exact mechanical lookup/test execution ≤100K. | M2, M3 | ORIGINAL_REQUEST L6, L8; Survey 1 & 3 |
| F6 | Multi-Phase Active Orchestration Playbooks & Written-Spec Handoff Hygiene | Define and route multi-phase workflows: *Foundational Spec→Build* (`architect` [Fable] emits self-contained written spec → `implementer` [Opus] builds → `runner` [Haiku] verifies → `reviewer` [Opus] audits), *Unblock Loop* (Fable breaks Opus nitpick loop), *Multi-Window Digestion* (`digester` [Sonnet `high`] under Opus), *Scoped Edit/Migration* (`builder` [Sonnet `high`]), *Checkable Escalation* (`low`→`high` with fast automated check). Mandate written specs when stepping down model tiers (drops preserved thinking blocks). | M2, M3 | ORIGINAL_REQUEST L8, L10; Survey 1, 2 & 3 |
| F7 | Redesigned 7-Role Subagent Roster (Lifting Fable Ban + `autoCompactWindow`) | Lift the 4-place Fable subagent ban and ship 7 camelCase-compliant agents in `plugins/model-router/agents/`: `architect` (`fable`, `medium`), `implementer` (`opus`, `high`), `reviewer` (`opus`, `high`), `digester` (`sonnet`, `high`), `builder` (`sonnet`, `high`), `locator` (`haiku`, `medium`, `autoCompactWindow: 100000`), `runner` (`haiku`, `medium`, `autoCompactWindow: 100000`). Retire overloaded `scout.md`. | M2 | ORIGINAL_REQUEST L8, L10; Survey 1 & 2 |
| F8 | Strict Upload-Compliant Standalone Skill (`skill/model-router/`) & ZIP Packager | Generate `skill/model-router/SKILL.md` adhering to the strictest cross-surface rules (ONLY 6 open-spec frontmatter keys: `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools`; no `claude`/`anthropic` in `name`; `description` ≤ 200 chars, no `<`/`>`; uppercase `SKILL.md`; body < 500 lines & < 5,000 tokens; progressive disclosure in `references/*.md`; dual-mode instructions: active `Agent` routing in Claude Code, advisory UI-picker + spec-handoff in `claude.ai` Chat). Build `tools/package-skill.js` to produce `<skill-name>/SKILL.md` ZIP and strictly validate all upload & budget rules (≤200 files, ≤30 MB uncompressed, 6-key check, etc.). | M2 | ORIGINAL_REQUEST L14; Survey 1 & 2 |
| F9 | Single-Source-of-Truth Build Generator & Zero-Drift Sync (`tools/build.js`) | Deterministically generate all surfaces (`policy.json` v3, `ladders.md`, `skill/model-router/`, `plugins/model-router/{agents,skills,hooks,README.md}`, `chat/`, root `README.md` tables) from `evidence/routing-inputs.json` + `points.csv`, with `--check` enforcing zero drift and cross-surface consistency (eliminating `plugins/model-router/README.md` drift). | M2 | Survey 1 |
| F10 | Auto-Triggering Claude Code Plugin Skill + Manual `/route` Command | Ship auto-invocable `plugins/model-router/skills/model-router/SKILL.md` (with `when_to_use` + `description` ≤ 1,536 chars & lean for 1% listing budget; body < 500 lines & < 5,000 tokens for post-compaction survival) plus manual `/model-router:route` (`disable-model-invocation: true`), preventing decay in long sessions. | M2 | ORIGINAL_REQUEST L8; Survey 1 & 2 |
| F11 | Upgraded Runtime Router (`router.js`), Classifier Accuracy & 6 Bug Fixes | Fix all 6 verified bugs (`onPostSwitch` delegation announcement, turn-1 `autoMode` effort blind spot, stale `PLAN` regex, homelab/Canadian-tax `RISK_OBJECT` overfitting, flexible transcript model regex, doc drift); fix all 4 forensic classifier failures; accurately reflect BOTH Opus 5.5 and Fable 5.2 cyber/bio safety fallbacks (Opus 4.8 / Opus 5); include `/advisor`, `ultrathink`, and prompt-cache preservation guidance. | M3 | ORIGINAL_REQUEST L6, L8; Survey 1, 2 & 3 |
| F12 | Active `PreToolUse` Subagent Guard (Model + Effort + Role + Non-Fork) | Validate every `Agent`/`Task` spawn in `router.js`: require explicit non-fork `subagent_type` when routing `model`/`effort` (forks inherit parent); block `Opus · low` agentic trap, `Fable · max` & `Sonnet · max` coding traps, `Haiku · low` multi-step trap, and Haiku on semantic digestion/research/code-writing/review; permit `fable` for `architect`/foundational/unblock/deep-research roles with scope guardrails; enforce risky pause-guard on Haiku/Sonnet. | M3 | ORIGINAL_REQUEST L6, L8, L10; Survey 1, 2 & 3 |
| F13 | Version 1.0.0 Manifests, Expanded Hook Unit Suite & Classifier Regression Suite | Bump `plugin.json` & `marketplace.json` to `1.0.0`, expand `bench/hooks/test_hooks.js` across all hooks/guards/profiles/pipelines/bug-fixes, and upgrade `bench/routing/` datasets & runner (`run_routing.js`) to test single-phase + multi-phase classification and regression cases. | M3 | Survey 1 |
| F14 | Independent 4-Tier E2E Test Suite & Tier 5 Adversarial Hardening | Opaque-box requirement-driven 4-tier E2E suite (`TEST_INFRA.md`, `tests/e2e/`, `TEST_READY.md`) verifying F1–F13 end-to-end, followed by Final Milestone Phase 1 (100% pass Tiers 1–4) and Phase 2 (Tier 5 white-box adversarial hardening until 0 gaps). | E2E Track, M4 | Project Pattern; ORIGINAL_REQUEST |

---

## Milestones

| # | Name | Scope | Dependencies | Status | Sub-Orch Conv ID |
|---|---|---|---|---|---|
| M1 | Evidence & Benchmark Aggregation Engine | 94 sources / 128 URLs / 1,361 CSV rows (all 5 grades, 82.6% non-vendor), `community-synthesis.md`, `routing-inputs.json` v3 (`trust_weights`), `tools/frontier.js` (3-regime sensitivity) | none | DONE (Iter 3, 5/5 PASS) | `29d45fa3d0133b5ac156229ab2b48886` |
| M2 | Build Pipeline, Standalone Skill, Subagents & Packager | `tools/build.js`, `tools/package-skill.js`, `skill/model-router/`, `plugins/model-router/{agents,skills,hooks,policy.json,README.md}`, `chat/`, `README.md` | M1 | DONE (Iter 4, 5/5 PASS) | `3175ade312cfb31d24b688f81099c148` *(r2 gen2)* |
| M3 | Runtime Router, Active Guards, Manifests & Unit/Routing Suite | `plugins/model-router/scripts/router.js`, manifests (`1.0.0`), `bench/hooks/test_hooks.js`, `bench/routing/*` | M2 | IN_PROGRESS | `7033bbd294c67322d5f57748c3dc75f6` *(r3)* |
| E2E | E2E Testing Track (Parallel) | `TEST_INFRA.md`, `tests/e2e/` (Tiers 1–4 opaque-box suite + runner), `TEST_READY.md` | none (runs parallel to M1–M3 against Interface Contracts) | IN_PROGRESS | `da88942855d89ef0c892f2dc28c90a1a` *(r3)* |
| M4 | Final Milestone (E2E Pass + Tier 5 Hardening) | Phase 1: Tiers 1–4 100% pass; Phase 2: Tier 5 white-box adversarial coverage hardening | M3, E2E (`TEST_READY.md`) | PLANNED | — |

---

## Interface Contracts

### 1. `evidence/points.csv`, `evidence/sources.md`, `evidence/community-synthesis.md` & `evidence/routing-inputs.json` (M1 ↔ M2)
- **`evidence/points.csv`** CSV header (preserving compatibility while extending provenance):
  `source,grade,date,benchmark,metric,model,effort,score,cost_usd,time_min,out_tokens,notes`
  - `grade` MUST be one of: `independent`, `empirical_study`, `community_repo`, `vendor`, `community`.
    - `independent`: third-party quantitative benchmarks, leaderboards, and platform telemetry (AA, GDPx, Epoch, ARC-AGI, Vals, Arena/WebDev Arena, Scale SEAL, LiveBench, LiveCodeBench, BigCodeBench, Aider Polyglot, SWE-rebench, OpenRouter telemetry, OSWorld, Tau-bench, BrowseComp, HLE, etc.).
    - `empirical_study`: controlled vendor/academic empirical routing & multi-agent studies (Anthropic 22M-token defect search, SWE-bench Pro escalation, 370-task coding, `spending-your-effort`, RouteLLM papers, etc.).
    - `community_repo`: public GitHub model-router repositories with published evaluation proofs, routing benchmarks, or empirical failure analyses.
    - `community`: quantitative practitioner field tests & telemetry from Reddit (`r/ClaudeAI`, `r/ClaudeCode`, `r/LocalLLaMA`, `r/MachineLearning`, `r/cursor`), X/Twitter, Hacker News, developer blogs/Substacks, and YouTube creator deep dives.
    - `vendor`: official model launch pages & System Cards.
  - Every numeric value MUST come from a verified URL recorded in `evidence/sources.md`; never fabricate or interpolate scores (leave blank or omit missing rows).
- **`evidence/sources.md` & `evidence/community-synthesis.md`**:
  - `evidence/sources.md`: structured citation ledger clearly partitioned into (1) Quantitative Benchmarks & Leaderboards, (2) Controlled Empirical & Public Model-Router Repo Proofs, and (3) Community Field Reports & Practitioner Consensus — with URLs, dates, provenance grades, and caveats.
  - `evidence/community-synthesis.md`: structured synthesis of qualitative & quantitative findings from public model-router GitHub repos, Reddit/X/HN/blog/YouTube practitioner proofs, failure patterns, and areas of consensus vs. divergence with official benchmarks.
- **`evidence/routing-inputs.json` (schema v3)**:
  - `schema_version`: `3`
  - `version`: `"1.0.0"`
  - `trust_weights`: transparent provenance trust-weight schedule consumed by `tools/frontier.js` (and propagated additively into `policy.json` in M2):
    `{ "independent": 1.00, "empirical_study": 1.00, "vendor": 0.85, "community_repo": 0.55, "community": 0.25 }`
  - `models`: map of `haiku`, `sonnet`, `opus`, `fable` (plus `mythos` alias note) with fields: `label`, `api_id`, `alias`, `rank` (`1..4`), `input_per_mtok`, `output_per_mtok`, `cache_read_per_mtok`, `cache_read_mult`, `long_context_cliff` (for `haiku`: `{ threshold_tokens: 100000, input_per_mtok: 0.50, output_per_mtok: 2.50, cache_read_per_mtok: 0.05 }`), `default_effort_cc`, `default_effort_api`, `temperament`, `safety_fallback`.
  - `efforts`: ordered list `["low", "medium", "high", "xhigh", "max"]` plus `excluded_coding_efforts: ["max"]` and `anti_patterns` array (machine-readable rules for `Opus · low`, `Fable · max`, `Sonnet · max`, `Haiku · low` multi-step, `Haiku >100K`).
  - `profiles`: 4 profiles:
    - `max` (default; Claude Max subscription — models Theo's ~4× Opus headroom / Fable 50% weekly cap via `fable_weight`, auto-spawns `architect` on Fable for foundational/unprovable/unblock phases)
    - `api` (direct API billing — models true cache-read parity where Fable and Opus share $0.20/MTok cache read)
    - `pro` (no Fable access — caps escalations at `Opus 5.5`)
    - `lean` (budget-conscious — stronger Fable conservation, asks/confirms or restricts Fable to high-leverage escalations)
  - `classes`: task classes covering at minimum: `quick`, `lookup`, `write`, `edit`, `implement`, `digest`, `debug`, `research`, `architecture`, `risky`, `review`, `unsure` — each defining `temperament` (`provable` | `judgment` | `mechanical`), `start`, `checked_start`, `ladder` (per profile), `delegate` (agent name or `null`), `pipeline` (optional multi-phase pipeline ID), `no_step_down`, `not_below_author`, `benchmarks` (array of multi-source citations), and `reason`.
  - `pipelines`: named multi-phase playbooks:
    - `spec_then_build` (`architect` [Fable `medium`/`high`, emits self-contained spec] → `implementer` [Opus `high`] → `runner` [Haiku `medium`] → optional `reviewer` [Opus `high`])
    - `unblock_loop` (`architect` [Fable `medium`/`high` audits Opus blind spots] → `implementer` [Opus `high`])
    - `multi_window_digest` (`digester` [Sonnet `high` parallel shards] → main `Opus`/`Fable` synthesis)
    - `scoped_build` (`locator` [Haiku `medium`, optional] → `builder` [Sonnet `high`] → `runner` [Haiku `medium`])
    - `checkable_escalation` (`Opus · low` pass 1 → fast automated check → failures re-run on `Opus · high`)
  - `agents`: exactly 7 agent definitions (`architect`, `implementer`, `reviewer`, `digester`, `builder`, `locator`, `runner`), each specifying `name`, `model`, `effort`, `tools`, `disallowedTools` (optional), `autoCompactWindow` (`100000` on Haiku agents), `readonly`, `allow_tasks`, `forbid_tasks`, `handoff_rule`.

### 2. `plugins/model-router/scripts/policy.json` (M2 ↔ M3)
- Generated deterministically by `node tools/build.js` from `evidence/routing-inputs.json` + `evidence/points.csv`.
- Contains `schema_version: 3`, `version: "1.0.0"`, `trust_weights` (propagated additively from `routing-inputs.json`), resolved `models`, `profiles` (`max`, `api`, `pro`, `lean`), `classes` (with computed ladders per profile), `pipelines`, `agents` (all 7 roles), `anti_patterns`, `guard_rules` (consumed by `router.js` `PreToolUse` guard so guard logic is data-driven, not hardcoded), and `constraints` (skill/subagent limits).

### 3. Build & Packaging CLI Contracts (M2 ↔ M3 ↔ E2E Track)
- **`node tools/frontier.js`**:
  - Exit code `0` on success. Consumes `evidence/points.csv` + `evidence/routing-inputs.json` (`trust_weights`), normalizes scores **within each benchmark** first (never raw-averaging incomparable metrics across benchmarks), computes trust-weighted composite scores/ranks & Pareto frontiers, preserves convergent `community` findings as documented guardrails/tie-breakers (never letting single low-trust points hijack numeric frontier picks), runs a **sensitivity/stability check** comparing **trust-weighted** vs. **independent-only** vs. **unweighted** rankings/frontiers (reporting agreement & any rank flips transparently in `evidence/frontier*.md`), and supports `--check` (exits non-zero if out of sync or invariants fail).
- **`node tools/build.js`** & **`node tools/build.js --check`**:
  - Exit code `0` when generation succeeds / all generated outputs match inputs with zero drift and all internal consistency checks pass; non-zero on drift or invalid schema/constraint violation.
  - Deterministically generates: `policy.json`, `evidence/ladders.md`, `skill/model-router/SKILL.md`, `skill/model-router/references/*.md`, `plugins/model-router/agents/*.md`, `plugins/model-router/skills/model-router/SKILL.md`, `plugins/model-router/skills/route/SKILL.md`, `plugins/model-router/hooks/hooks.json`, `plugins/model-router/README.md`, `chat/instructions.txt`, `chat/claude-md.txt`, and `README.md` generated sections.
- **`node tools/package-skill.js`** & **`node tools/package-skill.js --check` / `--out <zipPath>`**:
  - Exit code `0` on valid skill bundle + valid ZIP; non-zero with clear error diagnostics on any violation.
  - Validates ALL official Anthropic upload & platform constraints:
    1. Standalone `skill/model-router/SKILL.md` has `---` on line 1, valid YAML, and **ONLY** keys from `{name, description, license, compatibility, metadata, allowed-tools}` (hard-fail on any extra key!).
    2. `name` is `1..64` chars, matches `/^[a-z0-9]+(-[a-z0-9]+)*$/`, matches enclosing directory name (`model-router`), contains neither `claude` nor `anthropic`, no XML/hidden chars.
    3. `description` is `1..200` chars (strictest `claude.ai` Help Center cap!), contains no `<` or `>`, valid YAML scalar.
    4. Exact uppercase `SKILL.md`; body `< 500` lines and `< 5,000` estimated tokens (for post-compaction survival).
    5. ZIP archive has single root directory `model-router/` containing `model-router/SKILL.md`, `<= 200` files, `<= 30 MB` uncompressed size, no junk files (`.DS_Store`, `.git`, `.agents`, `node_modules`).
    6. Also validates Claude Code plugin skills (`description + when_to_use <= 1,536` chars, body `< 500` lines / `< 5,000` tokens) and agent `.md` files (valid camelCase frontmatter keys, `autoCompactWindow >= 100000` on Haiku agents, valid `model` aliases `haiku|sonnet|opus|fable`, valid `effort` values).

### 4. Runtime Router CLI & Hook JSON Contract (`plugins/model-router/scripts/router.js`, M3 ↔ E2E Track)
- **CLI Modes** (all exit `0` on valid input):
  - `node plugins/model-router/scripts/router.js --classify "<prompt>" [--profile max|api|pro|lean]`: Outputs JSON `{ class, confidence, temperament, model, effort, delegate, pipeline, risky, review, reason, escalation, anti_patterns }` (backwards-compatible superset of v0.3.0 `--classify` JSON!).
  - `node plugins/model-router/scripts/router.js --card [--profile max|api|pro|lean]`: Prints compact SessionStart routing card (`< 5,000` tokens, zero contradictions with `policy.json`).
  - `node plugins/model-router/scripts/router.js --hook <SessionStart|UserPromptSubmit|PreToolUse|PreModelSwitch|PostModelSwitch|Stop>` (stdin JSON → stdout JSON or empty on no-op, matching Claude Code hook protocol; median latency `< 200ms`).
- **PreToolUse Guard Semantics (`Agent` / `Task` tool calls)**:
  - Returns `{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" | "allow", permissionDecisionReason: "..." } }` (or `additionalContext` advisory when warning without hard-denying).
  - MUST **deny**:
    - `Agent`/`Task` call trying to route `model` or `effort` without `subagent_type` (fork mode silently ignores model/effort overrides).
    - `model: "opus"` + `effort: "low"` on agentic/search/debugging/digestion prompts (unless explicitly tagged checkable pass-1 escalation).
    - `model: "fable"` + `effort: "max"` or `model: "sonnet"` + `effort: "max"` on coding/implementation/debugging subagents.
    - `model: "haiku"` + `effort: "low"` on multi-step agentic/search/command tasks.
    - `model: "haiku"` spawned for codebase digestion, deep research, synthesis, architecture, code writing, or code/security review (MUST steer to `digester` [Sonnet `high`], `builder` [Sonnet `high`], `implementer` [Opus `high`], `reviewer` [Opus `high`], or `architect` [Fable `medium`/`high`]).
  - MUST **allow**:
    - `architect` (`model: "fable"`, `effort: "medium" | "high" | "xhigh"`) for foundational specs, architecture, creative design, blind-spot audits, and unblocking Opus loops!
    - `implementer` (`opus`, `medium|high|xhigh`), `reviewer` (`opus`, `high|xhigh`), `digester` (`sonnet`, `high`), `builder` (`sonnet`, `high`), `locator` (`haiku`, `medium`), `runner` (`haiku`, `medium`).

### 5. E2E Runner Contract (E2E Track ↔ M4)
- Location: `tests/e2e/run.js` (invoked via `node tests/e2e/run.js`, supporting `--tier 1|2|3|4` for sequential Final Milestone execution and no flags for full suite).
- Exit code `0` iff 100% of selected tier tests pass; non-zero with clear per-test failure report otherwise.
- Must test strictly via public CLI commands, generated file inspection, ZIP extraction/validation, and hook stdin/stdout contracts — zero internal module imports from `router.js` or `build.js`.
