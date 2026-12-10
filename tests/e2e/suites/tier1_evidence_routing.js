"use strict";

const fs = require("fs");
const path = require("path");

const {
  FRONTIER_SCRIPT,
  registerTest,
  assert,
  assertEqual,
  assertNotEqual,
  assertDeepEqual,
  assertIncludes,
  assertMatch,
  assertNotMatch,
  assertGte,
  assertLt,
  assertExitZero,
  normalizeModelName,
  normalizePair,
  getStart,
  getLadder,
  profileAllowsModel,
  getAgentsMap,
  getPipelinePhases,
  getPhaseAgentName,
  repoPath,
  readRepoText,
  readRepoJson,
  sha256File,
  readSkillBundleText,
  buildEvidenceLedger,
  citationResolvesInLedger,
  assertNoActiveWorkersDoTheRest,
  runCli,
  getRoutingCard,
  routeClass,
} = require("../lib/harness");

const {
  CSV_EXPECTED_HEADER,
  VALID_GRADES,
  parseCsv,
  parseFrontmatter,
  parseToolList,
  assertAgentReadOnly,
  extractUrls,
  sourceResolvesInSourcesMd,
  extractMarkdownSection,
} = require("../lib/validators");

function serialize(val) {
  return typeof val === "string" ? val : JSON.stringify(val || "");
}

// ===========================================================================
// Feature F1 — Multi-Source Benchmark Aggregation & Citation Ledger (7 tests)
// ===========================================================================

registerTest({
  id: "T1-F1-01",
  tier: 1,
  features: ["F1"],
  title: "points.csv uses 12-col v3 header, >=50 rows, and covers all 4 current Claude models",
  fn() {
    const csvText = readRepoText("evidence/points.csv");
    const parsed = parseCsv(csvText);
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv header mismatch");
    assertGte(parsed.rows.length, 50, "points.csv row count must be >= 50");

    const models = parsed.rows.map((r) => String(r.model || ""));
    assert(models.some((m) => /haiku\s*5\.5/i.test(m)), "points.csv missing Haiku 5.5 rows");
    assert(models.some((m) => /sonnet\s*5\.5/i.test(m)), "points.csv missing Sonnet 5.5 rows");
    assert(models.some((m) => /opus\s*5\.5/i.test(m)), "points.csv missing Opus 5.5 rows");
    assert(models.some((m) => /fable\s*5\.2/i.test(m)), "points.csv missing Fable 5.2 rows");
  },
});

registerTest({
  id: "T1-F1-02",
  tier: 1,
  features: ["F1"],
  title: "Every points.csv row has valid 5-grade provenance enum and non-empty identity fields",
  fn() {
    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv header must be 12-column v3");
    assertGte(parsed.rows.length, 1, "points.csv must have data rows");

    for (const row of parsed.rows) {
      const grade = String(row.grade || "").trim();
      assert(
        VALID_GRADES.has(grade),
        `points.csv line ${row._line}: invalid grade "${grade}" (allowed: ${Array.from(VALID_GRADES).join(", ")})`
      );
      for (const col of ["source", "benchmark", "metric", "model"]) {
        assert(
          String(row[col] || "").trim().length > 0,
          `points.csv line ${row._line}: column "${col}" must be non-empty`
        );
      }
    }
  },
});

registerTest({
  id: "T1-F1-03",
  tier: 1,
  features: ["F1"],
  title: "points.csv achieves multi-category provenance diversity (independent>=20, empirical>=5, community+repo>=5, >=3 non-vendor grades, <85% vendor, >=3 ecosystems)",
  fn() {
    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv must use v3 header");

    const indepRows = parsed.rows.filter((r) => String(r.grade).trim() === "independent");
    const studyRows = parsed.rows.filter((r) => String(r.grade).trim() === "empirical_study");
    const repoRows = parsed.rows.filter((r) => String(r.grade).trim() === "community_repo");
    const commRows = parsed.rows.filter((r) => String(r.grade).trim() === "community");
    const vendorRows = parsed.rows.filter((r) => String(r.grade).trim() === "vendor");

    assertGte(indepRows.length, 20, "independent row count must be >= 20");
    assertGte(studyRows.length, 5, "empirical_study row count must be >= 5");
    assertGte(
      repoRows.length + commRows.length,
      5,
      `combined (community_repo + community) row count must be >= 5 (got ${repoRows.length} + ${commRows.length})`
    );

    const nonVendorGrades = new Set(
      parsed.rows
        .map((r) => String(r.grade || "").trim())
        .filter((g) => g !== "vendor" && VALID_GRADES.has(g))
    );
    assertGte(
      nonVendorGrades.size,
      3,
      `expected >= 3 distinct non-vendor grades in points.csv (found: ${Array.from(nonVendorGrades).join(", ")})`
    );

    assertLt(
      vendorRows.length / parsed.rows.length,
      0.85,
      `vendor rows (${vendorRows.length}/${parsed.rows.length}) must be < 85% of dataset`
    );

    const ecosystems = [
      /artificial\s*analysis|aa[-_\s]/i,
      /gdpx|semianalysis/i,
      /epoch/i,
      /arc[-_\s]?agi/i,
      /vals/i,
      /arena|lmarena|webdev/i,
      /seal|scale/i,
      /livebench|livecodebench/i,
      /aider|polyglot/i,
      /swe[- ]?(bench|rebench)/i,
      /terminal[- ]?bench/i,
      /bigcodebench/i,
      /openrouter/i,
      /osworld|tau[- ]?bench|browsecomp|hle|humanity/i,
    ];
    const indepBlob = indepRows
      .map((r) => `${r.source} ${r.benchmark} ${r.notes}`)
      .join("\n");
    const matchedEcosystems = ecosystems.filter((re) => re.test(indepBlob)).length;
    assertGte(
      matchedEcosystems,
      3,
      `expected >= 3 distinct independent benchmark ecosystems in points.csv, found ${matchedEcosystems}`
    );
  },
});

registerTest({
  id: "T1-F1-04",
  tier: 1,
  features: ["F1"],
  title: "evidence/sources.md (>500B, >=8 https:// URLs) partitions all 3 categories and cites every points.csv source",
  fn() {
    const sourcesMd = readRepoText("evidence/sources.md");
    assertGte(Buffer.byteLength(sourcesMd, "utf8"), 500, "evidence/sources.md must be > 500 bytes");

    const httpsUrls = extractUrls(sourcesMd).filter((u) => u.startsWith("https://"));
    assertGte(httpsUrls.length, 8, "evidence/sources.md must contain >= 8 distinct https:// URLs");

    // Verify 3-category partitioning required by PROJECT.md Contract #1
    assertMatch(
      sourcesMd,
      /(quantitative\s+)?benchmarks?\b|leaderboards?/i,
      "evidence/sources.md must include a Quantitative Benchmarks / Leaderboards partition"
    );
    assertMatch(
      sourcesMd,
      /empirical[\s\S]{0,80}(repo|study|proof)|public\s+.*router[\s\S]{0,60}repo|model[- ]router\s+repo/i,
      "evidence/sources.md must include a Controlled Empirical & Public Model-Router Repo Proofs partition"
    );
    assertMatch(
      sourcesMd,
      /community\s+(field\s+)?reports?|practitioner\s+consensus|community[\s\S]{0,60}(practitioner|field|consensus)/i,
      "evidence/sources.md must include a Community Field Reports & Practitioner Consensus partition"
    );

    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    assertDeepEqual(parsed.headers, CSV_EXPECTED_HEADER, "points.csv must use v3 header");

    const uniqueSources = Array.from(
      new Set(parsed.rows.map((r) => String(r.source || "").trim()).filter(Boolean))
    );
    assertGte(uniqueSources.length, 3, "points.csv must cite multiple distinct sources");

    const missing = uniqueSources.filter((src) => !sourceResolvesInSourcesMd(src, sourcesMd));
    assertEqual(
      missing.length,
      0,
      `Uncited source(s) in points.csv missing from evidence/sources.md: ${missing.join(", ")}`
    );
  },
});

