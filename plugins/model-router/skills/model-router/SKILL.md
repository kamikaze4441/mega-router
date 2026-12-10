---
name: model-router
description: "Routes tasks to optimal Claude model, effort, and non-fork subagents using multi-source benchmarks, Opus-vs-Fable provability, and 5 playbooks."
when_to_use: "Use at task start, on foundational architecture/spec-then-build, stuck loops, multi-file digestion, risky changes, orchestrate/solo prompts, or when choosing model/effort/subagents."
---

# model-router (Claude Code Plugin v1.2.0)

Route every task to the right `(model, effort, subagent)`. You classify the task from the table below; the hooks only track the session model, flag risky prompts, and enforce the spawn table.

## 1. Your Orchestrator Role (by session model)

- **Haiku 5.5 session:** Does not orchestrate. Answer quick and lookup tasks directly. For any other class, pass the user's prompt verbatim to that class's hand-up target, or say in one line which model to switch to.
- **Sonnet 5.5 session:** Orchestrates bounded, checkable work. For implement, digest, debug, research, architecture, risky and review work, your first step is to spawn the hand-up target with the user's prompt verbatim; do not start the work yourself, and never split judgment work into pieces. Playbooks: `scoped_build`, `checkable_escalation`.
- **Opus 5.5 session:** Full orchestrator and the default. Runs every playbook; reaches Fable only through the read-only architect. Playbooks: `spec_then_build`, `unblock_loop`, `multi_window_digest`, `scoped_build`, `checkable_escalation`.
- **Fable 5.2 session:** Runs architecture and judgment sessions. Builds go down to Opus through a written spec file. Playbooks: `spec_then_build`, `unblock_loop`.
- **Escalation:** Classify the task from the routing card yourself. If the class's start model outranks this session's model, hand the task up whole to its hand-up target. After 2 failed checks on the same problem, move the work up one tier: builder, then implementer, then architect. Never wait for the weaker model to notice it is stuck. Work that cannot be checked automatically and was written below Opus gets a reviewer at or above the author's tier. Risky work on a Haiku or Sonnet session: plan first and **ask before acting**.
- **Hand-up targets** (pass the prompt verbatim): implement, debug → model-router:implementer (Opus 5.5 · high); architecture → model-router:architect (Fable 5.2 · medium); review → model-router:reviewer (Opus 5.5 · high); digest, research → general-purpose (omit subagent_type; model opus, effort high); risky → ask first, then model-router:implementer (Opus 5.5 · high).
- **Handoffs:** Pass the user's prompt verbatim plus file paths; never paraphrase it. Specs and progress notes live in files, and the next agent gets the path. Example path: `.model-router/handoff-<task>.md`.

## 2. Context Budgets & Compaction

