"use strict";

const fs = require("fs");
const path = require("path");

const {
  BUILD_SCRIPT,
  registerTest,
  assert,
  assertEqual,
  assertNotEqual,
  assertDeepEqual,
  assertIncludes,
  assertMatch,
  assertNotMatch,
  assertGte,
  assertLte,
  assertLt,
  assertExitZero,
  assertExitNonZero,
  getStart,
  getAllClassPairs,
  getAgentsMap,
  getPipelinePhases,
  getPhaseAgentName,
  normalizeClassification,
  repoPath,
  readRepoText,
  readRepoJson,
  readSkillBundleText,
  runCli,
  getRoutingCard,
  runHook,
  assertHookDenied,
  assertHookAllowed,
  routeClass,
  riskCheck,
} = require("../lib/harness");

const {
  CSV_EXPECTED_HEADER,
  VALID_GRADES,
  CLAUDE_CODE_EXTENSION_KEYS,
  OPUS_5_BIO_RE,
  parseCsv,
  estimateTokens,
  parseFrontmatter,
  readZipArchive,
  extractUrls,
  sourceResolvesInSourcesMd,
} = require("../lib/validators");

const {
  withRepoSandbox,
  mutateFrontmatter,
  addExtraSkillFiles,
  createSparseOversizedFile,
  renameFileExact,
} = require("../lib/sandbox");

const EXPECTED_AGENTS = [
  "architect",
  "builder",
  "digester",
  "implementer",
  "locator",
  "reviewer",
  "runner",
];

function assertSandboxBaseline(sb, scriptRel, args = ["--check"]) {
  const scriptAbs = sb.resolve(scriptRel);
  assert(fs.existsSync(scriptAbs), `Sandbox baseline script missing: ${scriptRel}`);
  const res = runCli(scriptAbs, args, { cwd: sb.root });
  assertExitZero(
    res,
    `Unmutated sandbox baseline (${scriptRel} ${args.join(" ")}) must exit 0 before injecting fault`
  );
  return res;
}

/**
 * Safely replace or remove a top-level YAML key (including any indented multi-line continuation).
 */
function setYamlTopLevelKey(yamlText, key, rawReplacementLineOrNull) {
  const lines = yamlText.split(/\r?\n/);
  const out = [];
  const keyRe = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`);
  let found = false;
  let skippingBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (skippingBlock) {
      if (line === "" || /^[ ]+/.test(line)) {
        continue;
      }
      skippingBlock = false;
    }
    if (keyRe.test(line)) {
      found = true;
      skippingBlock = true;
      if (rawReplacementLineOrNull !== null && rawReplacementLineOrNull !== undefined) {
        out.push(rawReplacementLineOrNull);
      }
      continue;
    }
    out.push(line);
  }
  if (!found && rawReplacementLineOrNull !== null && rawReplacementLineOrNull !== undefined) {
    out.push(rawReplacementLineOrNull);
  }
  return out.join("\n");
}

function collectFilesRecursive(dir, excludeDirs = new Set([".git", ".agents", "node_modules", "bench", "tests"])) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (excludeDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(full, excludeDirs));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

// ===========================================================================
// Feature F1 — Boundary & Negative Cases (7 tests)
// ===========================================================================

registerTest({
  id: "T2-F1-01",
  tier: 2,
  features: ["F1"],
  title: "points.csv numeric cells parse cleanly as finite numbers with zero NaN/currency/unit corruption",
  fn() {
    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv must use 12-col v3 header");

    const numericCols = ["score", "cost_usd", "time_min", "out_tokens"];
    const nonNeg = new Set(["cost_usd", "time_min", "out_tokens"]);

    for (const row of parsed.rows) {
      for (const col of numericCols) {
        const val = String(row[col] ?? "").trim();
        if (val === "") continue;
        assertMatch(
          val,
          /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/,
          `points.csv line ${row._line} col "${col}" invalid numeric token "${val}"`
        );
        const n = Number(val);
        assert(Number.isFinite(n), `points.csv line ${row._line} col "${col}" not finite: ${val}`);
        if (nonNeg.has(col)) {
          assertGte(n, 0, `points.csv line ${row._line} col "${col}" must be >= 0`);
        }
      }
    }
  },
});

registerTest({
  id: "T2-F1-02",
  tier: 2,
  features: ["F1"],
  title: "points.csv has zero fabricated/interpolated markers and zero empty measurement rows",
  fn() {
    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv must use 12-col v3 header");

    const banRe =
      /\b(fabricat\w*|placeholder|made[- ]?up|tbd|todo|guessed|faked?)\b|\b(synthetic\s+(score|row|value|estimate|metric|number|points?|result)|mock\s+(score|data|row|value|estimate|metric|number|result))\b|(?<!\bnot\s)(?<!\bun)(?<!\bno\s)\b(interpolat\w*|extrapolat\w*)\b/i;
    for (const row of parsed.rows) {
      const checkText = `${row.source} ${row.metric} ${row.notes}`;
      assertNotMatch(
        checkText,
        banRe,
        `points.csv line ${row._line} contains prohibited fabrication/placeholder marker`
      );
      const hasMeasurement = ["score", "cost_usd", "time_min", "out_tokens"].some(
        (col) => String(row[col] || "").trim() !== ""
      );
      assert(
        hasMeasurement,
        `points.csv line ${row._line} leaves all measurement columns (score, cost_usd, time_min, out_tokens) empty`
      );
    }
  },
});

registerTest({
  id: "T2-F1-03",
  tier: 2,
  features: ["F1"],
  title: "points.csv enforces exact 5-grade provenance enum and strict effort normalization",
  fn() {
    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv must use 12-col v3 header");

    const allowedEfforts = new Set([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "default",
      "n/a",
      "none",
      "disabled",
      "adaptive",
      "mixed",
      "escalation",
      "unspecified",
      "unknown",
      "-",
    ]);
    for (const row of parsed.rows) {
      const grade = String(row.grade || "").trim();
      assert(
        VALID_GRADES.has(grade),
        `points.csv line ${row._line}: case-sensitive grade "${grade}" not in 5-grade enum`
      );
      const effRaw = String(row.effort || "").trim();
      if (effRaw !== "") {
        const eff = effRaw.toLowerCase();
        assert(
          allowedEfforts.has(eff),
          `points.csv line ${row._line}: unnormalized effort "${effRaw}" (allowed case-insensitively: ${Array.from(allowedEfforts).join(", ")})`
        );
      }
    }
  },
});

registerTest({
  id: "T2-F1-04",
  tier: 2,
  features: ["F1"],
  title: "evidence/sources.md contains zero placeholder/local/file:// URLs and zero orphan points.csv sources",
  fn() {
    const sourcesMd = readRepoText("evidence/sources.md");
    assertNotMatch(
      sourcesMd,
      /example\.com|localhost|127\.0\.0\.1|\bTODO\b|\bTBD\b|file:\/\//i,
      "evidence/sources.md contains placeholder or local URL/TODO token"
    );

    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv must use 12-col v3 header");

    const uniqueSources = Array.from(
      new Set(parsed.rows.map((r) => String(r.source || "").trim()).filter(Boolean))
    );
    const orphans = uniqueSources.filter((s) => !sourceResolvesInSourcesMd(s, sourcesMd));
    assertEqual(orphans.length, 0, `Orphan source(s) in points.csv without https:// URL in sources.md: ${orphans.join(", ")}`);
  },
});

registerTest({
  id: "T2-F1-05",
  tier: 2,
  features: ["F1"],
  title: "points.csv contains zero contradictory duplicate composite keys",
  fn() {
    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv must use 12-col v3 header");

    const seen = new Map();
    for (const row of parsed.rows) {
      const key = [row.source, row.benchmark, row.metric, row.model, row.effort, row.notes]
        .map((x) => String(x || "").trim().toLowerCase())
        .join("|");
      const val = `${String(row.score || "").trim()}|${String(row.cost_usd || "").trim()}`;
      if (seen.has(key)) {
        const prev = seen.get(key);
        assertEqual(
          val,
          prev.val,
          `Conflicting duplicate points.csv row at lines ${prev.line} and ${row._line} for key "${key}"`
        );
      } else {
        seen.set(key, { val, line: row._line });
      }
    }
  },
});

registerTest({
  id: "T2-F1-06",
  tier: 2,
  features: ["F1"],
  title: "points.csv independent rows cover all 4 current models (>=2 each) and empirical_study covers >=2 models",
  fn() {
    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv must use 12-col v3 header");

    const indepRows = parsed.rows.filter((r) => String(r.grade).trim() === "independent");
    const modelPatterns = [
      ["Haiku 5.5", /haiku\s*5\.5/i],
      ["Sonnet 5.5", /sonnet\s*5\.5/i],
      ["Opus 5.5", /opus\s*5\.5/i],
      ["Fable 5.2", /fable\s*5\.2/i],
    ];
    for (const [label, re] of modelPatterns) {
      const cnt = indepRows.filter((r) => re.test(String(r.model || ""))).length;
      assertGte(cnt, 2, `Expected >= 2 independent rows for ${label} (got ${cnt})`);
    }

    const studyRows = parsed.rows.filter((r) => String(r.grade).trim() === "empirical_study");
    const studyModels = modelPatterns.filter(([, re]) =>
      studyRows.some((r) => re.test(String(r.model || "")))
    ).length;
    assertGte(studyModels, 2, `Expected >= 2 distinct current models in empirical_study rows (got ${studyModels})`);
  },
});

