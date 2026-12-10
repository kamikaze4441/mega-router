# model-router (Claude Code plugin v1.2.0)

Evidence-driven, phase-aware model, effort, and subagent router for Claude Code grounded in 1361 verified multi-source benchmark rows (71 CSV / 94 registered sources, 82.6% non-vendor). Embeds the Opus-vs-Fable provability axis, single-loop-first selective orchestration, 12 task classes, 5 multi-phase playbooks, and 5 billing profiles (`max`, `api`, `pro`, `lean`, `ultra`; `ultra` uses the `max` tables).

## 7 Specialized CamelCase Subagents (`agents/`)

| Agent | Model | Effort | Allowed Efforts | Read-Only | Auto-Compact | Pro Fallback | Purpose |
| --- | --- | --- | --- | --- | ---: | --- | --- |
| `model-router:architect` | Fable 5.2 | `medium` | medium, high, xhigh | yes | 300000 | Opus 5.5 · high | Read-only Fable 5.2 systems architect and unblocking specialist for foundational specifications, unprovable design/taste judgment, creative option sets, and structural blind-spot audits. |
| `model-router:implementer` | Opus 5.5 | `high` | medium, high, xhigh | no | 300000 | — | Opus 5.5 deep engineering builder for multi-file feature implementation, executing Fable architectural specs, complex refactors, test/repro harnesses, and high-stakes coding. |
| `model-router:reviewer` | Opus 5.5 | `high` | high, xhigh | yes | 300000 | — | Read-only Opus 5.5 adversarial code, diff, and security reviewer operating in fresh context at or above author tier with a strict 3-round convergence cap. |
| `model-router:digester` | Sonnet 5.5 | `high` | high | yes | 200000 | — | Read-only Sonnet 5.5 high-effort shard digester for multi-window (over 1 context) codebase comprehension and defect search under Opus/Fable synthesis. |
| `model-router:builder` | Sonnet 5.5 | `high` | medium, high | no | 300000 | — | Sonnet 5.5 high-effort scoped builder for unambiguous single-module edits, small bugfixes (under 40 LOC), boilerplate scripts, and deterministic code migrations (#1 Vals & MirrorCode). |
| `model-router:locator` | Haiku 5.5 | `medium` | medium, high | yes | 100000 | — | Read-only Haiku 5.5 medium-effort mechanical locator strictly up to 100K tokens for exact file path discovery, grep/glob inventories, and verbatim line extraction. |
| `model-router:runner` | Haiku 5.5 | `medium` | medium | yes | 100000 | — | Read-only Haiku 5.5 medium-effort command and test runner strictly up to 100K tokens returning exact commands, exit codes, and verbatim failure snippets. |

*(Note: The legacy Haiku low-effort exploration agent has been retired and replaced by `locator` for <=100K mechanical lookup and `digester` on Sonnet 5.5 · high for >1-context codebase digestion.)*

## Skills & Hooks

- **2 Plugin Skills:** Auto-invocable `model-router` (`skills/model-router/SKILL.md`) + manual `/model-router:route [task]` (`skills/route/SKILL.md`, `disable-model-invocation: true`).
- **6 Lifecycle Hooks (`hooks/hooks.json`):** `SessionStart`, `UserPromptSubmit`, `PreModelSwitch`, `PostModelSwitch`, `Stop`, and `PreToolUse` (matcher strictly `"Agent|Task"` — NEVER hooks `Bash`, `Write`, or `Edit`).

## 5 Multi-Phase Playbooks

- **`spec_then_build`** (Foundational Spec -> Build (Fable Specs / Opus Builds)): Greenfield project, foundational architecture, multi-module redesign, or complex feature with ambiguous design decisions (>=2 modules or >15 min work; keep small 1-module tasks solo to avoid DannyMac180/1xuqnnc overhead tax!)
- **`unblock_loop`** (Unblock Opus Loop / Structural Blind-Spot Audit): Opus fails twice on the same root cause, spirals on hypothetical nitpicks ('gaslighting itself'), or passes narrow unit tests while systemic performance/architecture problems persist.
- **`multi_window_digest`** (Multi-Window Codebase Digestion (>1 Context Window Only)): Reading, auditing, or synthesizing corpora exceeding a single context window (>200K-1M+ tokens). For <=1-context codebases, DO NOT spawn subagents — read primary files directly in main Opus/Fable!
- **`scoped_build`** (Scoped Single-Module Build / Migration): Unambiguous single-module edit, <40-LOC bugfix, or deterministic migration with a fast local check.
- **`checkable_escalation`** (Checkable Pass-1 Escalation (Opus low -> Verify -> Opus high)): Batch or repeatable provable coding tasks protected by a fast, rock-solid deterministic test suite or compiler oracle.

## Requirements & Environment Variables

- **Requirements:** Claude Code **2.1.321+** recommended (for Fable 5.2, `Agent.effort`, and `autoCompactWindow`; **2.1.293+** minimum on Pro without Fable) and **Node 18+** as `node`.
- **Env vars:** `MODEL_ROUTER_PROFILE=max|api|pro|lean|ultra` (default `max`), `MODEL_ROUTER_GUARD=0` (disables `PreToolUse` spawn guard), `MODEL_ROUTER_KEYWORD_HINTS=1|0` (toggles visible upward keyword hints).
- Full documentation, standalone `claude.ai` ZIP packager (`tools/package-skill.js`), and evidence ledger live in the [repository README](../../README.md).
