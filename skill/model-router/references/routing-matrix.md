# Routing Matrix, Model Specs & Provenance (v1.2.0)

Generated deterministically from `evidence/routing-inputs.json` (Schema v3) and `evidence/points.csv` (**1361** verified rows across **71** CSV sources / **94** registered sources, **82.6%** non-vendor).

## 1. Provenance Trust-Weight Schedule

| Grade | Trust Weight | CSV Rows | Scope |
| --- | ---: | ---: | --- |
| `independent` | 1.00 | 953 | Third-party leaderboards, harnesses & live platform telemetry |
| `empirical_study` | 1.00 | 105 | Controlled Anthropic & academic multi-agent / effort studies |
| `vendor` | 0.85 | 237 | Official model launch curves & System Cards |
| `community_repo` | 0.55 | 41 | Public GitHub model-router repos with reproducible proof sets |
| `community` | 0.25 | 25 | Practitioner field studies & quota telemetry (guardrails / tie-breakers) |

## 2. Four-Model Specifications & Pricing (as of 2026-11-28)

| Model | API ID | Ctx / Max Out | Input / Output ($/MTok) | Cache Read ($/MTok) | 94%-Cache Blended ($/MTok) | Median TPS | CC Default |
| --- | --- | --- | --- | --- | ---: | ---: | --- |
| **Haiku 5.5** (`haiku`) | `claude-haiku-5-5` | 1M / 128K | $0.10 / $0.50 (5x >100K: $0.50/$2.50) | $0.01 ($0.05 >100K) | $0.0244 (<=100K) / $0.1220 (>100K) | 228 | `medium` |
| **Sonnet 5.5** (`sonnet`) | `claude-sonnet-5-5` | 1M / 128K | $2.00 / $10.00 | $0.10 (0.05x) | $0.3940 | 142 | `medium` |
| **Opus 5.5** (`opus`) | `claude-opus-5-5` | 1M / 128K | $4.00 / $20.00 | $0.20 (0.05x) | $0.7880 | 112 | `medium` |
| **Fable 5.2** (`fable`) | `claude-fable-5-2` | 1M / 128K | $8.00 / $40.00 | $0.20 (0.025x) | $1.3880 | 112 | `medium` |

- **Mythos Alias Note:** claude-mythos-5-2 shares identical underlying weights and $8/$40 pricing with GA claude-fable-5-2, but is restricted exclusively to organizations vetted through Anthropic's Cyber Verification and Life Sciences Verification Programs (relaxed cyber/bio safeguards). Excluded from general-account frontiers.

## 3. Accurate 4-Model Cyber/Bio/RSI Safety Fallback & Shade IPI Matrix

| Model | Cyber Fallback | Bio Fallback | RSI Fallback | Observed AA CC Fallback | Shade Coding IPI Fallback (ASR) |
| --- | --- | --- | --- | ---: | --- |
| **Haiku 5.5** | Hard refusal | Hard refusal | Hard refusal | 0.5% | 0% (0% ASR) |
| **Sonnet 5.5** | `claude-sonnet-5` | Hard refusal | `claude-sonnet-5` | 4.5% | 25% (2.63% ASR) |
| **Opus 5.5** | `claude-opus-4-8` | `claude-opus-5` | `claude-opus-5` | 8.8% | 64% (11.13% ASR) |
| **Fable 5.2** | `claude-opus-4-8` | `claude-opus-5` | `claude-opus-5` | 5.6% | 99.46% (28.16% ASR) |

Both Opus 5.5 and Fable 5.2 run cyber/bio/RSI classifiers on 1P surfaces (cyber -> Opus 4.8, bio/RSI -> Opus 5). Advise configuring `/config` to ask before silent fallback on untrusted security inputs.

## 4. Billing / Subscription Profiles (5)

| Profile | Models | `fable_weight` | Auto-Spawn Fable | Confirm Fable | Purpose |
| --- | --- | ---: | --- | --- | --- |
| `max` | haiku, sonnet, opus, fable | 4.0x | yes | no | Default profile for Claude Max ($100) and Ultra ($200) subscriptions. Models ~4x Opus monthly headroom vs Fable's 50% weekly cap (fable_weight=4.0), making Opus 5.5 medium/high the provable daily workhorse while automatically spawning Fable 5.2 architect for foundational specs, unprovable judgment, blind-spot audits, and unblocking Opus loops. |
| `api` | haiku, sonnet, opus, fable | 1.0x | yes | no | Direct Anthropic API billing with true cache-read parity (Fable $0.20 == Opus $0.20, fable_weight=1.0). Fable 5.2 low/medium/high enter the Pareto frontier earlier for complex debugging, research, and hard coding. |
| `pro` | haiku, sonnet, opus | 1.0x | no | no | Claude Pro ($20/mo) subscription with zero included Fable allowance (pay-as-you-go usage credits only). Caps all automated escalations cleanly at Opus 5.5 and favors Sonnet 5.5 high for scoped coding (~3% vs 15% 5h Pro burn in 1xef9sl). |
| `lean` | haiku, sonnet, opus, fable | 6.0x | no | yes | Budget-conscious conservation profile (fable_weight=6.0; sensitivity reference in frontier-fable-weight-2.md at 2.0x lower bound). Disables automatic Fable spawning (asks/confirms before invoking Fable), starts architecture on Opus high, and starts unsure on Sonnet high. |
| `ultra` | haiku, sonnet, opus, fable | 4.0x | yes | no | Claude Ultra ($200/mo, formerly Max 20x) subscription. This is max under its own name: same fable_weight=4.0, ladders and playbooks. Anthropic's pages, fetched 2026-12-09, give Ultra 10x Pro weekly usage and no five-hour limit for verified accounts, but the same Fable share as Max (up to 50% of the weekly limit) and no measurable basis for weighting Fable differently. |