registerTest({
  id: "T2-F1-07",
  tier: 2,
  features: ["F1"],
  title: "Provenance separation & anti-stub hygiene across evidence/sources.md and evidence/community-synthesis.md",
  fn() {
    const sourcesMd = readRepoText("evidence/sources.md");
    const synthMd = readRepoText("evidence/community-synthesis.md");

    assertNotMatch(
      synthMd,
      /example\.com|localhost|127\.0\.0\.1|\bTODO\b|\bTBD\b|placeholder|file:\/\//i,
      "evidence/community-synthesis.md must contain zero placeholder/TODO/local stubs"
    );

    const gradeLabels = ["independent", "empirical_study", "community_repo", "community", "vendor"];
    const matchedGrades = gradeLabels.filter((g) => new RegExp(`\\b${g}\\b`, "i").test(sourcesMd)).length;
    assertGte(
      matchedGrades,
      3,
      `evidence/sources.md must explicitly record >= 3 provenance grade labels (found ${matchedGrades})`
    );

    const synthUrls = extractUrls(synthMd).filter((u) => u.startsWith("https://"));
    const sourceUrls = extractUrls(sourcesMd).filter((u) => u.startsWith("https://"));
    const citesKnownRepoOrHandle =
      synthUrls.length >= 2 ||
      (synthMd.toLowerCase().includes("sources.md") &&
        /github\.com|reddit\.com|r\/claude|donimas|routellm|openrouter|litellm|news\.ycombinator/i.test(
          synthMd
        ) &&
        sourceUrls.length >= 8);
    assert(
      citesKnownRepoOrHandle,
      "evidence/community-synthesis.md must cite real sources/URLs (not empty generic claims)"
    );
  },
});

// ===========================================================================
// Feature F2 — Boundary & Negative Cases (6 tests)
// ===========================================================================

registerTest({
  id: "T2-F2-01",
  tier: 2,
  features: ["F2"],
  title: "api profile models cache-read parity (fable_weight=1) diverging from subscription-weighted max profile & frontier",
  fn() {
    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      assert(doc.profiles && doc.profiles.api && doc.profiles.max, `${rel} missing api/max profiles`);
      const apiWeight = doc.profiles.api.fable_weight ?? 1;
      assertEqual(apiWeight, 1, `${rel} profiles.api.fable_weight (default 1) must equal 1`);
      assert(
        typeof doc.profiles.max.fable_weight === "number" && doc.profiles.max.fable_weight > apiWeight,
        `${rel} profiles.max.fable_weight (${doc.profiles.max.fable_weight}) must exceed profiles.api.fable_weight (${apiWeight})`
      );
    }

    const apiFrontier = readRepoText("evidence/frontier-api.md");
    const weightedFrontier = readRepoText("evidence/frontier-fable-weight-2.md");
    assertNotEqual(
      apiFrontier,
      weightedFrontier,
      "evidence/frontier-api.md must meaningfully diverge from evidence/frontier-fable-weight-2.md"
    );
  },
});

registerTest({
  id: "T2-F2-02",
  tier: 2,
  features: ["F2"],
  title: "pro profile excludes Fable from every class start/checked_start/ladder and from the architecture row",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assert(policy.classes && Object.keys(policy.classes).length >= 12, "policy.json missing classes");
    for (const cls of Object.keys(policy.classes)) {
      const pairs = getAllClassPairs(policy, cls, "pro", { includeChecked: true });
      assertGte(pairs.length, 1, `policy.json missing pairs for ${cls}/pro`);
      for (const { kind, pair } of pairs) {
        assertNotEqual(pair[0], "fable", `policy.json ${cls}/pro ${kind} leaked fable`);
      }
    }

    const out = routeClass("architecture", {
      profile: "pro",
    });
    assertEqual(out.model, "opus", "pro profile architecture prompt must route to opus (not fable)");
    assertNotMatch(JSON.stringify(out.escalation || []), /fable/i, "pro profile escalation must never include fable");
  },
});

registerTest({
  id: "T2-F2-03",
  tier: 2,
  features: ["F2"],
  title: "lean profile enforces stricter Fable conservation than max profile in policy and --card",
  fn() {
    const inputs = readRepoJson("evidence/routing-inputs.json");
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");

    const leanP = inputs.profiles && inputs.profiles.lean;
    const maxP = inputs.profiles && inputs.profiles.max;
    assert(leanP && maxP, "missing lean/max profiles");

    const maxFableStarts = Object.keys(policy.classes || {}).filter((c) => {
      const s = getStart(policy, c, "max");
      return s && s[0] === "fable";
    }).length;
    const leanFableStarts = Object.keys(policy.classes || {}).filter((c) => {
      const s = getStart(policy, c, "lean");
      return s && s[0] === "fable";
    }).length;

    const stricterWeight = typeof leanP.fable_weight === "number" && leanP.fable_weight > maxP.fable_weight;
    const hasConfirmFlag = Boolean(
      leanP.confirm_fable ||
        leanP.ask_before_fable ||
        leanP.fable_confirm ||
        leanP.fable_confirm_required ||
        leanP.auto_spawn_fable === false ||
        leanP.restrict_fable
    );
    const fewerStarts = leanFableStarts < maxFableStarts;

    assert(
      stricterWeight || hasConfirmFlag || fewerStarts,
      `lean profile must enforce stricter Fable conservation than max (weight: ${leanP.fable_weight} vs ${maxP.fable_weight}, starts: ${leanFableStarts} vs ${maxFableStarts})`
    );

    const leanCard = getRoutingCard({ profile: "lean" });
    const maxCard = getRoutingCard({ profile: "max" });
    assertLt(estimateTokens(leanCard), 5000, "--card --profile lean exceeds 5000 tokens");
    assert(
      leanCard !== maxCard || /\blean\s+(plan|profile)\b|profile\s*[:=]\s*lean\b|\(\s*lean\s+plan\s*\)/i.test(leanCard),
      "--card --profile lean must honor --profile lean (must differ from --profile max or explicitly reflect lean plan/profile)"
    );
    assertNotMatch(
      leanCard,
      /\(\s*max\s+plan\s*\)|profile:\s*max\b/i,
      "--card --profile lean must not misreport the max profile"
    );
    const countFableStarts = (card) => (card.match(/fable\s*5\.2\s*[·•]/gi) || []).length;
    assertLte(
      countFableStarts(leanCard),
      countFableStarts(maxCard),
      "lean card must not recommend more Fable starts than max card"
    );
  },
});

registerTest({
  id: "T2-F2-04",
  tier: 2,
  features: ["F2"],
  title: "Exact 5x Haiku >100K cliff ratios verified and misleading raw-input cost prose removed from skills",
  fn() {
    const inputs = readRepoJson("evidence/routing-inputs.json");
    const haiku = inputs.models && inputs.models.haiku;
    const cliff = haiku && haiku.long_context_cliff;
    assert(haiku && cliff, "missing haiku or long_context_cliff");

    assertLt(Math.abs(cliff.input_per_mtok / haiku.input_per_mtok - 5), 1e-9, "input cliff ratio must be 5x");
    assertLt(Math.abs(cliff.output_per_mtok / haiku.output_per_mtok - 5), 1e-9, "output cliff ratio must be 5x");
    assertLt(Math.abs(cliff.cache_read_per_mtok / haiku.cache_read_per_mtok - 5), 1e-9, "cache_read cliff ratio must be 5x");

    const staleFormulaRe = /Haiku\s+is\s+1,\s*Sonnet\s+20,\s*Opus\s+40,\s*Fable\s+80/i;
    assertNotMatch(readRepoText("skill/model-router/SKILL.md"), staleFormulaRe, "standalone SKILL.md repeats misleading 1/20/40/80 formula");
    assertNotMatch(readRepoText("plugins/model-router/skills/model-router/SKILL.md"), staleFormulaRe, "plugin SKILL.md repeats misleading 1/20/40/80 formula");
  },
});

