# mega-router: design and contracts (v1.2.0)

## Mission

Route every Claude task to the right model, effort and subagent, from evidence rather than launch charts, on both surfaces:

1. **Claude Code**, as a plugin with hooks, an auto-invoked skill, a manual `/model-router:route` command and 7 subagents.
2. **claude.ai, Desktop and the Skills API**, as an upload-compliant skill ZIP plus the `chat/` drop-in texts.

Every rule traces back to `evidence/points.csv` (multi-source benchmark rows with a provenance grade) and `evidence/routing-inputs.json`. One generator, `tools/build.js`, writes every surface from those two files.

## How v1.1.0 works

- **Claude places the task.** The SessionStart hook injects a routing card: 12 classes, the start pair for each, climb steps, playbooks and the spawn table. Claude picks the class itself. The hook does not classify prompts. The regex classifier and the `--classify` and `--route` flags are gone.
- **The session model sets the orchestrator role.** Haiku answers quick and lookup work and never orchestrates. Sonnet runs bounded, checkable work and hands everything else up whole to a fixed hand-up target (`orchestrator.escalation.hand_up`): implementer for implement and debug, architect for architecture, reviewer for review, a general-purpose agent at the class's start pair for digest and research, and implementer after asking first for risky work. Opus is the full orchestrator and the default. Fable runs architecture and judgment sessions and hands builds down through a written spec file.
- **The spawn guard is a table.** `PreToolUse` on `Agent|Task` checks the (agent, model, effort) triple against `policy.guard_rules`. It reads prompt text only for explicit opt-in markers (`escalation_pass1=true`, `[fable-confirmed]`, and the math/science ceiling marker).
- **The risk tripwire is the only prompt reading.** `UserPromptSubmit` scores the prompt against `policy.risk_tripwire`. A hit adds a pause-guard note sized to the session model. A prompt that starts with `solo` skips it.
- **Context caps, not monitoring.** Each agent carries an `autoCompactWindow`: 300K for architect, implementer, reviewer and builder, 200K for digester, 100K for locator and runner. The card tells the main session to use `/autocompact 500000` and to hand off through files at each milestone.

## Architecture

```
evidence/                      points.csv, sources.md, routing-inputs.json (schema v3)
  │  tools/frontier.js         trust-weighted Pareto frontiers -> evidence/frontier*.md
  ▼
tools/build.js                 single source of truth, zero-drift --check
  ├── plugins/model-router/scripts/policy.json   runtime policy, incl. cards and risk_tripwire
  ├── plugins/model-router/agents/*.md           7 subagents
  ├── plugins/model-router/skills/{model-router,route}/SKILL.md
  ├── plugins/model-router/hooks/hooks.json, plugins/model-router/README.md
  ├── skill/model-router/                        standalone upload bundle + references/
  ├── chat/{instructions.txt,claude-md.txt}
  └── evidence/ladders.md, README.md (generated table section)
  ▼
plugins/model-router/scripts/router.js   hand-written runtime (<= 40KB): card, risk tripwire, spawn guard, switch hooks
tools/package-skill.js                    validates and zips skill/model-router/
bench/                                    hook unit suite, routing bench, judge results
tests/e2e/                                opaque-box E2E suite (tiers 1-4) + harness self-test
```

`router.js` is the only hand-written runtime file. Never hand-edit a generated file; change `routing-inputs.json` (textually, so key order and formatting stay stable) or `build.js`, then run `node tools/build.js`.

## Code layout

| Path | What lives there |
| --- | --- |
| `evidence/` | Benchmark rows, source ledger, synthesis notes, routing inputs, generated frontiers and ladders |
| `tools/` | `frontier.js`, `build.js`, `package-skill.js` |
| `plugins/model-router/` | The Claude Code plugin: manifest, hooks, router, policy, agents, skills |
| `skill/model-router/` | Standalone skill bundle for claude.ai and the Skills API |
| `chat/` | Drop-in texts for claude.ai instructions and `CLAUDE.md` |
| `bench/` | `hooks/test_hooks.js`, `routing/run_routing.js`, `make_results.js`, judge results, the frozen Nov 2026 baseline |
| `tests/e2e/` | E2E runner, harness, suites and self-test |

## Feature inventory