registerTest({
  id: "T1-F1-05",
  tier: 1,
  features: ["F1"],
  title: "evidence/EVIDENCE.md synthesizes independent leaderboards & empirical studies with no unread AA/GDPx gaps",
  fn() {
    const md = readRepoText("evidence/EVIDENCE.md");
    assertGte(Buffer.byteLength(md, "utf8"), 1000, "evidence/EVIDENCE.md must be > 1,000 bytes");

    const leaderboards = [
      /artificial\s*analysis/i,
      /gdpx/i,
      /epoch/i,
      /arc[-_\s]?agi/i,
      /vals/i,
      /arena/i,
    ];
    const lbCount = leaderboards.filter((re) => re.test(md)).length;
    assertGte(lbCount, 3, `EVIDENCE.md must mention >= 3 independent leaderboards (found ${lbCount})`);

    assertMatch(
      md,
      /22\s*m|defect[\s-]search|0\.831|0\.677|sonnet.*subagent/i,
      "EVIDENCE.md must synthesize Anthropic multi-file defect search / Haiku vs Sonnet empirical study"
    );
    assertMatch(
      md,
      /spending[- ]your[- ]effort|swe[- ]bench\s*pro|effort\s+scal/i,
      "EVIDENCE.md must synthesize Anthropic effort-scaling / SWE-bench Pro escalation studies"
    );

    const stillSection = extractMarkdownSection(md, /^still\s+to\s+read$/i);
    if (stillSection) {
      assertNotMatch(
        stillSection,
        /artificial\s*analysis/i,
        "EVIDENCE.md must not leave Artificial Analysis under 'Still to read'"
      );
      assertNotMatch(
        stillSection,
        /gdpx/i,
        "EVIDENCE.md must not leave GDPx under 'Still to read'"
      );
    }
  },
});

registerTest({
  id: "T1-F1-06",
  tier: 1,
  features: ["F1"],
  title: "routing-inputs.json class benchmark citations map to evidence/points.csv, sources.md, EVIDENCE.md, or community-synthesis.md",
  fn() {
    const inputs = readRepoJson("evidence/routing-inputs.json");
    assert(inputs.classes && typeof inputs.classes === "object", "routing-inputs.json missing classes");
    const classEntries = Object.entries(inputs.classes);
    assertGte(classEntries.length, 12, "routing-inputs.json must define >= 12 classes");

    const parsed = parseCsv(readRepoText("evidence/points.csv"));
    const combinedLedger = buildEvidenceLedger(parsed);

    let citedClasses = 0;
    for (const [clsName, cls] of classEntries) {
      assert(
        Array.isArray(cls.benchmarks),
        `routing-inputs.json class "${clsName}" must have a benchmarks array`
      );
      const nonEmpty = cls.benchmarks.filter(
        (b) =>
          (typeof b === "string" && b.trim().length > 0) ||
          (b && typeof b === "object" && !Array.isArray(b) && Object.keys(b).length > 0)
      );
      if (nonEmpty.length > 0) citedClasses++;
      for (const cite of nonEmpty) {
        assert(
          citationResolvesInLedger(cite, combinedLedger),
          `routing-inputs.json class "${clsName}" cites unknown benchmark ${JSON.stringify(cite)} absent from evidence ledger`
        );
      }
    }
    assertGte(citedClasses, 8, `expected >= 8 classes with benchmark citations (found ${citedClasses})`);
  },
});

registerTest({
  id: "T1-F1-07",
  tier: 1,
  features: ["F1"],
  title: "evidence/community-synthesis.md synthesizes public router repos, practitioner sources, and consensus vs divergence",
  fn() {
    const md = readRepoText("evidence/community-synthesis.md");
    assertGte(
      Buffer.byteLength(md, "utf8"),
      500,
      "evidence/community-synthesis.md must exist and be > 500 bytes"
    );

    assertMatch(
      md,
      /github|repo|router/i,
      "evidence/community-synthesis.md must synthesize public GitHub model-router repositories"
    );

    const communityChannels = [
      /reddit|r\/claude/i,
      /twitter|\bx\.com\b|\bx\/twitter\b/i,
      /hacker\s*news|\bhn\b/i,
      /blog|substack/i,
      /youtube|video|podcast/i,
    ];
    const matchedChannels = communityChannels.filter((re) => re.test(md)).length;
    assertGte(
      matchedChannels,
      2,
      `evidence/community-synthesis.md must synthesize >= 2 community practitioner channels (Reddit/X/HN/blogs/YouTube), found ${matchedChannels}`
    );

    assertMatch(
      md,
      /consensus|diverg|agree|disagree|conflict/i,
      "evidence/community-synthesis.md must explicitly distinguish consensus vs. divergence with official benchmarks"
    );
  },
});

// ===========================================================================
// Feature F2 — Cache-Parity, Haiku >100K Cliff & Subscription Pricing (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F2-01",
  tier: 1,
  features: ["F2"],
  title: "evidence/routing-inputs.json conforms to schema_version 3 and version 1.2.0 with all containers",
  fn() {
    const inputs = readRepoJson("evidence/routing-inputs.json");
    assertEqual(inputs.schema_version, 3, "routing-inputs.json schema_version");
    assertEqual(inputs.version, "1.2.0", "routing-inputs.json version");
    assert(inputs.models && typeof inputs.models === "object" && !Array.isArray(inputs.models), "models object required");
    assert(Array.isArray(inputs.efforts), "efforts array required");
    assert(Array.isArray(inputs.excluded_coding_efforts), "excluded_coding_efforts array required");
    assert(Array.isArray(inputs.anti_patterns), "anti_patterns array required");
    assert(inputs.profiles && typeof inputs.profiles === "object" && !Array.isArray(inputs.profiles), "profiles object required");
    assert(inputs.classes && typeof inputs.classes === "object" && !Array.isArray(inputs.classes), "classes object required");
    assert(inputs.pipelines && typeof inputs.pipelines === "object" && !Array.isArray(inputs.pipelines), "pipelines object required");
    const agentsMap = getAgentsMap(inputs);
    assert(
      inputs.agents && typeof inputs.agents === "object" && Object.keys(agentsMap).length > 0,
      "agents map or non-empty agent-definition array required"
    );

    // 2026-11-28T08:01:28Z additive trust_weights provenance schedule
    assert(
      inputs.trust_weights && typeof inputs.trust_weights === "object" && !Array.isArray(inputs.trust_weights),
      "routing-inputs.json must define trust_weights object"
    );
    const expectedTrustWeights = {
      independent: 1.0,
      empirical_study: 1.0,
      vendor: 0.85,
      community_repo: 0.55,
      community: 0.25,
    };
    for (const [grade, expectedVal] of Object.entries(expectedTrustWeights)) {
      const actual = inputs.trust_weights[grade];
      assert(
        typeof actual === "number" && Number.isFinite(actual),
        `routing-inputs.json trust_weights.${grade} must be a finite number (got ${JSON.stringify(actual)})`
      );
      assertLt(
        Math.abs(actual - expectedVal),
        1e-9,
        `routing-inputs.json trust_weights.${grade} expected ${expectedVal}, got ${actual}`
      );
    }
    assert(
      inputs.trust_weights.independent >= inputs.trust_weights.vendor &&
        inputs.trust_weights.vendor > inputs.trust_weights.community_repo &&
        inputs.trust_weights.community_repo > inputs.trust_weights.community &&
        inputs.trust_weights.community > 0,
      "routing-inputs.json trust_weights must maintain monotonic order independent >= vendor > community_repo > community > 0"
    );
  },
});