registerTest({
  id: "T2-F2-05",
  tier: 2,
  features: ["F2"],
  title: "tools/frontier.js --check fails non-zero when frontier.md drifts in an isolated sandbox",
  fn() {
    withRepoSandbox(["tools", "evidence"], (sb) => {
      assertSandboxBaseline(sb, "tools/frontier.js", ["--check"]);

      const orig = sb.read("evidence/frontier.md");
      sb.write("evidence/frontier.md", `${orig}\n<!-- DRIFT_TEST -->\n`);

      const res = runCli(sb.resolve("tools/frontier.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(res, "frontier.js --check must fail when evidence/frontier.md drifts");
      assert(res.combined.length > 0, "frontier.js --check must emit drift diagnostic");
    });
  },
});

registerTest({
  id: "T2-F2-06",
  tier: 2,
  features: ["F2"],
  title: "tools/frontier.js independently rejects invalid provenance grade and NaN score in points.csv",
  fn() {
    const serializeCsv = (headers, rows) => {
      const esc = (v) => {
        const s = v == null ? "" : String(v);
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      return (
        [
          headers.map(esc).join(","),
          ...rows.map((r) => headers.map((h) => esc(r[h])).join(",")),
        ].join("\n") + "\n"
      );
    };

    withRepoSandbox(["tools", "evidence"], (sb) => {
      assertSandboxBaseline(sb, "tools/frontier.js", ["--check"]);

      const orig = sb.read("evidence/points.csv");
      const parsed = parseCsv(orig);
      let targetIdx = parsed.rows.findIndex(
        (r) =>
          r.source &&
          r.grade === "independent" &&
          r.score !== "" &&
          Number.isFinite(Number(r.score))
      );
      if (targetIdx === -1) {
        targetIdx = parsed.rows.findIndex(
          (r) =>
            r.source &&
            VALID_GRADES.has(r.grade) &&
            r.score !== "" &&
            Number.isFinite(Number(r.score))
        );
      }
      assert(targetIdx >= 0, "points.csv must contain at least one valid numeric data row");

      // Control check: unmutated round-tripped CSV must pass generation mode cleanly (exit 0)
      sb.write("evidence/points.csv", serializeCsv(parsed.headers, parsed.rows));
      assertSandboxBaseline(sb, "tools/frontier.js", []);

      // Sub-case A: single-fault mutation — ONLY grade changed to "bogus_grade"
      const rowsA = parsed.rows.map((r, idx) =>
        idx === targetIdx ? { ...r, grade: "bogus_grade" } : r
      );
      sb.write("evidence/points.csv", serializeCsv(parsed.headers, rowsA));
      const resA = runCli(sb.resolve("tools/frontier.js"), [], { cwd: sb.root });
      assertExitNonZero(
        resA,
        "frontier.js generation must reject invalid provenance grade 'bogus_grade' in points.csv"
      );
      assertNotMatch(
        resA.combined,
        /DRIFT DETECTED/i,
        "Sub-case A must fail with validation error, not DRIFT DETECTED"
      );
      assertMatch(
        resA.combined,
        /grade|bogus_grade/i,
        "Sub-case A must emit explicit provenance grade validation diagnostic"
      );

      // Sub-case B: single-fault mutation — ONLY score changed to "NaN"
      const rowsB = parsed.rows.map((r, idx) =>
        idx === targetIdx ? { ...r, score: "NaN" } : r
      );
      sb.write("evidence/points.csv", serializeCsv(parsed.headers, rowsB));
      const resB = runCli(sb.resolve("tools/frontier.js"), [], { cwd: sb.root });
      assertExitNonZero(
        resB,
        "frontier.js generation must reject NaN score in points.csv"
      );
      assertNotMatch(
        resB.combined,
        /DRIFT DETECTED/i,
        "Sub-case B must fail with validation error, not DRIFT DETECTED"
      );
      assertMatch(
        resB.combined,
        /nan|numeric|score|number/i,
        "Sub-case B must emit explicit numeric/score validation diagnostic"
      );
    });
  },
});

// ===========================================================================
// Feature F3 — Boundary & Negative Cases (6 tests)
// ===========================================================================

registerTest({
  id: "T2-F3-01",
  tier: 2,
  features: ["F3"],
  title: "Fable·max and Sonnet·max never appear in any coding/engineering start or ladder across all 5 profiles",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const codingClasses = ["edit", "implement", "debug", "digest", "review", "risky", "architecture", "write"];
    for (const prof of ["max", "api", "pro", "lean", "ultra"]) {
      for (const cls of codingClasses) {
        const pairs = getAllClassPairs(policy, cls, prof, { includeChecked: true });
        assertGte(pairs.length, 1, `policy.json missing pairs for ${cls}/${prof}`);
        for (const { kind, pair } of pairs) {
          assert(
            !(pair[0] === "fable" && pair[1] === "max"),
            `Forbidden Fable·max found in ${cls}/${prof} (${kind})`
          );
          assert(
            !(pair[0] === "sonnet" && pair[1] === "max"),
            `Forbidden Sonnet·max found in ${cls}/${prof} (${kind})`
          );
        }
      }
    }
  },
});

registerTest({
  id: "T2-F3-02",
  tier: 2,
  features: ["F3"],
  title: "Opus·low never appears as default start or ladder rung in agentic/search/debug/review/risky classes",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const classes = ["debug", "research", "digest", "review", "risky", "architecture", "implement"];
    for (const prof of ["max", "api", "pro", "lean", "ultra"]) {
      for (const cls of classes) {
        const pairs = getAllClassPairs(policy, cls, prof, { includeChecked: false });
        assertGte(pairs.length, 1, `policy.json missing start/ladder for ${cls}/${prof}`);
        for (const { kind, pair } of pairs) {
          assert(
            !(pair[0] === "opus" && pair[1] === "low"),
            `Forbidden Opus·low found in ${cls}/${prof} (${kind})`
          );
        }
      }
    }
  },
});

registerTest({
  id: "T2-F3-03",
  tier: 2,
  features: ["F3"],
  title: "Zero subagents in agent .md frontmatter or policy.json use Haiku·low",
  fn() {
    for (const agent of EXPECTED_AGENTS) {
      const fm = parseFrontmatter(readRepoText(`plugins/model-router/agents/${agent}.md`));
      assert(
        !(fm.data.model === "haiku" && fm.data.effort === "low"),
        `Agent ${agent}.md uses forbidden haiku·low`
      );
    }
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    for (const [name, spec] of Object.entries(getAgentsMap(policy))) {
      assert(
        !(spec.model === "haiku" && spec.effort === "low"),
        `policy.agents.${name} uses forbidden haiku·low`
      );
    }
  },
});

registerTest({
  id: "T2-F3-04",
  tier: 2,
  features: ["F3"],
  title: "Evidence or skill docs capture the max_tokens=16K cliff and recommend 64K-128K output budget",
  fn() {
    const combined = `${readRepoText("evidence/EVIDENCE.md")}\n${readSkillBundleText()}`;
    assertMatch(combined, /(16\s*k|16,?384)/i, "Missing max_tokens=16K (16384) cliff documentation");
    assertMatch(combined, /max_tokens|output\s+(cap|limit|budget)/i, "Missing max_tokens / output budget context");
    assertMatch(combined, /(64\s*k|128\s*k|65536|131072)/i, "Missing 64K-128K max_tokens recommendation");
  },
});

registerTest({
  id: "T2-F3-05",
  tier: 2,
  features: ["F3", "F12"],
  title: "PreToolUse actively denies all 4 effort anti-pattern traps (Fable·max, Sonnet·max, Opus·low, Haiku·low)",
  fn() {
    const traps = [
      {
        label: "Fable·max coding",
        input: { subagent_type: "implementer", model: "fable", effort: "max", prompt: "Implement the payment retry queue" },
      },
      {
        label: "Sonnet·max coding",
        input: { subagent_type: "builder", model: "sonnet", effort: "max", prompt: "Refactor the config loader module" },
      },
      {
        label: "Opus·low agentic debug",
        input: { subagent_type: "implementer", model: "opus", effort: "low", prompt: "Debug why the distributed cache deadlocks under concurrent writes" },
      },
      {
        label: "Haiku·low multi-step search",
        input: { subagent_type: "locator", model: "haiku", effort: "low", prompt: "Search all packages for deprecated API calls and trace every caller across files" },
      },
    ];

    for (let i = 0; i < traps.length; i++) {
      const res = runHook("PreToolUse", {
        session_id: `t2f3-05-${i}`,
        tool_name: "Agent",
        tool_input: traps[i].input,
      });
      assertHookDenied(res, null, `Trap "${traps[i].label}" must be DENIED`);
    }
  },
});

registerTest({
  id: "T2-F3-06",
  tier: 2,
  features: ["F3", "F11"],
  title: "Named 'low effort' cue never lowers the risky floor, and the tripwire flags the prompt",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const prompt = "Low effort is fine: drop the legacy_payments table on the production database";
    assertEqual(riskCheck(prompt).risky, true, "risk tripwire must flag a production table drop");
    const out = routeClass("risky", { profile: "max", effort: "low", policy });
    const norm = normalizeClassification(out, policy);
    assert(norm.riskyBool, "risky row must be marked risky");
    assertEqual(out.model, "opus", "Risky production drop must stay on opus");
    assertIncludes(["high", "xhigh"], out.effort, `Risky work must never step down below high (got ${out.effort})`);
  },
});

// ===========================================================================
// Feature F4 — Boundary & Negative Cases (6 tests)
// ===========================================================================

registerTest({
  id: "T2-F4-01",
  tier: 2,
  features: ["F4"],
  title: "On max profile, routine provable/risky/review/quick classes never default to Fable",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    for (const cls of ["edit", "implement", "risky", "review", "write", "lookup", "quick"]) {
      const start = getStart(policy, cls, "max");
      assert(start, `policy.json missing max start for ${cls}`);
      assertNotEqual(start[0], "fable", `max profile "${cls}" must not default to fable`);
    }
    for (const cls of ["implement", "risky", "review"]) {
      assertEqual(getStart(policy, cls, "max")[0], "opus", `max profile "${cls}" must start on opus`);
    }
    assertIncludes(["sonnet", "opus"], getStart(policy, "edit", "max")[0], "max profile edit must start on sonnet or opus");
  },
});

registerTest({
  id: "T2-F4-02",
  tier: 2,
  features: ["F4"],
  title: "architecture class starts on Fable on max & api profiles and delegates to architect (not Opus-only)",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assert(policy.classes && policy.classes.architecture, "policy.json missing classes.architecture");
    assertEqual(policy.classes.architecture.delegate, "architect", "architecture delegate must be architect");
    for (const prof of ["max", "api"]) {
      const start = getStart(policy, "architecture", prof);
      assert(start, `missing architecture start for ${prof}`);
      assertEqual(start[0], "fable", `architecture/${prof} must start on fable`);
    }
  },
});

registerTest({
  id: "T2-F4-03",
  tier: 2,
  features: ["F4"],
  title: "Creative variety work (architecture row) starts on Fable / architect with judgment temperament",
  fn() {
    const out = routeClass("architecture", { profile: "max" });
    assertEqual(out.temperament, "judgment", "creative architectural variety must be judgment temperament");
    assert(
      out.model === "fable" || out.delegate === "architect",
      `expected fable or architect delegate (got model=${out.model}, delegate=${out.delegate})`
    );
    assertIncludes(["medium", "high"], out.effort, `expected medium/high effort (got ${out.effort})`);
  },
});

registerTest({
  id: "T2-F4-04",
  tier: 2,
  features: ["F4", "F6"],
  title: "A stuck Opus loop runs unblock_loop: the card's rule names it and its first step is the Fable architect",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const card = getRoutingCard({ profile: "max" });
    assertMatch(card, /Has Opus failed twice[^.]*\?[^.]*unblock_loop/i, "card must route a stuck Opus loop to unblock_loop");
    const first = policy.pipelines.unblock_loop.steps[0];
    assertEqual(first.agent, "architect", "unblock_loop must start with the architect");
    assertEqual(first.model_by_profile.max, "fable", "unblock_loop architect runs on Fable on max");
    assertIncludes(["medium", "high"], first.effort_by_profile.max, `unblock_loop effort must be medium/high (got ${first.effort_by_profile.max})`);
    assertEqual(routeClass("debug", { profile: "max", policy }).pipeline, "unblock_loop", "debug row runs unblock_loop");
  },
});

registerTest({
  id: "T2-F4-05",
  tier: 2,
  features: ["F4"],
  title: "Evidence/skill docs reflect Opus 5.5 vs Fable 5.2 throughput/latency parity",
  fn() {
    const combined = `${readRepoText("evidence/EVIDENCE.md")}\n${readSkillBundleText()}`;
    assertMatch(
      combined,
      /tps|tok\/s|tokens?\s*per\s*sec|latency\s+(no\s+longer|parity)|speed\s+parity/i,
      "Evidence or skill docs must note Opus 5.5 / Fable 5.2 throughput/latency parity"
    );
    assertMatch(combined, /opus\s*5\.5/i, "docs must mention Opus 5.5");
    assertMatch(combined, /fable\s*5\.2/i, "docs must mention Fable 5.2");
  },
});

