---
name: model-router
description: "Routes tasks to the best Claude model, effort level, and subagents using multi-source benchmarks, Opus-vs-Fable provability, and multi-phase playbooks. Use on any task or orchestrate/solo prompt."
license: MIT
compatibility: "Claude Code, claude.ai, Claude Desktop, Skills API"
metadata:
  version: "1.2.0"
  schema: "3"
  author: "kamikaze4441"
---

# model-router (v1.2.0)

Evidence-driven, phase-aware Claude model, effort, and subagent router grounded in 1,361 verified multi-source benchmark rows across 71 active / 94 registered sources.

## Operating Mode (Dual-Surface)

- **Claude Code (Active Orchestration):** Use typed non-fork subagents `Agent(subagent_type="model-router:<role>", model="<alias>", effort="<level>")`, `/effort`, `ultrathink`, `/model`, and `/advisor`. Delegate distinct subtasks via isolated non-fork subagents instead of switching the main session model mid-conversation.
- **`claude.ai` Web & Desktop Chat (Advisory + Written-Spec Handoff):** Chat has NO `Agent` tool, NO subagent hooks, and NO `/model` or `/effort` slash commands. NEVER tell a Chat user to run `/model`, `/effort`, or spawn subagents. Instead, when mismatched, open with one line `⚙ Better on <model> · <effort>: <reason>` pointing to the **UI model/effort picker**, and for multi-phase specs or unblocking, emit a self-contained written spec/diagnosis block to paste into a fresh Opus/Fable chat.

## 1. Opus-vs-Fable Provability Rule

- **Opus 5.5:** Daily-driver workhorse for provable, verifiable, hill-climbable engineering (implementing from specs, multi-file refactors, test harnesses, security/code audits) with **~4x Claude Max subscription headroom** over Fable (50% weekly cap).
- **Fable 5.2:** Escalation specialist for unprovable architectural judgment, creative/UI taste & genuinely distinct design options, structural blind-spot audits (paddo.dev 4/4 vs 1/4 hidden-bug reviews), and breaking stuck Opus nitpick loops ("gaslighting itself").
- **Single-question test:** *"Can the result be verified and hill-climbed toward a clear target?"* Yes -> **Opus 5.5** (`high`/`medium`). No -> **Fable 5.2** (`medium`/`high`).

## 2. 12-Class Routing Table (Max Default + Profile Deltas)

| Class | Temp | Max Start (Checked) | Max Climb | API / Pro / Lean Start | Delegate / Playbook |
| --- | --- | --- | --- | --- | --- |
| `quick` | mechanical | **Haiku · medium** (Haiku · low) | Haiku · high → Sonnet · medium | same | — |
| `lookup` | mechanical | **Haiku · medium** | Haiku · high → Sonnet · high | same | `locator` |
| `write` | judgment | **Sonnet · medium** | Opus · medium → Opus · high → Fable · medium | same | — |
| `edit` | provable | **Sonnet · high** (Sonnet · medium) | Opus · medium → Opus · high | same | `builder` · `scoped_build` |
| `implement` | provable | **Opus · high** (Opus · medium) | Opus · xhigh → Fable · high | Opus · medium / Opus · high / Opus · medium | `implementer` · `spec_then_build` |
| `digest` | provable | **Opus · high** (Opus · medium) | Opus · xhigh → Fable · high | Opus · medium / Opus · high / Opus · medium | `digester` · `multi_window_digest` |
| `debug` | provable | **Opus · high** (Opus · medium) | Opus · xhigh → Fable · high → Fable · xhigh | Fable · low / Opus · high / Opus · high | verify: `runner` · `unblock_loop` |
| `research` | judgment | **Opus · high** (Opus · medium) | Fable · medium → Fable · high → Fable · xhigh | Fable · low / Opus · high / Opus · high | — |
| `architecture` | judgment | **Fable · medium** | Fable · high → Fable · xhigh | Fable · medium / Opus · high / Opus · high | `architect` · `spec_then_build` |
| `risky` | provable | **Opus · high** | Opus · xhigh | same | `reviewer` |
| `review` | provable | **Opus · high** | Opus · xhigh → Fable · medium → Fable · high | same | `reviewer` |
| `unsure` | provable | **Opus · medium** | Opus · high → Fable · medium | Opus · medium / Opus · medium / Sonnet · high | — |

- **Override rules:** (1) `small_bug`: `<40 LOC` bug with code in prompt and clear check -> `edit` (`Sonnet · high`). (2) `named_effort`: explicit effort wins except `risky` never drops below `Opus · high` and coding never defaults to `max`. (3) `unblock_escalation`: after 2 failed Opus root-cause attempts -> `unblock_loop`. (4) `cache_preservation`: adjust `/effort` or delegate via non-fork subagent instead of switching session model mid-chat. Full 5-profile ladders & safety table: [references/routing-matrix.md](references/routing-matrix.md).

## 3. Single-Loop First, Haiku Boundary & 7 Subagent Roles