registerTest({
  id: "T1-F2-02",
  tier: 1,
  features: ["F2"],
  title: "routing-inputs.json models defines exact Nov 2026 pricing, ranks, api_ids, efforts, temperaments & mythos note",
  fn() {
    const inputs = readRepoJson("evidence/routing-inputs.json");
    assert(inputs.models && typeof inputs.models === "object", "models map missing");

    const expected = {
      haiku: { rank: 1, inP: 0.1, outP: 0.5, cacheP: 0.01, mult: 0.1 },
      sonnet: { rank: 2, inP: 2, outP: 10, cacheP: 0.1, mult: 0.05 },
      opus: { rank: 3, inP: 4, outP: 20, cacheP: 0.2, mult: 0.05 },
      fable: { rank: 4, inP: 8, outP: 40, cacheP: 0.2, mult: 0.025 },
    };

    for (const [key, exp] of Object.entries(expected)) {
      const m = inputs.models[key];
      assert(m && typeof m === "object", `models.${key} missing`);
      assertEqual(m.rank, exp.rank, `models.${key}.rank`);
      assertEqual(m.input_per_mtok, exp.inP, `models.${key}.input_per_mtok`);
      assertEqual(m.output_per_mtok, exp.outP, `models.${key}.output_per_mtok`);
      assertEqual(m.cache_read_per_mtok, exp.cacheP, `models.${key}.cache_read_per_mtok`);
      assertEqual(m.cache_read_mult, exp.mult, `models.${key}.cache_read_mult`);
      assert(typeof m.label === "string" && m.label.trim().length > 0, `models.${key}.label missing`);
      assertMatch(
        String(m.api_id || ""),
        /^claude-(haiku|sonnet|opus|fable)-/,
        `models.${key}.api_id invalid`
      );
      assert(typeof m.alias === "string" && m.alias.trim().length > 0, `models.${key}.alias missing`);
      assert(typeof m.default_effort_cc === "string" && m.default_effort_cc.trim().length > 0, `models.${key}.default_effort_cc missing`);
      assert(typeof m.default_effort_api === "string" && m.default_effort_api.trim().length > 0, `models.${key}.default_effort_api missing`);
      assert(serialize(m.temperament).trim().length > 2, `models.${key}.temperament missing`);
      assert(m.safety_fallback !== undefined, `models.${key}.safety_fallback missing`);
    }

    assertMatch(
      JSON.stringify(inputs.models),
      /mythos/i,
      "routing-inputs.json models should note the mythos alias/sibling for Fable"
    );
  },
});

registerTest({
  id: "T1-F2-03",
  tier: 1,
  features: ["F2"],
  title: "Exact Fable/Opus $0.20/MTok cache-read parity modeled in routing-inputs.json and policy.json",
  fn() {
    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      assert(doc.models && doc.models.fable && doc.models.opus, `${rel} missing opus/fable models`);
      assertEqual(doc.models.fable.cache_read_per_mtok, 0.2, `${rel} fable cache_read_per_mtok`);
      assertEqual(doc.models.opus.cache_read_per_mtok, 0.2, `${rel} opus cache_read_per_mtok`);
      assertEqual(
        doc.models.fable.cache_read_per_mtok,
        doc.models.opus.cache_read_per_mtok,
        `${rel} Fable and Opus must share exact cache-read parity`
      );
      assertEqual(doc.models.fable.cache_read_mult, 0.025, `${rel} fable cache_read_mult`);
      assertEqual(doc.models.opus.cache_read_mult, 0.05, `${rel} opus cache_read_mult`);
    }
  },
});

registerTest({
  id: "T1-F2-04",
  tier: 1,
  features: ["F2"],
  title: "Haiku 5.5 >100K 5x long_context_cliff modeled accurately in routing-inputs.json and policy.json",
  fn() {
    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      const cliff = doc.models && doc.models.haiku && doc.models.haiku.long_context_cliff;
      assert(cliff && typeof cliff === "object", `${rel} missing models.haiku.long_context_cliff`);
      assertEqual(cliff.threshold_tokens, 100000, `${rel} cliff.threshold_tokens`);
      assertEqual(cliff.input_per_mtok, 0.5, `${rel} cliff.input_per_mtok`);
      assertEqual(cliff.output_per_mtok, 2.5, `${rel} cliff.output_per_mtok`);
      assertEqual(cliff.cache_read_per_mtok, 0.05, `${rel} cliff.cache_read_per_mtok`);
    }
  },
});

registerTest({
  id: "T1-F2-05",
  tier: 1,
  features: ["F2"],
  title: "All 5 profiles (max, api, pro, lean, ultra) defined in routing-inputs.json and policy.json with pro excluding Fable",
  fn() {
    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      assert(doc.profiles && typeof doc.profiles === "object", `${rel} missing profiles`);
      for (const p of ["max", "api", "pro", "lean", "ultra"]) {
        assert(doc.profiles[p] && typeof doc.profiles[p] === "object", `${rel} missing profile "${p}"`);
      }
      if (doc.default_profile !== undefined) {
        assertEqual(doc.default_profile, "max", `${rel} default_profile must be "max"`);
      }
      if (doc.profile !== undefined) {
        assertEqual(doc.profile, "max", `${rel} default profile must be "max"`);
      }
      for (const p of ["max", "api", "lean", "ultra"]) {
        for (const m of ["haiku", "sonnet", "opus", "fable"]) {
          assert(profileAllowsModel(doc, p, m), `${rel} profile "${p}" should allow model "${m}"`);
        }
      }
      for (const m of ["haiku", "sonnet", "opus"]) {
        assert(profileAllowsModel(doc, "pro", m), `${rel} profile "pro" should allow model "${m}"`);
      }
      assert(!profileAllowsModel(doc, "pro", "fable"), `${rel} profile "pro" MUST exclude model "fable"`);
    }
  },
});

