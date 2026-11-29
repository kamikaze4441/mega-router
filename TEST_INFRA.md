# E2E Test Infrastructure (`TEST_INFRA.md`)

## 1. Environment & Runtime Dependencies
- **Target Repository**: `/home/antigravity/kamikaze4441/megamind-model-router`
- **Runtime**: Node.js (native zero-dependency JavaScript, matching the repo's Node 18+ CLI scripts; no npm install required)
- **System Utilities Used (Read-Only / Temp-Dir Only)**:
  - `node` for executing public CLI entrypoints (`tools/frontier.js`, `tools/build.js`, `tools/package-skill.js`, `plugins/model-router/scripts/router.js`) and running the E2E suite.
  - Standard OS temp directory (`os.tmpdir()`) for isolated fixture sandboxes, synthetic invalid skill/agent bundles, temporary ZIP outputs, and temporary Claude hook transcript/state files. All temp directories are cleaned up in `finally` blocks plus `exit`/`SIGINT`/`SIGTERM`/`SIGHUP` fallback handlers.
  - ZIP archive inspection via built-in Node binary ZIP central-directory parser (with native `zlib.crc32` + pure-JS IEEE CRC-32 fallback for Node 18+ compatibility) so archive verification works deterministically without external npm packages.

## 2. Opaque-Box Principles & Isolation Boundaries
1. **Strict Public-Interface Boundary**:
   - Tests NEVER `require()` or `import` internal modules or functions from `tools/*` or `plugins/model-router/scripts/*`.
   - Every behavioral check executes a real child process (`child_process.spawnSync`) invoking the public CLI contract (`node tools/frontier.js`, `node tools/build.js`, `node tools/package-skill.js`, `node plugins/model-router/scripts/router.js`) with public CLI arguments, environment variables, and stdin JSON payloads, inspecting stdout, stderr, exit code, and public output files/ZIP archives.
2. **Zero Repo Mutation**:
   - The E2E runner NEVER mutates tracked repository files during test execution.
   - Negative tests for `tools/package-skill.js` and drift tests for `tools/build.js` copy only the required files into a fresh isolated temp sandbox under `os.tmpdir()` and execute the CLI inside that sandbox, removing the sandbox immediately afterward.
   - Hook state tests override `CLAUDE_PLUGIN_DATA`, `HOME`, `CLAUDE_PROJECT_DIR`, and `TMPDIR` (stripping inherited `CLAUDE_*`/`MODEL_ROUTER_*` vars except test-explicit `MODEL_ROUTER_PROFILE`, `CLAUDE_EFFORT`, `MODEL_ROUTER_KEYWORD_HINTS`, `MODEL_ROUTER_GUARD`) with unique `session_id` + temp transcript paths so parallel runs never pollute user state or host `~/.claude/agents`.
   - CLI sandbox tests (`frontier.js`, `build.js`, `package-skill.js`) copy the lightweight repo subset (`tools/`, `evidence/`, `plugins/`, `skill/`, `chat/`, `.claude-plugin/`, `README.md`, `NOTICE.md`, `LICENSE`) into `os.tmpdir()` and run `node <sandbox>/tools/<script>.js` with `cwd: <sandbox>` so `__dirname`-relative tools never read or mutate the real repository.
3. **Requirement-Driven Oracle**:
   - Expected outcomes derive strictly from `ORIGINAL_REQUEST.md`, `PROJECT.md` (§ Feature Inventory `F1`–`F13` and § Interface Contracts), and official Anthropic skill upload / subagent specifications (`Survey 2`).

## 3. Runner Interface (`tests/e2e/run.js`)
- **Full suite**: `node tests/e2e/run.js`
  - Runs all 4 tiers sequentially (`Tier 1` → `Tier 2` → `Tier 3` → `Tier 4`).
  - Prints per-tier summary, feature coverage breakdown (`F1`–`F13`), and clear per-test failure diagnostics.
  - Exits `0` **iff** 100% of executed tests pass; exits `1` otherwise (using `process.exitCode` so large piped `--json` output flushes completely without truncation).
- **Tier-scoped execution** (for Final Milestone M4 progressive gate):
  - `node tests/e2e/run.js --tier 1` — Feature Coverage (`82` tests, threshold `>= 65`; `6–7` per feature `F1`–`F13`)
  - `node tests/e2e/run.js --tier 2` — Boundary, Corner & Negative Cases (`89` tests, threshold `>= 65`; `5–11` per feature `F1`–`F13`)
  - `node tests/e2e/run.js --tier 3` — Cross-Feature Combinations (`19` pairwise tests, threshold `>= 13`)
  - `node tests/e2e/run.js --tier 4` — Real-World Application Scenarios (`7` end-to-end journeys, threshold `>= 7`)
  - **Total**: `197` genuine opaque-box E2E tests (threshold `>= 150`) + `10` `--self-test` harness checks.
- **JSON & Filter Flags (Diagnostic Convenience)**:
  - `--json` — emits machine-readable JSON report to stdout (pipe-safe)
  - `--feature F1` — optional filter to run tests tagged with a specific feature ID
- **Harness Self-Test Mode**:
  - `node tests/e2e/run.js --self-test`
  - Validates the E2E suite's own structural and assertion integrity independently of M1–M3 completion status:
    1. All test files parse and register cleanly with zero syntax/runtime errors.
    2. Zero duplicate test IDs across all tiers.
    3. Every feature `F1`–`F13` has `>= 5` Tier 1 tests and `>= 5` Tier 2 tests; tier totals meet thresholds (`Tier 1 >= 65`, `Tier 2 >= 65`, `Tier 3 >= 13`, `Tier 4 >= 7`, `Total >= 150`).
    4. Full JS lexer static + runtime `require.cache` opaque-box guard verifies zero `require()`/`import` calls targeting `tools/` or `plugins/` and zero PCRE `\Z`/`\z`/`\A` regex bugs.
    5. Synthetic positive & negative fixture checks verify that every core assertion helper (CSV 5-grade provenance parser, JSON normalizers, YAML 1.2 frontmatter validator, binary ZIP archive inspector incl. CRC-32/duplicates/LFH parity, hook stdin/stdout harness, signal-safe temp-sandbox mutator) PASSES on compliant temp fixtures and FAILS (throws) on non-compliant temp fixtures — proving no rubber-stamp or vacuous assertions exist.
  - Exits `0` iff all self-test checks pass.

## 4. Directory Layout (`tests/e2e/`)
```
tests/e2e/
├── run.js                             # Public CLI runner (--tier 1..4, --self-test, --json, --feature)
├── self_test.js                       # Harness self-validation & synthetic fixture mutation checks
├── lib/
│   ├── harness.js                     # Test registry, runner, strict assertions, CLI & hook exec helpers
│   ├── validators.js                  # Independent CSV, YAML 1.2 frontmatter, token estimator, ZIP reader
│   └── sandbox.js                     # Isolated os.tmpdir() sandbox & synthetic skill/repo fixture factory
└── suites/
    ├── tier1_evidence_routing.js      # Tier 1 happy-path tests for F1–F6
    ├── tier1_surfaces_runtime.js      # Tier 1 happy-path tests for F7–F13
    ├── tier2_evidence_packaging.js    # Tier 2 boundary/negative tests for F1–F10 (incl. package-skill.js)
    ├── tier2_runtime_guards.js        # Tier 2 boundary/negative tests for F11–F13 + forensic repros & guards
    ├── tier3_combinations.js          # Tier 3 cross-feature pairwise interaction tests (>= 13)
    └── tier4_scenarios.js             # Tier 4 real-world end-to-end application journeys (>= 7)
```

## 5. Coverage Matrix Plan (Features `F1`–`F13`)
| Feature | Tier 1 (Happy Path, `>=5` each) | Tier 2 (Boundary/Negative, `>=5` each) | Tier 3 & Tier 4 |
|---|---|---|---|
| **F1** Expanded Multi-Source Benchmark, Public Router Repo & Community Aggregation | CSV schema, 5-grade provenance (`independent`, `empirical_study`, `community_repo`, `vendor`, `community`), multi-category provenance diversity (`independent` + `empirical_study` + `community_repo`/`community`), URL citation match & 3-part partition in `sources.md`, `EVIDENCE.md` & `community-synthesis.md` synthesis | Zero fabricated/interpolated rows, no unknown grades outside 5-value enum, no uncited sources or placeholder URLs, numeric parse validity, provenance separation in `sources.md` & `community-synthesis.md` (benchmarks vs repo proofs vs practitioner consensus) | Tier 3 (`frontier.js`↔`build.js`), Tier 4 (#4 Release Audit) |
| **F2** Cache-Parity, Haiku >100K Cliff & Subscription Pricing/Frontier Engine | `routing-inputs.json` v3 schema + additive `trust_weights` (`1.00`/`1.00`/`0.85`/`0.55`/`0.25`), 4 models pricing/cache parity ($0.20 Fable==Opus), Haiku `long_context_cliff`, 4 profiles (`max`/`api`/`pro`/`lean`), `frontier.js --check` + sensitivity stability report (`trust-weighted` vs `independent-only` vs `unweighted`) | API vs Max headroom contrast, Pro excludes Fable, Lean conserves Fable, Haiku >100K 5× rate values, frontier drift fails `--check`, invalid CSV fails `--check` | Tier 3 (Profile pairwise comparisons), Tier 4 (#5 Comparative Plans) |
| **F3** Effort-Level Scaling Laws & Anti-Pattern Exclusions | `efforts` list, `excluded_coding_efforts` includes `max`, machine-readable `anti_patterns`, `medium`/`high` daily drivers, `xhigh` usage documented | `Fable · max` & `Sonnet · max` absent from coding ladders, `Opus · low` absent from agentic/search/debug ladders, `Haiku · low` absent from multi-step agents, `max_tokens=16K` cliff noted | Tier 3 (Effort × Guard × Policy), Tier 4 (#7 Checkable Escalation) |
| **F4** Opus↔Fable Temperament & Provability Framework | Temperament taxonomy (`provable`/`judgment`/`mechanical`), Opus default on provable tasks, Fable on foundational/judgment tasks, ~4× Max headroom awareness, `SKILL.md` + `policy.json` encode framework | Fable NOT default for routine provable coding on Max, Opus NOT sole option for unprovable architecture, creative/blind-spot unblock routing, Fable `max` rejection, throughput parity documented | Tier 3 (Provability × Profile × Pipeline), Tier 4 (#1 Greenfield, #3 Unblock Loop) |
| **F5** Eliminate Haiku Digestion Failure & Semantic-vs-Mechanical Boundary | `scout.md` retired, `digester` uses `sonnet`/`high`, `locator` & `runner` use `haiku`/`medium` + `autoCompactWindow: 100000`, `research`/`digest` never delegated to Haiku, no passive `orchestrate high` "workers do the rest" | Auth/billing digestion repro never routes to Haiku, `PreToolUse` denies Haiku digestion/research/code-writing/review, >1-ctx digestion routes to `digester`, ≤1-ctx stays Opus/Fable, no Haiku `low` in agents | Tier 3 (Semantic boundary × Guard × Skill), Tier 4 (#2 Large Codebase Audit) |
| **F6** Multi-Phase Playbooks & Written-Spec Handoff Hygiene | All 5 named pipelines in `routing-inputs.json` & `policy.json` (`spec_then_build`, `unblock_loop`, `multi_window_digest`, `scoped_build`, `checkable_escalation`), written-spec handoff rule, classifier detects multi-phase prompt | Architecture+implement repro triggers `spec_then_build`, stuck Opus loop triggers `unblock_loop`, stepping down drops thinking blocks noted, checkable escalation requires fast check, pipeline agent references valid | Tier 3 (Pipeline × PreToolUse × Profile), Tier 4 (#1, #2, #3, #7) |
| **F7** Redesigned 7-Role Subagent Roster | Exact 7 agent `.md` files exist, valid camelCase frontmatter, Fable ban lifted (`architect` uses `fable`), `implementer` & `reviewer` on `opus`, `digester` & `builder` on `sonnet`, `locator` & `runner` on `haiku` + `autoCompactWindow` | No snake_case/invalid keys, `scout.md` absent, no "Never give a helper a Fable model" ban text anywhere, Haiku agent without `autoCompactWindow >= 100000` fails `package-skill.js`, invalid model/effort in agent fails validator | Tier 3 (Agents × `policy.json` × `PreToolUse`), Tier 4 (#1, #2, #4) |
| **F8** Strict Upload-Compliant Standalone Skill & ZIP Packager | Exact uppercase `skill/model-router/SKILL.md`, exact 6-key open-spec allowlist, `name` valid & matches folder, `description` 1..200 chars & `<500` lines & `<5000` tokens + `references/*.md`, `package-skill.js --check` & `--out` valid ZIP | Synthetic temp fixtures rejected by `package-skill.js`: extra keys (`model:`, `when_to_use:`, `version:`), 201-char desc (200 accepted), `<`/`>` in desc, `claude`/`anthropic` in name (collect-all frontmatter diagnostics, reserved-before-folder ordering, dynamic `skill/*/`, or `--skill-dir` path), folder mismatch, lowercase `skill.md`, `>200` files, `>30MB` uncompressed, `>=500` body lines | Tier 3 (Standalone vs Plugin surface separation), Tier 4 (#4 Release Audit) |
| **F9** Single-Source-of-Truth Build Generator & Zero-Drift Sync | `build.js --check` exits 0, generates all surfaces (`policy.json`, `ladders.md`, `skill/`, `plugins/`, `chat/`, `README.md`), `plugins/model-router/README.md` synced (no `builder` `medium` drift), `chat/claude-md.txt` referenced/synced | Mutating generated output in temp sandbox causes `build.js --check` to exit non-zero; cross-surface model/effort agreement; deterministic idempotency (`build.js` twice produces identical output); invalid `routing-inputs.json` rejected | Tier 3 (`frontier.js` → `build.js` → `policy.json` → `router.js`), Tier 4 (#4 Release Audit) |
| **F10** Auto-Triggering Plugin Skill + Manual `/route` | `plugins/model-router/skills/model-router/SKILL.md` exists & auto-invocable (no `disable-model-invocation: true`), `description + when_to_use <= 1536` chars, `<500` lines / `<5000` tokens, `route/SKILL.md` has `disable-model-invocation: true`, both valid YAML | Exceeding `1536` chars or `>=500` lines fails `package-skill.js`; Claude Code extension keys allowed in plugin skill but strictly absent from standalone `skill/model-router/SKILL.md`; `/route` preserves argument-hint | Tier 3 (Plugin skill × SessionStart card × Standalone skill), Tier 4 (#4 Release Audit) |
| **F11** Upgraded Runtime Router (`router.js`), Classifier & 6 Bug Fixes | `--classify` returns full v3 JSON contract, `--card` `<5000` tokens & matches `policy.json`, all 6 hooks execute cleanly (`<200ms` median), `/advisor`+`ultrathink`+cache guidance present, Opus+Fable cyber/bio fallbacks accurate | All 4 Survey 1 forensic repros fixed (`auth/billing`, `react router`, `weekly workout`, `architecture + implement`), turn-1 null-effort `autoMode` fix, `PostModelSwitch` delegation update, non-`claude-*` transcript model ID parsing, malformed JSON / empty prompt / unknown profile graceful handling | Tier 3 (6-hook session lifecycle continuity), Tier 4 (#1–#7) |
| **F12** Active `PreToolUse` Subagent Guard | Allows valid `architect` (`fable`, `medium`/`high`/`xhigh`), `implementer` (`opus`), `reviewer` (`opus`), `digester` (`sonnet`, `high`), `builder` (`sonnet`, `high`), `locator` & `runner` (`haiku`, `medium`), non-Agent tools pass through | Denies fork trap (model/effort without `subagent_type`), denies `Opus · low` agentic/search/debug, denies `Fable · max` & `Sonnet · max` coding, denies `Haiku · low` multi-step, denies Haiku digestion/research/code-writing/review, handles risky pause-guard on Haiku/Sonnet | Tier 3 (Guard × Pipelines × Profiles), Tier 4 (#1, #2, #6) |
| **F13** v1.0.0 Manifests, Hook Unit Suite & Classifier Regression Suite | `plugin.json` & `marketplace.json` at `1.0.0`, `hooks.json` registers all 6 hooks, `bench/hooks/test_hooks.js` passes, `bench/routing/run_routing.js` executes cleanly | Manifest version consistency across `plugin.json`, `marketplace.json`, `routing-inputs.json`, `policy.json`; hook commands reference valid script path; routing regression cases included | Tier 3 (Manifests × Policy × Build), Tier 4 (#4 Release Audit) |