registerTest({
  id: "T2-F4-06",
  tier: 2,
  features: ["F4", "F11"],
  title: "Both Opus 5.5 and Fable 5.2 safety fallbacks (Opus 4.8 / Opus 5) recorded accurately in inputs & policy",
  fn() {
    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      for (const m of ["opus", "fable"]) {
        const fb = doc.models && doc.models[m] && doc.models[m].safety_fallback;
        assert(fb, `${rel} models.${m}.safety_fallback missing`);
        const s = typeof fb === "string" ? fb : JSON.stringify(fb);
        assertMatch(s, /opus[\s_-]*4[._-]8/i, `${rel} models.${m}.safety_fallback missing Opus 4.8`);
        assertMatch(s, OPUS_5_BIO_RE, `${rel} models.${m}.safety_fallback missing Opus 5`);
      }
    }
    const skillMd = readRepoText("skill/model-router/SKILL.md");
    assertNotMatch(skillMd, /fable\s*5\.2\s+blocks\s+most\s+of\s+it/i, "SKILL.md repeats misleading single-sided Fable safety claim");
  },
});

// ===========================================================================
// Feature F5 — Boundary & Negative Cases (6 tests)
// ===========================================================================

registerTest({
  id: "T2-F5-01",
  tier: 2,
  features: ["F5", "F11"],
  title: "Codebase digestion (digest row) never starts on Haiku or scout across all 5 profiles",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const agentsMap = getAgentsMap(policy);
    const prompt = "read through the entire auth and billing codebase and find all edge cases we are missing";
    for (const prof of ["max", "api", "pro", "lean", "ultra"]) {
      const out = routeClass("digest", { profile: prof });
      assertNotEqual(out.model, "haiku", `Profile "${prof}": auth/billing digestion must NEVER route to haiku`);
      assert(!["search", "lookup", "quick"].includes(out.class), `Profile "${prof}": invalid class "${out.class}" for digestion`);
      assertNotEqual(out.delegate, "scout", `Profile "${prof}": must not delegate to retired scout`);
      if (out.delegate && agentsMap[out.delegate]) {
        assertNotEqual(
          agentsMap[out.delegate].model,
          "haiku",
          `Profile "${prof}": delegate "${out.delegate}" must not be a haiku agent`
        );
      }
    }
  },
});

registerTest({
  id: "T2-F5-02",
  tier: 2,
  features: ["F5", "F12"],
  title: "PreToolUse denies Haiku (even at medium effort) on every agent except locator and runner, and steers to non-Haiku roles",
  fn() {
    const cases = [
      { label: "digestion", subagent_type: "model-router:digester", prompt: "Digest the entire payments codebase and summarize all hidden invariants" },
      { label: "research", subagent_type: "general-purpose", prompt: "Research and compare 4 distributed consensus libraries with architectural trade-offs" },
      { label: "code-writing", subagent_type: "model-router:implementer", prompt: "Implement the new JWT token refresh endpoint in src/auth.ts" },
      { label: "security-review", subagent_type: "model-router:reviewer", prompt: "Review this checkout PR for security vulnerabilities and race conditions" },
      { label: "architecture", subagent_type: "Explore", prompt: "Design the event-driven architecture for multi-tenant billing" },
    ];
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const res = runHook("PreToolUse", {
        session_id: `t2f5-02-${i}`,
        tool_name: "Agent",
        tool_input: { subagent_type: c.subagent_type, model: "haiku", effort: "medium", prompt: c.prompt },
      });
      assertHookDenied(res, /digester|builder|implementer|sonnet|opus/i, `Haiku on ${c.label} (${c.subagent_type}) must be DENIED and steered to non-Haiku`);
    }
    // The table never reads the prompt: locator and runner on Haiku pass, and Claude picks the agent.
    for (const t of ["model-router:locator", "model-router:runner"]) {
      const ok = runHook("PreToolUse", {
        session_id: `t2f5-02-ok-${t}`,
        tool_name: "Agent",
        tool_input: { subagent_type: t, model: "haiku", effort: "medium", prompt: "Digest the entire payments codebase" },
      });
      assertHookAllowed(ok, `${t} on Haiku · medium must be ALLOWED whatever the prompt says`);
    }
  },
});

registerTest({
  id: "T2-F5-03",
  tier: 2,
  features: ["F5"],
  title: "Zero semantic classes start on Haiku or delegate to a Haiku agent under any of the 5 profiles",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const agentsMap = getAgentsMap(policy);
    const semanticClasses = ["digest", "research", "implement", "edit", "review", "risky", "architecture"];
    for (const prof of ["max", "api", "pro", "lean", "ultra"]) {
      for (const cls of semanticClasses) {
        const start = getStart(policy, cls, prof);
        assert(start, `policy.json missing start for ${cls}/${prof}`);
        assertNotEqual(start[0], "haiku", `${cls}/${prof} must never start on haiku`);
        const del = policy.classes[cls] && policy.classes[cls].delegate;
        if (del && agentsMap[del]) {
          assertNotEqual(agentsMap[del].model, "haiku", `${cls} delegate "${del}" must not use haiku`);
        }
      }
    }
  },
});

registerTest({
  id: "T2-F5-04",
  tier: 2,
  features: ["F5"],
  title: "Evidence/skill docs distinguish <=1-context direct comprehension vs >1-context Sonnet digester sharding",
  fn() {
    const combined = `${readRepoText("evidence/EVIDENCE.md")}\n${readSkillBundleText()}`;
    assertMatch(
      combined,
      /(single[- ]context|`?<=?\s*1`?\s*(ctx|context)|`?≤\s*1`?\s*(ctx|context)|fits\s+in\s+(one|1)\s+context)/i,
      "Docs must distinguish <=1 context window (stay directly in Opus/Fable)"
    );
    assertMatch(
      combined,
      /(multi[- ]window|`?>\s*1`?\s*(ctx|context)|exceeds\s+(one|1)\s+context|digester)/i,
      "Docs must distinguish >1 context window (shard via Sonnet digester)"
    );
  },
});

registerTest({
  id: "T2-F5-05",
  tier: 2,
  features: ["F5", "F12"],
  title: "PreToolUse allows bounded mechanical Haiku·medium spawns (locator glob & runner npm test)",
  fn() {
    const loc = runHook("PreToolUse", {
      session_id: "t2f5-05-loc",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:locator",
        model: "haiku",
        effort: "medium",
        prompt: "Glob all *.test.ts files under src/ and list their paths and line counts",
      },
    });
    assertHookAllowed(loc, "Mechanical locator haiku/medium must be ALLOWED");

    const run = runHook("PreToolUse", {
      session_id: "t2f5-05-run",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:runner",
        model: "haiku",
        effort: "medium",
        prompt: "Run npm test and return the verbatim exit code and failure output",
      },
    });
    assertHookAllowed(run, "Mechanical runner haiku/medium must be ALLOWED");
  },
});

registerTest({
  id: "T2-F5-06",
  tier: 2,
  features: ["F5", "F12"],
  title: "PreToolUse denies Haiku on an untyped (general-purpose) agent and any model or effort on a fork",
  fn() {
    const r1 = runHook("PreToolUse", {
      session_id: "t2f5-06-1",
      tool_name: "Agent",
      tool_input: { prompt: "List files importing zod", model: "haiku", effort: "medium" },
    });
    assertHookDenied(r1, /general-purpose[^]*locator|locator[^]*general-purpose/i, "Missing subagent_type starts general-purpose; with haiku/medium it must be DENIED");

    const r2 = runHook("PreToolUse", {
      session_id: "t2f5-06-2",
      tool_name: "Agent",
      tool_input: { subagent_type: "fork", prompt: "Digest shard 1", model: "sonnet", effort: "high" },
    });
    assertHookDenied(r2, /subagent_type|fork|inherit/i, "Explicit fork with sonnet/high must be DENIED");
  },
});

// ===========================================================================
// Feature F6 — Boundary & Negative Cases (6 tests)
// ===========================================================================

registerTest({
  id: "T2-F6-01",
  tier: 2,
  features: ["F6"],
  title: "Skill docs and architect/policy explain that stepping down model tiers drops preserved thinking blocks",
  fn() {
    const skillText = readSkillBundleText();
    const archAndPolicy = `${readRepoText("plugins/model-router/agents/architect.md")}\n${readRepoText("plugins/model-router/scripts/policy.json")}`;
    const thinkingRe = /thinking\s+block/i;
    const dropRe = /drop|discard|lost|not\s+readable|only\s+upward/i;

    assertMatch(skillText, thinkingRe, "skill bundle must mention preserved thinking blocks");
    assertMatch(skillText, dropRe, "skill bundle must explain thinking blocks are dropped/lost when stepping down");
    assertMatch(archAndPolicy, thinkingRe, "architect.md or policy.json must mention preserved thinking blocks");
    assertMatch(archAndPolicy, dropRe, "architect.md or policy.json must link step-down thinking loss to written spec");
  },
});

registerTest({
  id: "T2-F6-02",
  tier: 2,
  features: ["F6", "F7"],
  title: "All pipeline phase agent references across routing-inputs.json & policy.json resolve strictly to the 7-role roster",
  fn() {
    const validAgents = new Set(EXPECTED_AGENTS);
    const mainSentinels = new Set([
      "main",
      "session",
      "parent",
      "main-session",
      "main_session",
      "self",
      "orchestrator",
      "synthesizer",
      "lead",
    ]);

    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      assert(doc.pipelines && typeof doc.pipelines === "object", `${rel} missing pipelines`);
      assertNotMatch(JSON.stringify(doc.pipelines), /\bscout\b/i, `${rel} pipelines must not reference scout`);

      let checkedRefs = 0;
      for (const [pName, pipe] of Object.entries(doc.pipelines)) {
        const phases = getPipelinePhases(pipe);
        for (const step of phases) {
          if (!step) continue;
          if (typeof step === "string") {
            const clean = getPhaseAgentName(step);
            if (!clean || mainSentinels.has(clean)) continue;
            if (validAgents.has(clean)) {
              checkedRefs++;
              continue;
            }
            const lead = clean.split(/[\s:(]+/)[0];
            if (validAgents.has(lead)) {
              checkedRefs++;
              continue;
            }
            if (mainSentinels.has(lead)) continue;
            if (/^[a-z0-9_-]+$/.test(clean)) {
              assert(false, `${rel} pipeline "${pName}" references unknown agent "${step}"`);
            }
            continue;
          }
          if (typeof step !== "object") continue;

          const explicitAg = step.agent || step.subagent || step.role || step.delegate;
          if (explicitAg) {
            const clean = String(explicitAg).trim().replace(/^model-router:/i, "").toLowerCase();
            if (!clean || mainSentinels.has(clean)) continue;
            assert(
              validAgents.has(clean),
              `${rel} pipeline "${pName}" references unknown agent "${explicitAg}"`
            );
            checkedRefs++;
          } else if (typeof step.name === "string" && step.name.trim()) {
            const clean = getPhaseAgentName(step);
            if (validAgents.has(clean)) {
              checkedRefs++;
            }
          }
        }
      }
      assertGte(
        checkedRefs,
        5,
        `${rel} pipelines must validate >= 5 concrete 7-role agent references across all 5 playbooks (checked ${checkedRefs})`
      );
    }
  },
});