registerTest({
  id: "T1-F2-06",
  tier: 1,
  features: ["F2"],
  title: "tools/frontier.js --check exits 0 read-only and all 3 frontier markdown snapshots exist and cover current models",
  fn() {
    const frontierFiles = [
      "evidence/frontier.md",
      "evidence/frontier-api.md",
      "evidence/frontier-fable-weight-2.md",
    ];
    for (const rel of frontierFiles) {
      const text = readRepoText(rel);
      assertGte(Buffer.byteLength(text, "utf8"), 200, `${rel} must be > 200 bytes`);
      assertMatch(text, /opus\s*5\.5/i, `${rel} must reference Opus 5.5`);
      assertMatch(text, /fable\s*5\.2/i, `${rel} must reference Fable 5.2`);
    }

    const sensitivityBlob = `${readRepoText("evidence/frontier.md")}\n${readRepoText("evidence/frontier-api.md")}`;
    assertMatch(
      sensitivityBlob,
      /trust[- ]?weight/i,
      "evidence/frontier.md (or frontier-api.md) must include trust-weighted sensitivity rankings"
    );
    assertMatch(
      sensitivityBlob,
      /independent[- ]?only/i,
      "evidence/frontier.md (or frontier-api.md) must include independent-only sensitivity comparison"
    );
    assertMatch(
      sensitivityBlob,
      /unweighted/i,
      "evidence/frontier.md (or frontier-api.md) must include unweighted sensitivity comparison"
    );

    const tracked = [...frontierFiles, "evidence/points.csv"];
    const beforeHashes = new Map(tracked.map((rel) => [rel, sha256File(repoPath(rel))]));

    const res = runCli(FRONTIER_SCRIPT, ["--check"]);
    assertExitZero(res, "node tools/frontier.js --check must exit 0");

    for (const rel of tracked) {
      assertEqual(
        sha256File(repoPath(rel)),
        beforeHashes.get(rel),
        `tools/frontier.js --check must be read-only and NOT modify ${rel}`
      );
    }
  },
});

// ===========================================================================
// Feature F3 — Effort-Level Scaling Laws & Anti-Pattern Exclusions (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F3-01",
  tier: 1,
  features: ["F3"],
  title: "Ordered efforts list and excluded_coding_efforts (including max) present in routing-inputs.json & policy.json",
  fn() {
    const expectedEfforts = ["low", "medium", "high", "xhigh", "max"];

    // 1. Strict Contract #1 checks on evidence/routing-inputs.json
    const inputs = readRepoJson("evidence/routing-inputs.json");
    assertDeepEqual(inputs.efforts, expectedEfforts, "evidence/routing-inputs.json efforts array");
    assert(
      Array.isArray(inputs.excluded_coding_efforts),
      "evidence/routing-inputs.json excluded_coding_efforts must be array"
    );
    assertIncludes(
      inputs.excluded_coding_efforts,
      "max",
      'evidence/routing-inputs.json excluded_coding_efforts must include "max"'
    );

    // 2. Flexible Contract #2 checks on plugins/model-router/scripts/policy.json
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    if (policy.efforts !== undefined) {
      if (Array.isArray(policy.efforts)) {
        assertDeepEqual(policy.efforts, expectedEfforts, "policy.json efforts array");
      } else if (policy.efforts && typeof policy.efforts === "object") {
        assertDeepEqual(
          Object.keys(policy.efforts).sort(),
          expectedEfforts.slice().sort(),
          "policy.json efforts rank-map keys"
        );
        for (let i = 1; i < expectedEfforts.length; i++) {
          const prev = policy.efforts[expectedEfforts[i - 1]];
          const curr = policy.efforts[expectedEfforts[i]];
          assert(
            typeof prev === "number" && typeof curr === "number" && prev < curr,
            `policy.json efforts rank-map must be strictly ordered (${expectedEfforts[i - 1]}=${prev} < ${expectedEfforts[i]}=${curr})`
          );
        }
      } else {
        assert(false, "policy.json efforts must be an ordered array or rank-map object");
      }
    }

    const excludedArr =
      (Array.isArray(policy.excluded_coding_efforts) && policy.excluded_coding_efforts) ||
      (policy.constraints &&
        Array.isArray(policy.constraints.excluded_coding_efforts) &&
        policy.constraints.excluded_coding_efforts) ||
      (policy.guard_rules &&
        Array.isArray(policy.guard_rules.excluded_coding_efforts) &&
        policy.guard_rules.excluded_coding_efforts) ||
      null;
    if (excludedArr) {
      assertIncludes(excludedArr, "max", 'policy.json excluded_coding_efforts must include "max"');
    } else {
      const ruleBlob = JSON.stringify({
        guard_rules: policy.guard_rules || null,
        anti_patterns: policy.anti_patterns || null,
        constraints: policy.constraints || null,
      }).toLowerCase();
      assert(
        /\bmax\b/.test(ruleBlob) && /(fable|sonnet|coding|exclude|deny|forbid|block)/.test(ruleBlob),
        "policy.json must encode max coding-effort exclusion in excluded_coding_efforts, constraints, guard_rules, or anti_patterns"
      );
    }
  },
});

registerTest({
  id: "T1-F3-02",
  tier: 1,
  features: ["F3"],
  title: "Machine-readable anti_patterns encodes all 5 empirical effort/context traps in routing-inputs.json & policy.json",
  fn() {
    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      assert(Array.isArray(doc.anti_patterns), `${rel} anti_patterns must be an array`);
      assertGte(doc.anti_patterns.length, 5, `${rel} anti_patterns must have >= 5 entries`);

      for (const entry of doc.anti_patterns) {
        assert(
          entry && typeof entry === "object" && !Array.isArray(entry),
          `${rel} anti_patterns entries must be structured objects`
        );
        const s = JSON.stringify(entry);
        assertGte(s.length, 20, `${rel} anti_patterns entry looks empty: ${s}`);
      }

      const items = doc.anti_patterns.map((e) => JSON.stringify(e).toLowerCase());
      assert(items.some((s) => s.includes("opus") && /\blow\b/.test(s)), `${rel} anti_patterns missing Opus·low trap`);
      assert(items.some((s) => s.includes("fable") && /\bmax\b/.test(s)), `${rel} anti_patterns missing Fable·max trap`);
      assert(items.some((s) => s.includes("sonnet") && /\bmax\b/.test(s)), `${rel} anti_patterns missing Sonnet·max trap`);
      assert(items.some((s) => s.includes("haiku") && /\blow\b/.test(s)), `${rel} anti_patterns missing Haiku·low trap`);
      assert(
        items.some((s) => s.includes("haiku") && /(100000|100k|100,000|cliff)/.test(s)),
        `${rel} anti_patterns missing Haiku >100K cliff`
      );
    }
  },
});

registerTest({
  id: "T1-F3-03",
  tier: 1,
  features: ["F3"],
  title: "max profile daily-driver classes start at medium/high effort and never start at max",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const expectations = {
      edit: ["medium", "high"],
      implement: ["medium", "high"],
      digest: ["medium", "high"],
      review: ["high"],
      risky: ["high"],
      architecture: ["medium", "high"],
    };

    for (const [cls, allowedEfforts] of Object.entries(expectations)) {
      const start = getStart(policy, cls, "max");
      assert(start, `policy.json missing max start for class "${cls}"`);
      assertIncludes(
        allowedEfforts,
        start[1],
        `max profile "${cls}" start effort "${start[1]}" must be in ${JSON.stringify(allowedEfforts)}`
      );
    }

    for (const cls of ["edit", "implement", "digest", "debug", "research", "review", "risky", "architecture"]) {
      const start = getStart(policy, cls, "max");
      assert(start, `policy.json missing max start for "${cls}"`);
      assertNotEqual(start[1], "max", `max profile "${cls}" must never start on "max" effort`);
    }
  },
});