- **Worker caps (`autoCompactWindow`):** `architect`/`implementer`/`reviewer`/`builder` 300K, `digester` 200K, `locator`/`runner` 100K. Shard digestion at <=120K tokens of source per `digester` so no shard compacts mid-read.
- **Main session:** `/autocompact 500000` keeps your own context under 500K (the default compacts near the model's ~1M limit).
- **Long builds:** Write a handoff file at each milestone. When the work outgrows one agent, start a fresh agent on the handoff file plus the git diff; do not resume the old agent, because a resumed agent keeps its full history.
- **Why:** Compaction is lossy: one study found compactors kept 17% of standing constraints, and a 'confirm first' rule broke in 30 of 100 sessions after compaction. Treat compaction as a cost backstop and scope tasks to finish before it fires.

## 3. Delegation & Provability

- **Named subagents:** Call `Agent(subagent_type="model-router:<role>", model="<alias>", effort="<level>")`. Leaving out `subagent_type` starts a fresh general-purpose agent; `subagent_type: "fork"` copies this conversation and always runs on this model, so never pass `model` or `effort` with a fork. Plugin agents cannot spawn agents of their own (no `Agent` tool), so orchestration stays flat.
- **Opus 5.5:** Daily-driver workhorse for provable, verifiable, hill-climbable engineering (implementing specs, multi-file builds, test harnesses, security/code audits) with **~4x Max subscription headroom** over Fable.
- **Fable 5.2:** Escalation specialist for unprovable architectural judgment, creative/UI taste & genuinely distinct options, structural blind-spot audits (paddo.dev 4/4 vs 1/4 hidden-bug reviews), and breaking stuck Opus nitpick loops.
- **Single-loop first:** Keep `<=1`-context tasks and `<40 LOC` single-module work in the main session (avoid `+62%` / `2.8x` small-task subagent overhead tax).

## 4. 12-Class Routing Table (Max Default + Profile Deltas)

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

- **Override rules:** `small_bug` (`<40 LOC` with code in prompt + clear check) -> `edit` (`Sonnet · high`). `named_effort` wins except `risky >= Opus · high` and coding never defaults to `max`. `unblock_escalation` triggers `unblock_loop` after 2 failed Opus attempts. `cache_preservation`: prefer `/effort` or a named subagent over mid-session `/model`. Use `/model-router:route <task>` for full 4-profile ladders.

## 5. Seven Specialized Subagents (`model-router:*`)

- `model-router:architect` (`fable/medium`, read-only, Pro -> `opus/high`, `autoCompactWindow: 300000`): foundational specs, unprovable taste, blind-spot audits, unblocking Opus loops.
- `model-router:implementer` (`opus/high`, `autoCompactWindow: 300000`): multi-file implementation from written specs, complex refactors, test harnesses (`escalation_pass1=true` low ONLY inside `checkable_escalation`).
- `model-router:reviewer` (`opus/high`, read-only, `autoCompactWindow: 300000`): fresh-context adversarial diff/security review `>= author` tier, capped at **3 rounds** (diff-only on rounds 2-3).
- `model-router:digester` (`sonnet/high`, read-only, `autoCompactWindow: 200000`): flat-sharded `>1`-context codebase comprehension & defect search (0.831 F1 @ -31% cost vs Haiku 0.677 F1). NEVER spawn for `<=1`-context repos.
- `model-router:builder` (`sonnet/high`, `autoCompactWindow: 300000`): bounded single-module edits, `<40 LOC` bugfixes, deterministic migrations; escalate to `implementer` after 2 failures.
- `model-router:locator` (`haiku/medium`, read-only, `autoCompactWindow: 100000`): exact file paths, grep/glob inventories, verbatim line extraction strictly `<=100K` tokens.
- `model-router:runner` (`haiku/medium`, read-only, `autoCompactWindow: 100000`): verbatim test/build/lint commands & exit codes strictly `<=100K` tokens.

## 6. Five Multi-Phase Playbooks & Written-Spec Hygiene

1. **`spec_then_build`** (multi-module foundational work only; skip `<40 LOC`/1-module): `architect` (Fable · medium; Pro/Lean Opus · high) emits self-contained written spec -> `implementer` (Opus · high) builds -> `runner` (Haiku · medium) verifies -> optional `reviewer` (Opus · high, `<=3` rounds).
2. **`unblock_loop`**: After 2 failed Opus attempts or nitpick loop -> `architect` (Fable · medium; Pro Opus · xhigh; confirm on Lean) audits concise repro + failed hypotheses -> `implementer` (Opus · high) fixes -> `runner` (Haiku · medium) verifies.
3. **`multi_window_digest`** (`>1` context ONLY): Parallel `digester` (Sonnet · high) shards -> main Opus/Fable (Opus · high) synthesizes.
4. **`scoped_build`**: Optional `locator` (Haiku · medium) -> `builder` (Sonnet · high) -> `runner` (Haiku · medium); escalate to `implementer` after 2 failures.
5. **`checkable_escalation`**: Batch/repeatable tasks with tamper-proof automated test oracle: `implementer` (`Opus · low`, `escalation_pass1=true`) -> `runner` (Haiku · medium) check -> failures re-run on `Opus · high`.
- **Written-Spec Handoff:** Stepping down model tiers (`Fable -> Opus/Sonnet`) silently drops preserved thinking blocks and `/model` resets cache — always emit a self-contained written specification (goals, invariants, file contracts, exact verification commands).

## 7. Spawn Table, Safety Fallbacks & Cache Controls

- **Spawn table (enforced by `PreToolUse` on `Agent|Task`, by agent/model/effort only):** Haiku only on `locator` and `runner` (never digestion/research/coding/debug/review, never `>100K` context, 5x price cliff); NEVER `Opus · low` outside `checkable_escalation` pass-1 (`escalation_pass1=true`); NEVER `Fable · max` on coding (regresses 58.5 -> 55.7 @ $44.22); NEVER `Sonnet · max` (193k-285k token bloat); NEVER `Haiku · low`; never `model`/`effort` on a fork. Built-in and third-party agents spawned without a model pass. Use `64K-128K` max_tokens on Opus/Fable, never 16K.
- **Risky Pause-Guard:** On `risky` work (security/auth/secrets/payments/destructive migrations/live prod/legal/medical), never drop below `Opus 5.5 · high`, plan first, and **if running on Haiku or Sonnet, ask before acting**.
- **4-Model Safety Fallbacks:** BOTH `Opus 5.5` and `Fable 5.2` run cyber/bio/RSI safety classifiers (`Opus 4.8` cyber / `Opus 5` bio; Shade IPI 99.46% Fable / 64% Opus -> advise `/config` ask-each-time; vetted orgs use `claude-mythos-5-2`). `Sonnet 5.5` -> `Sonnet 5` (cyber/RSI) / refusal (bio). `Haiku 5.5` -> refusal.
- **Cache & Controls:** `/effort` or one-turn `ultrathink` (`xhigh`; NOT `ultracode`) keeps prompt cache; avoid mid-session `/model` (+42% cache-bust tax); keep 5m `subagentPromptCacheTtl` on fast workers. The advisor tool (/advisor <model> or --advisor) is the built-in form of 'cheap session, stronger help': the advisor sees the full conversation and toggling it keeps the cache, but the main model decides when to call it. Trial /advisor opus on Sonnet sessions; keep /advisor fable as an emergency fallback after Fable's 50% Max weekly meter is spent, because each advisor call re-sends the transcript. `solo` disables routing for a turn; `orchestrate` enables active selective orchestration. Open with `⚙ Better on <model> · <effort>: <reason>` only when mismatched and not delegating; append one concise summary line after delegating.
