# megamind-model-router

Evidence-driven, phase-aware Claude model, effort, and subagent orchestration (**v1.0.0**). Grounded in **1,361 verified multi-source benchmark rows** across 71 active / 94 registered sources and 5 trust-weighted provenance grades, **model-router** embeds Theo Browne's (`@theo`) Opus-vs-Fable provability framework, eliminates the Haiku digestion failure, and routes tasks automatically across **Claude Code** and **`claude.ai` / Desktop / Skills API**.

- **Opus 5.5** (*"teacher's pet" / "Allen"*): daily-driver engineering workhorse for provable, verifiable, hill-climbable work (multi-file implementation from specs, test harnesses, security/code audits) with **~4x Claude Max subscription headroom** over Fable.
- **Fable 5.2** (*"smart kid in the back row" / "Brad"*): specialist for unprovable architectural judgment, creative/UI taste & option variety, structural blind-spot audits, and unblocking stuck Opus nitpick loops (**Fable specs -> Opus builds** with mandatory written-spec handoff).
- **Single-loop first & strict Haiku boundary**: keep `<=1`-context tasks and `<40 LOC` edits in the main session (avoiding small-task subagent overhead tax); shard `>1`-context codebase digestion strictly to `digester` (**Sonnet 5.5 · high**, 0.831 F1 @ -31% cost vs Haiku's 0.677 F1 collapse); confine **Haiku 5.5 · medium** (`autoCompactWindow: 100000`) strictly to mechanical `locator` and `runner` tasks `<=100K` tokens.

| Surface | What runs & how routing works |
| --- | --- |
| **Claude Code (Plugin)** | Auto-invocable [`model-router`](plugins/model-router/skills/model-router/SKILL.md) skill + manual `/model-router:route` command, 6 lifecycle hooks (`PreToolUse` strictly scoped to `Agent\|Task` — never `Bash`, `Write`, or `Edit`), and **7 specialized camelCase subagents** (`architect`, `implementer`, `reviewer`, `digester`, `builder`, `locator`, `runner`). Actively spawns typed non-fork subagents (`Agent(subagent_type, model, effort)`) and blocks proven anti-patterns (`Opus · low`, `Fable · max`, `Sonnet · max`, `Haiku · low` multi-step, Haiku semantic digestion, and fork-mode overrides). |
| **Claude Code (`CLAUDE.md` drop-in)** | No plugin needed: paste [`chat/claude-md.txt`](chat/claude-md.txt) into `~/.claude/CLAUDE.md` or a repository `CLAUDE.md` for full 12-class routing, 5 playbooks, 7 subagent roles, risky pause-guard, and cache rules. |
| **`claude.ai` Web & Desktop Chat / Cowork / Skills API** | Plugin hooks and the `Agent` tool do not exist in Chat. Build and validate the upload-compliant ZIP (`node tools/package-skill.js --out dist/model-router.zip` from [`skill/model-router/`](skill/model-router/SKILL.md)), upload under **Customize › Skills**, and paste [`chat/instructions.txt`](chat/instructions.txt) into **Settings › Your Claude › Instructions** for advisory UI-picker routing (`⚙ Better on <model> · <effort>: <reason>`) and written-spec handoffs. |

## Install

**Claude Code Plugin** (Claude Code **2.1.321+** recommended for Fable 5.2, `Agent.effort`, and `autoCompactWindow`; **2.1.293+** minimum on Pro without Fable; Node **18+** as `node`):

1. In a Claude Code session, run `/plugin marketplace add kamikaze4441/megamind-model-router`.
2. Run `/plugin install model-router@megamind-model-router` and choose **user** scope (also shared with Claude Desktop local Code sessions).
3. Verify: a new session prints `⚙ model-router 1.0.0 on (max plan)`, and `/model-router:route design a multi-tenant auth architecture` returns the `architecture` class, `spec_then_build` playbook, and `model-router:architect` subagent.

Environment variables:
- `MODEL_ROUTER_PROFILE=max|api|pro|lean` — select subscription/billing profile (`max` default, `api` for direct API cache-read parity, `pro` for accounts without included Fable allowance, `lean` for Fable conservation with confirmation).
- `MODEL_ROUTER_GUARD=0` — disable the `PreToolUse` (`Agent|Task`) spawn guard.
- `MODEL_ROUTER_KEYWORD_HINTS=1|0` — toggle visible high-confidence upward keyword hints from `UserPromptSubmit`.

**Claude Code without plugin (`CLAUDE.md`):**

- Copy [`chat/claude-md.txt`](chat/claude-md.txt) into `~/.claude/CLAUDE.md` or your project's `CLAUDE.md`.

**`claude.ai` / Claude Desktop / Skills API:**

1. Build & verify the upload-compliant skill archive (`<= 200` files, `<= 30 MB`, strict 6-key open-spec frontmatter, `description <= 200` chars):
   ```bash
   node tools/package-skill.js --out dist/model-router.zip
   ```
2. Upload `dist/model-router.zip` in **Customize › Skills › + › Create skill › Upload a skill**.
3. Paste [`chat/instructions.txt`](chat/instructions.txt) into **Settings › Your Claude › Instructions** (applied to every conversation in advisory UI-picker mode).

<!-- table:start -->
## The table

Each class defines a **Start (Max)**, a **Checked Start** (when a fast deterministic test/check exists), an escalation **Climb**, and profile starts for **`api`** (direct API cache-read parity), **`pro`** (no Fable allowance), and **`lean`** (Fable conservation with confirmation).

| Class | Temperament | Start (Max) | Checked Start | Climb To (Max) | API / Pro / Lean Starts | Delegate / Playbook |
| --- | --- | --- | --- | --- | --- | --- |
| **`quick`**: short factual question, syntax lookup, or small formatting transform | mechanical | Haiku 5.5 · medium | Haiku 5.5 · low | Haiku 5.5 · high → Sonnet 5.5 · medium | same | — |
| **`lookup`**: find exact file paths, grep symbols, list files, or run test commands verbatim | mechanical | Haiku 5.5 · medium | — | Haiku 5.5 · high → Sonnet 5.5 · high | same | `locator` |
| **`write`**: drafting prose, docs, emails, copy, explanations, or day-to-day schedules | judgment | Sonnet 5.5 · medium | — | Opus 5.5 · medium → Opus 5.5 · high → Fable 5.2 · medium | same | — |
| **`edit`**: bounded single-module edit, small bugfix, migration, or script with clear verification | provable | Sonnet 5.5 · high | Sonnet 5.5 · medium | Opus 5.5 · medium → Opus 5.5 · high | same | `builder` · `scoped_build` |
| **`implement`**: multi-file feature build, implementing from a spec, complex refactor, or test harness | provable | Opus 5.5 · high | Opus 5.5 · medium | Opus 5.5 · xhigh → Fable 5.2 · high | Opus · medium / Opus · high / Opus · medium | `implementer` · `spec_then_build` |
| **`digest`**: understand a codebase, synthesize many files, find missing edge cases, or audit large logs | provable | Opus 5.5 · high | Opus 5.5 · medium | Opus 5.5 · xhigh → Fable 5.2 · high | Opus · medium / Opus · high / Opus · medium | `digester` · `multi_window_digest` |
| **`debug`**: investigate an unknown bug, race condition, SRE failure, or unblock a stuck fix loop | provable | Opus 5.5 · high | Opus 5.5 · medium | Opus 5.5 · xhigh → Fable 5.2 · high → Fable 5.2 · xhigh | Fable · low / Opus · high / Opus · high | verify: `runner` · `unblock_loop` |
| **`research`**: multi-source research, technical comparison, fact-checking, or scientific analysis | judgment | Opus 5.5 · high | Opus 5.5 · medium | Fable 5.2 · medium → Fable 5.2 · high → Fable 5.2 · xhigh | Fable · low / Opus · high / Opus · high | — |
| **`architecture`**: foundational system architecture, technical spec design, major refactor plan, or creative options | judgment | Fable 5.2 · medium | — | Fable 5.2 · high → Fable 5.2 · xhigh | Fable · medium / Opus · high / Opus · high | `architect` · `spec_then_build` |
| **`risky`**: security, auth, secrets, payments, data deletion/migration, live prod infra, legal or medical stakes | provable | Opus 5.5 · high | — | Opus 5.5 · xhigh | same | `reviewer` |
| **`review`**: review diffs, audit PRs, verify correctness, or hunt architectural blind spots | provable | Opus 5.5 · high | — | Opus 5.5 · xhigh → Fable 5.2 · medium → Fable 5.2 · high | same | `reviewer` |
| **`unsure`**: ambiguous or unclassified tasks that could go either way | provable | Opus 5.5 · medium | — | Opus 5.5 · high → Fable 5.2 · medium | Opus · medium / Opus · medium / Sonnet · high | — |

**Overrides & Controls:** When unsure, start on **Opus 5.5 · medium** (`Sonnet 5.5 · high` on `lean`). Small bugs (`<40 LOC`, code in prompt, clear check) route as `edit` (**Sonnet 5.5 · high**). Explicit named effort wins except `risky` never drops below **Opus 5.5 · high** (plan first; **ask before acting** on Haiku or Sonnet) and `max` effort is excluded from all coding ladders. Mid-session, prefer `/effort` or one-turn `ultrathink` (preserves prompt cache) or typed non-fork subagents over `/model` (+42% cache-bust tax). Both Opus 5.5 and Fable 5.2 run cyber/bio safety classifiers (`Opus 4.8` / `Opus 5` fallback — set `/config` to ask on untrusted security inputs). Cap automated code review loops at **3 rounds**, and reserve `/advisor fable` strictly as an emergency fallback after Fable's 50% Max cap hits 100%.

### Multi-Phase Playbooks (5) & Specialized Subagents (7)

- **`spec_then_build`** (Foundational Spec -> Build (Theo Fable-Specs / Opus-Builds)): Greenfield project, foundational architecture, multi-module redesign, or complex feature with ambiguous design decisions (>=2 modules or >15 min work; keep small 1-module tasks solo to avoid DannyMac180/1xuqnnc overhead tax!)
- **`unblock_loop`** (Unblock Opus Loop / Structural Blind-Spot Audit): Opus fails twice on the same root cause, spirals on hypothetical nitpicks ('gaslighting itself'), or passes narrow unit tests while systemic performance/architecture problems persist (T3 Code 150x pattern).
- **`multi_window_digest`** (Multi-Window Codebase Digestion (>1 Context Window Only)): Reading, auditing, or synthesizing corpora exceeding a single context window (>200K-1M+ tokens). For <=1-context codebases, DO NOT spawn subagents — read primary files directly in main Opus/Fable!
- **`scoped_build`** (Scoped Single-Module Build / Migration): Unambiguous single-module edit, <40-LOC bugfix, or deterministic migration with a fast local check.
- **`checkable_escalation`** (Checkable Pass-1 Escalation (Opus low -> Verify -> Opus high)): Batch or repeatable provable coding tasks protected by a fast, rock-solid deterministic test suite or compiler oracle.

**Subagents (`plugins/model-router/agents/`):** `architect` (Fable 5.2 · medium, read-only, Pro -> Opus · high); `implementer` (Opus 5.5 · high); `reviewer` (Opus 5.5 · high, read-only); `digester` (Sonnet 5.5 · high, read-only); `builder` (Sonnet 5.5 · high); `locator` (Haiku 5.5 · medium, read-only, autoCompactWindow: 100000); `runner` (Haiku 5.5 · medium, read-only, autoCompactWindow: 100000).

**Single-Source Build & Provenance:** Grounded in **1361** verified rows across **71** CSV sources / **94** registered sources (**82.6%** non-vendor; trust weights `independent: 1.00`, `empirical_study: 1.00`, `vendor: 0.85`, `community_repo: 0.55`, `community: 0.25`). Run `node tools/frontier.js --check`, `node tools/build.js --check`, and `node tools/package-skill.js --check` to verify zero drift across [`evidence/ladders.md`](evidence/ladders.md), [`evidence/EVIDENCE.md`](evidence/EVIDENCE.md), [`evidence/frontier.md`](evidence/frontier.md), and [`evidence/community-synthesis.md`](evidence/community-synthesis.md).
<!-- table:end -->

## Historical Baseline Bench (Nov 12, 2026) · full archive in [`bench/RESULTS.md`](bench/RESULTS.md)

*Note: The archived measurements below document the historical pre-v1.0.0 baseline collected on Nov 12, 2026 (`bench/`). The v1.0.0 routing tables, trust-weighted Pareto frontiers, and community/repo empirical proofs are maintained in [`evidence/EVIDENCE.md`](evidence/EVIDENCE.md), [`evidence/community-synthesis.md`](evidence/community-synthesis.md), and [`evidence/frontier.md`](evidence/frontier.md).*

- **Why Claude classifies instead of regex-only routing:** Frozen keyword rules alone achieved 76.9% accuracy on 117 unseen Sonnet-authored prompts and 60.7% on 117 unseen Opus-authored prompts (under-routing 7 of 13 risky prompts). Given class definitions, Claude models reached 96.6%–97.4% with zero risky under-routing. Therefore, `model-router` pairs semantic placement via the skill/card with high-confidence upward hook hints and active `PreToolUse` guards.
- **Start-column clarity & everyday-plan disambiguation:** Early prompt-trap testing (69 prompts × 3 runs) proved that cheap readers mistake the first column of a ladder for the default start and confuse personal schedules ("plan my week") with software architecture — motivating dedicated `Start` columns and separating `write` from `architecture`.
- **Own writing A/B eval:** Across 12 writing prompts graded blind by Opus 5.5, `Sonnet 5.5 · medium` beat `Haiku 5.5 · xhigh` in 30/36 and 27/36 comparisons, grounding `write`'s start on `Sonnet 5.5 · medium`.
- **Empirical Haiku boundary confirmation:** Community field tests confirmed Haiku matches Opus on exact mechanical file search (44/48 vs 45/48 files @ 1/14th cost) while failing semantic fact-checking with 30 false positives vs Opus 0 (`r/ClaudeAI 1x1nsaz`), and confirmed cheap-worker coding teams did not beat Opus solo on 12 hard coding tasks (`r/ClaudeAI 1xn0e12`).
- **Frozen hashes:** The `*.sha256` files under `bench/` preserve original Nov 2026 test artifacts (`bench/writing` had 4 scripts edited post-freeze to remove an owner name while reproducing `private/decision.json`).

## Credits

- Theo Browne (`@theo`) for the *"I think I figured it out"* (Nov 13, 2026) Opus-vs-Fable provability & temperament framework.
- Worker framing and spawn-guard lineage adapted from [donimas/ai-routing](https://github.com/donimas/ai-routing) @ 4a8312f (MIT); the brief-and-check verification loop draws from the Omega guide on murphmaxxing.com. See [`NOTICE.md`](NOTICE.md). Licence: MIT.