registerTest({
  id: "T1-F3-04",
  tier: 1,
  features: ["F3"],
  title: "xhigh escalation rung appears in >=2 complex class ladders and is documented for exhaustive work",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const complexClasses = ["debug", "research", "architecture", "implement"];
    let xhighClasses = 0;

    for (const cls of complexClasses) {
      const ladder = getLadder(policy, cls, "max");
      if (ladder.some(([, e]) => e === "xhigh")) {
        xhighClasses++;
      }
    }
    assertGte(xhighClasses, 2, `expected >= 2 complex classes with an xhigh rung on max profile (found ${xhighClasses})`);

    const docsText = `${readRepoText("evidence/EVIDENCE.md")}\n${readSkillBundleText()}`;
    assertMatch(docsText, /\bxhigh\b/i, "docs must document xhigh effort");

    const xhighTermsRe =
      /\b(?:heavy\s+audit\w*|audit\w*|large\s+log\w*|log\s+corp\w*|logs|harness\w*|every\s+stone|exhaustive\w*|extreme\w*|(?<!pareto\s+)frontier(?!\.md\b|[-_](?:api|fable)))\b/i;
    const blocks = docsText.split(/\r?\n\s*\r?\n/);
    let hasXhighUsage = false;
    for (const block of blocks) {
      const lines = block.split(/\r?\n/);
      if (lines.some((l) => /^\s*\|/.test(l) || l.includes("|"))) {
        if (lines.some((l) => /\bxhigh\b/i.test(l) && xhighTermsRe.test(l))) {
          hasXhighUsage = true;
          break;
        }
      } else {
        // Group wrapped continuation lines within the same paragraph or list item
        // without bridging across headings or separate list items.
        const units = [];
        let cur = "";
        for (const l of lines) {
          if (/^\s*(?:#+\s|(?:[-*+]|\d+\.)\s)/.test(l)) {
            if (cur) units.push(cur);
            cur = l;
          } else {
            cur = cur ? `${cur} ${l}` : l;
          }
        }
        if (cur) units.push(cur);
        if (units.some((u) => /\bxhigh\b/i.test(u) && xhighTermsRe.test(u))) {
          hasXhighUsage = true;
          break;
        }
      }
    }
    assert(
      hasXhighUsage,
      "docs must explain xhigh usage for heavy audits / large logs / harnesses / exhaustive ('every stone') / extreme / frontier work within the same Markdown paragraph or table row"
    );
  },
});

registerTest({
  id: "T1-F3-05",
  tier: 1,
  features: ["F3"],
  title: "The implement row (as Claude places it) starts on a medium/high daily-driver effort and carries an anti_patterns list",
  fn() {
    const out = routeClass("implement", { profile: "max" });
    assertIncludes(["medium", "high"], out.effort, `expected daily-driver effort, got ${out.effort}`);
    assert(
      Object.prototype.hasOwnProperty.call(out, "anti_patterns") && Array.isArray(out.anti_patterns),
      "the class row must carry an anti_patterns array"
    );
  },
});

registerTest({
  id: "T1-F3-06",
  tier: 1,
  features: ["F3"],
  title: "policy.json.guard_rules provides data-driven enforcement entries for all 4 effort traps",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assert(policy.guard_rules && typeof policy.guard_rules === "object", "policy.json missing guard_rules");
    const count = Array.isArray(policy.guard_rules)
      ? policy.guard_rules.length
      : Object.keys(policy.guard_rules).length;
    assertGte(count, 1, "policy.json.guard_rules must be non-empty");

    const blob = JSON.stringify(policy.guard_rules).toLowerCase();
    assert(blob.includes("opus") && blob.includes("low"), "guard_rules must encode Opus·low rule");
    assert(blob.includes("fable") && blob.includes("max"), "guard_rules must encode Fable·max rule");
    assert(blob.includes("sonnet") && blob.includes("max"), "guard_rules must encode Sonnet·max rule");
    assert(blob.includes("haiku") && blob.includes("low"), "guard_rules must encode Haiku·low rule");
  },
});

// ===========================================================================
// Feature F4 — Opus↔Fable Temperament & Provability Framework (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F4-01",
  tier: 1,
  features: ["F4"],
  title: "All 12 v3 classes carry valid temperament taxonomy (mechanical/provable/judgment) in inputs & policy",
  fn() {
    const requiredClasses = [
      "quick", "lookup", "write", "edit", "implement", "digest",
      "debug", "research", "architecture", "risky", "review", "unsure",
    ];
    const validTemps = new Set(["provable", "judgment", "mechanical"]);

    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      assert(doc.classes && typeof doc.classes === "object", `${rel} missing classes`);
      for (const cls of requiredClasses) {
        assert(doc.classes[cls], `${rel} missing required class "${cls}"`);
        assert(
          validTemps.has(doc.classes[cls].temperament),
          `${rel} class "${cls}" has invalid temperament ${JSON.stringify(doc.classes[cls].temperament)}`
        );
      }
      assertEqual(doc.classes.lookup.temperament, "mechanical", `${rel} lookup temperament`);
      assertEqual(doc.classes.implement.temperament, "provable", `${rel} implement temperament`);
      assertEqual(doc.classes.edit.temperament, "provable", `${rel} edit temperament`);
      assertEqual(doc.classes.architecture.temperament, "judgment", `${rel} architecture temperament`);
    }
  },
});

registerTest({
  id: "T1-F4-02",
  tier: 1,
  features: ["F4"],
  title: "Provable engineering work (implement row) starts on Opus 5.5 (medium/high) with temperament=provable on max",
  fn() {
    const prompts = [
      "Rewrite the TypeScript markdown parser in Rust matching our existing 120 golden test fixtures",
      "Build a deterministic replay test harness for the order matching engine",
      "Implement the token bucket rate limiter from docs/spec.md and make all integration tests pass",
    ];
    for (const p of prompts) {
      const out = routeClass("implement", { profile: "max" });
      assertEqual(out.temperament, "provable", `prompt "${p}" temperament`);
      assertEqual(out.model, "opus", `prompt "${p}" model should be opus`);
      assertIncludes(["medium", "high"], out.effort, `prompt "${p}" effort should be medium or high`);
    }
  },
});

registerTest({
  id: "T1-F4-03",
  tier: 1,
  features: ["F4"],
  title: "Foundational greenfield architecture (architecture row) starts on Fable 5.2 (judgment) on max",
  fn() {
    const out = routeClass("architecture", { profile: "max" });
    assertEqual(out.class, "architecture", "greenfield architecture class");
    assertEqual(out.temperament, "judgment", "greenfield architecture temperament");
    assertEqual(out.model, "fable", "greenfield architecture model on max");
    assertIncludes(["medium", "high"], out.effort, "greenfield architecture effort");
  },
});

