# Multi-Phase Playbooks & 7-Subagent Specifications (v1.0.0)

## 1. Single-Loop-First Principle & Solo Boundary

Keep <=1-context tasks in the main Opus/Fable session with progressive-disclosure skills instead of passive blanket-worker delegation. Spawn subagents ONLY for (1) temperament escalation (architect [Fable] -> implementer [Opus]), (2) >1-context digestion shards (digester [Sonnet high]), (3) fresh-context independent review (reviewer [Opus high]), (4) scoped isolated edits (builder [Sonnet high]), or (5) exact <=100K mechanical lookup/test execution (locator/runner [Haiku medium]).

- **Small-task solo threshold:** Skip multi-agent orchestration when task fits cleanly in 1 small module / <40 LOC / <=1-context single-loop build (DannyMac180/fable-advisor: 2.8x overhead on small t1-t3; 1xuqnnc: +62% cost on single-file frontend).
- **Prompt framing rules:** Adopt Anthropic's long-term codebase-owner framing in architectural prompts; never frame a hard problem as impossible (Goodhart Labs HoneyBench proved impossibility framing drops effort 3x).
- **Code review convergence cap:** Cap automated author <-> reviewer loops at **3 rounds** with diff-only re-review on rounds 2-3 before escalating to `unblock_loop` or human review.

## 2. Five Multi-Phase Orchestration Playbooks

### `spec_then_build` — Foundational Spec -> Build (Theo Fable-Specs / Opus-Builds)

- **Trigger:** Greenfield project, foundational architecture, multi-module redesign, or complex feature with ambiguous design decisions (>=2 modules or >15 min work; keep small 1-module tasks solo to avoid DannyMac180/1xuqnnc overhead tax!)
- **Handoff Hygiene:** Mandatory self-contained written spec (architecture invariants, file contracts, edge cases, exact verification commands) whenever stepping down from Fable -> Opus/Sonnet, because stepping down drops preserved thinking blocks and invalidates prompt cache.
- **Max Review Rounds:** 3

| Phase | Agent | `max` | `api` | `pro` | `lean` | Flags / Confirm | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `spec` | `architect` | Fable · medium | Fable · medium | Opus · high | Opus · high | confirm-fable-esc:lean | Self-contained written specification (architecture, interfaces, invariants, acceptance tests) |
| `build` | `implementer` | Opus · high | Opus · medium | Opus · high | Opus · medium | — | Implemented code & tests strictly fulfilling the written spec |
| `verify` | `runner` | Haiku · medium | Haiku · medium | Haiku · medium | Haiku · medium | — | Verbatim test, build, and lint results (<=100K context) |
| `audit` | `reviewer` | Opus · high | Opus · high | Opus · high | Opus · high | optional | Fresh-context review findings capped at 3 rounds before human/Fable escalation |

### `unblock_loop` — Unblock Opus Loop / Structural Blind-Spot Audit

- **Trigger:** Opus fails twice on the same root cause, spirals on hypothetical nitpicks ('gaslighting itself'), or passes narrow unit tests while systemic performance/architecture problems persist (T3 Code 150x pattern).
- **Handoff Hygiene:** Pass the concise reproducer, failing hypotheses tried so far, and primary files (NOT a raw 500K chat dump) to fresh read-only Fable architect; avoid framing the problem as impossible (Goodhart Labs 3x effort-drop guard).
- **Max Review Rounds:** 3

| Phase | Agent | `max` | `api` | `pro` | `lean` | Flags / Confirm | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `diagnose` | `architect` | Fable · medium | Fable · medium | Opus · xhigh | Fable · medium | confirm:lean | Root-cause diagnosis, structural blind spots missed by prior attempts, and concrete minimal fix plan |
| `fix` | `implementer` | Opus · high | Opus · high | Opus · high | Opus · high | — | Targeted fix + regression test implementing Fable's diagnosis |
| `verify` | `runner` | Haiku · medium | Haiku · medium | Haiku · medium | Haiku · medium | — | Verbatim repro and regression test pass confirmation |

### `multi_window_digest` — Multi-Window Codebase Digestion (>1 Context Window Only)

- **Trigger:** Reading, auditing, or synthesizing corpora exceeding a single context window (>200K-1M+ tokens). For <=1-context codebases, DO NOT spawn subagents — read primary files directly in main Opus/Fable!
- **Handoff Hygiene:** Use flat sharding across independent directory/file partitions (Opus SC §8.12 emergent topology). Each digester returns structured evidence with exact file:line citations and edge-case candidates.