## 5. Complete 12-Class × 5-Profile Routing Ladders

### Profile: `max` (fable_weight=4.0x)

| Class | Temp | Start | Checked Start | Full Ladder | Delegate / Pipeline |
| --- | --- | --- | --- | --- | --- |
| `quick` | mechanical | **Haiku · medium** | Haiku · low | Haiku · medium → Haiku · high → Sonnet · medium | — |
| `lookup` | mechanical | **Haiku · medium** | Haiku · medium | Haiku · medium → Haiku · high → Sonnet · high | `locator` |
| `write` | judgment | **Sonnet · medium** | Sonnet · medium | Sonnet · medium → Opus · medium → Opus · high → Fable · medium | — |
| `edit` | provable | **Sonnet · high** | Sonnet · medium | Sonnet · high → Opus · medium → Opus · high | `builder` · `scoped_build` |
| `implement` | provable | **Opus · high** | Opus · medium | Opus · high → Opus · xhigh → Fable · high | `implementer` · `spec_then_build` |
| `digest` | provable | **Opus · high** | Opus · medium | Opus · high → Opus · xhigh → Fable · high | `digester` · `multi_window_digest` |
| `debug` | provable | **Opus · high** | Opus · medium | Opus · high → Opus · xhigh → Fable · high → Fable · xhigh | verify:`runner` · `unblock_loop` |
| `research` | judgment | **Opus · high** | Opus · medium | Opus · high → Fable · medium → Fable · high → Fable · xhigh | — |
| `architecture` | judgment | **Fable · medium** | Fable · medium | Fable · medium → Fable · high → Fable · xhigh | `architect` · `spec_then_build` |
| `risky` | provable | **Opus · high** | Opus · high | Opus · high → Opus · xhigh | `reviewer` |
| `review` | provable | **Opus · high** | Opus · high | Opus · high → Opus · xhigh → Fable · medium → Fable · high | `reviewer` |
| `unsure` | provable | **Opus · medium** | Opus · medium | Opus · medium → Opus · high → Fable · medium | — |

### Profile: `api` (fable_weight=1.0x)

| Class | Temp | Start | Checked Start | Full Ladder | Delegate / Pipeline |
| --- | --- | --- | --- | --- | --- |
| `quick` | mechanical | **Haiku · medium** | Haiku · low | Haiku · medium → Haiku · high → Sonnet · medium | — |
| `lookup` | mechanical | **Haiku · medium** | Haiku · medium | Haiku · medium → Haiku · high → Sonnet · high | `locator` |
| `write` | judgment | **Sonnet · medium** | Sonnet · medium | Sonnet · medium → Opus · medium → Opus · high → Fable · medium | — |
| `edit` | provable | **Sonnet · high** | Sonnet · medium | Sonnet · high → Opus · medium → Opus · high | `builder` · `scoped_build` |
| `implement` | provable | **Opus · medium** | Opus · medium | Opus · medium → Opus · high → Fable · medium → Fable · high | `implementer` · `spec_then_build` |
| `digest` | provable | **Opus · medium** | Opus · medium | Opus · medium → Opus · high → Fable · medium → Fable · high | `digester` · `multi_window_digest` |
| `debug` | provable | **Fable · low** | Opus · medium | Fable · low → Fable · medium → Fable · high → Fable · xhigh | verify:`runner` · `unblock_loop` |
| `research` | judgment | **Fable · low** | Opus · medium | Fable · low → Fable · medium → Fable · high → Fable · xhigh | — |
| `architecture` | judgment | **Fable · medium** | Fable · medium | Fable · medium → Fable · high → Fable · xhigh | `architect` · `spec_then_build` |
| `risky` | provable | **Opus · high** | Opus · high | Opus · high → Opus · xhigh | `reviewer` |
| `review` | provable | **Opus · high** | Opus · high | Opus · high → Fable · medium → Fable · high | `reviewer` |
| `unsure` | provable | **Opus · medium** | Opus · medium | Opus · medium → Opus · high → Fable · medium | — |

### Profile: `pro` (fable_weight=1.0x)