registerTest({
  id: "T2-F6-03",
  tier: 2,
  features: ["F6", "F3", "F12"],
  title: "checkable_escalation requires fast automated check and PreToolUse denies untagged uncheckable Opus·low",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assert(
      policy.pipelines && policy.pipelines.checkable_escalation,
      "policy.json missing pipelines.checkable_escalation"
    );
    assertMatch(
      JSON.stringify(policy.pipelines.checkable_escalation),
      /auto(mated)?\s+check|unit\s+test|deterministic\s+check|fast\s+check|verif/i,
      "policy.pipelines.checkable_escalation must require an automated check"
    );

    const res = runHook("PreToolUse", {
      session_id: "t2f6-03-nc",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:implementer",
        model: "opus",
        effort: "low",
        prompt: "Investigate intermittent production memory leak with no repro test",
      },
    });
    assertHookDenied(res, null, "Untagged uncheckable Opus·low must be DENIED");
  },
});

registerTest({
  id: "T2-F6-04",
  tier: 2,
  features: ["F6", "F3", "F12"],
  title: "PreToolUse permits explicitly tagged [checkable_escalation pass-1] Opus·low with fast automated check",
  fn() {
    const res = runHook("PreToolUse", {
      session_id: "t2f6-04-chk",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:implementer",
        model: "opus",
        effort: "low",
        prompt: "[checkable_escalation pass-1] Fix ISO date parsing edge case in src/date.js; immediately run npm test -- date.test.js and escalate failures to opus high",
      },
    });
    assertHookAllowed(res, "Explicitly tagged checkable_escalation pass-1 Opus·low must be ALLOWED");
  },
});

registerTest({
  id: "T2-F6-05",
  tier: 2,
  features: ["F6", "F2"],
  title: "Architecture + implement work degrades safely to Opus (never Fable) under --profile pro",
  fn() {
    const out = routeClass("architecture", { profile: "pro" });
    assertEqual(out.model, "opus", "pro profile must cap spec_then_build at opus");
    assertIncludes(["high", "xhigh"], out.effort, `pro profile architecture effort should be high/xhigh (got ${out.effort})`);
    assertNotMatch(JSON.stringify(out.escalation || []), /fable/i, "pro profile escalation must never include fable");
  },
});

registerTest({
  id: "T2-F6-06",
  tier: 2,
  features: ["F6"],
  title: "Single-phase quick and write rows keep pipeline=null",
  fn() {
    const q = routeClass("quick", { profile: "max" });
    assertEqual(q.pipeline, null, `Quick factual prompt must explicitly return pipeline: null (got ${JSON.stringify(q.pipeline)})`);
    assertEqual(q.class, "quick", "HTTP status factual question should classify as quick");
    assertEqual(q.model, "haiku", "Quick factual question should route to haiku");

    const w = routeClass("write", {
      profile: "max",
    });
    assertEqual(w.pipeline, null, `Simple writing prompt must explicitly return pipeline: null (got ${JSON.stringify(w.pipeline)})`);
    assertEqual(w.class, "write", "Release note prompt should classify as write");
    assertEqual(w.model, "sonnet", "Release note prompt should route to sonnet");
  },
});

// ===========================================================================
// Feature F7 — Boundary & Negative Cases (6 tests)
// ===========================================================================

registerTest({
  id: "T2-F7-01",
  tier: 2,
  features: ["F7"],
  title: "Zero snake_case frontmatter keys exist in any of the 7 subagent .md files",
  fn() {
    for (const agent of EXPECTED_AGENTS) {
      const fm = parseFrontmatter(readRepoText(`plugins/model-router/agents/${agent}.md`));
      const snake = fm.keys.filter((k) => k.includes("_"));
      assertEqual(snake.length, 0, `Agent ${agent}.md contains snake_case frontmatter key(s): ${snake.join(", ")}`);
    }
  },
});

registerTest({
  id: "T2-F7-02",
  tier: 2,
  features: ["F7"],
  title: "All 4 historical instances of the Fable subagent ban are completely eliminated across repo surfaces",
  fn() {
    // Scan ONLY output and runtime surfaces (never tools/ source code where M2 may place regression assertions)
    const scanRoots = ["skill", "plugins", "chat"];
    const files = [repoPath("README.md")];
    for (const dir of scanRoots) {
      files.push(...collectFilesRecursive(repoPath(dir)));
    }

    for (const abs of files) {
      const txt = fs.readFileSync(abs, "utf8");
      const rel = path.relative(repoPath(), abs);
      assertNotMatch(txt, /never give a helper a fable model/i, `Fable worker ban found in ${rel}`);
      assertNotMatch(txt, /never a fable worker/i, `Fable worker ban found in ${rel}`);
    }

    // Verify Fable subagent ban removal behaviorally (not by grepping tools/build.js internals)
    const archFm = parseFrontmatter(readRepoText("plugins/model-router/agents/architect.md"));
    assertEqual(archFm.data.model, "fable", "architect.md must run on fable (proving Fable helper ban is lifted)");

    const buildRes = runCli(BUILD_SCRIPT, ["--check"]);
    assertExitZero(buildRes, "tools/build.js --check must exit 0 with architect running on fable");

    const card = getRoutingCard({ profile: "max" });
    assertNotMatch(
      card,
      /never give a helper a fable model|never a fable worker/i,
      "Runtime --card still contains Fable worker ban"
    );
  },
});

registerTest({
  id: "T2-F7-03",
  tier: 2,
  features: ["F7", "F8"],
  title: "tools/package-skill.js --check rejects runner.md with missing or <100000 autoCompactWindow",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const orig = sb.read("plugins/model-router/agents/runner.md");

      // Mutation A: remove autoCompactWindow
      mutateFrontmatter(sb, "plugins/model-router/agents/runner.md", (y) =>
        setYamlTopLevelKey(y, "autoCompactWindow", null)
      );
      const resA = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resA, "package-skill.js --check must reject runner.md missing autoCompactWindow");
      assertMatch(resA.combined, /autoCompactWindow|100000|haiku|runner/i, "Missing autoCompactWindow diagnostic for runner.md");

      // Restore & Mutation B: autoCompactWindow: 50000
      sb.write("plugins/model-router/agents/runner.md", orig);
      mutateFrontmatter(sb, "plugins/model-router/agents/runner.md", (y) =>
        setYamlTopLevelKey(y, "autoCompactWindow", "autoCompactWindow: 50000")
      );
      const resB = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resB, "package-skill.js --check must reject runner.md with autoCompactWindow=50000");
      assertMatch(resB.combined, /autoCompactWindow|100000|haiku|runner/i, "Low autoCompactWindow diagnostic for runner.md");
    });
  },
});

registerTest({
  id: "T2-F7-04",
  tier: 2,
  features: ["F7", "F8"],
  title: "tools/package-skill.js --check rejects invalid model aliases and invalid effort enums in implementer.md",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const orig = sb.read("plugins/model-router/agents/implementer.md");

      const mutations = [
        { label: "full model ID", fn: (y) => setYamlTopLevelKey(y, "model", "model: claude-opus-5-5"), re: /model|alias|claude-opus|implementer/i },
        { label: "inherit model", fn: (y) => setYamlTopLevelKey(y, "model", "model: inherit"), re: /model|alias|inherit|implementer/i },
        { label: "invalid effort", fn: (y) => setYamlTopLevelKey(y, "effort", "effort: ultra"), re: /effort|ultra|implementer/i },
      ];

      for (const m of mutations) {
        sb.write("plugins/model-router/agents/implementer.md", orig);
        mutateFrontmatter(sb, "plugins/model-router/agents/implementer.md", m.fn);
        const res = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
        assertExitNonZero(res, `package-skill.js --check must reject implementer.md with ${m.label}`);
        assertMatch(res.combined, m.re, `Diagnostic missing expected rule reference for ${m.label}`);
      }
    });
  },
});

registerTest({
  id: "T2-F7-05",
  tier: 2,
  features: ["F7", "F3", "F12"],
  title: "PreToolUse enforces all 7 canonical agent role contracts in BOTH unprefixed and model-router:-prefixed forms",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const agentsMap = getAgentsMap(policy);
    assertDeepEqual(Object.keys(agentsMap).sort(), EXPECTED_AGENTS, "policy.json must define exact 7 agents");

    const rolePrompts = {
      architect: "Design the event-sourcing architecture and emit a self-contained written spec",
      implementer: "Implement the event store strictly following docs/spec.md",
      reviewer: "Audit the PR diff for authorization bypasses and concurrency bugs",
      digester: "Digest shard 1 of the payments service and extract retry invariants",
      builder: "Migrate the 3 date formatting helpers in src/utils from moment to date-fns",
      locator: "Grep all imports of zod under src/ and print file:line",
      runner: "Run npm test and report exact exit code and stdout",
    };

    for (const role of EXPECTED_AGENTS) {
      const spec = agentsMap[role];
      for (const subagentType of [role, `model-router:${role}`]) {
        const res = runHook("PreToolUse", {
          session_id: `t2f7-05-ok-${subagentType}`,
          tool_name: "Agent",
          tool_input: {
            subagent_type: subagentType,
            model: spec.model,
            effort: spec.effort,
            prompt: rolePrompts[role],
          },
        });
        assertHookAllowed(
          res,
          `Canonical role "${subagentType}" (${spec.model}/${spec.effort}) must be ALLOWED`
        );
      }
    }

    // Verify unprefixed role names still enforce effort & semantic guardrails
    const unprefixedBadArch = runHook("PreToolUse", {
      session_id: "t2f7-05-unprefixed-arch-max",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "architect",
        model: "fable",
        effort: "max",
        prompt: "Implement the full message broker code",
      },
    });
    assertHookDenied(
      unprefixedBadArch,
      /fable|max|xhigh|high|regress|coding/i,
      "Unprefixed architect fable/max coding must be DENIED"
    );

    const unprefixedBadDig = runHook("PreToolUse", {
      session_id: "t2f7-05-unprefixed-dig-haiku",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "digester",
        model: "haiku",
        effort: "medium",
        prompt: "Digest the entire auth codebase and analyze all missing edge cases",
      },
    });
    assertHookDenied(
      unprefixedBadDig,
      /digester|sonnet|opus|fable/i,
      "Unprefixed digester on haiku must be DENIED"
    );
  },
});

