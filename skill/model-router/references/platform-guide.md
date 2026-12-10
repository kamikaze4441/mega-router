# Platform & Surface Guide (v1.2.0)

## 1. Four-Surface Capability Matrix

| Capability | Claude Code (Plugin) | `claude.ai` Web & Desktop Chat | Cowork | Claude API / Agent SDK |
| --- | --- | --- | --- | --- |
| Active non-fork `Agent(subagent_type, model, effort)` | Yes (7 named `model-router:*` agents) | **No** (advisory UI picker only) | Limited (uses uploaded skills) | Yes (SDK subagents / multi-call orchestration) |
| Lifecycle Hooks (`PreToolUse` `Agent\|Task`) | Yes (6 hooks via `router.js`) | **No** | **No** | Custom application middleware |
| Slash Commands (`/model`, `/effort`, `/advisor`, `/route`) | Yes (`ultrathink` = one-turn `xhigh`) | **No** (use UI model & effort picker) | UI controls | Per-request `model` & `output_config.effort` params |
| Skill Upload Format | Plugin skills (`when_to_use` supported) | Strict 6-key open-spec ZIP (`<=200` files, `<=30 MB`, desc `<=200` chars) | Same strict 6-key ZIP | Skills API (`<=1,024` desc; keep `<=200` for universal parity) |
| Recommended Handoff on Tier Step-Down | Written spec to `implementer`/`builder` | Self-contained written spec pasted into fresh chat | Written spec in shared file | Explicit spec prompt (stepping down drops preserved thinking blocks) |

## 2. Claude Code Subagent & Hook Invariants

- **Named-subagent precedence (CC v2.1.292+):** Pass a named `subagent_type` whenever routing `model` or `effort`. Omitting `subagent_type` starts a fresh general-purpose agent (overrides honored); only `subagent_type: "fork"` inherits the parent model and ignores overrides. Subagents can nest up to 3 layers unless their `tools` omit `Agent` (all 7 plugin agents do). Note built-in `Explore` may step down models — prefer explicit `model-router:locator` (`Haiku · medium <=100K`) or `model-router:digester` (`Sonnet · high >1 ctx`).
- **Subagent limits:** Max nesting depth **3** layers; max **20** concurrent subagents; strict **camelCase** frontmatter keys; Haiku subagents require `autoCompactWindow >= 100000`; read-only agents must declare both explicit `tools` and `disallowedTools`.
- **Hook Matcher Boundary (`PreToolUse` === `"Agent|Task"`):** Anthropic Nov 24 blog (the-work-after-you-open-a-pr) proves PreToolUse on Bash breaks /ship PR watch; Max Taylor 54-run tdd-guard benchmark proves PreToolUse on Write/Edit inflates cost 2.2x-3.8x and lowers spec adherence.
- **Synced-skill security stripping (CC v2.1.273+):** Synced skills strip 11 Claude Code extension fields (including `hooks`, `mcpServers`, `permissionMode`, `model`, `effort`), which is why standalone `skill/model-router/SKILL.md` stays strictly within the 6-key open spec.
- **`ultrathink` vs `ultracode` vs `opusplan`:** Typing `ultrathink` raises effort to `xhigh` for one turn while preserving prompt cache; `ultracode` is a separate dynamic-workflow toggle (not an effort keyword); `opusplan` switches main-session models (risking cache invalidation — prefer `architect` -> `implementer` non-fork subagents).
- **Safety Fallback Setting (`/config`):** Set `/config` -> *Switch models when a message is flagged* to **ask each time** so untrusted security inputs do not silently downgrade Fable 5.2 or Opus 5.5 to Opus 4.8 (Shade IPI hazard).

## 3. `claude.ai` Chat & Upload Compliance Constraints

- **Strict 6-key frontmatter allowlist:** `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools`. Any extra top-level key (`model`, `effort`, `when_to_use`, `version`, etc.) causes hard upload rejection.
- **Name & Description limits:** `name` 1..64 chars matching `^[a-z0-9]+(-[a-z0-9]+)*$`, matching enclosing folder, excluding `claude` / `anthropic`; `description` 1..200 chars with zero `<` or `>`.
- **Bundle & Compaction Budgets:** Exact uppercase `SKILL.md`, body `< 500` lines and `< 5000` estimated tokens (survives Claude Code post-compaction re-attachment: `5000` tok/skill, `25000` tok total); ZIP single root `<skill-name>/`, `<= 200` files, `<= 31457280` bytes (30 MiB), zero junk files.
- **Chat Workflow:** Paste `chat/instructions.txt` into **Settings › Your Claude › Instructions** and upload `dist/model-router.zip` (built via `node tools/package-skill.js`) under **Customize › Skills**. Follow `⚙ Better on <model> · <effort>` advisories via the UI picker and copy written specs when stepping down from Fable to Opus.

## 4. Claude API & Agent SDK Notes

- **Set `max_tokens` to `64K-128K`:** Thinking tokens count toward `max_tokens`; at `16,384`, 85% of Fable 5.2 and 25% of Opus 5.5 repo-agent tasks truncate silently.
- **Adaptive Thinking & `tool_choice` 400s:** Opus 5.5 and Fable 5.2 run adaptive thinking by default; forced `tool_choice` (`any` or specific tool) with thinking enabled returns HTTP 400 — use `tool_choice: auto` when thinking is active.
- **Vetted Cyber/Bio Organizations:** claude-mythos-5-2 shares identical underlying weights and $8/$40 pricing with GA claude-fable-5-2, but is restricted exclusively to organizations vetted through Anthropic's Cyber Verification and Life Sciences Verification Programs (relaxed cyber/bio safeguards). Excluded from general-account frontiers.