| Class | Temp | Start | Checked Start | Full Ladder | Delegate / Pipeline |
| --- | --- | --- | --- | --- | --- |
| `quick` | mechanical | **Haiku · medium** | Haiku · low | Haiku · medium → Haiku · high → Sonnet · medium | — |
| `lookup` | mechanical | **Haiku · medium** | Haiku · medium | Haiku · medium → Haiku · high → Sonnet · high | `locator` |
| `write` | judgment | **Sonnet · medium** | Sonnet · medium | Sonnet · medium → Opus · medium → Opus · high | — |
| `edit` | provable | **Sonnet · high** | Sonnet · medium | Sonnet · high → Opus · medium → Opus · high | `builder` · `scoped_build` |
| `implement` | provable | **Opus · high** | Opus · medium | Opus · high → Opus · xhigh | `implementer` · `spec_then_build` |
| `digest` | provable | **Opus · high** | Opus · medium | Opus · high → Opus · xhigh | `digester` · `multi_window_digest` |
| `debug` | provable | **Opus · high** | Opus · medium | Opus · high → Opus · xhigh | verify:`runner` · `unblock_loop` |
| `research` | judgment | **Opus · high** | Opus · medium | Opus · high → Opus · xhigh | — |
| `architecture` | judgment | **Opus · high** | Opus · high | Opus · high → Opus · xhigh | `architect` · `spec_then_build` |
| `risky` | provable | **Opus · high** | Opus · high | Opus · high → Opus · xhigh | `reviewer` |
| `review` | provable | **Opus · high** | Opus · high | Opus · high → Opus · xhigh | `reviewer` |
| `unsure` | provable | **Opus · medium** | Opus · medium | Opus · medium → Opus · high | — |

### Profile: `lean` (fable_weight=6.0x)

| Class | Temp | Start | Checked Start | Full Ladder | Delegate / Pipeline |
| --- | --- | --- | --- | --- | --- |
| `quick` | mechanical | **Haiku · medium** | Haiku · low | Haiku · medium → Haiku · high → Sonnet · medium | — |
| `lookup` | mechanical | **Haiku · medium** | Haiku · medium | Haiku · medium → Haiku · high → Sonnet · high | `locator` |
| `write` | judgment | **Sonnet · medium** | Sonnet · medium | Sonnet · medium → Opus · medium → Opus · high | — |
| `edit` | provable | **Sonnet · high** | Sonnet · medium | Sonnet · high → Opus · medium → Opus · high | `builder` · `scoped_build` |
| `implement` | provable | **Opus · medium** | Opus · medium | Opus · medium → Opus · high → Opus · xhigh → Fable · high | `implementer` · `spec_then_build` |
| `digest` | provable | **Opus · medium** | Opus · medium | Opus · medium → Opus · high → Opus · xhigh | `digester` · `multi_window_digest` |
| `debug` | provable | **Opus · high** | Opus · medium | Opus · high → Opus · xhigh → Fable · high | verify:`runner` · `unblock_loop` |
| `research` | judgment | **Opus · high** | Opus · medium | Opus · high → Opus · xhigh → Fable · medium → Fable · high | — |
| `architecture` | judgment | **Opus · high** | Opus · high | Opus · high → Fable · medium → Fable · high | `architect` · `spec_then_build` |
| `risky` | provable | **Opus · high** | Opus · high | Opus · high → Opus · xhigh | `reviewer` |
| `review` | provable | **Opus · high** | Opus · high | Opus · high → Opus · xhigh → Fable · medium | `reviewer` |
| `unsure` | provable | **Sonnet · high** | Sonnet · high | Sonnet · high → Opus · medium → Opus · high | — |

### Profile: `ultra` (fable_weight=4.0x)

Same ladders as `max` above (`same_tables_as` in routing-inputs.json; the build checks that every start, checked start and ladder matches).

## 6. Deterministic Override Rules

- **`small_bug`:** Is it a small bug (<40 LOC) with all relevant code in the prompt and a clear check? -> Treat as a scoped edit: Sonnet 5.5 · high (or delegate to builder), and verify with runner. *(Small self-contained bugs with a clear check succeed reliably on Sonnet high at 1/5th Pro quota burn.)*
- **`named_effort`:** Does the prompt explicitly name an effort level? -> Honor the named effort on the resolved model, except risky work never steps below Opus 5.5 · high and coding subagents never default to max without explicit user override. *(Explicit user effort overrides automatic effort except hard safety floors.)*
- **`unblock_escalation`:** Has Opus failed twice on the same root cause or started looping on speculative edge cases? -> Trigger unblock_loop: spawn read-only architect (Fable medium/high) with concise repro + failed hypotheses to diagnose blind spots, then implement on Opus. *(Empirically validated by paddo.dev's 4/4 vs 1/4 hidden-bug review audit and 6/8 vs 0/8 upstream-bug catches.)*
- **`cache_preservation`:** Do you need a different model for a subtask inside a warm session? -> Delegate via an isolated non-fork subagent (or adjust /effort / ultrathink, which preserves prompt cache) instead of switching the main session's /model mid-conversation (+42% cache-bust tax). *(dominicrico/jev-router (+42% cost) and donimas/ai-routing (0 cached reads on /model switch).)*