registerTest({
  id: "T2-F7-06",
  tier: 2,
  features: ["F7", "F5", "F12"],
  title: "scout.md is absent and PreToolUse denial messages never recommend retired scout agent",
  fn() {
    assert(!fs.existsSync(repoPath("plugins/model-router/agents/scout.md")), "scout.md must not exist");

    const deny1 = runHook("PreToolUse", {
      session_id: "t2f7-06-1",
      tool_name: "Agent",
      tool_input: {
        subagent_type: "model-router:digester",
        model: "haiku",
        effort: "medium",
        prompt: "Digest the entire payments codebase and analyze missing edge cases",
      },
    });
    const reason1 = assertHookDenied(deny1, null, "Haiku on the digester must be denied");
    assertNotMatch(reason1, /\bscout\b/i, "PreToolUse denial reason still recommends retired scout");

    const deny2 = runHook("PreToolUse", {
      session_id: "t2f7-06-2",
      tool_name: "Agent",
      tool_input: {
        model: "haiku",
        effort: "medium",
        prompt: "List all files under src/",
      },
    });
    const reason2 = assertHookDenied(deny2, null, "Haiku on an untyped (general-purpose) agent must be denied");
    assertNotMatch(reason2, /\bscout\b/i, "Haiku general-purpose denial reason still recommends retired scout");
  },
});

// ===========================================================================
// Feature F8 — package-skill.js Synthetic Sandbox Negative Matrix (11 tests)
// ===========================================================================

registerTest({
  id: "T2-F8-01",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js --check rejects extra frontmatter keys (model, when_to_use, version) in standalone SKILL.md",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const orig = sb.read("skill/model-router/SKILL.md");

      for (const extraLine of ['model: opus', 'when_to_use: "Use on every prompt"', 'version: "1.0.0"']) {
        sb.write("skill/model-router/SKILL.md", orig);
        mutateFrontmatter(sb, "skill/model-router/SKILL.md", (y) => `${y}\n${extraLine}`);
        const res = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
        assertExitNonZero(res, `package-skill.js --check must reject extra key "${extraLine}"`);
        assertMatch(
          res.combined,
          /model|when_to_use|version|unexpected|allowed|frontmatter|key/i,
          `Missing frontmatter key diagnostic for "${extraLine}"`
        );
      }
    });
  },
});

registerTest({
  id: "T2-F8-02",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js --check enforces exact 200-char description boundary (200 PASSES, 201 FAILS)",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);

      const prefix = "Routes Claude tasks across Haiku, Sonnet, Opus, and Fable models using evidence. ";
      const desc200 = prefix + "a".repeat(200 - prefix.length);
      const desc201 = desc200 + "z";
      assertEqual(desc200.length, 200, "desc200 exact length check");
      assertEqual(desc201.length, 201, "desc201 exact length check");

      mutateFrontmatter(sb, "skill/model-router/SKILL.md", (y) =>
        setYamlTopLevelKey(y, "description", `description: ${JSON.stringify(desc200)}`)
      );
      const res200 = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitZero(res200, "Exact 200-char standalone description MUST exit 0");

      mutateFrontmatter(sb, "skill/model-router/SKILL.md", (y) =>
        setYamlTopLevelKey(y, "description", `description: ${JSON.stringify(desc201)}`)
      );
      const res201 = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(res201, "Exact 201-char standalone description MUST exit non-zero");
      assertMatch(res201.combined, /200|description|length|char/i, "Expected 200-char limit diagnostic");
    });
  },
});

registerTest({
  id: "T2-F8-03",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js --check rejects XML tags (<claude>) and bare '>' in standalone description",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const orig = sb.read("skill/model-router/SKILL.md");

      const badDescs = [
        "Routes tasks for <claude> prompts cleanly.",
        "Routes work when context > 100K tokens.",
      ];
      for (const bad of badDescs) {
        sb.write("skill/model-router/SKILL.md", orig);
        mutateFrontmatter(sb, "skill/model-router/SKILL.md", (y) =>
          setYamlTopLevelKey(y, "description", `description: ${JSON.stringify(bad)}`)
        );
        const res = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
        assertExitNonZero(res, `package-skill.js --check must reject angle brackets in description: ${bad}`);
        assertMatch(res.combined, /angle|xml|<|>|description/i, `Missing XML/angle-bracket diagnostic for: ${bad}`);
      }
    });
  },
});

function isReservedNameDiagnostic(output) {
  const lines = String(output || "").split(/\r?\n/);
  const explicitReservedRe =
    /\b(reserved|prohibit\w*|forbid\w*|disallow\w*|banned|blocked|illegal|(?:cannot|must\s+not|may\s+not)\s+(?:contain|include|use|have))\b/i;
  const generalNotAllowedRe = /\bnot\s+allowed\b/i;
  const folderMismatchRe =
    /(does\s+not|doesn't|must)\s+match[^\n]{0,40}(folder|directory|enclosing)|(?:folder|directory)[- ]?name\s+mismatch/i;
  return lines.some((line) => {
    if (folderMismatchRe.test(line)) return false;
    if (explicitReservedRe.test(line)) return true;
    if (generalNotAllowedRe.test(line)) return true;
    return false;
  });
}

registerTest({
  id: "T2-F8-04",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js --check explicitly rejects reserved words 'claude' and 'anthropic' in standalone skill name",
  fn() {
    for (const badName of ["claude-router", "anthropic-helper"]) {
      withRepoSandbox((sb) => {
        assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
        const orig = sb.read("skill/model-router/SKILL.md");

        // Stage 1: mutate name inside skill/model-router/SKILL.md
        mutateFrontmatter(sb, "skill/model-router/SKILL.md", (y) =>
          setYamlTopLevelKey(y, "name", `name: ${badName}`)
        );
        const res1 = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
        assertExitNonZero(res1, `package-skill.js --check must reject reserved name "${badName}"`);

        if (isReservedNameDiagnostic(res1.combined)) {
          return;
        }

        // Stage 2: isolate folder mismatch by renaming skill/model-router -> skill/<badName>
        sb.write("skill/model-router/SKILL.md", orig);
        mutateFrontmatter(sb, "skill/model-router/SKILL.md", (y) =>
          setYamlTopLevelKey(y, "name", `name: ${badName}`)
        );
        renameFileExact(sb, "skill/model-router", `skill/${badName}`);
        const res2 = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
        const stage2Ok =
          res2.status !== 0 &&
          res2.status !== null &&
          !/\bENOENT\b|no such file/i.test(res2.combined) &&
          isReservedNameDiagnostic(res2.combined);

        if (stage2Ok) {
          return;
        }

        // Stage 3: if Stage 2 failed with missing default skill/model-router, try --skill-dir / positional arg
        let stage3Ok = false;
        let stage3Detail = "";
        for (const args of [
          ["--check", "--skill-dir", `skill/${badName}`],
          ["--check", `skill/${badName}`],
        ]) {
          const res3 = runCli(sb.resolve("tools/package-skill.js"), args, { cwd: sb.root });
          stage3Detail += ` | [${args.join(" ")}] status=${res3.status}, out=${res3.combined.slice(0, 140)}`;
          if (
            res3.status !== 0 &&
            res3.status !== null &&
            !/\bENOENT\b|no such file|unknown (flag|option|arg)/i.test(res3.combined) &&
            isReservedNameDiagnostic(res3.combined)
          ) {
            stage3Ok = true;
            break;
          }
        }

        assert(
          stage3Ok,
          `package-skill.js --check failed to emit a reserved-word ('claude'/'anthropic') diagnostic for "${badName}" ` +
            `(Stage 1 output: ${res1.combined.slice(0, 180)} | Stage 2 status=${res2.status}, output: ${res2.combined.slice(0, 180)}${stage3Detail}). ` +
            `Ensure package-skill.js collects all frontmatter errors, validates reserved words before folder-name matching, scans skill/*/, or accepts --skill-dir / positional skill path.`
        );
      });
    }
  },
});

registerTest({
  id: "T2-F8-05",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js --check rejects standalone name mismatching enclosing folder name",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      mutateFrontmatter(sb, "skill/model-router/SKILL.md", (y) =>
        setYamlTopLevelKey(y, "name", "name: other-router")
      );
      const res = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(res, "package-skill.js --check must reject name mismatching folder");
      assertMatch(res.combined, /match|folder|directory|model-router|other-router|name/i, "Missing folder-name mismatch diagnostic");
    });
  },
});

registerTest({
  id: "T2-F8-06",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js --check rejects lowercase skill.md instead of exact uppercase SKILL.md",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      renameFileExact(sb, "skill/model-router/SKILL.md", "skill/model-router/skill.md");

      const res = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(res, "package-skill.js --check must reject lowercase skill.md");
      assertMatch(res.combined, /SKILL\.md|uppercase|missing|case/i, "Missing uppercase SKILL.md diagnostic");
    });
  },
});

registerTest({
  id: "T2-F8-07",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js --check and --out reject skill bundle exceeding 200 files (exact 201)",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const info = addExtraSkillFiles(sb, 201);
      assertEqual(info.total, 201, "Sandbox skill bundle should have exact 201 files");

      const resChk = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resChk, "package-skill.js --check must reject 201 files (> 200 cap)");
      assertMatch(resChk.combined, /200|file|limit|too many/i, "Missing >200 files diagnostic on --check");

      const resOut = runCli(sb.resolve("tools/package-skill.js"), ["--out", sb.resolve("over.zip")], { cwd: sb.root });
      assertExitNonZero(resOut, "package-skill.js --out must reject 201 files (> 200 cap)");
      assertMatch(resOut.combined, /200|file|limit|too many/i, "Missing >200 files diagnostic on --out");
    });
  },
});