registerTest({
  id: "T1-F4-04",
  tier: 1,
  features: ["F4"],
  title: "Max subscription ~4x Opus headroom / Fable 50% weekly cap modeled in profiles.max and documented",
  fn() {
    const inputs = readRepoJson("evidence/routing-inputs.json");
    assert(inputs.profiles && inputs.profiles.max && inputs.profiles.api, "missing max/api profiles");
    const apiWeight = inputs.profiles.api.fable_weight ?? 1;
    assertEqual(apiWeight, 1, "profiles.api.fable_weight (default 1) must equal 1");
    assertGte(inputs.profiles.max.fable_weight, 1.01, "profiles.max.fable_weight must be > 1");
    assert(
      inputs.profiles.max.fable_weight > apiWeight,
      `profiles.max.fable_weight (${inputs.profiles.max.fable_weight}) must exceed profiles.api.fable_weight (${apiWeight})`
    );

    const headroomRe = /(4x|4×|four\s*times|50%\s*weekly|weekly\s*(usage\s*)?(cap|limit))/i;
    assertMatch(readSkillBundleText(), headroomRe, "standalone skill bundle must document 4x Max headroom / 50% Fable weekly cap");
    assertMatch(readRepoText("evidence/EVIDENCE.md"), headroomRe, "evidence/EVIDENCE.md must document 4x Max headroom / 50% Fable weekly cap");
  },
});

registerTest({
  id: "T1-F4-05",
  tier: 1,
  features: ["F4"],
  title: "Opus and Fable model temperaments are distinct and encode the provable vs judgment axis",
  fn() {
    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      const opusT = serialize(doc.models && doc.models.opus && doc.models.opus.temperament);
      const fableT = serialize(doc.models && doc.models.fable && doc.models.fable.temperament);
      assert(opusT.trim().length > 2, `${rel} models.opus.temperament missing`);
      assert(fableT.trim().length > 2, `${rel} models.fable.temperament missing`);
      assertNotEqual(opusT, fableT, `${rel} opus and fable temperaments must be distinct`);
      assertMatch(opusT, /provable|verifi|meticulous|hill-climb/i, `${rel} opus temperament`);
      assertMatch(fableT, /judgment|unprovable|architect|creative|unblock/i, `${rel} fable temperament`);
    }
  },
});

registerTest({
  id: "T1-F4-06",
  tier: 1,
  features: ["F4"],
  title: "Both standalone skill bundle and Claude Code plugin skill encode the Opus↔Fable provability rule",
  fn() {
    const surfaces = [
      { label: "standalone skill bundle", text: readSkillBundleText() },
      { label: "plugin skill", text: readRepoText("plugins/model-router/skills/model-router/SKILL.md") },
    ];
    for (const s of surfaces) {
      assertMatch(s.text, /opus/i, `${s.label} must reference Opus`);
      assertMatch(s.text, /provable|verifi|test\s+harness|hill-climb/i, `${s.label} must explain provable/verifiable Opus work`);
      assertMatch(s.text, /fable/i, `${s.label} must reference Fable`);
      assertMatch(s.text, /judgment|unprovable|architect|unblock|nitpick|loop/i, `${s.label} must explain judgment/architectural/unblock Fable work`);
    }
  },
});

registerTest({
  id: "T1-F4-07",
  tier: 1,
  features: ["F4"],
  title: "No shipped surface, evidence file or doc cites the retired YouTube framework source or its nicknames",
  fn() {
    const skip = new Set([".git", ".agents", "node_modules", "tests", "dist"]);
    const walk = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        if (skip.has(e.name)) return [];
        const full = path.join(dir, e.name);
        if (e.isDirectory()) return walk(full);
        return /\.(md|json|js|txt|csv|jsonl)$/i.test(e.name) ? [full] : [];
      });
    const banned = /\bTheo\b|theo-nov13|youtube\.com\/watch|teacher'?s pet|smart kid in the back row|\("?Allen"?\)|\("?Brad"?\)|T3 Code 150x/;
    const hits = [];
    for (const abs of walk(repoPath())) {
      const txt = fs.readFileSync(abs, "utf8");
      const m = banned.exec(txt);
      if (m) hits.push(`${path.relative(repoPath(), abs)}: ${m[0]}`);
    }
    assertEqual(hits.length, 0, `retired framework source still cited:\n${hits.join("\n")}`);
  },
});

// ===========================================================================
// Feature F5 — Eliminate Haiku Digestion Failure & Semantic Boundary (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F5-01",
  tier: 1,
  features: ["F5"],
  title: "Overloaded scout.md subagent is retired and absent from routing-inputs.json & policy.json",
  fn() {
    assert(
      !fs.existsSync(repoPath("plugins/model-router/agents/scout.md")),
      "plugins/model-router/agents/scout.md must be deleted/retired"
    );
    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      const agentsMap = getAgentsMap(doc);
      assert(!Object.prototype.hasOwnProperty.call(agentsMap, "scout"), `${rel} .agents must not contain "scout"`);
      for (const [cls, spec] of Object.entries(doc.classes || {})) {
        assertNotEqual(spec.delegate, "scout", `${rel} class "${cls}" must not delegate to "scout"`);
      }
    }
  },
});

registerTest({
  id: "T1-F5-02",
  tier: 1,
  features: ["F5"],
  title: "digester agent runs read-only Sonnet 5.5 · high and powers digest class + multi_window_digest",
  fn() {
    const fm = parseFrontmatter(readRepoText("plugins/model-router/agents/digester.md"));
    assertEqual(fm.data.name, "digester", "digester.md name");
    assertEqual(fm.data.model, "sonnet", "digester.md model must be sonnet");
    assertEqual(fm.data.effort, "high", "digester.md effort must be high");
    assertAgentReadOnly(fm, "digester.md");

    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const digester = getAgentsMap(policy).digester;
    assert(digester, "policy.agents.digester missing");
    assertEqual(digester.readonly, true, "policy.agents.digester.readonly");
    assertEqual(policy.classes.digest.delegate, "digester", "policy.classes.digest.delegate");
    assertMatch(
      JSON.stringify(policy.pipelines && policy.pipelines.multi_window_digest),
      /digester/,
      "policy.pipelines.multi_window_digest must reference digester"
    );
  },
});

registerTest({
  id: "T1-F5-03",
  tier: 1,
  features: ["F5"],
  title: "locator and runner use Haiku · medium with autoCompactWindow >= 100000 and bounded tool scopes",
  fn() {
    const loc = parseFrontmatter(readRepoText("plugins/model-router/agents/locator.md"));
    const run = parseFrontmatter(readRepoText("plugins/model-router/agents/runner.md"));

    for (const [label, fm] of [["locator.md", loc], ["runner.md", run]]) {
      assertEqual(fm.data.model, "haiku", `${label} model`);
      assertEqual(fm.data.effort, "medium", `${label} effort must be medium (not low)`);
      assert(
        typeof fm.data.autoCompactWindow === "number" &&
          Number.isInteger(fm.data.autoCompactWindow) &&
          fm.data.autoCompactWindow >= 100000,
        `${label} must set integer autoCompactWindow >= 100000 (got ${JSON.stringify(fm.data.autoCompactWindow)})`
      );
    }

    const locTools = parseToolList(loc.data.tools);
    assert(
      locTools.some((t) => ["Read", "Grep", "Glob"].includes(t)),
      "locator.md tools must include Read/Grep/Glob"
    );
    assertAgentReadOnly(loc, "locator.md");

    const runTools = parseToolList(run.data.tools);
    const runDis = parseToolList(run.data.disallowedTools);
    assertIncludes(runTools, "Bash", "runner.md tools must include Bash");
    assert(
      (!runTools.includes("Edit") && !runTools.includes("Write")) ||
        (runDis.includes("Edit") && runDis.includes("Write")),
      "runner.md must exclude Edit/Write"
    );
  },
});

