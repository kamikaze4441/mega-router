---
name: route
description: "Show v1.2.0 model-router ladders, 5 playbooks, and 7 subagents for a task. Type /model-router:route followed by the task."
argument-hint: "[task]"
disable-model-invocation: true
---

Answer concisely (at most 12 lines) for `"$ARGUMENTS"` using the v1.2.0 routing table below.

1. **Classify the task:** Name its class (1 of 12), temperament (`mechanical` | `provable` | `judgment`), start `(model, effort)` + checked start for the active profile (`max` default, `ultra` same as `max`, or `api`/`pro`/`lean`), matching playbook (`spec_then_build`, `unblock_loop`, `multi_window_digest`, `scoped_build`, `checkable_escalation`, or solo), and subagent role (from the 7 `model-router:*` agents).
2. **Apply override rules:** `small_bug` (`<40 LOC` with code in prompt + clear check -> `edit`, `Sonnet 5.5 · high`); `named_effort` wins except `risky` floor (`Opus 5.5 · high`) and `max` excluded from coding ladders; `unblock_escalation` after 2 failed Opus attempts. For `risky` work on Haiku or Sonnet, **ask before acting** and plan first.

## 12 Classes & 4-Profile Ladders

| Class | Temp | `max` (checked) | `api` | `pro` | `lean` | Delegate / Playbook |
| --- | --- | --- | --- | --- | --- | --- |
| `quick` | mechanical | Haiku · medium → Haiku · high → Sonnet · medium (chk: Haiku · low) | Haiku · medium → Haiku · high → Sonnet · medium | Haiku · medium → Haiku · high → Sonnet · medium | Haiku · medium → Haiku · high → Sonnet · medium | — |
| `lookup` | mechanical | Haiku · medium → Haiku · high → Sonnet · high | Haiku · medium → Haiku · high → Sonnet · high | Haiku · medium → Haiku · high → Sonnet · high | Haiku · medium → Haiku · high → Sonnet · high | `model-router:locator` |
| `write` | judgment | Sonnet · medium → Opus · medium → Opus · high → Fable · medium | Sonnet · medium → Opus · medium → Opus · high → Fable · medium | Sonnet · medium → Opus · medium → Opus · high | Sonnet · medium → Opus · medium → Opus · high | — |
| `edit` | provable | Sonnet · high → Opus · medium → Opus · high (chk: Sonnet · medium) | Sonnet · high → Opus · medium → Opus · high | Sonnet · high → Opus · medium → Opus · high | Sonnet · high → Opus · medium → Opus · high | `model-router:builder` · `scoped_build` |
| `implement` | provable | Opus · high → Opus · xhigh → Fable · high (chk: Opus · medium) | Opus · medium → Opus · high → Fable · medium → Fable · high | Opus · high → Opus · xhigh | Opus · medium → Opus · high → Opus · xhigh → Fable · high | `model-router:implementer` · `spec_then_build` |
| `digest` | provable | Opus · high → Opus · xhigh → Fable · high (chk: Opus · medium) | Opus · medium → Opus · high → Fable · medium → Fable · high | Opus · high → Opus · xhigh | Opus · medium → Opus · high → Opus · xhigh | `model-router:digester` · `multi_window_digest` |
| `debug` | provable | Opus · high → Opus · xhigh → Fable · high → Fable · xhigh (chk: Opus · medium) | Fable · low → Fable · medium → Fable · high → Fable · xhigh | Opus · high → Opus · xhigh | Opus · high → Opus · xhigh → Fable · high | verify: `model-router:runner` · `unblock_loop` |
| `research` | judgment | Opus · high → Fable · medium → Fable · high → Fable · xhigh (chk: Opus · medium) | Fable · low → Fable · medium → Fable · high → Fable · xhigh | Opus · high → Opus · xhigh | Opus · high → Opus · xhigh → Fable · medium → Fable · high | — |
| `architecture` | judgment | Fable · medium → Fable · high → Fable · xhigh | Fable · medium → Fable · high → Fable · xhigh | Opus · high → Opus · xhigh | Opus · high → Fable · medium → Fable · high | `model-router:architect` · `spec_then_build` |
| `risky` | provable | Opus · high → Opus · xhigh | Opus · high → Opus · xhigh | Opus · high → Opus · xhigh | Opus · high → Opus · xhigh | `model-router:reviewer` |
| `review` | provable | Opus · high → Opus · xhigh → Fable · medium → Fable · high | Opus · high → Fable · medium → Fable · high | Opus · high → Opus · xhigh | Opus · high → Opus · xhigh → Fable · medium | `model-router:reviewer` |
| `unsure` | provable | Opus · medium → Opus · high → Fable · medium | Opus · medium → Opus · high → Fable · medium | Opus · medium → Opus · high | Sonnet · high → Opus · medium → Opus · high | — |

## 7 Subagents & Operational Reminders

- **Agents:** `model-router:architect` (`Fable 5.2 · medium`, Pro -> `Opus 5.5 · high`, `<=300K`), `model-router:implementer` (`Opus 5.5 · high`, `<=300K`), `model-router:reviewer` (`Opus 5.5 · high`, `<=3` rounds, `<=300K`), `model-router:digester` (`Sonnet 5.5 · high`, `>1` ctx only, `<=200K`), `model-router:builder` (`Sonnet 5.5 · high`, `<=300K`), `model-router:locator` (`Haiku 5.5 · medium`, `<=100K`), `model-router:runner` (`Haiku 5.5 · medium`, `<=100K`).
- **Playbooks:** `spec_then_build` (Fable · medium; Pro/Lean Opus · high spec -> Opus · high build -> Haiku · medium verify -> Opus · high audit; written spec required on step-down), `unblock_loop` (Fable · medium; Pro Opus · xhigh; confirm on Lean diagnoses stuck Opus loop), `multi_window_digest` (>1 ctx Sonnet · high shards -> Opus · high synthesis), `scoped_build` (optional `locator` -> `builder` Sonnet · high -> `runner` Haiku · medium), `checkable_escalation` (Opus · low pass-1 w/ `escalation_pass1=true` -> `runner` -> Opus · high).
- **Controls & Safety:** `/effort` or `ultrathink` (`xhigh`; NOT `ultracode`) preserves cache; mid-session `/model` busts cache (+42% tax) — prefer non-fork `Agent(subagent_type, model, effort)`. Haiku is banned from digestion/research/coding/debug/review and `>100K` context; `max` is excluded from coding ladders. Both Opus 5.5 and Fable 5.2 run cyber/bio safety fallbacks (`Opus 4.8`/`Opus 5`); `/advisor fable` is emergency-only after 50% Fable cap.