| Phase | Agent | `max` | `api` | `pro` | `lean` | Flags / Confirm | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `shard_digest` | `digester` | Sonnet · high | Sonnet · high | Sonnet · high | Sonnet · high | parallel | Per-shard structured findings with file:line citations (NEVER Haiku!) |
| `synthesize` | main session | Opus · high | Opus · high | Opus · high | Opus · high | main-session | Cross-shard synthesis, invariant verification, and final report |

### `scoped_build` — Scoped Single-Module Build / Migration

- **Trigger:** Unambiguous single-module edit, <40-LOC bugfix, or deterministic migration with a fast local check.
- **Handoff Hygiene:** Pass exact file paths, crisp target behavior, and test command. Escalate to implementer (Opus high) after 2 failures.

| Phase | Agent | `max` | `api` | `pro` | `lean` | Flags / Confirm | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `locate` | `locator` | Haiku · medium | Haiku · medium | Haiku · medium | Haiku · medium | optional | Exact file paths and line numbers only (<=100K ctx) |
| `edit` | `builder` | Sonnet · high | Sonnet · high | Sonnet · high | Sonnet · high | — | Scoped code change adhering strictly to brief |
| `verify` | `runner` | Haiku · medium | Haiku · medium | Haiku · medium | Haiku · medium | — | Verbatim test pass/fail output; escalate to implementer after 2 failures |

### `checkable_escalation` — Checkable Pass-1 Escalation (Opus low -> Verify -> Opus high)

- **Trigger:** Batch or repeatable provable coding tasks protected by a fast, rock-solid deterministic test suite or compiler oracle.
- **Handoff Hygiene:** ONLY valid when an automated, tamper-proof verification command exists (Builder.io & Anthropic Ref 3). Never modify tests to pass. Explicitly tag pass-1 with escalation_pass1=true.

| Phase | Agent | `max` | `api` | `pro` | `lean` | Flags / Confirm | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `pass1_attempt` | `implementer` | Opus · low | Opus · low | Opus · low | Opus · low | escalation_pass1=true | Fast initial candidate patch |
| `deterministic_check` | `runner` | Haiku · medium | Haiku · medium | Haiku · medium | Haiku · medium | — | Exact pass/fail test oracle verdict |
| `escalate_failures` | `implementer` | Opus · high | Opus · high | Opus · high | Opus · high | only_on_check_failure | High-effort resolution of failing tasks (~97% SWE-bench Pro @ $0.17 vs fixed high 95.3% @ $0.29) |

## 3. Written-Spec Handoff Template (Mandatory on Tier Step-Down)

Whenever stepping down model tiers (`Fable -> Opus` or `Opus -> Sonnet`), preserved thinking blocks are silently dropped and prompt cache resets. Always emit a self-contained specification with:

```markdown
## Goal & Non-Goals
## Architectural Invariants & Edge Cases
## Exact File Paths, Interfaces & Data Contracts
## Step-by-Step Implementation Plan
## Deterministic Verification Commands (Done-When Criteria)
```

## 4. Seven Specialized CamelCase Subagents

| Agent | Model · Effort | Allowed Efforts | Read-Only | Auto-Compact | Tools | Disallowed | Pro Fallback |
| --- | --- | --- | --- | ---: | --- | --- | --- |
| `architect` | **Fable · medium** | medium, high, xhigh | yes | — | Read, Grep, Glob, WebSearch, WebFetch | Edit, Write, NotebookEdit | Opus · high |
| `implementer` | **Opus · high** | medium, high, xhigh | no | — | Read, Edit, Write, Bash, Grep, Glob | — | — |
| `reviewer` | **Opus · high** | high, xhigh | yes | — | Read, Grep, Glob, Bash | Edit, Write, NotebookEdit | — |
| `digester` | **Sonnet · high** | high | yes | — | Read, Grep, Glob | Edit, Write, Bash, NotebookEdit | — |
| `builder` | **Sonnet · high** | medium, high | no | — | Read, Edit, Write, Bash, Grep, Glob | — | — |
| `locator` | **Haiku · medium** | medium, high | yes | 100000 | Read, Grep, Glob | Edit, Write, Bash, NotebookEdit | — |
| `runner` | **Haiku · medium** | medium | yes | 100000 | Bash, Read, Grep, Glob | Edit, Write, NotebookEdit | — |

