---
name: model-router
description: "Routes tasks to optimal Claude model, effort, and non-fork subagents using multi-source benchmarks, Opus-vs-Fable provability, and 5 playbooks."
when_to_use: "Use at task start, on foundational architecture/spec-then-build, stuck loops, multi-file digestion, risky changes, orchestrate/solo prompts, or when choosing model/effort/subagents."
---

# model-router (Claude Code Plugin v1.0.0)

Actively route every task to the optimal `(model, effort, subagent)` using multi-source benchmarks, Theo's Opus-vs-Fable provability axis, and 5 multi-phase playbooks.

## 1. Active Non-Fork Orchestration & Provability Rule

- **Non-fork delegation:** Call `Agent(subagent_type="model-router:<role>", model="<alias>", effort="<level>")`. NEVER omit `subagent_type` when passing `model` or `effort` (fork mode inherits parent and silently ignores overrides).
- **Opus 5.5 ("teacher's pet" / "Allen"):** Daily-driver workhorse for provable, verifiable, hill-climbable engineering (implementing specs, multi-file builds, test harnesses, security/code audits) with **~4x Max subscription headroom** over Fable.
- **Fable 5.2 ("smart kid in the back row" / "Brad"):** Escalation specialist for unprovable architectural judgment, creative/UI taste & genuinely distinct options, structural blind-spot audits (T3 Code 150x fix; paddo.dev 4/4 vs 1/4), and breaking stuck Opus nitpick loops.
- **Single-loop first:** Keep `<=1`-context tasks and `<40 LOC` single-module work in the main Opus/Fable session (avoid `+62%` / `2.8x` small-task subagent overhead tax).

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

- **Override rules:** `small_bug` (`<40 LOC` with code in prompt + clear check) -> `edit` (`Sonnet · high`). `named_effort` wins except `risky >= Opus · high` and coding never defaults to `max`. `unblock_escalation` triggers `unblock_loop` after 2 failed Opus attempts. `cache_preservation`: prefer `/effort` or non-fork subagent over mid-session `/model`. Use `/model-router:route <task>` for full 4-profile ladders.

## 3. Seven Specialized Subagents (`model-router:*`)

- `model-router:architect` (`fable/medium`, read-only, Pro -> `opus/high`): foundational specs, unprovable taste, blind-spot audits, unblocking Opus loops.
- `model-router:implementer` (`opus/high`): multi-file implementation from written specs, complex refactors, test harnesses (`escalation_pass1=true` low ONLY inside `checkable_escalation`).
- `model-router:reviewer` (`opus/high`, read-only): fresh-context adversarial diff/security review `>= author` tier, capped at **3 rounds** (diff-only on rounds 2-3).
- `model-router:digester` (`sonnet/high`, read-only): flat-sharded `>1`-context codebase comprehension & defect search (0.831 F1 @ -31% cost vs Haiku 0.677 F1). NEVER spawn for `<=1`-context repos.
- `model-router:builder` (`sonnet/high`): bounded single-module edits, `<40 LOC` bugfixes, deterministic migrations; escalate to `implementer` after 2 failures.
- `model-router:locator` (`haiku/medium`, read-only, `autoCompactWindow: 100000`): exact file paths, grep/glob inventories, verbatim line extraction strictly `<=100K` tokens.
- `model-router:runner` (`haiku/medium`, read-only, `autoCompactWindow: 100000`): verbatim test/build/lint commands & exit codes strictly `<=100K` tokens.

## 4. Five Multi-Phase Playbooks & Written-Spec Hygiene

1. **`spec_then_build`** (multi-module foundational work only; skip `<40 LOC`/1-module): `architect` (Fable · medium; Pro/Lean Opus · high) emits self-contained written spec -> `implementer` (Opus · high) builds -> `runner` (Haiku · medium) verifies -> optional `reviewer` (Opus · high, `<=3` rounds).
2. **`unblock_loop`**: After 2 failed Opus attempts or nitpick loop -> `architect` (Fable · medium; Pro Opus · xhigh; confirm on Lean) audits concise repro + failed hypotheses -> `implementer` (Opus · high) fixes -> `runner` (Haiku · medium) verifies.
3. **`multi_window_digest`** (`>1` context ONLY): Parallel `digester` (Sonnet · high) shards -> main Opus/Fable (Opus · high) synthesizes.
4. **`scoped_build`**: Optional `locator` (Haiku · medium) -> `builder` (Sonnet · high) -> `runner` (Haiku · medium); escalate to `implementer` after 2 failures.
5. **`checkable_escalation`**: Batch/repeatable tasks with tamper-proof automated test oracle: `implementer` (`Opus · low`, `escalation_pass1=true`) -> `runner` (Haiku · medium) check -> failures re-run on `Opus · high`.
- **Written-Spec Handoff:** Stepping down model tiers (`Fable -> Opus/Sonnet`) silently drops preserved thinking blocks and `/model` resets cache — always emit a self-contained written specification (goals, invariants, file contracts, exact verification commands).

## 5. Effort Anti-Patterns, Safety Fallbacks & Cache Controls

- **Hard bans (enforced by `PreToolUse` on `Agent|Task`):** NEVER `Opus · low` outside `checkable_escalation` pass-1; NEVER `Fable · max` on coding (regresses 58.5 -> 55.7 @ $44.22); NEVER `Sonnet · max` (193k-285k token bloat); NEVER `Haiku · low` on multi-step tool loops; NEVER Haiku on digestion/research/coding/debug/review or `>100K` context (5x price cliff); NEVER `max_tokens=16K` on Opus/Fable (use `64K-128K`).
- **Risky Pause-Guard:** On `risky` work (security/auth/secrets/payments/destructive migrations/live prod/legal/medical), never drop below `Opus 5.5 · high`, plan first, and **if running on Haiku or Sonnet, ask before acting**.
- **4-Model Safety Fallbacks:** BOTH `Opus 5.5` and `Fable 5.2` run cyber/bio/RSI safety classifiers (`Opus 4.8` cyber / `Opus 5` bio; Shade IPI 99.46% Fable / 64% Opus -> advise `/config` ask-each-time; vetted orgs use `claude-mythos-5-2`). `Sonnet 5.5` -> `Sonnet 5` (cyber/RSI) / refusal (bio). `Haiku 5.5` -> refusal.
- **Cache & Controls:** `/effort` or one-turn `ultrathink` (`xhigh`; NOT `ultracode`) keeps prompt cache; avoid mid-session `/model` (+42% cache-bust tax); keep 5m `subagentPromptCacheTtl` on fast workers; `/advisor fable` is emergency-only after Fable's 50% Max cap hits 100%; `solo` disables routing for a turn; `orchestrate` enables active selective orchestration. Open with `⚙ Better on <model> · <effort>: <reason>` only when mismatched and not delegating; append one concise summary line after delegating.