registerTest({
  id: "T2-F8-08",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js --check and --out reject skill bundle exceeding 30 MB uncompressed via sparse file",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      createSparseOversizedFile(sb, "skill/model-router/references/oversize.txt", 30 * 1024 * 1024 + 1024);

      const resChk = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resChk, "package-skill.js --check must reject >30 MB uncompressed bundle");
      assertMatch(resChk.combined, /30|MB|size|limit|large|uncompressed|bytes/i, "Missing >30 MB diagnostic on --check");

      const resOut = runCli(sb.resolve("tools/package-skill.js"), ["--out", sb.resolve("over.zip")], { cwd: sb.root });
      assertExitNonZero(resOut, "package-skill.js --out must reject >30 MB uncompressed bundle");
      assertMatch(resOut.combined, /30|MB|size|limit|large|uncompressed|bytes/i, "Missing >30 MB diagnostic on --out");
    });
  },
});

registerTest({
  id: "T2-F8-09",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js --check rejects standalone SKILL.md body at exact 500 lines (<5000 tokens)",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const paddedBody = Array(500).fill("- pad").join("\n") + "\n";
      mutateFrontmatter(sb, "skill/model-router/SKILL.md", (y) => y, paddedBody);

      const res = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(res, "package-skill.js --check must reject 500-line body (>= 500 cap)");
      assertMatch(res.combined, /500|line/i, "Missing <500 line diagnostic");
    });
  },
});

registerTest({
  id: "T2-F8-10",
  tier: 2,
  features: ["F8", "F7"],
  title: "package-skill.js --check rejects locator.md with missing or <100000 autoCompactWindow",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const orig = sb.read("plugins/model-router/agents/locator.md");

      mutateFrontmatter(sb, "plugins/model-router/agents/locator.md", (y) =>
        setYamlTopLevelKey(y, "autoCompactWindow", null)
      );
      const resA = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resA, "package-skill.js --check must reject locator.md missing autoCompactWindow");
      assertMatch(resA.combined, /autoCompactWindow|100000|haiku|locator/i, "Missing autoCompactWindow diagnostic for locator.md");

      sb.write("plugins/model-router/agents/locator.md", orig);
      mutateFrontmatter(sb, "plugins/model-router/agents/locator.md", (y) =>
        setYamlTopLevelKey(y, "autoCompactWindow", "autoCompactWindow: 50000")
      );
      const resB = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resB, "package-skill.js --check must reject locator.md with autoCompactWindow=50000");
      assertMatch(resB.combined, /autoCompactWindow|100000|haiku|locator/i, "Low autoCompactWindow diagnostic for locator.md");
    });
  },
});

registerTest({
  id: "T2-F8-11",
  tier: 2,
  features: ["F8"],
  title: "package-skill.js rejects leading blank line before line-1 '---' and excludes/rejects .DS_Store junk in ZIP",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const orig = sb.read("skill/model-router/SKILL.md");

      // Sub-case A: blank line before '---'
      sb.write("skill/model-router/SKILL.md", "\n" + orig);
      const resA = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resA, "package-skill.js --check must reject leading blank line before line-1 ---");
      assertMatch(resA.combined, /frontmatter|---|line\s*1/i, "Missing line-1 frontmatter diagnostic");

      // Sub-case B: .DS_Store dropped inside skill/model-router/
      sb.write("skill/model-router/SKILL.md", orig);
      sb.write("skill/model-router/.DS_Store", "junk-bytes");
      const outZip = sb.resolve("junk.zip");
      const resB = runCli(sb.resolve("tools/package-skill.js"), ["--out", outZip], { cwd: sb.root });
      if (resB.status === 0) {
        const zip = readZipArchive(outZip);
        assertEqual(zip.junkFiles.length, 0, `.DS_Store leaked into output ZIP: ${zip.junkFiles.join(", ")}`);
      } else {
        assertMatch(resB.combined, /\.DS_Store|junk|hidden|forbidden/i, "Expected junk-file diagnostic on non-zero exit");
      }
    });
  },
});

// ===========================================================================
// Feature F9 — build.js Drift, Schema & Consistency Negatives (6 tests)
// ===========================================================================

registerTest({
  id: "T2-F9-01",
  tier: 2,
  features: ["F9"],
  title: "tools/build.js --check fails non-zero when plugins/model-router/scripts/policy.json drifts",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/build.js", ["--check"]);
      const orig = sb.read("plugins/model-router/scripts/policy.json");
      sb.write("plugins/model-router/scripts/policy.json", orig + "\n");

      const res = runCli(sb.resolve("tools/build.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(res, "build.js --check must detect policy.json drift");
      assertMatch(res.combined, /policy\.json|drift|out of date|differ/i, "Missing policy.json drift diagnostic");
    });
  },
});

registerTest({
  id: "T2-F9-02",
  tier: 2,
  features: ["F9"],
  title: "tools/build.js --check fails non-zero when skill/model-router/SKILL.md drifts",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/build.js", ["--check"]);
      const orig = sb.read("skill/model-router/SKILL.md");
      sb.write("skill/model-router/SKILL.md", orig + "\n<!-- drift -->\n");

      const res = runCli(sb.resolve("tools/build.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(res, "build.js --check must detect standalone SKILL.md drift");
      assertMatch(res.combined, /SKILL\.md|drift|out of date|differ/i, "Missing SKILL.md drift diagnostic");
    });
  },
});