registerTest({
  id: "T1-F5-04",
  tier: 1,
  features: ["F5"],
  title: "research and digest classes never start on Haiku or delegate to a Haiku agent under any profile",
  fn() {
    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      const agentsMap = getAgentsMap(doc);
      for (const cls of ["research", "digest"]) {
        const spec = doc.classes && doc.classes[cls];
        assert(spec, `${rel} missing class "${cls}"`);
        if (spec.delegate) {
          const ag = agentsMap[spec.delegate];
          assert(ag, `${rel} class "${cls}" references unknown delegate "${spec.delegate}"`);
          assertNotEqual(ag.model, "haiku", `${rel} class "${cls}" delegate "${spec.delegate}" must not use haiku`);
        }
        for (const prof of ["max", "api", "pro", "lean", "ultra"]) {
          const start = getStart(doc, cls, prof);
          assert(start, `${rel} missing start for ${cls}/${prof}`);
          assertNotEqual(start[0], "haiku", `${rel} ${cls}/${prof} must never start on haiku`);
        }
      }
    }
  },
});

registerTest({
  id: "T1-F5-05",
  tier: 1,
  features: ["F5"],
  title: "Passive 'workers do the rest' orchestration removed across --card, skills, and chat prompts",
  fn() {
    const card = getRoutingCard({ profile: "max" });
    assert(card.trim().length > 0, "--card returned empty output");

    const standaloneSkill = readRepoText("skill/model-router/SKILL.md");
    const pluginSkill = readRepoText("plugins/model-router/skills/model-router/SKILL.md");
    const chatInstr = readRepoText("chat/instructions.txt");
    const chatClaudeMd = readRepoText("chat/claude-md.txt");

    for (const [label, txt] of [
      ["--card", card],
      ["skill/model-router/SKILL.md", standaloneSkill],
      ["plugins/model-router/skills/model-router/SKILL.md", pluginSkill],
      ["chat/instructions.txt", chatInstr],
      ["chat/claude-md.txt", chatClaudeMd],
    ]) {
      assertNoActiveWorkersDoTheRest(txt, label);
    }

    const activeDriverRe = /(main\s+session|directly|driver|synthesi|keep\s+.*(comprehension|research|opus|fable)|do\s+not\s+delegate\s+.*(digestion|research)\s+to\s+haiku|never\s+.*haiku.*(digest|research))/i;
    assertMatch(card, activeDriverRe, "--card must affirm active Opus/Fable comprehension (no passive Haiku digestion)");
    assertMatch(
      readSkillBundleText(),
      activeDriverRe,
      "skill bundle must affirm active Opus/Fable comprehension (no passive Haiku digestion)"
    );
  },
});

registerTest({
  id: "T1-F5-06",
  tier: 1,
  features: ["F5"],
  title: "Mechanical lookup and test-run work (lookup row) starts on Haiku 5.5 · medium (locator / runner)",
  fn() {
    const p1 = routeClass("lookup", { profile: "max" });
    assertEqual(p1.temperament, "mechanical", "lookup prompt temperament");
    assertEqual(p1.model, "haiku", "lookup prompt model");
    assertEqual(p1.effort, "medium", "lookup prompt effort must be medium (never low)");
    assert(
      p1.delegate === "locator" || p1.class === "lookup",
      `expected delegate="locator" or class="lookup" for lookup prompt (got delegate=${p1.delegate}, class=${p1.class})`
    );

    const p2 = routeClass("lookup", { profile: "max" });
    assertEqual(p2.temperament, "mechanical", "test-run prompt temperament");
    assertEqual(p2.model, "haiku", "test-run prompt model");
    assertEqual(p2.effort, "medium", "test-run prompt effort must be medium (never low)");
    assert(
      p2.delegate === "runner" || p2.class === "lookup",
      `expected delegate="runner" or class="lookup" for test-run prompt (got delegate=${p2.delegate}, class=${p2.class})`
    );
  },
});

// ===========================================================================
// Feature F6 — Multi-Phase Playbooks & Written-Spec Handoff Hygiene (6 tests)
// ===========================================================================

registerTest({
  id: "T1-F6-01",
  tier: 1,
  features: ["F6"],
  title: "All 5 named multi-phase pipelines exist with >=2 phases & trigger/description in inputs & policy",
  fn() {
    const expectedPipelines = [
      "spec_then_build",
      "unblock_loop",
      "multi_window_digest",
      "scoped_build",
      "checkable_escalation",
    ];

    for (const rel of ["evidence/routing-inputs.json", "plugins/model-router/scripts/policy.json"]) {
      const doc = readRepoJson(rel);
      assert(doc.pipelines && typeof doc.pipelines === "object", `${rel} missing pipelines`);
      for (const name of expectedPipelines) {
        const pipe = doc.pipelines[name];
        assert(pipe && typeof pipe === "object", `${rel} missing pipeline "${name}"`);
        const phases = getPipelinePhases(pipe);
        assertGte(phases.length, 2, `${rel} pipeline "${name}" must define >= 2 ordered phases`);
        const meta = serialize(pipe.trigger || pipe.when || pipe.description || pipe.summary);
        assert(meta.trim().length > 5, `${rel} pipeline "${name}" must include trigger/description metadata`);
      }
    }
  },
});

registerTest({
  id: "T1-F6-02",
  tier: 1,
  features: ["F6"],
  title: "spec_then_build enforces architect (Fable) -> implementer (Opus) -> runner (Haiku) -> reviewer & written spec",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const pipe = policy.pipelines && policy.pipelines.spec_then_build;
    assert(pipe, "policy.json missing pipelines.spec_then_build");

    const phases = getPipelinePhases(pipe);
    const names = phases.map(getPhaseAgentName);
    const idxArch = names.findIndex((n) => n.includes("architect"));
    const idxImpl = names.findIndex((n) => n.includes("implementer"));
    const idxRun = names.findIndex((n) => n.includes("runner"));
    const idxRev = names.findIndex((n) => n.includes("reviewer"));

    assertGte(idxArch, 0, "spec_then_build missing architect phase");
    assertGte(idxImpl, 0, "spec_then_build missing implementer phase");
    assertGte(idxRun, 0, "spec_then_build missing runner phase");
    assertGte(idxRev, 0, "spec_then_build missing reviewer phase");
    assert(idxArch < idxImpl, `architect (${idxArch}) must precede implementer (${idxImpl})`);
    assert(idxImpl < idxRun, `implementer (${idxImpl}) must precede runner (${idxRun})`);

    assertMatch(
      JSON.stringify(pipe),
      /written\s+spec|self-contained\s+spec|spec\s+handoff|contract/i,
      "spec_then_build must mandate written-spec handoff"
    );
  },
});