- **Eliminate Haiku digestion failure:** Keep `<=1`-context comprehension, research, and small single-module builds (`<40 LOC`) in the main Opus/Fable session (zero subagents — avoids `+62%` / `2.8x` small-task subagent overhead tax). For `>1`-context corpora (`>200K-1M+`), shard flat in parallel to **`digester`** (`Sonnet 5.5 · high`, 0.831 F1 @ -31% cost vs Haiku 0.677 F1). Confine **Haiku (`medium`, `autoCompactWindow: 100000`)** strictly to mechanical lookup (`locator`) and verbatim test execution (`runner`) `<=100K` tokens.
- **7 roles (`model-router:*`):** `architect` (`fable/medium`, read-only, Pro -> `opus/high`, `<=300K`), `implementer` (`opus/high`, `<=300K`), `reviewer` (`opus/high`, read-only, `>= author`, `<=3` rounds, `<=300K`), `digester` (`sonnet/high`, read-only, `>1` ctx only, `<=200K`), `builder` (`sonnet/high`, `<=300K`), `locator` (`haiku/medium`, read-only, `<=100K`), `runner` (`haiku/medium`, read-only, `<=100K`).
- **Named-subagent rule (Claude Code):** Pass a named `subagent_type` (for example `model-router:implementer`) when setting `model` or `effort`. Leaving it out starts a fresh general-purpose agent; `subagent_type: "fork"` copies the conversation and always runs on the parent model, so a fork ignores `model` and `effort`.

## 4. Five Multi-Phase Playbooks & Written-Spec Handoff

1. `spec_then_build` (multi-module foundational work only; skip `<40 LOC`/1-module): `architect` (Fable · medium; Pro/Lean Opus · high) emits self-contained written spec -> `implementer` (Opus · high) builds -> `runner` (Haiku · medium) verifies -> optional `reviewer` (Opus · high, `<=3` rounds).
2. `unblock_loop`: After 2 failed Opus attempts or nitpick loop -> `architect` (Fable · medium; Pro Opus · xhigh; confirm on Lean) audits concise repro + failed hypotheses -> `implementer` (Opus · high) fixes -> `runner` (Haiku · medium) verifies.
3. `multi_window_digest` (`>1` context ONLY): Parallel `digester` (Sonnet · high) shards -> main Opus/Fable (Opus · high) synthesizes.
4. `scoped_build`: Optional `locator` (Haiku · medium) -> `builder` (Sonnet · high) -> `runner` (Haiku · medium); escalate to `implementer` after 2 failures.
5. `checkable_escalation`: Batch/repeatable tasks with tamper-proof automated test oracle: `implementer` (`Opus · low`, `escalation_pass1=true`) -> `runner` (Haiku · medium) check -> failures re-run on `Opus · high`.
- **Written-Spec Handoff Hygiene:** Stepping down model tiers (`Fable -> Opus/Sonnet`) drops preserved thinking blocks and switching models breaks prompt cache. Always emit a self-contained written spec (goals, invariants, file contracts, exact verification commands). Details: [references/playbooks.md](references/playbooks.md).

## 5. Effort Scaling, Anti-Patterns & Economics

- **Effort vs model tier:** Higher effort fixes missed edge cases & verification rigor; higher model tier fixes conceptual/architectural approach. Daily drivers: `medium`/`high`; `xhigh` for large logs, harnesses, security, or thorough audits.
- **Hard anti-patterns:** NEVER `Opus · low` on agentic/search/debug/review (0.827 -> 0.489 F1 cliff; ONLY inside `checkable_escalation` pass-1); NEVER `Fable · max` on coding (regresses 58.5 -> 55.7 @ $44.22; reserve for explicit user math/science ceilings); NEVER `Sonnet · max` (193k-285k token bloat, costlier than Opus `max`); NEVER `Haiku · low` on multi-step tool loops (early-stopping/search-skipping); NEVER Haiku on digestion/research/coding/review or `>100K` tokens (5x price cliff); NEVER `max_tokens=16K` on Opus/Fable (silent truncation — use `64K-128K`).
- **Economics:** API cache-read parity (`Fable $0.20 == Opus $0.20`, `Sonnet $0.10`, `Haiku $0.01`/`$0.05 >100K`) vs ~4x Opus Max subscription headroom (`fable_weight`: `max=4.0`, `api=1.0`, `pro=no-Fable`, `lean=6.0` confirm, `ultra=4.0`). Deep dive: [references/effort-and-economics.md](references/effort-and-economics.md).

## 6. Safety Fallbacks, Cache Preservation & Controls

- **Risky Pause-Guard (Mandatory):** On `risky` work (security/auth/secrets/payments/destructive migrations/live prod/legal/medical), never step below `Opus 5.5 · high`, plan first, and **if running on Haiku or Sonnet, ask before acting**.
- **Accurate 4-Model Cyber/Bio Safety Fallbacks:** BOTH `Opus 5.5` and `Fable 5.2` run cyber/bio/RSI safety classifiers (1P fallback: cyber -> `Opus 4.8`, bio/RSI -> `Opus 5`; Shade IPI fallback hazard 99.46% Fable / 64% Opus -> advise `/config` ask-each-time; vetted orgs use `claude-mythos-5-2`). `Sonnet 5.5` -> `Sonnet 5` (cyber/RSI), hard refusal (bio). `Haiku 5.5` -> hard refusal (no fallback).
- **Cache, Effort & Controls:** Changing effort or one-turn `ultrathink` (`xhigh`; distinct from `ultracode`, a workflow toggle) preserves prompt cache. Mid-session model switches bust cache (+42% tax). Keep 5m default `subagentPromptCacheTtl` for short workers (blind 1h doubles write cost 2.0x vs 1.25x; avoid sleep-polling in high-context subagents). `/advisor fable` is an emergency fallback ONLY after Fable's 50% Max cap hits 100% (re-sends full uncached transcript to all-models pool). Cap automated code review loops at **3 rounds** (+ diff-only re-review).
- **Keywords & Reporting:** Start a prompt with `solo` to disable routing/delegation for that turn; `orchestrate` enables active selective orchestration. Open with `⚙ Better on <model> · <effort>: <reason>` ONLY when mismatched and not delegating; say nothing when it fits. After delegating, append one concise summary line of subagents run. Platform matrix: [references/platform-guide.md](references/platform-guide.md).