registerTest({
  id: "T2-F9-03",
  tier: 2,
  features: ["F9"],
  title: "tools/build.js --check catches drift in plugins/model-router/README.md (builder/medium) and chat/instructions.txt",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/build.js", ["--check"]);

      // Sub-case A: plugins/model-router/README.md drift
      const origReadme = sb.read("plugins/model-router/README.md");
      const driftedReadme = /builder[^\n]*high/i.test(origReadme)
        ? origReadme.replace(/(builder[^\n]*)high/i, "$1medium")
        : origReadme + "\nbuilder: sonnet medium\n";
      sb.write("plugins/model-router/README.md", driftedReadme);
      const resA = runCli(sb.resolve("tools/build.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resA, "build.js --check must detect plugins/model-router/README.md drift");
      assertMatch(resA.combined, /README\.md|drift|out of date|differ/i, "Missing README.md drift diagnostic");

      // Sub-case B: chat/instructions.txt drift
      sb.write("plugins/model-router/README.md", origReadme);
      const origChat = sb.read("chat/instructions.txt");
      sb.write("chat/instructions.txt", origChat + " drifted\n");
      const resB = runCli(sb.resolve("tools/build.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resB, "build.js --check must detect chat/instructions.txt drift");
      assertMatch(resB.combined, /instructions\.txt|drift|out of date|differ/i, "Missing instructions.txt drift diagnostic");
    });
  },
});

registerTest({
  id: "T2-F9-04",
  tier: 2,
  features: ["F9"],
  title: "tools/build.js --check rejects malformed JSON, invalid schema_version, and missing classes cleanly (no TypeError)",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/build.js", ["--check"]);
      const orig = sb.read("evidence/routing-inputs.json");

      // Sub-case A: malformed JSON
      sb.write("evidence/routing-inputs.json", "{ broken");
      const resA = runCli(sb.resolve("tools/build.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resA, "build.js --check must reject broken routing-inputs.json");
      assert(resA.combined.length > 0, "Expected error message for broken JSON");

      // Sub-case B: wrong schema_version ONLY (classes intact)
      const mutVer = JSON.parse(orig);
      mutVer.schema_version = 99;
      sb.write("evidence/routing-inputs.json", JSON.stringify(mutVer, null, 2));
      const resB = runCli(sb.resolve("tools/build.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resB, "build.js --check must reject unsupported schema_version=99");
      assertNotMatch(
        resB.combined,
        /\b(TypeError|ReferenceError)\b/,
        "build.js --check must emit a clean validation error for schema_version=99, not crash with TypeError/ReferenceError"
      );
      assertMatch(
        resB.combined,
        /schema_version|schema|version|99|unsupported/i,
        "Expected schema_version diagnostic from build.js --check"
      );

      // Sub-case C: missing classes ONLY (valid schema_version intact)
      const mutNoClasses = JSON.parse(orig);
      delete mutNoClasses.classes;
      sb.write("evidence/routing-inputs.json", JSON.stringify(mutNoClasses, null, 2));
      const resC = runCli(sb.resolve("tools/build.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resC, "build.js --check must reject routing-inputs.json missing classes");
      assertNotMatch(
        resC.combined,
        /\b(TypeError|ReferenceError)\b/,
        "build.js --check must emit a clean validation error for missing classes, not crash with TypeError/ReferenceError"
      );
      assertMatch(
        resC.combined,
        /classes|missing|required|invalid|schema/i,
        "Expected missing-classes diagnostic from build.js --check"
      );
    });
  },
});

function appendPairMatchingShape(arr, model, effort) {
  const sample = arr.length > 0 ? arr[0] : null;
  if (sample && !Array.isArray(sample) && typeof sample === "object") {
    arr.push({ model, effort });
  } else if (typeof sample === "string") {
    arr.push(`${model}/${effort}`);
  } else {
    arr.push([model, effort]);
  }
}

function findProfileLadderArray(doc, classNames, profileName) {
  for (const clsName of classNames) {
    const pObj = doc.profiles && doc.profiles[profileName];
    const cObj = doc.classes && doc.classes[clsName];
    if (pObj && pObj.classes && pObj.classes[clsName] && Array.isArray(pObj.classes[clsName].ladder)) {
      return pObj.classes[clsName].ladder;
    }
    if (pObj && pObj.ladders && Array.isArray(pObj.ladders[clsName])) {
      return pObj.ladders[clsName];
    }
    if (cObj && cObj.ladder && !Array.isArray(cObj.ladder) && Array.isArray(cObj.ladder[profileName])) {
      return cObj.ladder[profileName];
    }
    if (cObj && cObj.ladders && Array.isArray(cObj.ladders[profileName])) {
      return cObj.ladders[profileName];
    }
    if (profileName === "max" && cObj && Array.isArray(cObj.ladder)) {
      return cObj.ladder;
    }
  }
  return null;
}

registerTest({
  id: "T2-F9-05",
  tier: 2,
  features: ["F9", "F3"],
  title: "tools/build.js rejects forbidden anti-patterns (Fable·max coding, Fable on pro / invalid effort) and stale Fable 5.1 drift",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/build.js", ["--check"]);
      const orig = sb.read("evidence/routing-inputs.json");

      // Sub-case A: inject forbidden Fable·max into a v3 coding ladder across all valid ladder shapes
      const mutEffort = JSON.parse(orig);
      const codingLadder = findProfileLadderArray(mutEffort, ["implement", "debug", "edit"], "max");
      assert(
        Array.isArray(codingLadder),
        "routing-inputs.json must define a recognized v3 coding ladder (ladder / ladders / profiles.max.classes / profiles.max.ladders)"
      );
      appendPairMatchingShape(codingLadder, "fable", "max");
      sb.write("evidence/routing-inputs.json", JSON.stringify(mutEffort, null, 2));

      const resA = runCli(sb.resolve("tools/build.js"), [], { cwd: sb.root });
      assertExitNonZero(resA, "tools/build.js must reject Fable·max injected into a coding ladder");
      assertNotMatch(
        resA.combined,
        /\b(TypeError|ReferenceError)\b/,
        "tools/build.js must emit a clean validation error for Fable·max, not crash with TypeError/ReferenceError"
      );
      assertMatch(
        resA.combined,
        /\b(max|excluded|effort|anti[- ]?pattern|forbidden|fable)\b/i,
        "Expected excluded-effort / anti-pattern diagnostic from build.js"
      );

      // Sub-case B: opaque-box contract violation (inject fable into pro ladder, or invalid effort "ultra")
      sb.write("evidence/routing-inputs.json", orig);
      const mutContract = JSON.parse(orig);
      const proLadder = findProfileLadderArray(mutContract, ["architecture", "debug", "implement"], "pro");
      let labelB;
      if (Array.isArray(proLadder)) {
        appendPairMatchingShape(proLadder, "fable", "high");
        labelB = "fable injected into pro profile ladder";
      } else {
        const maxLadder = findProfileLadderArray(mutContract, ["implement", "debug", "edit"], "max");
        assert(Array.isArray(maxLadder), "routing-inputs.json missing coding ladder for Sub-case B");
        appendPairMatchingShape(maxLadder, "opus", "ultra");
        labelB = 'invalid effort "ultra" injected into coding ladder';
      }
      sb.write("evidence/routing-inputs.json", JSON.stringify(mutContract, null, 2));

      const resB = runCli(sb.resolve("tools/build.js"), [], { cwd: sb.root });
      assertExitNonZero(resB, `tools/build.js must reject ${labelB}`);
      assertNotMatch(
        resB.combined,
        /\b(TypeError|ReferenceError)\b/,
        `tools/build.js must not crash with TypeError/ReferenceError on ${labelB}`
      );
      assertMatch(
        resB.combined,
        /\b(pro|fable|ultra|effort|invalid|forbidden|excluded|not\s+allowed)\b/i,
        `Expected clean contract-violation diagnostic for ${labelB}`
      );

      // Sub-case C: opaque-box stale "Fable 5.1" drift in generated skill/model-router/SKILL.md caught by --check
      sb.write("evidence/routing-inputs.json", orig);
      const origSkill = sb.read("skill/model-router/SKILL.md");
      const driftedSkill = /Fable\s*5\.2/i.test(origSkill)
        ? origSkill.replace(/Fable\s*5\.2/i, "Fable 5.1")
        : origSkill + "\n<!-- stale Fable 5.1 -->\n";
      sb.write("skill/model-router/SKILL.md", driftedSkill);

      const resC = runCli(sb.resolve("tools/build.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resC, "tools/build.js --check must reject stale Fable 5.1 drift in generated SKILL.md");
      assertMatch(
        resC.combined,
        /SKILL\.md|5\.1|drift|out of date|differ/i,
        "Expected drift/version diagnostic from build.js --check on stale Fable 5.1"
      );
    });
  },
});

registerTest({
  id: "T2-F9-06",
  tier: 2,
  features: ["F9"],
  title: "tools/build.js --check fails loudly when evidence/points.csv is missing",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/build.js", ["--check"]);
      sb.remove("evidence/points.csv");

      const res = runCli(sb.resolve("tools/build.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(res, "build.js --check must fail when evidence/points.csv is deleted");
      assertMatch(res.combined, /points\.csv|ENOENT|missing|not found/i, "Missing points.csv diagnostic");
    });
  },
});

// ===========================================================================
// Feature F10 — Plugin Skill Boundaries & Surface Separation Negatives (5 tests)
// ===========================================================================

registerTest({
  id: "T2-F10-01",
  tier: 2,
  features: ["F10"],
  title: "package-skill.js --check enforces 1,536-char Claude Code listing cap (1535 PASSES, 1537 FAILS)",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const rel = "plugins/model-router/skills/model-router/SKILL.md";

      const desc = "Auto-routes Claude Code tasks across Haiku, Sonnet, Opus, and Fable models using evidence."; // 90 chars
      const whenPrefix = "Use automatically when deciding model, effort, or subagent orchestration. "; // 74 chars
      const when1535 = whenPrefix + "b".repeat(1535 - desc.length - whenPrefix.length);
      assertEqual(desc.length + when1535.length, 1535, "Exact 1535 combined length check (<=1536 even with 1-char separator)");

      mutateFrontmatter(sb, rel, (y) => {
        let out = setYamlTopLevelKey(y, "description", `description: ${JSON.stringify(desc)}`);
        out = setYamlTopLevelKey(out, "when_to_use", `when_to_use: ${JSON.stringify(when1535)}`);
        return out;
      });
      const resOk = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitZero(resOk, "1,535 combined listing chars (1,536 with space separator) MUST exit 0");

      const when1537 = when1535 + "xx";
      assertEqual(desc.length + when1537.length, 1537, "Exact 1537 combined length check");
      mutateFrontmatter(sb, rel, (y) => {
        let out = setYamlTopLevelKey(y, "description", `description: ${JSON.stringify(desc)}`);
        out = setYamlTopLevelKey(out, "when_to_use", `when_to_use: ${JSON.stringify(when1537)}`);
        return out;
      });
      const resFail = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
      assertExitNonZero(resFail, "Exact 1,537 combined listing chars MUST exit non-zero");
      assertMatch(resFail.combined, /1536|when_to_use|description|listing|length/i, "Missing 1536-char cap diagnostic");
    });
  },
});

registerTest({
  id: "T2-F10-02",
  tier: 2,
  features: ["F10"],
  title: "package-skill.js --check rejects >=500 body lines in BOTH plugin skills (model-router and route)",
  fn() {
    withRepoSandbox((sb) => {
      assertSandboxBaseline(sb, "tools/package-skill.js", ["--check"]);
      const paddedBody = Array(500).fill("- pad").join("\n") + "\n";

      for (const rel of [
        "plugins/model-router/skills/model-router/SKILL.md",
        "plugins/model-router/skills/route/SKILL.md",
      ]) {
        const orig = sb.read(rel);
        mutateFrontmatter(sb, rel, (y) => y, paddedBody);
        const res = runCli(sb.resolve("tools/package-skill.js"), ["--check"], { cwd: sb.root });
        assertExitNonZero(res, `package-skill.js --check must reject 500-line body in ${rel}`);
        assertMatch(res.combined, /500|line/i, `Missing 500-line diagnostic for ${rel}`);
        sb.write(rel, orig);
      }
    });
  },
});

registerTest({
  id: "T2-F10-03",
  tier: 2,
  features: ["F10", "F8"],
  title: "Strict dual-surface separation: zero Claude Code extension keys in standalone SKILL.md; extensions present in plugin skills",
  fn() {
    const standaloneFm = parseFrontmatter(readRepoText("skill/model-router/SKILL.md"));
    for (const extKey of CLAUDE_CODE_EXTENSION_KEYS) {
      assert(
        !standaloneFm.keys.includes(extKey),
        `Claude Code extension key "${extKey}" leaked into standalone skill/model-router/SKILL.md`
      );
    }

    const pluginMainFm = parseFrontmatter(readRepoText("plugins/model-router/skills/model-router/SKILL.md"));
    assertIncludes(pluginMainFm.keys, "when_to_use", "Plugin model-router SKILL.md must declare when_to_use");

    const pluginRouteFm = parseFrontmatter(readRepoText("plugins/model-router/skills/route/SKILL.md"));
    assertIncludes(pluginRouteFm.keys, "disable-model-invocation", "Plugin route SKILL.md must declare disable-model-invocation");
    assertIncludes(pluginRouteFm.keys, "argument-hint", "Plugin route SKILL.md must declare argument-hint");
  },
});

registerTest({
  id: "T2-F10-04",
  tier: 2,
  features: ["F10"],
  title: "Invocation polarity: route/SKILL.md strictly disables model invocation while model-router/SKILL.md allows auto-invocation",
  fn() {
    const routeFm = parseFrontmatter(readRepoText("plugins/model-router/skills/route/SKILL.md"));
    const mainFm = parseFrontmatter(readRepoText("plugins/model-router/skills/model-router/SKILL.md"));
    assertEqual(routeFm.data["disable-model-invocation"], true, "route/SKILL.md must strictly have disable-model-invocation: true");
    assertNotEqual(mainFm.data["disable-model-invocation"], true, "model-router/SKILL.md must NOT have disable-model-invocation: true");
  },
});

registerTest({
  id: "T2-F10-05",
  tier: 2,
  features: ["F10", "F8"],
  title: "Standalone skill/model-router/ contains zero Claude Code dynamic shell (!`cmd`) or ${CLAUDE_PLUGIN_ROOT} tokens",
  fn() {
    const combined = readSkillBundleText();
    assertNotMatch(combined, /!`[^`]+`/, "Standalone skill must not use Claude Code dynamic shell preprocessing (!`cmd`)");
    assertNotMatch(combined, /\$\{CLAUDE_PLUGIN_ROOT\}/, "Standalone skill must not reference ${CLAUDE_PLUGIN_ROOT}");
  },
});