registerTest({
  id: "T1-F6-03",
  tier: 1,
  features: ["F6"],
  title: "unblock_loop, multi_window_digest, scoped_build, and checkable_escalation encode exact phase order & models",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    assert(policy.pipelines, "policy.json missing pipelines");

    // 1. unblock_loop
    const unblockPhases = getPipelinePhases(policy.pipelines.unblock_loop);
    const unblockNames = unblockPhases.map(getPhaseAgentName);
    const ubArch = unblockNames.findIndex((n) => n.includes("architect"));
    const ubImpl = unblockNames.findIndex((n) => n.includes("implementer"));
    assert(ubArch >= 0 && ubImpl >= 0 && ubArch < ubImpl, "unblock_loop must order architect before implementer");

    // 2. multi_window_digest (structured phase validation; allows prohibition prose like "(NEVER Haiku!)")
    const digestPipe = policy.pipelines.multi_window_digest;
    assert(digestPipe, "policy.json missing pipelines.multi_window_digest");
    const digestPhases = getPipelinePhases(digestPipe);
    assertGte(digestPhases.length, 2, "multi_window_digest must define >= 2 phases");
    const digestStr = JSON.stringify(digestPipe).toLowerCase();
    assertMatch(digestStr, /digester/, "multi_window_digest must use digester");
    assertMatch(digestStr, /opus|fable/, "multi_window_digest must synthesize in opus/fable");

    const agentsMap = getAgentsMap(policy);
    const forbiddenDigestAgents = new Set(["locator", "runner", "scout", "haiku"]);
    for (let idx = 0; idx < digestPhases.length; idx++) {
      const step = digestPhases[idx];
      const agName = getPhaseAgentName(step);
      assert(
        !forbiddenDigestAgents.has(agName),
        `multi_window_digest phase ${idx} must NEVER resolve to Haiku/retired agent "${agName}"`
      );
      if (agName && agentsMap[agName]) {
        assertNotEqual(
          normalizeModelName(agentsMap[agName].model),
          "haiku",
          `multi_window_digest phase ${idx} agent "${agName}" must NOT use haiku`
        );
      }
      if (step && typeof step === "object") {
        if (step.model !== undefined && step.model !== null) {
          assertNotEqual(
            normalizeModelName(step.model),
            "haiku",
            `multi_window_digest phase ${idx} step.model must NEVER be haiku`
          );
        }
        if (Array.isArray(step.models)) {
          for (const m of step.models) {
            assertNotEqual(
              normalizeModelName(m),
              "haiku",
              `multi_window_digest phase ${idx} step.models must NEVER include haiku`
            );
          }
        } else if (step.models && typeof step.models === "object") {
          for (const [k, m] of Object.entries(step.models)) {
            assertNotEqual(
              normalizeModelName(m),
              "haiku",
              `multi_window_digest phase ${idx} step.models.${k} must NEVER be haiku`
            );
          }
        }
        if (step.model_by_profile && typeof step.model_by_profile === "object") {
          for (const [prof, m] of Object.entries(step.model_by_profile)) {
            assertNotEqual(
              normalizeModelName(m),
              "haiku",
              `multi_window_digest phase ${idx} model_by_profile.${prof} must NEVER be haiku`
            );
          }
        }
        const pair = normalizePair(step.pair || step.start);
        if (pair) {
          assertNotEqual(
            pair[0],
            "haiku",
            `multi_window_digest phase ${idx} pair/start must NEVER be haiku`
          );
        }
      }
    }

    // 3. scoped_build
    const scopedPhases = getPipelinePhases(policy.pipelines.scoped_build);
    const scopedNames = scopedPhases.map(getPhaseAgentName);
    const sbBuilder = scopedNames.findIndex((n) => n.includes("builder"));
    const sbRunner = scopedNames.findIndex((n) => n.includes("runner"));
    assert(sbBuilder >= 0 && sbRunner >= 0 && sbBuilder < sbRunner, "scoped_build must order builder before runner");

    // 4. checkable_escalation
    assert(policy.pipelines.checkable_escalation, "policy.json missing pipelines.checkable_escalation");
    const chkStr = JSON.stringify(policy.pipelines.checkable_escalation).toLowerCase();
    assertMatch(chkStr, /opus/, "checkable_escalation must use opus");
    assertMatch(chkStr, /\blow\b/, "checkable_escalation must include low pass-1");
    assertMatch(chkStr, /\bhigh\b/, "checkable_escalation must escalate to high");
    assertMatch(chkStr, /check|test|verif/, "checkable_escalation must require fast automated check");
  },
});

registerTest({
  id: "T1-F6-04",
  tier: 1,
  features: ["F6"],
  title: "Written-spec handoff rule is enforced in policy.agents.architect, architect.md, and standalone skill",
  fn() {
    const policy = readRepoJson("plugins/model-router/scripts/policy.json");
    const arch = getAgentsMap(policy).architect;
    const handoffRule = arch && arch.handoff_rule;
    assert(
      typeof handoffRule === "string" && handoffRule.trim().length > 10,
      "policy.agents.architect.handoff_rule must be a non-empty string"
    );
    assertMatch(handoffRule, /spec|contract|written|self-contained/i, "architect handoff_rule must require written spec");

    const archMd = readRepoText("plugins/model-router/agents/architect.md");
    assertMatch(archMd, /written\s+spec|self-contained|contract|handoff/i, "architect.md must instruct emitting a written spec");

    const skillText = readSkillBundleText();
    assertMatch(
      skillText,
      /written\s+spec|self-contained\s+spec|spec\s+handoff/i,
      "skill/model-router/ must document written-spec handoff when stepping down model tiers"
    );
  },
});

registerTest({
  id: "T1-F6-05",
  tier: 1,
  features: ["F6"],
  title: "Architecture + implementation work (architecture row) runs spec_then_build (Fable -> architect)",
  fn() {
    const out = routeClass("architecture", { profile: "max" });
    assertEqual(out.pipeline, "spec_then_build", "multi-phase architecture+implement pipeline");
    assertEqual(out.model, "fable", "spec_then_build phase-1 model on max");
    assertIncludes(["medium", "high"], out.effort, "spec_then_build phase-1 effort");
    assertEqual(out.delegate, "architect", "spec_then_build phase-1 delegate");
  },
});

registerTest({
  id: "T1-F6-06",
  tier: 1,
  features: ["F6"],
  title: "The digest and edit rows run multi_window_digest and scoped_build",
  fn() {
    const digestOut = routeClass("digest", { profile: "max" });
    assertEqual(digestOut.class, "digest", "monorepo digest class");
    assertEqual(digestOut.pipeline, "multi_window_digest", "monorepo digest pipeline");
    assertEqual(digestOut.delegate, "digester", "monorepo digest delegate");
    assertNotEqual(digestOut.model, "haiku", "monorepo digest must never route to haiku");

    const scopedOut = routeClass("edit", { profile: "max" });
    assertEqual(scopedOut.class, "edit", "scoped migration class");
    assertEqual(scopedOut.model, "sonnet", "scoped migration model");
    assertEqual(scopedOut.effort, "high", "scoped migration effort");
    assertEqual(scopedOut.delegate, "builder", "scoped migration delegate");
    assertEqual(scopedOut.pipeline, "scoped_build", "scoped migration pipeline");
  },
});