| # | Feature | What it covers |
| --- | --- | --- |
| F1 | Multi-source evidence | `points.csv` rows graded `independent`, `empirical_study`, `community_repo`, `vendor` or `community`; every row's source registered in `sources.md`; `community-synthesis.md` and `EVIDENCE.md` explain the reads |
| F2 | Pricing and profiles | Haiku, Sonnet, Opus and Fable prices with cache reads and Haiku's 5x cliff above 100K; five profiles (`max`, `api`, `pro`, `lean`, and `ultra`, which is `max` under its own name); `frontier.js` sensitivity at `fable_weight` 4.0 and 2.0 |
| F3 | Effort knees and traps | `medium`/`high` daily drivers; `max` excluded from coding; guarded traps for Opus low, Fable max, Sonnet max and Haiku low |
| F4 | Provability rule | Opus for provable, verifiable, hill-climbable engineering; Fable for unprovable judgment, taste, blind-spot audits and stuck loops |
| F5 | Haiku boundary | Haiku only on mechanical `locator` and `runner` work up to 100K; digestion goes to `digester` (Sonnet high) |
| F6 | Playbooks | `spec_then_build`, `unblock_loop`, `multi_window_digest`, `scoped_build`, `checkable_escalation`, with written-spec handoffs |
| F7 | Seven subagents | `architect`, `implementer`, `reviewer`, `digester`, `builder`, `locator`, `runner`, each with a fixed model, effort and context cap |
| F8 | Upload-compliant skill and ZIP | Six open-spec frontmatter keys, description of 200 characters or less, body under 500 lines and 5,000 tokens, validated ZIP |
| F9 | Single-source build | Every surface generated from `routing-inputs.json` and `points.csv`, with `--check` for drift |
| F10 | Plugin skills | Auto-invoked `model-router` skill and manual `/model-router:route` |
| F11 | Runtime router | Card, risk tripwire, model-switch notes, transcript model detection, orchestrator roles by session model |
| F12 | Spawn guard | The (agent, model, effort) table described under contract 4 |
| F13 | Manifests and unit suites | `1.2.0` manifests, `bench/hooks/test_hooks.js`, `bench/routing/run_routing.js` |
| F14 | E2E suite | Opaque-box tiers 1 to 4 plus the harness self-test |

## Interface contracts

### 1. Evidence inputs

- **`evidence/points.csv`** header: `source,grade,date,benchmark,metric,model,effort,score,cost_usd,time_min,out_tokens,notes`. `grade` is one of `independent`, `empirical_study`, `community_repo`, `vendor`, `community`. Every value comes from a URL recorded in `sources.md`; nothing is interpolated.
- **`evidence/sources.md`** is a ledger in three sections (quantitative benchmarks; empirical studies and router repos; community field reports), each row with an id, grade, ISO date, title with an `https://` URL, and caveats.
- **`evidence/routing-inputs.json`** (schema 3, version `1.2.0`) holds `trust_weights`, `models`, `efforts` and `anti_patterns`, `profiles`, `classes` (12, each with `temperament`, `start`, `checked_start`, per-profile ladders, `delegate`, `pipeline`, `no_step_down`, `benchmarks`, `reason`), `pipelines` (5), `agents` (7), `orchestrator_roles`, `risk_tripwire` and `constraints`.

### 2. `plugins/model-router/scripts/policy.json`

Generated by `node tools/build.js`. It carries everything above in resolved form, plus `cards` (the pre-rendered card lines for each profile), `risk_tripwire` and `guard_rules`, so the router's decisions are data-driven.

### 3. Build and packaging CLIs

- `node tools/frontier.js [--check]`: normalizes scores within each benchmark, computes trust-weighted composites and Pareto frontiers, and compares trust-weighted, independent-only and unweighted rankings. Exit 0 when in sync.
- `node tools/build.js [--check]`: writes or verifies every generated surface. Exit non-zero on drift or a schema or constraint error.
- `node tools/package-skill.js [--check | --out <zip>]`: validates the standalone bundle (frontmatter keys, name and description rules, body budgets), the plugin skills and the agent files, then writes a ZIP with a single `model-router/` root, 200 files or fewer and 30 MB or less.

### 4. Router CLI and hook contract (`plugins/model-router/scripts/router.js`)

CLI modes, all exit 0:

- `--card [--profile max|api|pro|lean|ultra]` prints the routing card.
- `--risk "<prompt>"` prints `{ risky, score, why }` from the tripwire.
- `--hook <SessionStart|UserPromptSubmit|PreToolUse|PreModelSwitch|PostModelSwitch|Stop>` reads hook JSON on stdin and writes hook JSON (or nothing) on stdout. Bare stdin with a `hook_event_name` dispatches the same way.
- Any other flag, including the removed `--classify` and `--route`, falls through to hook mode and prints nothing.

`PreToolUse` on `Agent|Task` returns `permissionDecision` `allow` or `deny` with a reason, and an `additionalContext` advisory when it allows with a caveat. It **denies**:

- a fork (`subagent_type: "fork"`) that passes `model` or `effort`, because a fork always runs on the parent model;
- unknown models or efforts, and retired agents such as `scout`;
- Fable on the `pro` profile;
- Haiku on anything except `model-router:locator` and `model-router:runner`, including Haiku inherited from the session by a general-purpose, plan or local agent;
- Haiku low; Opus low unless the call carries the pass-1 marker on an eligible agent; Sonnet max and Fable max unless a math or science ceiling marker is present on a non-plugin agent;
- Fable on any plugin agent other than `architect` or a read-only `reviewer`, Fable on a file-editing agent, and efforts outside each agent's allowed list.

It **allows** an untyped call (a general-purpose agent, which honors `model` and `effort`), built-in and third-party agents spawned without a model, and every plugin agent at its default pair. On `lean`, a Fable spawn without `[fable-confirmed]` is allowed with a confirm advisory.

`UserPromptSubmit` adds the risk note when the tripwire fires: "plan first and ask before acting" on Haiku or Sonnet, "raise to /effort high" on Opus below high, and "plan first, stay on Opus 5.5 · high or above" otherwise.

### 5. E2E runner

`node tests/e2e/run.js [--tier 1|2|3|4] [--feature Fn] [--json]` exits 0 only when every selected test passes. `node tests/e2e/run.js --self-test` checks the harness itself. Tests use only public CLIs, generated files, ZIP inspection and the hook stdin/stdout contract; they never import `router.js` or `build.js`.