### `architect` (Fable 5.2 · medium)
- **Allow:** Foundational system architecture and self-contained implementation specs; Unprovable design, product taste, UX/creative option generation; Auditing Opus blind spots and breaking nitpick/fix loops (unblock_loop); Deep multi-source architectural research and cross-system root-cause diagnosis
- **Forbid:** Direct file editing or code implementation (hand written spec to implementer/builder); Routine small single-file edits (<40 LOC) or mechanical grep/test runs; Running at max effort on coding/architecture (use medium/high/xhigh); Compiled-binary security/exploit or biology workflows (Fable safeguard fallback hazard)
- **Handoff:** Adopt long-term codebase-owner mindset (lifts deduplication <10% -> ~75%) and emit a self-contained written specification (invariants, file paths, interfaces, verification commands) before handing down to Opus implementer or Sonnet builder, because stepping down drops preserved thinking blocks. Keep track of remaining context budget.

### `implementer` (Opus 5.5 · high)
- **Allow:** Implementing features directly from a written Fable architect spec; Complex multi-file engineering, refactors, visual/frontend SWE, and test harnesses; High-stakes or security-sensitive code changes (plan first, never below high); Pass-1 low effort ONLY when explicitly tagged escalation_pass1 with deterministic automated check
- **Forbid:** Running at low effort on unverified agentic tasks (Opus low cliff); Running at max effort on coding tasks; Endless nitpick loops without escalating to architect after 2 failed root-cause attempts
- **Handoff:** Follow the written spec faithfully without drive-by rewrites, verify with real E2E/unit checks via runner, and escalate to architect (unblock_loop) if stuck after 2 failed attempts.

### `reviewer` (Opus 5.5 · high)
- **Allow:** Independent fresh-context PR/diff review and bug hunting; Security, auth, billing, and risky-change verification; Fact-checking claims against primary files/tests (0 false positives vs Haiku 30); Auditing any build step that failed twice
- **Forbid:** Editing source files directly (read-only audit only); Reviewing at a lower model tier than the code author; Exceeding 3 automated review-fix rounds without escalating to human or Fable architect
- **Handoff:** Review diffs on commits (never modify tests/checks), classify findings by severity (Important/Nit/Pre-existing), never repeat prior-round nits, and stop after at most 3 rounds.

### `digester` (Sonnet 5.5 · high)
- **Allow:** Parallel flat-sharded digestion of codebases or log corpora exceeding 1 context window; Structured defect search and cross-file invariant extraction per assigned partition (0.831 F1 under Opus @ -31% cost)
- **Forbid:** Spawning for <=1-context repos (read directly in main Opus/Fable instead); Running at max effort (token bloat) or replacing with Haiku (0.677 F1 collapse); Editing files or executing arbitrary bash commands
- **Handoff:** Return structured findings with exact file:line citations, invariants, and suspected defects for the parent Opus/Fable session to synthesize — never omit anomalies.

### `builder` (Sonnet 5.5 · high)
- **Allow:** Bounded single-module edits and small bugfixes (<40 LOC) with clear brief; Mechanical code migrations (#1 Vals Code Migration 86.88%, #1 Epoch MirrorCode 98%); Structured boilerplate/config updates with deterministic test verification
- **Forbid:** Running at max effort (11.5x-35x token bloat; escalate to Opus instead); Ambiguous multi-file architecture or security/billing/risky changes; Continuing past 2 failed test cycles without escalating to implementer
- **Handoff:** Execute the bounded brief cleanly, run the brief's verification command, and escalate immediately to implementer (Opus high) if scope expands or verification fails twice.

### `locator` (Haiku 5.5 · medium)
- **Allow:** Exact file path, glob, and regex/symbol inventory (44/48 files @ $0.44); Verbatim line-range extraction for known symbols strictly <=100K context
- **Forbid:** Codebase digestion, architectural summarization, edge-case hunting, or web research; Code writing, code review, or fact-checking (30 false positives in 1x1nsaz); Running at low effort on multi-step searches (early-stopping trap) or exceeding 100K tokens (5x cliff)
- **Handoff:** Report ONLY exact file paths, symbol names, and verbatim line numbers; NEVER interpret architecture or claim completeness beyond exact grep/glob matches. Escalate to digester if corpus exceeds 100K tokens.

### `runner` (Haiku 5.5 · medium)
- **Allow:** Running build, lint, typecheck, and test suites; Capturing exact exit codes, failing test names, and concise verbatim stack traces <=100K tokens
- **Forbid:** Editing source code or modifying test assertions; Root-cause debugging or architectural diagnosis (hand failures to implementer/architect); Running at low effort (skips checks) or exceeding 100K tokens (5x cliff)
- **Handoff:** Return the exact command run, exit code, pass/fail summary, and verbatim error lines (truncating noisy passing logs to stay well below 100K tokens).
