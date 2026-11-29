# Claude Handoff — `megamind-model-router` v1.0.0 Overhaul

> **Context:** This repository is ~85–90% through a complete v1.0.0 overhaul of `megamind-model-router`. The previous multi-agent session was paused intentionally at ~97% weekly quota after completing **M1** (5/5 verified), **M2** (5/5 verified), **M3 implementation + adversarial hardening**, and **184/196** E2E tests. You (Claude) are taking over the remaining queue to take this across the finish line (`196/196` E2E pass, final verification, and ZIP packaging).

---

## 1. User Goal & Non-Negotiable Requirements

1. **Eliminate the old Haiku-swarm failure mode:** The v0.x skill performed poorly because it spawned Haiku helpers for codebase digestion/research while Opus/Fable sat idle.
   - Keep `<= 1`-context research in Opus/Fable.
   - Delegate multi-window codebase digestion to `digester` (`Sonnet 5.5 · high`, empirically proven 0.831 F1 @ -31% cost vs Haiku 0.677 F1).
   - Restrict Haiku (`medium`, `autoCompactWindow: 100000` to avoid its >100K 5× pricing cliff) strictly to exact mechanical file lookup (`locator`) and test/command execution (`runner`). Never `Haiku · low` on multi-step tasks.
2. **Embed Theo Browne's (`@theo`, `"I think I figured it out"`, Nov 13, 2026) Opus vs. Fable framework:**
   - **Opus 5.5 ("teacher's pet" / "Allen"):** Meticulous, provable/verifiable/hill-climbable engineering, test harnesses, implementing clear specs, structured audits, plus ~4× Claude Max subscription headroom (due to Fable's 50% weekly cap).
   - **Fable 5.2 ("smart kid in the back row" / "Brad"):** Unprovable architectural judgment, foundational specs, taste/creative variety, structural blind-spot auditing, and unblocking Opus nitpick/regression loops.
   - **Automated multi-phase playbooks:** e.g., *Foundational Spec→Build* (`architect` [Fable] emits a self-contained written spec → `implementer` [Opus] builds → `runner` [Haiku] verifies → `reviewer` [Opus] audits), *Unblock Loop* (Fable breaks Opus nitpick loop), *Multi-Window Digestion* (`digester` [Sonnet `high`] under Opus), *Scoped Edit* (`builder` [Sonnet `high`]), *Checkable Escalation* (`Opus · low` pass 1 → fast check → failures on `Opus · high`).
   - Always require written specs when stepping down model tiers (dropping preserved thinking blocks).
3. **Broad internet-wide multi-source benchmark + community aggregation WITH trust-weighted ranking (already completed in M1):**
   - `evidence/points.csv`: **1,361 verified rows across 71 active / 94 registered sources** (82.6% non-vendor: `953` `independent`, `105` `empirical_study`, `237` `vendor`, `41` `community_repo`, `25` `community`).
   - Approved **5-grade trust weights** (in `evidence/routing-inputs.json`, `tools/frontier.js`, and `plugins/model-router/scripts/policy.json`):
     - `independent`: `1.00`
     - `empirical_study`: `1.00`
     - `vendor`: `0.85`
     - `community_repo`: `0.55`
     - `community`: `0.25`
   - Within-benchmark normalization first, then trust-weighted composite ranking + 3-regime sensitivity check (`trust-weighted` vs. `independent-only` vs. `unweighted`; Spearman `ρ = 1.0000` on 4-model composite, `0` rank flips).
4. **Strict Anthropic Claude skill upload & platform constraints (enforced programmatically by `tools/package-skill.js`):**
   - Standalone upload bundle `skill/model-router/SKILL.md`: `---` on line 1, **ONLY** open-spec frontmatter keys `{name, description, license, compatibility, metadata, allowed-tools}` (hard-fail on any extra key), `name` 1–64 lowercase hyphen chars (no `claude`/`anthropic`, matches directory `model-router`), `description` ≤ 200 chars (strictest `claude.ai` cap, no `<`/`>`), uppercase `SKILL.md`, body `< 500` lines and `< 5,000` tokens, progressive disclosure in `references/*.md`, ZIP ≤ 200 files and ≤ 30 MB uncompressed with single root `model-router/`.
   - Claude Code plugin skills: `plugins/model-router/skills/model-router/SKILL.md` (auto-invocable, `description + when_to_use <= 1,536` chars, `< 500` lines / `< 5,000` tokens) + `plugins/model-router/skills/route/SKILL.md` (manual `/model-router:route`).
   - 7 camelCase subagents in `plugins/model-router/agents/`: `architect` (`fable`, `medium`), `implementer` (`opus`, `high`), `reviewer` (`opus`, `high`), `digester` (`sonnet`, `high`), `builder` (`sonnet`, `high`), `locator` (`haiku`, `medium`, `autoCompactWindow: 100000`), `runner` (`haiku`, `medium`, `autoCompactWindow: 100000`). Legacy `scout.md` is retired.

---

## 2. Current Status — Verified Ground Truth

All core pipelines and unit checks are **PASSING** right now:

| Check / Milestone | Command | Status | Details |
|---|---|---|---|
| **M1: Evidence & Frontier Engine** | `node tools/frontier.js --check` | **PASS (5/5 Verified)** | 1,361 CSV rows, 71 active / 94 registered sources, all 5 provenance grades, 145 raw vendor rows verified, `routing-inputs.json` v3 valid, 3 frontier outputs in sync |
| **M2: Build & Codegen Pipeline** | `node tools/build.js --check` | **PASS (5/5 Verified)** | 21 deterministically generated outputs in sync, 0 drift, 0 retired files; standalone `195/200` desc chars, `62` lines, `2,450` est. tokens |
| **M2: Skill Validator & ZIP Packager** | `node tools/package-skill.js --check` | **PASS (5/5 Verified)** | Standalone `model-router/` valid (`5/200` files, `52,354` → `20,574` B); plugin valid (2 skills, 7 camelCase agents) |
| **M3: Hook & PreToolUse Guard Suite** | `node bench/hooks/test_hooks.js` | **PASS** | `85/85` hook cases passing (`UserPromptSubmit` median `108.1 ms` / p95 `119 ms`; `PreToolUse` median `113.1 ms` / p95 `121.9 ms`) |
| **E2E Harness Self-Test** | `node tests/e2e/run.js --self-test` | **PASS** | `10/10` harness self-tests passing |
| **E2E Suite (Tiers 1–4)** | `node tests/e2e/run.js` | **184 / 196 PASS** | **12 failures remaining** (all localized in `router.js` classifier/hooks or `bench/routing/run_routing.js` output contract) |

> **Important Single-Source-of-Truth Rule:** Do **NOT** hand-edit generated files (`policy.json`, `skill/model-router/*`, `plugins/model-router/agents/*`, `plugins/model-router/skills/*`, `plugins/model-router/hooks/hooks.json`, `plugins/model-router/README.md`, `chat/*`, `evidence/ladders.md`, or generated `README.md` blocks) without updating `evidence/routing-inputs.json` or `tools/build.js` and re-running `node tools/build.js`. Verify with `node tools/build.js --check` and `node tools/package-skill.js --check`.
>
> Full architecture & interface contracts live in [`PROJECT.md`](PROJECT.md) and [`TEST_INFRA.md`](TEST_INFRA.md).

---

## 3. Remaining Queue for Claude (Ordered Priority)

### Task 1 (Primary): Fix All 12 Remaining E2E Failures → Reach `196/196` Pass

Every failure below was reproduced verbatim via `node tests/e2e/run.js`:

1. **`--classify` returns `confidence: "none"` instead of valid enum (`3` tests: `T1-F11-01`, `T2-F11-08`, `T3-F9F11F12-02`)**
   - Error: `--classify confidence invalid: "none"`
   - Check `plugins/model-router/scripts/router.js` (where `--classify` sets `confidence`) vs. `tests/e2e/lib/validators.js` / `PROJECT.md`. Ambiguous/`unsure` prompts currently emit `"none"`, while the E2E contract expects `"low"` (or valid confidence enum). Verify no unit test in `bench/hooks/test_hooks.js` breaks when fixing this.

2. **Routing benchmark CLI JSON key mismatch (`1` test: `T1-F13-06`)**
   - Error: `v3 dataset bench/routing/v1_regression.jsonl tier_accuracy undefined must be >= 0.70: expected undefined >= 0.7`
   - Check `bench/routing/run_routing.js` output schema vs. what `tests/e2e/suites/tier1_surfaces_runtime.js` (`T1-F13-06`) reads. Ensure `run_routing.js` emits `tier_accuracy` (while keeping existing metrics intact) and regenerate `bench/RESULTS.md` + `bench/results.json` via `node bench/make_results.js`.

3. **Provable spec-implementation prompt misclassified as `"judgment"` (`1` test: `T1-F4-02`)**
   - Error: `prompt "Implement the token bucket rate limiter from docs/spec.md and make all integration tests pass" temperament: expected "provable", got "judgment"`
   - Check `router.js` classifier rules: implementing from an existing spec (`from docs/spec.md`) with integration tests to pass is textbook Theo **provable** (`Opus 5.5`), not unprovable `judgment` (`Fable 5.2`).

4. **Scoped migration prompt misclassified as `lookup` instead of `edit` (`1` test: `T1-F6-06`)**
   - Error: `scoped migration class: expected "edit", got "lookup"`
   - Check `T1-F6-06` in `tests/e2e/` to see the prompt pattern and fix the `lookup` vs. `edit` rule priority in `router.js`.

5. **Bug #1 regression on Turn 2 effort announcement (`1` test: `T2-F11-05`)**
   - Error: `Bug #1 regression (claude-opus-5-5): Turn 2 spuriously announced effort change to default "medium" (model-router: this session now runs Opus 5.5 · medium; delegation active_selective unless a prompt says otherwise.): expected string NOT to match /now\s+runs\s+[^\n;]*medium/i`
   - Check `router.js` `PostModelSwitch` / `UserPromptSubmit` state tracking when session starts on `claude-opus-5-5` with default effort and transitions to Turn 2 without an actual user-initiated effort switch.

6. **`unblock_loop` prompts routing to `opus` instead of `fable`/`architect` (`2` tests: `T2-F4-04`, `T4-S3`)**
   - `T2-F4-04`: `unblock_loop must invoke fable or architect (got model=opus, delegate=reviewer)`
   - `T4-S3`: `Step 2 unblock_loop must route to fable or architect (got model=opus, delegate=null)`
   - Check `router.js` pipeline/class detection for Theo's **Unblock Loop** (when Opus is stuck in a nitpick/regression loop and needs Fable / `architect` to step back and audit blind spots).

7. **`--classify` vs. `PreToolUse` self-consistency bug (`1` test: `T3-F11F5F12-07`)**
   - Error: `Self-consistency violation: --classify recommended delegate "locator" (haiku/medium) for "Run pytest tests/unit and report exact failing test names and exit code", but PreToolUse DENIED it: expected PreToolUse ALLOW, but got DENY (reason: "model-router [haiku_semantic_delegation_trap]: Haiku cannot handle debug work...")`
   - **Two bugs here:**
     1. `"Run pytest tests/unit and report exact failing test names and exit code"` is test execution → `--classify` should delegate to **`runner`** (`haiku/medium`), NOT `locator`!
     2. `PreToolUse` must **ALLOW** `runner` (`haiku/medium`) for mechanical test execution ("run pytest ... and report failing test names and exit code") without false-triggering the `debug` semantic-delegation trap on the word `"failing"`!

8. **Provable prompt routing to `sonnet` instead of `opus` on `lean` profile (`1` test: `T3-F1F7-02`)**
   - Error: `Provable prompt must route to opus on lean (got sonnet): expected "opus", got "sonnet"`
   - Check `T3-F1F7-02` and `router.js` + `evidence/routing-inputs.json` (`lean` profile ladders for provable implementation/engineering classes).

9. **Monorepo digestion prompt classified as `unsure` instead of `digest` (`1` test: `T3-F1F7-06`)**
   - Error: `monorepo digestion class: expected "digest", got "unsure"`
   - Check `router.js` `digest` detection patterns for multi-window / monorepo codebase digestion (should route to `digest` with `digester` on `Sonnet 5.5 · high`).

### Task 2: Re-Verify All Suites & Benchmarks After Fixes

Run and verify every single command exits `0`:
```bash
node tools/frontier.js --check
node tools/build.js --check
node tools/package-skill.js --check
node bench/hooks/test_hooks.js
node bench/routing/run_routing.js --dataset bench/routing/v1_regression.jsonl
node bench/make_results.js
node tests/e2e/run.js --self-test
node tests/e2e/run.js
```
Check that classifier regression metrics stay high (`v1_regression.jsonl` ~100%, unseen `heldout2.jsonl` `0/13` risky under-routed, hook latency `< 200ms`).

### Task 3: Final Hardening & Cleanup (Optional / Quick Wins)

- **Signal-handler cleanup in `tests/e2e/lib/sandbox.js`:** An earlier verifier noted a minor signal-handler edge case if the E2E runner is interrupted mid-run (`SIGINT`/`SIGTERM` cleanup of temp dirs). Check `tests/e2e/lib/sandbox.js` and fix cleanly if needed.
- **Do NOT waste time polishing `tests/e2e/self_test.js`:** It already passes `10/10` (`--self-test`) and catches all tamper/opaque-box violations on all 11 test files. Don't fall into the esoteric ES2025 lexer rabbit hole that delayed the previous run.
- **Tier 5 Adversarial Sanity Pass:** Spot-check `plugins/model-router/scripts/router.js` for:
  - Prompt injection / malformed stdin JSON on hooks (never crash, safe fallback, exit `0`).
  - Fork-mode guard (`Agent`/`Task` passing `model` or `effort` without explicit `subagent_type` → MUST deny).
  - Anti-pattern blocks (`Opus · low` agentic trap unless checkable pass-1, `Fable · max` & `Sonnet · max` coding traps, `Haiku · low` multi-step trap, Haiku semantic digestion/research/code-writing/review).
  - Allowance of `architect` (`fable` at `medium`/`high`/`xhigh`) for foundational specs, architecture, creative design, blind-spot audits, and unblocking Opus loops.
- **Build final uploadable skill ZIP for the user:**
  ```bash
  node tools/package-skill.js --out dist/model-router.zip
  ```
  (Note `dist/` and `*.zip` are gitignored; inspect/verify the produced ZIP cleanly so the user can upload `dist/model-router.zip` directly to claude.ai / Claude Desktop / Skills API, and install `plugins/model-router/` in Claude Code.)
- **Remove this handoff file** (or move to archive) once all tasks are complete and verified, if the user wants a pristine release repo.

---

## 4. Repository Map

```
megamind-model-router/
├── PROJECT.md                              # Complete v1.0.0 architecture, F1-F14 inventory, Interface Contracts
├── TEST_INFRA.md                           # Opaque-box E2E test runner architecture (196 tests, Tiers 1-4)
├── CLAUDE_HANDOFF.md                       # This handoff guide
├── evidence/
│   ├── points.csv                          # 1,361 verified multi-source rows (12-col provenance schema)
│   ├── sources.md                          # 94 registered sources (benchmarks, empirical/router repos, community)
│   ├── community-synthesis.md              # Public router repos + Reddit/X/HN/YouTube consensus & failure modes
│   ├── EVIDENCE.md                         # Synthesized evidence & trust-weighting report
│   ├── routing-inputs.json                 # Schema v3 single source of truth (models, efforts, trust_weights, profiles, classes, pipelines, 7 agents)
│   ├── frontier.md                         # Generated Pareto frontier + 3-regime sensitivity (Max 4.0x)
│   ├── frontier-api.md                     # Generated Pareto frontier (API 1.0x cache parity)
│   ├── frontier-fable-weight-2.md          # Generated Pareto frontier (2.0x sensitivity)
│   └── ladders.md                          # Generated routing ladders (by build.js)
├── tools/
│   ├── frontier.js                         # Multi-source normalizer, trust-weighted frontier & sensitivity engine
│   ├── build.js                            # Single-source-of-truth codegen for 21 outputs (`--check` enforces 0 drift)
│   └── package-skill.js                    # Strict Anthropic upload validator + pure-Node ZIP builder
├── skill/model-router/                     # Standalone claude.ai / Desktop / API upload bundle (strict 6-key open-spec)
│   ├── SKILL.md                            # 195/200 desc chars, 62 lines, dual-mode instructions
│   └── references/                         # 4 progressive-disclosure reference files
├── plugins/model-router/                   # Claude Code plugin (v1.0.0)
│   ├── .claude-plugin/plugin.json
│   ├── hooks/hooks.json                    # 6 hooks; PreToolUse scoped to "Agent|Task"
│   ├── scripts/policy.json                 # Generated v3 policy (with trust_weights & guard_rules)
│   ├── scripts/router.js                   # Runtime CLI + 6 hooks + classifier + active PreToolUse guard
│   ├── agents/{architect,implementer,reviewer,digester,builder,locator,runner}.md
│   └── skills/{model-router,route}/SKILL.md
├── chat/{instructions.txt,claude-md.txt}   # Generated Chat / CLAUDE.md fallbacks
├── bench/
│   ├── hooks/test_hooks.js                 # 85 hook & PreToolUse guard tests
│   ├── routing/{v1_regression.jsonl,run_routing.js,score_judge.js,...}
│   ├── make_results.js                     # Regenerates bench/RESULTS.md & bench/results.json
│   └── RESULTS.md
└── tests/e2e/                              # 196-test opaque-box E2E suite (`node tests/e2e/run.js`)
```

---

## 5. Notes on Preserved Local Metadata

- Raw multi-agent research handoffs (Survey 1 codebase forensics, Survey 2 Theo video transcript analysis & official Anthropic skill/subagent specs, Survey 3 raw benchmark tables, and Wave 2 community/repo miners) remain on disk in `.agents/teamwork/` (gitignored so the repo stays clean), if you are running in the same workspace and ever need raw citations. Everything needed for implementation and verification is already synthesized in `evidence/`, `PROJECT.md`, and this handoff.
