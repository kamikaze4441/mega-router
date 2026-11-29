"use strict";

const childProcess = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  REPO_ROOT,
  ALL_FEATURES,
  assert,
  assertEqual,
  assertDeepEqual,
  assertGte,
  assertLt,
  assertThrows,
  assertExitZero,
  assertExitNonZero,
  assertHookDenied,
  assertHookAllowed,
  normalizePair,
  getStart,
  getCheckedStart,
  profileAllowsModel,
  getAgentsMap,
  getPhaseAgentName,
  citationResolvesInLedger,
  assertNoActiveFableMaxRecommendation,
  assertProCardNoFableRecommendations,
  assertNoActiveScoutMention,
  assertNoActiveWorkersDoTheRest,
  sha256File,
  runNode,
} = require("./lib/harness");

const {
  OPUS_5_BIO_RE,
  parseCsv,
  assertCsvProvenance,
  estimateTokens,
  countLines,
  parseFrontmatter,
  assertStandaloneSkillFrontmatter,
  assertPluginSkillFrontmatter,
  validateAgentFile,
  assertAgentReadOnly,
  crc32Fallback,
  computeCrc32,
  readZipArchive,
  assertSkillZipStructure,
  buildTestZip,
  sourceResolvesInSourcesMd,
  extractMarkdownSection,
} = require("./lib/validators");

const {
  withTempDir,
  createRepoSandbox,
  withRepoSandbox,
} = require("./lib/sandbox");

const ALLOWED_NODE_BUILTINS = new Set([
  "assert",
  "child_process",
  "crypto",
  "fs",
  "os",
  "path",
  "zlib",
]);

// Layer 1A/1B: Exhaustive ECMA-262 (ES2025) Lexical Keyword & Punctuator Tables
const DEFINITE_REGEX_PREFIX_KEYWORDS = new Set([
  "break",
  "case",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "extends",
  "in",
  "instanceof",
  "new",
  "return",
  "throw",
  "typeof",
  "void",
]);

const DEFINITE_DIV_KEYWORDS = new Set(["this", "super", "true", "false", "null"]);

const EXPR_PREFIX_KEYWORDS = new Set([
  "case",
  "delete",
  "extends",
  "in",
  "instanceof",
  "new",
  "return",
  "throw",
  "typeof",
  "void",
]);

const SAME_LINE_EXPR_KEYWORDS = new Set(["return", "throw", "yield"]);

const CONTROL_PAREN_KEYWORDS = new Set(["if", "while", "for", "with"]);

const THREE_CHAR_PUNCTS = new Set([
  "===",
  "!==",
  ">>>",
  "...",
  "**=",
  "<<=",
  ">>=",
  "&&=",
  "||=",
  "??=",
]);

const TWO_CHAR_PUNCTS = new Set([
  "=>",
  "++",
  "--",
  "&&",
  "||",
  "??",
  "==",
  "!=",
  "<=",
  ">=",
  "<<",
  ">>",
  "**",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
]);

const VALID_SINGLE_PUNCTS = new Set([
  ";",
  ",",
  ":",
  "?",
  "=",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "&",
  "|",
  "^",
  "!",
  "~",
  ".",
]);

// Punctuators that can NEVER legally follow a binary division `/` as its RHS start (L2-2 guard)
const IMPOSSIBLE_DIV_RHS_PUNCTS = new Set([
  ".",
  "?.",
  ";",
  ",",
  ")",
  "]",
  "}",
  ":",
  "?",
  "=>",
  "*",
  "/",
  "%",
  "**",
  "=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**=",
  "<<=",
  ">>=",
  ">>>=",
  "&=",
  "|=",
  "^=",
  "&&=",
  "||=",
  "??=",
  "&&",
  "||",
  "??",
  "==",
  "!=",
  "===",
  "!==",
  "<",
  "<=",
  ">",
  ">=",
  "<<",
  ">>",
  ">>>",
  "&",
  "|",
  "^",
]);

const UNICODE_ZS_RE = /^\p{Zs}$/u;
const UNICODE_ID_START_RE = /^\p{ID_Start}$/u;
const UNICODE_ID_CONT_RE = /^[\p{ID_Continue}\u200C\u200D]$/u;

function isLineTerminator(ch) {
  return ch === "\n" || ch === "\r" || ch === "\u2028" || ch === "\u2029";
}

function isJsWhitespace(ch) {
  const code = ch.charCodeAt(0);
  if (code <= 0x7f) {
    return code === 0x20 || code === 0x09 || code === 0x0c || code === 0x0b;
  }
  return code === 0x00a0 || code === 0xfeff || UNICODE_ZS_RE.test(ch);
}

function isIdentStart(cp, ch) {
  if (cp <= 0x7f) {
    return (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122) || cp === 95 || cp === 36;
  }
  return UNICODE_ID_START_RE.test(ch);
}

function isIdentPart(cp, ch) {
  if (cp <= 0x7f) {
    return (
      (cp >= 65 && cp <= 90) ||
      (cp >= 97 && cp <= 122) ||
      (cp >= 48 && cp <= 57) ||
      cp === 95 ||
      cp === 36
    );
  }
  return UNICODE_ID_CONT_RE.test(ch);
}

function listJsFilesRecursive(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listJsFilesRecursive(full));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      out.push(full);
    }
  }
  return out.sort();
}

function isTokenAfterDot(tokens, idx) {
  return Boolean(
    idx > 0 &&
      tokens[idx - 1].type === "punct" &&
      (tokens[idx - 1].value === "." || tokens[idx - 1].value === "?.")
  );
}

function isExprColon(tokens, colonIdx, delimStack) {
  const topDelim = delimStack.length > 0 ? delimStack[delimStack.length - 1] : null;
  if (topDelim && topDelim.type === "{" && topDelim.kind === "obj_expr") {
    return true;
  }
  let pDepth = 0;
  let bDepth = 0;
  let cDepth = 0;
  let tDepth = 0;
  let ternaryDepth = 0;
  for (let k = colonIdx - 1; k >= 0; k--) {
    const t = tokens[k];
    if (t.type === "template_tail") {
      tDepth++;
      continue;
    }
    if (t.type === "template_head") {
      if (tDepth === 0) break;
      tDepth--;
      continue;
    }
    if (t.type === "template_mid") {
      if (tDepth === 0) break;
      continue;
    }
    if (t.type === "punct") {
      if (t.value === ")") { pDepth++; continue; }
      if (t.value === "(") { if (pDepth === 0) break; pDepth--; continue; }
      if (t.value === "]") { bDepth++; continue; }
      if (t.value === "[") { if (bDepth === 0) break; bDepth--; continue; }
      if (t.value === "}") { cDepth++; continue; }
      if (t.value === "{") { if (cDepth === 0) break; cDepth--; continue; }
      if (pDepth === 0 && bDepth === 0 && cDepth === 0 && tDepth === 0) {
        if (t.value === ";") break;
        if (t.value === ":") { ternaryDepth++; continue; }
        if (t.value === "?") {
          if (ternaryDepth === 0) return true;
          ternaryDepth--;
          continue;
        }
      }
      continue;
    }
    if (
      pDepth === 0 &&
      bDepth === 0 &&
      cDepth === 0 &&
      tDepth === 0 &&
      t.type === "ident" &&
      (t.value === "case" || t.value === "default") &&
      !isTokenAfterDot(tokens, k)
    ) {
      return false;
    }
  }
  return false;
}

function isKeywordExprPrefix(tok, nextHasNewline, inAsync, inGenerator) {
  if (tok.hasUnicodeEscape) return false;
  if (tok.isForOfKeyword) return true;
  if (tok.value === "await") return Boolean(inAsync);
  if (tok.value === "yield") return Boolean(inGenerator && !nextHasNewline);
  if (EXPR_PREFIX_KEYWORDS.has(tok.value)) {
    if (SAME_LINE_EXPR_KEYWORDS.has(tok.value) && nextHasNewline) {
      return false;
    }
    return true;
  }
  return false;
}

function isExprPrefixAt(tokens, idx, delimStack, inAsync, inGenerator) {
  const before = idx > 0 ? tokens[idx - 1] : null;
  if (!before) return false;
  if (before.type === "template_head" || before.type === "template_mid") return true;
  if (before.type === "ident") {
    if (isTokenAfterDot(tokens, idx - 1)) return false;
    const nextHasNewline = Boolean(tokens[idx] && tokens[idx].hasNewlineBefore);
    return isKeywordExprPrefix(before, nextHasNewline, inAsync, inGenerator);
  }
  if (before.type === "punct") {
    if (before.value === "++" || before.value === "--") {
      return !before.postfix;
    }
    if (
      before.value === ";" ||
      before.value === "{" ||
      before.value === "}" ||
      before.value === ")" ||
      before.value === "]" ||
      before.value === "." ||
      before.value === "?."
    ) {
      return false;
    }
    if (before.value === ",") {
      const topDelim = delimStack.length > 0 ? delimStack[delimStack.length - 1] : null;
      if (topDelim && topDelim.type === "{" && topDelim.kind === "obj_expr") {
        return false;
      }
      return true;
    }
    if (before.value === ":") {
      return isExprColon(tokens, idx - 1, delimStack);
    }
    return true;
  }
  return false;
}

function analyzeFunctionOpenParen(tokens, delimStack, inAsync, inGenerator) {
  let k = tokens.length - 1;
  if (k >= 0 && tokens[k].type === "ident" && tokens[k].value !== "function") {
    if (isTokenAfterDot(tokens, k)) return null;
    k--;
  }
  let fnGenerator = false;
  if (k >= 0 && tokens[k].type === "punct" && tokens[k].value === "*") {
    fnGenerator = true;
    k--;
  }
  if (k < 0 || tokens[k].type !== "ident" || tokens[k].value !== "function" || tokens[k].hasUnicodeEscape) {
    return null;
  }
  if (isTokenAfterDot(tokens, k)) return null;
  let fnAsync = false;
  if (
    k > 0 &&
    tokens[k - 1].type === "ident" &&
    tokens[k - 1].value === "async" &&
    !tokens[k - 1].hasUnicodeEscape &&
    !isTokenAfterDot(tokens, k - 1) &&
    !tokens[k].hasNewlineBefore
  ) {
    fnAsync = true;
    k--;
  }
  const isExpr = isExprPrefixAt(tokens, k, delimStack, inAsync, inGenerator);
  return { kind: isExpr ? "fn_expr" : "fn_decl", fnAsync, fnGenerator };
}

function canTokenEndClassField(tokens, idx, inAsync, inGenerator) {
  if (idx < 0) return false;
  const tok = tokens[idx];
  if (tok.type === "ident") {
    if (
      !tok.hasUnicodeEscape &&
      !isTokenAfterDot(tokens, idx) &&
      (EXPR_PREFIX_KEYWORDS.has(tok.value) ||
        (tok.value === "await" && inAsync) ||
        (tok.value === "yield" && inGenerator))
    ) {
      return false;
    }
    return true;
  }
  if (
    tok.type === "private_ident" ||
    tok.type === "number" ||
    tok.type === "string" ||
    tok.type === "regex" ||
    tok.type === "template_plain" ||
    tok.type === "template_tail"
  ) {
    return true;
  }
  if (tok.type === "punct") {
    return (
      tok.value === ")" ||
      tok.value === "]" ||
      tok.value === "}" ||
      ((tok.value === "++" || tok.value === "--") && Boolean(tok.postfix))
    );
  }
  return false;
}

function analyzeMethodOpenParen(tokens, delimStack, inAsync, inGenerator) {
  const topDelim = delimStack.length > 0 ? delimStack[delimStack.length - 1] : null;
  if (!topDelim || topDelim.type !== "{" || (topDelim.kind !== "obj_expr" && !topDelim.isClassBody)) {
    return null;
  }
  const lastIdx = tokens.length - 1;
  if (lastIdx < 0) return null;
  const last = tokens[lastIdx];
  let nameIdx = lastIdx;
  if (last.type === "punct" && last.value === "]") {
    let bDepth = 1;
    let m = lastIdx - 1;
    while (m >= 0 && bDepth > 0) {
      if (tokens[m].type === "punct" && tokens[m].value === "]") bDepth++;
      else if (tokens[m].type === "punct" && tokens[m].value === "[") {
        bDepth--;
        if (bDepth === 0) break;
      }
      m--;
    }
    if (bDepth !== 0) return null;
    nameIdx = m;
  } else if (
    last.type === "ident" ||
    last.type === "private_ident" ||
    last.type === "string" ||
    last.type === "number"
  ) {
    if (last.type === "ident" && isTokenAfterDot(tokens, lastIdx)) return null;
    nameIdx = lastIdx;
  } else {
    return null;
  }

  let k = nameIdx - 1;
  let fnGenerator = false;
  let fnAsync = false;
  let sawGetSet = false;

  if (k >= 0 && tokens[k].type === "punct" && tokens[k].value === "*") {
    fnGenerator = true;
    k--;
  }
  if (
    k >= 0 &&
    tokens[k].type === "ident" &&
    tokens[k].value === "async" &&
    !tokens[k].hasUnicodeEscape &&
    !isTokenAfterDot(tokens, k) &&
    !tokens[k + 1].hasNewlineBefore
  ) {
    fnAsync = true;
    k--;
  } else if (
    !fnGenerator &&
    k >= 0 &&
    tokens[k].type === "ident" &&
    (tokens[k].value === "get" || tokens[k].value === "set") &&
    !tokens[k].hasUnicodeEscape &&
    !isTokenAfterDot(tokens, k)
  ) {
    sawGetSet = true;
    k--;
  }
  if (
    topDelim.isClassBody &&
    k >= 0 &&
    tokens[k].type === "ident" &&
    tokens[k].value === "static" &&
    !tokens[k].hasUnicodeEscape &&
    !isTokenAfterDot(tokens, k)
  ) {
    k--;
  }

  const headTokIdx = k + 1;
  const beforeHead = k >= 0 ? tokens[k] : null;
  if (!beforeHead) return null;
  const beforeHeadCanEndField = canTokenEndClassField(tokens, k, inAsync, inGenerator);
  const isValidMethodBoundary =
    (beforeHead.type === "punct" &&
      (beforeHead.value === "{" ||
        beforeHead.value === ";" ||
        beforeHead.value === "}" ||
        (topDelim.kind === "obj_expr" && beforeHead.value === ","))) ||
    (topDelim.isClassBody &&
      beforeHeadCanEndField &&
      Boolean(tokens[headTokIdx] && tokens[headTokIdx].hasNewlineBefore));

  if (!isValidMethodBoundary) return null;
  if (sawGetSet && (fnAsync || fnGenerator)) return null;
  return { kind: "method", fnAsync, fnGenerator };
}

function classifyOpenBrace(
  tokens,
  delimStack,
  pendingClassStack,
  lastClosedParen,
  pendingArrow,
  hasNewlineBefore,
  inAsync,
  inGenerator
) {
  const depth = delimStack.length;
  const topDelim = depth > 0 ? delimStack[depth - 1] : null;
  const baseMeta = { isClassBody: false, isArrowBody: false, inAsync, inGenerator, hasScope: true };

  function topPendingAtCurrentDepth() {
    if (pendingClassStack.length === 0) return null;
    const top = pendingClassStack[pendingClassStack.length - 1];
    return top.delimDepth === depth ? top : null;
  }

  // Direct class body (`class {` or `class Name {` without `extends`)
  const directPending = topPendingAtCurrentDepth();
  if (directPending && !directPending.seenExtends) {
    pendingClassStack.pop();
    return {
      kind: directPending.isExpr ? "fn_class_expr" : "block",
      isClassBody: true,
      isArrowBody: false,
      inAsync: false,
      inGenerator: false,
      outerInAsync: inAsync,
      outerInGenerator: inGenerator,
      hasScope: true,
    };
  }

  const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null;
  if (!prev) return { ...baseMeta, kind: "block" };
  if (prev.type === "template_head" || prev.type === "template_mid") {
    return { ...baseMeta, kind: "obj_expr" };
  }

  if (prev.type === "ident") {
    const prevAfterDot = isTokenAfterDot(tokens, tokens.length - 1);
    // C1 fix: inside ClassHeritage (`extends LeftHandSideExpression`), ONLY `extends` and `new`
    // can introduce an ObjectLiteral `{`. Every other identifier (incl. `await`, `of`, `Base`, `null`,
    // `this`, `obj.extends`) terminates ClassHeritage and opens the class body.
    const pending = topPendingAtCurrentDepth();
    if (pending && pending.seenExtends) {
      if (!prevAfterDot && !prev.hasUnicodeEscape && (prev.value === "extends" || prev.value === "new")) {
        return { ...baseMeta, kind: "obj_expr" };
      }
      pendingClassStack.pop();
      return {
        kind: pending.isExpr ? "fn_class_expr" : "block",
        isClassBody: true,
        isArrowBody: false,
        inAsync: false,
        inGenerator: false,
        outerInAsync: inAsync,
        outerInGenerator: inGenerator,
        hasScope: true,
      };
    }

    if (!prevAfterDot && !prev.hasUnicodeEscape) {
      // Class static initialization block: `class A { static { ... } }` resets async/generator scope
      if (prev.value === "static" && topDelim && topDelim.type === "{" && topDelim.isClassBody) {
        return {
          kind: "block",
          isClassBody: false,
          isArrowBody: false,
          inAsync: false,
          inGenerator: false,
          hasScope: true,
        };
      }
      // `export default { ... }`
      if (
        prev.value === "default" &&
        tokens.length > 1 &&
        tokens[tokens.length - 2].type === "ident" &&
        tokens[tokens.length - 2].value === "export" &&
        !tokens[tokens.length - 2].hasUnicodeEscape &&
        !isTokenAfterDot(tokens, tokens.length - 2)
      ) {
        return { ...baseMeta, kind: "obj_expr" };
      }
      // P3: Destructuring binding pattern `{ ... }` immediately after `const`/`let`/`var`
      if (prev.value === "const" || prev.value === "let" || prev.value === "var") {
        return { ...baseMeta, kind: "obj_expr" };
      }
      if (isKeywordExprPrefix(prev, hasNewlineBefore, inAsync, inGenerator)) {
        return { ...baseMeta, kind: "obj_expr" };
      }
    }
    return { ...baseMeta, kind: "block" };
  }

  if (prev.type === "punct") {
    if (prev.value === ")") {
      if (lastClosedParen && lastClosedParen.kind === "fn_expr") {
        return {
          kind: "fn_class_expr",
          isClassBody: false,
          isArrowBody: false,
          inAsync: Boolean(lastClosedParen.fnAsync),
          inGenerator: Boolean(lastClosedParen.fnGenerator),
          hasScope: true,
        };
      }
      if (
        lastClosedParen &&
        (lastClosedParen.kind === "fn_decl" || lastClosedParen.kind === "method")
      ) {
        return {
          kind: "block",
          isClassBody: false,
          isArrowBody: false,
          inAsync: Boolean(lastClosedParen.fnAsync),
          inGenerator: Boolean(lastClosedParen.fnGenerator),
          hasScope: true,
        };
      }
      if (lastClosedParen && lastClosedParen.kind === "control") {
        return { ...baseMeta, kind: "block" };
      }
      const pending = topPendingAtCurrentDepth();
      if (pending) {
        pendingClassStack.pop();
        return {
          kind: pending.isExpr ? "fn_class_expr" : "block",
          isClassBody: true,
          isArrowBody: false,
          inAsync: false,
          inGenerator: false,
          outerInAsync: inAsync,
          outerInGenerator: inGenerator,
          hasScope: true,
        };
      }
      return { ...baseMeta, kind: "block" };
    }
    if (prev.value === "]" || prev.value === "}") {
      const pending = topPendingAtCurrentDepth();
      if (pending) {
        pendingClassStack.pop();
        return {
          kind: pending.isExpr ? "fn_class_expr" : "block",
          isClassBody: true,
          isArrowBody: false,
          inAsync: false,
          inGenerator: false,
          outerInAsync: inAsync,
          outerInGenerator: inGenerator,
          hasScope: true,
        };
      }
      return { ...baseMeta, kind: "block" };
    }
    if (prev.value === "=>") {
      return {
        kind: "block",
        isClassBody: false,
        isArrowBody: true,
        inAsync: Boolean(pendingArrow && pendingArrow.isAsync),
        inGenerator: false,
        hasScope: true,
      };
    }
    if (prev.value === ";" || prev.value === "{" || prev.value === "." || prev.value === "?.") {
      return { ...baseMeta, kind: "block" };
    }
    if (prev.value === "++" || prev.value === "--") {
      return { ...baseMeta, kind: prev.postfix ? "block" : "obj_expr" };
    }
    if (prev.value === ":") {
      return { ...baseMeta, kind: isExprColon(tokens, tokens.length - 1, delimStack) ? "obj_expr" : "block" };
    }
    return { ...baseMeta, kind: "obj_expr" };
  }

  // Template literals (`template_plain`/`template_tail`), `private_ident`, literals, etc. can end `ClassHeritage`.
  const pending = topPendingAtCurrentDepth();
  if (pending) {
    pendingClassStack.pop();
    return {
      kind: pending.isExpr ? "fn_class_expr" : "block",
      isClassBody: true,
      isArrowBody: false,
      inAsync: false,
      inGenerator: false,
      outerInAsync: inAsync,
      outerInGenerator: inGenerator,
      hasScope: true,
    };
  }
  return { ...baseMeta, kind: "block" };
}

function canPrecedeRegex(
  tokens,
  lastClosedParen,
  lastClosedBraceExpr,
  inAsync,
  inGenerator,
  hasNewlineBefore,
  declState
) {
  const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null;
  if (!prev) return true;
  if (prev.type === "template_head" || prev.type === "template_mid") return true;
  if (prev.type === "unknown" || prev.type === "illegal_backslash") return false;
  if (prev.type === "string") {
    return Boolean(prev.isModuleSpec && hasNewlineBefore);
  }
  if (prev.type === "punct") {
    if (prev.value === "]" || prev.value === "." || prev.value === "?.") return false;
    if (prev.value === "++" || prev.value === "--") return !prev.postfix;
    if (prev.value === ")") return Boolean(lastClosedParen && lastClosedParen.kind === "control");
    if (prev.value === "}") return !lastClosedBraceExpr;
    return true;
  }
  if (prev.type === "ident") {
    if (isTokenAfterDot(tokens, tokens.length - 1)) {
      return false;
    }
    if (!prev.hasUnicodeEscape) {
      if (prev.isForOfKeyword) return true;
      if (DEFINITE_REGEX_PREFIX_KEYWORDS.has(prev.value)) return true;
      if (prev.value === "await" && inAsync) return true;
      if (prev.value === "yield" && inGenerator) return true;
    }
    // Labeled `break lbl\n/re/` and `continue lbl\n/re/` ASI (E14 / N5)
    if (hasNewlineBefore && !prev.hasNewlineBefore && tokens.length >= 2) {
      const prev2 = tokens[tokens.length - 2];
      if (
        prev2.type === "ident" &&
        !prev2.hasUnicodeEscape &&
        (prev2.value === "break" || prev2.value === "continue") &&
        !isTokenAfterDot(tokens, tokens.length - 2)
      ) {
        return true;
      }
    }
    // Uninitialized `var x\n/re/` and `let x\n/re/` ASI (N4)
    if (declState === "uninit" && hasNewlineBefore) {
      return true;
    }
    return false;
  }
  return false;
}

// Category-3 discriminator for Layer-2 symmetric shadow verification:
// True ONLY for context-dependent predecessors of `/` (`}`, `)`, `++`, `--`, `string`,
// or newline-preceded / contextual `await`/`yield`/`of` non-dot `ident`).
function isCat3Prev(tokens, tokNewline) {
  const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null;
  if (!prev) return false;
  if (prev.type === "string") return true;
  if (prev.type === "punct") {
    return prev.value === "}" || prev.value === ")" || prev.value === "++" || prev.value === "--";
  }
  if (prev.type === "ident") {
    if (isTokenAfterDot(tokens, tokens.length - 1)) return false;
    if (
      !prev.hasUnicodeEscape &&
      (DEFINITE_REGEX_PREFIX_KEYWORDS.has(prev.value) || DEFINITE_DIV_KEYWORDS.has(prev.value))
    ) {
      return false;
    }
    return Boolean(
      tokNewline ||
        (!prev.hasUnicodeEscape &&
          (prev.value === "await" || prev.value === "yield" || prev.value === "of"))
    );
  }
  return false;
}

// Complete ECMA-262 §12.9.4 + §12.9.6.1 + Annex B §B.1.2 String/Template Escape Decoder
function unescapeJsString(raw, isTemplate = false) {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === "n") { out += "\n"; i++; continue; }
      if (next === "r") { out += "\r"; i++; continue; }
      if (next === "t") { out += "\t"; i++; continue; }
      if (next === "b") { out += "\b"; i++; continue; }
      if (next === "f") { out += "\f"; i++; continue; }
      if (next === "v") { out += "\v"; i++; continue; }
      // All 5 ECMA-262 LineContinuations (§12.9.4): \LF, \CRLF, \CR, \LS, \PS -> ""
      if (next === "\n" || next === "\u2028" || next === "\u2029") { i++; continue; }
      if (next === "\r") { i += raw[i + 2] === "\n" ? 2 : 1; continue; }
      if (next === "x" && /^[0-9a-fA-F]{2}$/.test(raw.slice(i + 2, i + 4))) {
        out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 4), 16));
        i += 3;
        continue;
      }
      if (next === "u") {
        if (raw[i + 2] === "{") {
          const closeBrace = raw.indexOf("}", i + 3);
          if (closeBrace !== -1) {
            const hex = raw.slice(i + 3, closeBrace);
            if (/^[0-9a-fA-F]+$/.test(hex)) {
              const cp = parseInt(hex, 16);
              if (cp <= 0x10ffff) {
                out += String.fromCodePoint(cp);
                i = closeBrace;
                continue;
              }
            }
          }
        } else if (/^[0-9a-fA-F]{4}$/.test(raw.slice(i + 2, i + 6))) {
          out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16));
          i += 5;
          continue;
        }
      }
      // Null escape \0 and Annex B §B.1.2 LegacyOctalEscapeSequence (non-template strings)
      if (!isTemplate && next >= "0" && next <= "7") {
        const maxLen = next <= "3" ? 3 : 2;
        let oct = next;
        let j = i + 2;
        while (oct.length < maxLen && j < raw.length && raw[j] >= "0" && raw[j] <= "7") {
          oct += raw[j];
          j++;
        }
        out += String.fromCharCode(parseInt(oct, 8));
        i = j - 1;
        continue;
      }
      if (isTemplate && next === "0" && !(raw[i + 2] >= "0" && raw[i + 2] <= "9")) {
        out += "\0";
        i++;
        continue;
      }
      // Strict-mode NonEscapeCharacter / IdentityEscape (\\, \', \", \`, \/, \o, \Z, \8, \9, \$, ...)
      out += next;
      i++;
      continue;
    }
    // Template TRV normalization (§12.9.6.1): unescaped \r\n and \r normalize to \n
    if (isTemplate && ch === "\r") {
      if (raw[i + 1] === "\n") i++;
      out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

function readUnicodeEscapeAt(src, pos) {
  if (src[pos] !== "\\" || src[pos + 1] !== "u") return null;
  if (src[pos + 2] === "{") {
    const close = src.indexOf("}", pos + 3);
    if (close === -1) return null;
    const hex = src.slice(pos + 3, close);
    if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
    const cp = parseInt(hex, 16);
    if (cp > 0x10ffff) return null;
    return { ch: String.fromCodePoint(cp), cp, nextPos: close + 1 };
  }
  const hex = src.slice(pos + 2, pos + 6);
  if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
  const cp = parseInt(hex, 16);
  return { ch: String.fromCharCode(cp), cp, nextPos: pos + 6 };
}

/**
 * Full ECMA-262 (ES2025) + Annex B JavaScript lexer with unified grammar-context stack,
 * exact LineTerminator / whitespace / Unicode identifier / private-identifier / escape decoding,
 * L2-1 fail-closed delimiter balance, and Category-3 tagging for Layer-2 shadow verification.
 */
function tokenizeJs(source, label = "<source>", options = null) {
  const forcedDivAt = options && typeof options.forcedDivAt === "number" ? options.forcedDivAt : -1;
  const forcedRegexAt = options && typeof options.forcedRegexAt === "number" ? options.forcedRegexAt : -1;

  const tokens = [];
  const comments = [];
  const delimStack = [];
  const conciseArrowStack = [];
  const pendingClassStack = [];
  const declByDepth = new Map();

  let pendingArrow = null;
  let importExportState = null;
  let pendingTopImport = false;
  let isEsmModule = false;
  let lastClosedParen = null;
  let lastClosedBraceExpr = false;
  let lastClosedBraceArrow = false;
  let atLineStart = true;
  let hasNewlineBefore = false;
  let i = 0;
  let line = 1;
  const len = source.length;

  function topDelim() {
    return delimStack.length > 0 ? delimStack[delimStack.length - 1] : null;
  }

  function isInObjExpr() {
    const td = topDelim();
    return Boolean(td && td.type === "{" && td.kind === "obj_expr");
  }

  function isInClassBody() {
    const td = topDelim();
    return Boolean(td && td.type === "{" && td.isClassBody === true);
  }

  function getForHeader() {
    const td = topDelim();
    return td && td.type === "(" && td.isForHeader ? td.forState : null;
  }

  function getDeclState() {
    const d = declByDepth.get(delimStack.length);
    return d ? d.state : null;
  }

  function getActiveScope() {
    let scopeIdx = -1;
    for (let k = delimStack.length - 1; k >= 0; k--) {
      if (delimStack[k].hasScope) {
        scopeIdx = k;
        break;
      }
    }
    if (conciseArrowStack.length > 0) {
      const topArrow = conciseArrowStack[conciseArrowStack.length - 1];
      if (topArrow.delimDepth > scopeIdx) {
        return { inAsync: topArrow.isAsync, inGenerator: false };
      }
    }
    if (scopeIdx >= 0) {
      return {
        inAsync: Boolean(delimStack[scopeIdx].inAsync),
        inGenerator: Boolean(delimStack[scopeIdx].inGenerator),
      };
    }
    return { inAsync: isEsmModule, inGenerator: false };
  }

  function clearClosedState() {
    lastClosedParen = null;
    lastClosedBraceExpr = false;
    lastClosedBraceArrow = false;
  }

  function isTopPendingAtCurrentDepth() {
    if (pendingClassStack.length === 0) return false;
    return pendingClassStack[pendingClassStack.length - 1].delimDepth === delimStack.length;
  }

  function popPendingIfNotExtends() {
    if (isTopPendingAtCurrentDepth() && !pendingClassStack[pendingClassStack.length - 1].seenExtends) {
      pendingClassStack.pop();
    }
  }

  function popAllPendingAtCurrentDepth() {
    while (isTopPendingAtCurrentDepth()) {
      pendingClassStack.pop();
    }
  }

  function popConciseArrowsAtCurrentDepth() {
    const d = delimStack.length;
    while (conciseArrowStack.length > 0 && conciseArrowStack[conciseArrowStack.length - 1].delimDepth === d) {
      conciseArrowStack.pop();
    }
  }

  function pruneStatesForDepth(depth) {
    while (pendingClassStack.length > 0 && pendingClassStack[pendingClassStack.length - 1].delimDepth > depth) {
      pendingClassStack.pop();
    }
    while (conciseArrowStack.length > 0 && conciseArrowStack[conciseArrowStack.length - 1].delimDepth > depth) {
      conciseArrowStack.pop();
    }
    for (const k of Array.from(declByDepth.keys())) {
      if (k > depth) declByDepth.delete(k);
    }
  }

  function clearExpectDecl() {
    const d = declByDepth.get(delimStack.length);
    if (d && d.state === "expect") {
      declByDepth.delete(delimStack.length);
    }
  }

  function promotePendingArrowIfNonBrace() {
    if (pendingArrow !== null) {
      conciseArrowStack.push({
        isAsync: pendingArrow.isAsync,
        delimDepth: pendingArrow.delimDepth,
        ternaryDepth: 0,
      });
      pendingArrow = null;
    }
  }

  function prevEndsExpr() {
    const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null;
    if (!prev) return false;
    if (prev.type === "punct" && prev.value === "}" && lastClosedBraceArrow) return true;
    const { inAsync, inGenerator } = getActiveScope();
    return !canPrecedeRegex(
      tokens,
      lastClosedParen,
      lastClosedBraceExpr,
      inAsync,
      inGenerator,
      false,
      null
    );
  }

  function isAsiTerminatingNext(nextKind, nextValue) {
    if (nextKind === "ident") {
      return nextValue !== "in" && nextValue !== "instanceof";
    }
    if (nextKind === "private_ident" || nextKind === "number" || nextKind === "string" || nextKind === "open_brace") {
      return true;
    }
    if (nextKind === "punct") {
      return nextValue === "!" || nextValue === "~" || nextValue === "++" || nextValue === "--";
    }
    return false;
  }

  function maybeCloseAsiContextsBefore(nextKind, nextValue) {
    if (!hasNewlineBefore) return;
    const depth = delimStack.length;
    const decl = declByDepth.get(depth);
    if (decl) {
      if (decl.state === "uninit") {
        if (nextKind !== "slash" && !(nextKind === "punct" && (nextValue === "=" || nextValue === ","))) {
          declByDepth.delete(depth);
        }
      } else if (decl.state === "init") {
        if (prevEndsExpr() && isAsiTerminatingNext(nextKind, nextValue)) {
          declByDepth.delete(depth);
        }
      }
    }
    if (
      conciseArrowStack.length > 0 &&
      conciseArrowStack[conciseArrowStack.length - 1].delimDepth === depth &&
      prevEndsExpr() &&
      isAsiTerminatingNext(nextKind, nextValue)
    ) {
      popConciseArrowsAtCurrentDepth();
    }
  }

  function resolvePendingTopImport(tok) {
    if (!pendingTopImport) return;
    pendingTopImport = false;
    if (tok.type === "punct" && (tok.value === "(" || tok.value === ".")) {
      importExportState = null;
    } else {
      isEsmModule = true;
    }
  }

  function emitToken(tok) {
    resolvePendingTopImport(tok);
    tokens.push(tok);
    atLineStart = false;
    hasNewlineBefore = false;
  }

  function readIdentifierTail(startPos) {
    let val = "";
    let hasUnicodeEscape = false;
    let pos = startPos;
    while (pos < len) {
      if (source[pos] === "\\") {
        const esc = readUnicodeEscapeAt(source, pos);
        if (!esc || !isIdentPart(esc.cp, esc.ch)) break;
        val += esc.ch;
        hasUnicodeEscape = true;
        pos = esc.nextPos;
        continue;
      }
      const cp = source.codePointAt(pos);
      const step = cp > 0xffff ? 2 : 1;
      const chStr = step === 2 ? source.slice(pos, pos + 2) : source[pos];
      if (isIdentPart(cp, chStr)) {
        val += chStr;
        pos += step;
      } else {
        break;
      }
    }
    return { val, hasUnicodeEscape, nextPos: pos };
  }

  // Skip hashbang on line 1 (stops before any ECMA-262 LineTerminator)
  if (source.startsWith("#!")) {
    const startIdx = i;
    while (i < len && !isLineTerminator(source[i])) i++;
    comments.push({ start: startIdx, end: i, line: 1, endLine: 1, kind: "hashbang" });
  }

  function readTemplateChunk(startLine, tokStart, isResume, tokHasNewlineBefore) {
    let raw = "";
    while (i < len) {
      const ch = source[i];
      if (ch === "\\") {
        if (i + 1 >= len) {
          throw new Error(`Lexer error in ${label}:${startLine}: unclosed template literal escape`);
        }
        if (source[i + 1] === "\r" && source[i + 2] === "\n") {
          line++;
          raw += "\\\r\n";
          i += 3;
          continue;
        }
        if (isLineTerminator(source[i + 1])) line++;
        raw += ch + source[i + 1];
        i += 2;
        continue;
      }
      if (ch === "`") {
        i++;
        const rawNorm = raw.replace(/\r\n?/g, "\n");
        const cooked = unescapeJsString(raw, true);
        if (isResume) {
          emitToken({
            type: "template_tail",
            value: cooked,
            raw: rawNorm,
            line: startLine,
            endLine: line,
            start: tokStart,
            end: i,
            hasNewlineBefore: false,
          });
        } else {
          popPendingIfNotExtends();
          const forHdr = getForHeader();
          if (forHdr) forHdr.canBeForOf = false;
          emitToken({
            type: "template_plain",
            value: cooked,
            raw: rawNorm,
            line: startLine,
            endLine: line,
            start: tokStart,
            end: i,
            hasNewlineBefore: tokHasNewlineBefore,
          });
        }
        clearClosedState();
        return;
      }
      if (ch === "$" && source[i + 1] === "{") {
        i += 2;
        const rawNorm = raw.replace(/\r\n?/g, "\n");
        const cooked = unescapeJsString(raw, true);
        if (isResume) {
          delimStack.push({ type: "${", line });
          emitToken({
            type: "template_mid",
            value: cooked,
            raw: rawNorm,
            line: startLine,
            endLine: line,
            start: tokStart,
            end: i,
            hasNewlineBefore: false,
          });
        } else {
          popPendingIfNotExtends();
          const forHdr = getForHeader();
          if (forHdr) forHdr.canBeForOf = false;
          delimStack.push({ type: "${", line });
          emitToken({
            type: "template_head",
            value: cooked,
            raw: rawNorm,
            line: startLine,
            endLine: line,
            start: tokStart,
            end: i,
            hasNewlineBefore: tokHasNewlineBefore,
          });
        }
        clearClosedState();
        return;
      }
      if (ch === "\r") {
        if (source[i + 1] === "\n") {
          raw += "\r\n";
          i += 2;
        } else {
          raw += "\r";
          i++;
        }
        line++;
        continue;
      }
      if (ch === "\n" || ch === "\u2028" || ch === "\u2029") {
        line++;
      }
      raw += ch;
      i++;
    }
    throw new Error(`Lexer error in ${label}:${startLine}: unclosed template literal`);
  }

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // ECMA-262 §12.2 Whitespace (ASCII fast-path + NBSP/BOM/\p{Zs})
    if (isJsWhitespace(ch)) {
      i++;
      continue;
    }

    // ECMA-262 §12.3 LineTerminator (\n, \r\n, \r, \u2028, \u2029)
    if (isLineTerminator(ch)) {
      if (ch === "\r" && next === "\n") i += 2;
      else i++;
      line++;
      hasNewlineBefore = true;
      atLineStart = true;
      continue;
    }

    // Single-line comment `//` (terminates before any ECMA-262 LineTerminator)
    if (ch === "/" && next === "/") {
      const startIdx = i;
      const startLine = line;
      i += 2;
      while (i < len && !isLineTerminator(source[i])) i++;
      comments.push({ start: startIdx, end: i, line: startLine, endLine: startLine, kind: "line" });
      continue;
    }

    // Annex B §B.1.1 SingleLineHTMLOpenComment `<!--` (valid anywhere in Script/CJS mode)
    if (ch === "<" && source.slice(i, i + 4) === "<!--") {
      const startIdx = i;
      const startLine = line;
      i += 4;
      while (i < len && !isLineTerminator(source[i])) i++;
      comments.push({ start: startIdx, end: i, line: startLine, endLine: startLine, kind: "html" });
      continue;
    }

    // Annex B §B.1.1 SingleLineHTMLCloseComment `-->` (valid ONLY at line start / after multiline /* */)
    if (atLineStart && ch === "-" && source.slice(i, i + 3) === "-->") {
      const startIdx = i;
      const startLine = line;
      i += 3;
      while (i < len && !isLineTerminator(source[i])) i++;
      comments.push({ start: startIdx, end: i, line: startLine, endLine: startLine, kind: "html" });
      continue;
    }

    // Multi-line block comment `/* ... */` (updates hasNewlineBefore & atLineStart on any LineTerminator)
    if (ch === "/" && next === "*") {
      const startIdx = i;
      const startLine = line;
      i += 2;
      let closed = false;
      let sawNewline = false;
      while (i < len) {
        if (source[i] === "*" && source[i + 1] === "/") {
          i += 2;
          closed = true;
          break;
        }
        if (isLineTerminator(source[i])) {
          if (source[i] === "\r" && source[i + 1] === "\n") i += 2;
          else i++;
          line++;
          sawNewline = true;
          continue;
        }
        i++;
      }
      if (!closed) {
        throw new Error(`Lexer error in ${label}:${startLine}: unclosed block comment`);
      }
      if (sawNewline) {
        hasNewlineBefore = true;
        atLineStart = true;
      }
      comments.push({ start: startIdx, end: i, line: startLine, endLine: line, kind: "block" });
      continue;
    }

    // Regex literal vs division operator (`/` or `/=`)
    if (ch === "/") {
      const startLine = line;
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      const cat3 = isCat3Prev(tokens, tokNewline);
      const prevBeforeSlash = tokens.length > 0 ? tokens[tokens.length - 1] : null;
      const isControlCloseParen = Boolean(
        prevBeforeSlash &&
          prevBeforeSlash.type === "punct" &&
          prevBeforeSlash.value === ")" &&
          lastClosedParen &&
          lastClosedParen.kind === "control"
      );
      const { inAsync, inGenerator } = getActiveScope();
      const declState = getDeclState();

      let isRegex;
      if (i === forcedDivAt) {
        isRegex = false;
      } else if (i === forcedRegexAt) {
        isRegex = true;
      } else {
        isRegex = canPrecedeRegex(
          tokens,
          lastClosedParen,
          lastClosedBraceExpr,
          inAsync,
          inGenerator,
          tokNewline,
          declState
        );
      }

      if (isRegex) {
        promotePendingArrowIfNonBrace();
        if (declState === "uninit" && tokNewline) {
          declByDepth.delete(delimStack.length);
        } else {
          clearExpectDecl();
        }
        i++;
        let inCharClass = false;
        let closed = false;
        while (i < len) {
          const c = source[i];
          if (c === "\\") {
            if (i + 1 >= len || isLineTerminator(source[i + 1])) {
              throw new Error(`Lexer error in ${label}:${startLine}: unclosed regex escape`);
            }
            i += 2;
            continue;
          }
          if (isLineTerminator(c)) {
            throw new Error(`Lexer error in ${label}:${startLine}: unclosed regex literal`);
          }
          if (c === "[") {
            inCharClass = true;
          } else if (c === "]") {
            inCharClass = false;
          } else if (c === "/" && !inCharClass) {
            i++;
            closed = true;
            break;
          }
          i++;
        }
        if (!closed) {
          throw new Error(`Lexer error in ${label}:${startLine}: unclosed regex literal`);
        }
        const bodyEnd = i - 1;
        const flagStart = i;
        while (i < len && /[a-zA-Z]/.test(source[i])) i++;
        popPendingIfNotExtends();
        const forHdr = getForHeader();
        if (forHdr) forHdr.canBeForOf = false;
        emitToken({
          type: "regex",
          value: source.slice(startIdx, i),
          body: source.slice(startIdx + 1, bodyEnd),
          flags: source.slice(flagStart, i),
          line: startLine,
          start: startIdx,
          bodyEnd,
          end: i,
          hasNewlineBefore: tokNewline,
          cat3: cat3 && !isControlCloseParen,
        });
        clearClosedState();
        continue;
      }

      // Division punctuator (`/` or `/=`)
      promotePendingArrowIfNonBrace();
      clearExpectDecl();
      popPendingIfNotExtends();
      const forHdr = getForHeader();
      if (forHdr) forHdr.canBeForOf = false;
      const isDivAssign = next === "=";
      i += isDivAssign ? 2 : 1;
      emitToken({
        type: "punct",
        value: isDivAssign ? "/=" : "/",
        line: startLine,
        start: startIdx,
        end: i,
        hasNewlineBefore: tokNewline,
        cat3Div: cat3,
      });
      clearClosedState();
      continue;
    }

    // Single / Double-quoted string literal
    if (ch === "'" || ch === '"') {
      promotePendingArrowIfNonBrace();
      maybeCloseAsiContextsBefore("string", ch);
      clearExpectDecl();
      const quote = ch;
      const startLine = line;
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      i++;
      let raw = "";
      let closed = false;
      while (i < len) {
        const c = source[i];
        if (c === "\\") {
          if (i + 1 >= len) {
            throw new Error(`Lexer error in ${label}:${startLine}: unclosed string escape`);
          }
          if (source[i + 1] === "\r" && source[i + 2] === "\n") {
            line++;
            raw += "\\\r\n";
            i += 3;
            continue;
          }
          if (isLineTerminator(source[i + 1])) line++;
          raw += c + source[i + 1];
          i += 2;
          continue;
        }
        if (c === "\n" || c === "\r") {
          throw new Error(`Lexer error in ${label}:${startLine}: unclosed string literal`);
        }
        if (c === "\u2028" || c === "\u2029") {
          line++;
        }
        if (c === quote) {
          i++;
          closed = true;
          break;
        }
        raw += c;
        i++;
      }
      if (!closed) {
        throw new Error(`Lexer error in ${label}:${startLine}: unclosed string literal`);
      }
      popPendingIfNotExtends();
      const forHdr = getForHeader();
      if (forHdr) forHdr.canBeForOf = false;
      let isModuleSpec = false;
      if (delimStack.length === 0 && importExportState !== null) {
        const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null;
        if (
          prev &&
          prev.type === "ident" &&
          !prev.hasUnicodeEscape &&
          !isTokenAfterDot(tokens, tokens.length - 1) &&
          ((importExportState === "import" && (prev.value === "import" || prev.value === "from")) ||
            (importExportState === "export" && prev.value === "from"))
        ) {
          isModuleSpec = true;
          importExportState = null;
        }
      }
      emitToken({
        type: "string",
        value: unescapeJsString(raw, false),
        line: startLine,
        endLine: line,
        start: startIdx,
        end: i,
        hasNewlineBefore: tokNewline,
        isModuleSpec,
      });
      clearClosedState();
      continue;
    }

    // Template literal
    if (ch === "`") {
      promotePendingArrowIfNonBrace();
      if (hasNewlineBefore && lastClosedBraceArrow) {
        declByDepth.delete(delimStack.length);
        popConciseArrowsAtCurrentDepth();
      }
      maybeCloseAsiContextsBefore("template", ch);
      clearExpectDecl();
      const startLine = line;
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      i++;
      readTemplateChunk(startLine, startIdx, false, tokNewline);
      continue;
    }

    // Braces (unified delimStack + L2-1 fail-closed delimiter balance)
    if (ch === "{") {
      maybeCloseAsiContextsBefore("open_brace", "{");
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      const decl = declByDepth.get(delimStack.length);
      if (decl && decl.state === "expect") {
        decl.state = "init";
      }
      // Fix 1 (R2-I6-1 / B2): Only tag a method name as `isMethodName = true` when `{` immediately
      // follows its parameter `)` — dynamic `import(...)` can never be followed by `{`.
      const prevBeforeBrace = tokens.length > 0 ? tokens[tokens.length - 1] : null;
      if (
        prevBeforeBrace &&
        prevBeforeBrace.type === "punct" &&
        prevBeforeBrace.value === ")" &&
        lastClosedParen &&
        lastClosedParen.kind === "method" &&
        lastClosedParen.methodNameTok
      ) {
        lastClosedParen.methodNameTok.isMethodName = true;
      }
      const { inAsync, inGenerator } = getActiveScope();
      const braceMeta = classifyOpenBrace(
        tokens,
        delimStack,
        pendingClassStack,
        lastClosedParen,
        pendingArrow,
        tokNewline,
        inAsync,
        inGenerator
      );
      pendingArrow = null;
      delimStack.push({ type: "{", line, ...braceMeta });
      emitToken({
        type: "punct",
        value: "{",
        line,
        start: startIdx,
        end: startIdx + 1,
        hasNewlineBefore: tokNewline,
      });
      clearClosedState();
      i++;
      continue;
    }
    if (ch === "}") {
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      const td = topDelim();
      if (!td) {
        throw new Error(`Lexer error in ${label}:${line}: unmatched '}'`);
      }
      if (td.type === "${") {
        popAllPendingAtCurrentDepth();
        popConciseArrowsAtCurrentDepth();
        declByDepth.delete(delimStack.length);
        delimStack.pop();
        pruneStatesForDepth(delimStack.length);
        const resumeLine = line;
        i++;
        readTemplateChunk(resumeLine, startIdx, true, false);
        continue;
      }
      if (td.type !== "{") {
        throw new Error(`Lexer error in ${label}:${line}: unmatched '}' (expected closing '${td.type}')`);
      }
      popAllPendingAtCurrentDepth();
      popConciseArrowsAtCurrentDepth();
      declByDepth.delete(delimStack.length);
      const closedBrace = delimStack.pop();
      pruneStatesForDepth(delimStack.length);
      const forHdr = getForHeader();
      if (forHdr && forHdr.canBeForOf) {
        forHdr.hasLhsToken = true;
        forHdr.prevWasForDeclKw = false;
      }
      const isExprBrace = closedBrace.kind === "obj_expr" || closedBrace.kind === "fn_class_expr";
      emitToken({
        type: "punct",
        value: "}",
        line,
        start: startIdx,
        end: startIdx + 1,
        hasNewlineBefore: tokNewline,
        closedBraceExpr: isExprBrace,
      });
      clearClosedState();
      lastClosedBraceExpr = isExprBrace;
      lastClosedBraceArrow = Boolean(closedBrace.isArrowBody);
      i++;
      continue;
    }

    // Brackets
    if (ch === "[") {
      promotePendingArrowIfNonBrace();
      if (hasNewlineBefore && lastClosedBraceArrow) {
        declByDepth.delete(delimStack.length);
        popConciseArrowsAtCurrentDepth();
      }
      popPendingIfNotExtends();
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      const decl = declByDepth.get(delimStack.length);
      if (decl && decl.state === "expect") {
        decl.state = "init";
      }
      // Computed class member key `[await /'/]() {}` inherits outer async/generator scope (ECMA-262)
      const td = topDelim();
      const prevIdx = tokens.length - 1;
      const prev = prevIdx >= 0 ? tokens[prevIdx] : null;
      let bracketEntry = { type: "[", line };
      if (td && td.type === "{" && td.isClassBody) {
        const { inAsync: curInAsync, inGenerator: curInGen } = getActiveScope();
        const prev2 = prevIdx > 0 ? tokens[prevIdx - 1] : null;
        const isStarAtMemberStart = Boolean(
          prev &&
            prev.type === "punct" &&
            prev.value === "*" &&
            (!prev2 ||
              prev.hasNewlineBefore ||
              (prev2.type === "punct" && (prev2.value === "{" || prev2.value === ";" || prev2.value === "}")) ||
              (prev2.type === "ident" &&
                !prev2.hasUnicodeEscape &&
                (prev2.value === "static" || prev2.value === "async")))
        );
        const prevIsFieldInitContinuation = Boolean(
          prev2 &&
            prev2.type === "punct" &&
            (prev2.value === "=" ||
              prev2.value === "+" ||
              prev2.value === "-" ||
              prev2.value === "*" ||
              prev2.value === "/" ||
              prev2.value === "," ||
              prev2.value === ":" ||
              prev2.value === "?")
        );
        const isComputedKeyBoundary =
          !prev ||
          (prev.type === "punct" && (prev.value === "{" || prev.value === ";" || prev.value === "}")) ||
          isStarAtMemberStart ||
          (prev.type === "ident" &&
            !prev.hasUnicodeEscape &&
            !isTokenAfterDot(tokens, prevIdx) &&
            (prev.value === "static" ||
              prev.value === "async" ||
              prev.value === "get" ||
              prev.value === "set")) ||
          (tokNewline &&
            canTokenEndClassField(tokens, prevIdx, curInAsync, curInGen) &&
            !prevIsFieldInitContinuation);
        if (isComputedKeyBoundary) {
          bracketEntry = {
            type: "[",
            line,
            hasScope: true,
            inAsync: Boolean(td.outerInAsync),
            inGenerator: Boolean(td.outerInGenerator),
          };
        }
      }
      delimStack.push(bracketEntry);
      emitToken({
        type: "punct",
        value: "[",
        line,
        start: startIdx,
        end: startIdx + 1,
        hasNewlineBefore: tokNewline,
      });
      clearClosedState();
      i++;
      continue;
    }
    if (ch === "]") {
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      const td = topDelim();
      if (!td || td.type !== "[") {
        throw new Error(`Lexer error in ${label}:${line}: unmatched ']'`);
      }
      popConciseArrowsAtCurrentDepth();
      declByDepth.delete(delimStack.length);
      delimStack.pop();
      pruneStatesForDepth(delimStack.length);
      const forHdr = getForHeader();
      if (forHdr && forHdr.canBeForOf) {
        forHdr.hasLhsToken = true;
        forHdr.prevWasForDeclKw = false;
      }
      emitToken({
        type: "punct",
        value: "]",
        line,
        start: startIdx,
        end: startIdx + 1,
        hasNewlineBefore: tokNewline,
      });
      clearClosedState();
      i++;
      continue;
    }

    // Parentheses (control, for / for await header, fn_expr, fn_decl, method, maybeAsyncArrow)
    if (ch === "(") {
      promotePendingArrowIfNonBrace();
      if (hasNewlineBefore && lastClosedBraceArrow) {
        declByDepth.delete(delimStack.length);
        popConciseArrowsAtCurrentDepth();
      }
      clearExpectDecl();
      popPendingIfNotExtends();
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null;
      const prev2 = tokens.length > 1 ? tokens[tokens.length - 2] : null;
      const { inAsync, inGenerator } = getActiveScope();
      let parenEntry = { type: "(", kind: "normal", line };

      const methodInfo = analyzeMethodOpenParen(tokens, delimStack, inAsync, inGenerator);
      if (methodInfo) {
        parenEntry = {
          type: "(",
          ...methodInfo,
          hasScope: true,
          inAsync: Boolean(methodInfo.fnAsync),
          inGenerator: Boolean(methodInfo.fnGenerator),
          methodNameTok: prev && prev.type === "ident" ? prev : null,
          line,
        };
      } else if (
        prev &&
        prev.type === "ident" &&
        !prev.hasUnicodeEscape &&
        !isTokenAfterDot(tokens, tokens.length - 1) &&
        CONTROL_PAREN_KEYWORDS.has(prev.value)
      ) {
        if (prev.value === "for") {
          parenEntry = {
            type: "(",
            kind: "control",
            isForHeader: true,
            forState: {
              canBeForOf: true,
              hasLhsToken: false,
              seenOfOrIn: false,
              prevWasForDeclKw: false,
            },
            line,
          };
        } else {
          parenEntry = { type: "(", kind: "control", line };
        }
      } else if (
        prev &&
        prev.type === "ident" &&
        !prev.hasUnicodeEscape &&
        prev.value === "await" &&
        !isTokenAfterDot(tokens, tokens.length - 1) &&
        prev2 &&
        prev2.type === "ident" &&
        !prev2.hasUnicodeEscape &&
        prev2.value === "for" &&
        !isTokenAfterDot(tokens, tokens.length - 2)
      ) {
        // `for await (...)` control header (E4 / N6)
        parenEntry = {
          type: "(",
          kind: "control",
          isForHeader: true,
          forState: {
            canBeForOf: true,
            hasLhsToken: false,
            seenOfOrIn: false,
            prevWasForDeclKw: false,
          },
          line,
        };
      } else {
        const fnInfo = analyzeFunctionOpenParen(tokens, delimStack, inAsync, inGenerator);
        if (fnInfo) {
          parenEntry = {
            type: "(",
            ...fnInfo,
            hasScope: true,
            inAsync: Boolean(fnInfo.fnAsync),
            inGenerator: Boolean(fnInfo.fnGenerator),
            line,
          };
        } else if (
          prev &&
          prev.type === "ident" &&
          !prev.hasUnicodeEscape &&
          prev.value === "async" &&
          !isTokenAfterDot(tokens, tokens.length - 1) &&
          !tokNewline
        ) {
          parenEntry = { type: "(", kind: "normal", maybeAsyncArrow: true, line };
        }
      }

      delimStack.push(parenEntry);
      emitToken({
        type: "punct",
        value: "(",
        line,
        start: startIdx,
        end: startIdx + 1,
        hasNewlineBefore: tokNewline,
      });
      clearClosedState();
      i++;
      continue;
    }
    if (ch === ")") {
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      const td = topDelim();
      if (!td || td.type !== "(") {
        throw new Error(`Lexer error in ${label}:${line}: unmatched ')'`);
      }
      popConciseArrowsAtCurrentDepth();
      declByDepth.delete(delimStack.length);
      const closedParen = delimStack.pop();
      pruneStatesForDepth(delimStack.length);
      const forHdr = getForHeader();
      if (forHdr && forHdr.canBeForOf) {
        forHdr.hasLhsToken = true;
        forHdr.prevWasForDeclKw = false;
      }
      clearClosedState();
      lastClosedParen = closedParen;
      emitToken({
        type: "punct",
        value: ")",
        line,
        start: startIdx,
        end: startIdx + 1,
        hasNewlineBefore: tokNewline,
      });
      i++;
      continue;
    }

    // First-class PrivateIdentifier (`#<IdentifierName>`)
    if (ch === "#") {
      promotePendingArrowIfNonBrace();
      maybeCloseAsiContextsBefore("private_ident", "#");
      clearExpectDecl();
      const startLine = line;
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      i++;
      let identVal = "";
      let hasUnicodeEscape = false;
      if (i < len && source[i] === "\\") {
        const esc = readUnicodeEscapeAt(source, i);
        if (esc && isIdentStart(esc.cp, esc.ch)) {
          identVal += esc.ch;
          hasUnicodeEscape = true;
          i = esc.nextPos;
          const tail = readIdentifierTail(i);
          identVal += tail.val;
          hasUnicodeEscape = hasUnicodeEscape || tail.hasUnicodeEscape;
          i = tail.nextPos;
        }
      } else if (i < len) {
        const cp = source.codePointAt(i);
        const step = cp > 0xffff ? 2 : 1;
        const chStr = step === 2 ? source.slice(i, i + 2) : source[i];
        if (isIdentStart(cp, chStr)) {
          identVal += chStr;
          i += step;
          const tail = readIdentifierTail(i);
          identVal += tail.val;
          hasUnicodeEscape = tail.hasUnicodeEscape;
          i = tail.nextPos;
        }
      }
      popPendingIfNotExtends();
      if (identVal.length > 0) {
        const forHdr = getForHeader();
        if (forHdr && forHdr.canBeForOf) {
          forHdr.hasLhsToken = true;
          forHdr.prevWasForDeclKw = false;
        }
        emitToken({
          type: "private_ident",
          value: "#" + identVal,
          hasUnicodeEscape,
          line: startLine,
          start: startIdx,
          end: i,
          hasNewlineBefore: tokNewline,
        });
      } else {
        emitToken({
          type: "unknown",
          value: "#",
          line: startLine,
          start: startIdx,
          end: i,
          hasNewlineBefore: tokNewline,
        });
      }
      clearClosedState();
      continue;
    }

    // Identifier (full Unicode §12.7.1 + ES6+ \uXXXX / \u{...} escapes)
    const cp = source.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const chStr = step === 2 ? source.slice(i, i + 2) : ch;
    if (isIdentStart(cp, chStr) || ch === "\\") {
      const startLine = line;
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      let identVal = "";
      let hasUnicodeEscape = false;
      if (ch === "\\") {
        const esc = readUnicodeEscapeAt(source, i);
        if (!esc || !isIdentStart(esc.cp, esc.ch)) {
          promotePendingArrowIfNonBrace();
          clearExpectDecl();
          popPendingIfNotExtends();
          emitToken({
            type: "illegal_backslash",
            value: "\\",
            line: startLine,
            start: startIdx,
            end: startIdx + 1,
            hasNewlineBefore: tokNewline,
          });
          clearClosedState();
          i++;
          continue;
        }
        identVal += esc.ch;
        hasUnicodeEscape = true;
        i = esc.nextPos;
      } else {
        identVal += chStr;
        i += step;
      }
      const tail = readIdentifierTail(i);
      identVal += tail.val;
      hasUnicodeEscape = hasUnicodeEscape || tail.hasUnicodeEscape;
      i = tail.nextPos;

      promotePendingArrowIfNonBrace();
      maybeCloseAsiContextsBefore("ident", identVal);

      const prevBeforeEmit = tokens.length > 0 ? tokens[tokens.length - 1] : null;
      const prevWasDot = Boolean(
        prevBeforeEmit &&
          prevBeforeEmit.type === "punct" &&
          (prevBeforeEmit.value === "." || prevBeforeEmit.value === "?.")
      );
      const { inAsync, inGenerator } = getActiveScope();
      const prevCouldPrecedeRegex = canPrecedeRegex(
        tokens,
        lastClosedParen,
        lastClosedBraceExpr,
        inAsync,
        inGenerator,
        false,
        null
      );

      let isForOfKeyword = false;
      const forHdr = getForHeader();
      if (forHdr && !prevWasDot) {
        if (!hasUnicodeEscape && identVal === "of" && forHdr.canBeForOf && forHdr.hasLhsToken && !forHdr.prevWasForDeclKw) {
          isForOfKeyword = true;
          forHdr.seenOfOrIn = true;
          forHdr.canBeForOf = false;
        } else if (!hasUnicodeEscape && identVal === "in" && forHdr.canBeForOf) {
          forHdr.seenOfOrIn = true;
          forHdr.canBeForOf = false;
        } else if (
          !hasUnicodeEscape &&
          !forHdr.hasLhsToken &&
          (identVal === "var" ||
            identVal === "let" ||
            identVal === "const" ||
            identVal === "using" ||
            identVal === "await")
        ) {
          forHdr.prevWasForDeclKw = true;
        } else if (
          !hasUnicodeEscape &&
          forHdr.canBeForOf &&
          (identVal === "typeof" ||
            identVal === "void" ||
            identVal === "delete" ||
            (identVal === "yield" && inGenerator))
        ) {
          forHdr.canBeForOf = false;
        } else if (!hasUnicodeEscape && forHdr.canBeForOf && identVal === "new") {
          forHdr.prevWasForDeclKw = true;
        } else if (forHdr.canBeForOf) {
          forHdr.hasLhsToken = true;
          forHdr.prevWasForDeclKw = false;
        }
      }

      const tokObj = {
        type: "ident",
        value: identVal,
        hasUnicodeEscape,
        line: startLine,
        start: startIdx,
        end: i,
        hasNewlineBefore: tokNewline,
        isForOfKeyword,
        inObjExpr: isInObjExpr(),
      };
      emitToken(tokObj);
      const tokIdx = tokens.length - 1;

      if (!prevWasDot && !hasUnicodeEscape) {
        // Track top-level ESM `import` / `export`
        if (delimStack.length === 0) {
          if (identVal === "import") {
            importExportState = "import";
            pendingTopImport = true;
          } else if (identVal === "export") {
            isEsmModule = true;
            importExportState = "export";
          } else if (
            importExportState === "export" &&
            (identVal === "default" ||
              identVal === "const" ||
              identVal === "let" ||
              identVal === "var" ||
              identVal === "function" ||
              identVal === "class" ||
              identVal === "async")
          ) {
            importExportState = null;
          }
        }

        // Track uninitialized `var` / `let` declarations for ASI before `/re/` (N4, B4b)
        if (!forHdr && !isInObjExpr() && !isInClassBody()) {
          const curDecl = declByDepth.get(delimStack.length);
          if (curDecl && curDecl.state === "expect") {
            curDecl.state = "uninit";
          } else if (identVal === "var" || identVal === "let") {
            const isDeclBoundary =
              !prevBeforeEmit ||
              (prevBeforeEmit.type === "punct" &&
                (prevBeforeEmit.value === ";" ||
                  prevBeforeEmit.value === "{" ||
                  prevBeforeEmit.value === "}" ||
                  (prevBeforeEmit.value === ":" && !isExprColon(tokens, tokIdx - 1, delimStack)))) ||
              (prevBeforeEmit.type === "punct" &&
                prevBeforeEmit.value === ")" &&
                Boolean(lastClosedParen && lastClosedParen.kind === "control")) ||
              (prevBeforeEmit.type === "ident" &&
                !prevBeforeEmit.hasUnicodeEscape &&
                !isTokenAfterDot(tokens, tokIdx - 1) &&
                (prevBeforeEmit.value === "else" ||
                  prevBeforeEmit.value === "do" ||
                  prevBeforeEmit.value === "export")) ||
              (tokNewline && !prevCouldPrecedeRegex);
            if (isDeclBoundary) {
              declByDepth.set(delimStack.length, { state: "expect" });
            }
          }
        }

        // Pending class header tracking (`class [Name] [extends Heritage] {`)
        if (isTopPendingAtCurrentDepth() && !pendingClassStack[pendingClassStack.length - 1].seenExtends) {
          const topPending = pendingClassStack[pendingClassStack.length - 1];
          if (identVal === "extends") {
            topPending.seenExtends = true;
          } else if (!topPending.hasName && identVal !== "class") {
            topPending.hasName = true;
          } else {
            pendingClassStack.pop();
          }
        }
        if (identVal === "class") {
          const isExpr = isExprPrefixAt(tokens, tokIdx, delimStack, inAsync, inGenerator);
          if (isExpr || (!isInClassBody() && !isInObjExpr())) {
            pendingClassStack.push({
              isExpr,
              delimDepth: delimStack.length,
              hasName: false,
              seenExtends: false,
            });
          }
        }
      } else if (!prevWasDot && hasUnicodeEscape) {
        // Unicode-escaped identifier cannot be keyword; still satisfies `var`/`let` binding name
        const curDecl = declByDepth.get(delimStack.length);
        if (!forHdr && !isInObjExpr() && !isInClassBody() && curDecl && curDecl.state === "expect") {
          curDecl.state = "uninit";
        }
      }
      clearClosedState();
      continue;
    }

    // Number literal
    if ((ch >= "0" && ch <= "9") || (ch === "." && next >= "0" && next <= "9")) {
      promotePendingArrowIfNonBrace();
      maybeCloseAsiContextsBefore("number", ch);
      clearExpectDecl();
      const startIdx = i;
      const startLine = line;
      const tokNewline = hasNewlineBefore;
      if (
        ch === "0" &&
        (next === "x" || next === "X" || next === "b" || next === "B" || next === "o" || next === "O")
      ) {
        i += 2;
        while (i < len && /[0-9a-fA-F_]/.test(source[i])) i++;
      } else {
        while (i < len && /[0-9_]/.test(source[i])) i++;
        if (source[i] === "." && source[i + 1] !== ".") {
          i++;
          while (i < len && /[0-9_]/.test(source[i])) i++;
        }
        if (source[i] === "e" || source[i] === "E") {
          i++;
          if (source[i] === "+" || source[i] === "-") i++;
          while (i < len && /[0-9_]/.test(source[i])) i++;
        }
      }
      if (source[i] === "n") i++;
      popPendingIfNotExtends();
      const forHdr = getForHeader();
      if (forHdr) forHdr.canBeForOf = false;
      emitToken({
        type: "number",
        value: source.slice(startIdx, i),
        line: startLine,
        start: startIdx,
        end: i,
        hasNewlineBefore: tokNewline,
      });
      clearClosedState();
      continue;
    }

    // 4-char punctuator (`>>>=`, E15)
    if (source.slice(i, i + 4) === ">>>=") {
      promotePendingArrowIfNonBrace();
      clearExpectDecl();
      popPendingIfNotExtends();
      const forHdr = getForHeader();
      if (forHdr) forHdr.canBeForOf = false;
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      i += 4;
      emitToken({
        type: "punct",
        value: ">>>=",
        line,
        start: startIdx,
        end: i,
        hasNewlineBefore: tokNewline,
      });
      clearClosedState();
      continue;
    }

    // 3-char punctuators
    const three = source.slice(i, i + 3);
    if (THREE_CHAR_PUNCTS.has(three)) {
      promotePendingArrowIfNonBrace();
      clearExpectDecl();
      popPendingIfNotExtends();
      const forHdr = getForHeader();
      if (forHdr) forHdr.canBeForOf = false;
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      i += 3;
      emitToken({
        type: "punct",
        value: three,
        line,
        start: startIdx,
        end: i,
        hasNewlineBefore: tokNewline,
      });
      clearClosedState();
      continue;
    }

    // Optional chaining `?.` with strict ECMA-262 §12.8 lookahead: `?. [lookahead ∉ DecimalDigit]` (E5 / N11)
    if (ch === "?" && next === "." && !(source[i + 2] >= "0" && source[i + 2] <= "9")) {
      promotePendingArrowIfNonBrace();
      clearExpectDecl();
      popPendingIfNotExtends();
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      i += 2;
      emitToken({
        type: "punct",
        value: "?.",
        line,
        start: startIdx,
        end: i,
        hasNewlineBefore: tokNewline,
      });
      clearClosedState();
      continue;
    }

    // 2-char punctuators
    const two = source.slice(i, i + 2);
    if (TWO_CHAR_PUNCTS.has(two)) {
      const startIdx = i;
      const tokNewline = hasNewlineBefore;
      promotePendingArrowIfNonBrace();
      maybeCloseAsiContextsBefore("punct", two);
      clearExpectDecl();
      popPendingIfNotExtends();

      const tokObj = {
        type: "punct",
        value: two,
        line,
        start: startIdx,
        end: startIdx + 2,
        hasNewlineBefore: tokNewline,
      };

      if (two === "++" || two === "--") {
        // C4a + E3: exact ECMA-262 §13.4 postfix vs prefix classification at lex time
        const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null;
        const { inAsync, inGenerator } = getActiveScope();
        const prevCanPrecede = canPrecedeRegex(
          tokens,
          lastClosedParen,
          lastClosedBraceExpr,
          inAsync,
          inGenerator,
          false,
          null
        );
        tokObj.postfix = Boolean(prev && !tokNewline && !prevCanPrecede);
      } else if (two === "=>") {
        popAllPendingAtCurrentDepth();
        let arrowAsync = false;
        const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null;
        if (!tokNewline && prev) {
          if (prev.type === "punct" && prev.value === ")") {
            arrowAsync = Boolean(lastClosedParen && lastClosedParen.maybeAsyncArrow);
          } else if (
            prev.type === "ident" &&
            !isTokenAfterDot(tokens, tokens.length - 1) &&
            !prev.hasNewlineBefore &&
            tokens.length >= 2
          ) {
            const prev2 = tokens[tokens.length - 2];
            if (
              prev2.type === "ident" &&
              !prev2.hasUnicodeEscape &&
              prev2.value === "async" &&
              !isTokenAfterDot(tokens, tokens.length - 2)
            ) {
              arrowAsync = true;
            }
          }
        }
        pendingArrow = { isAsync: arrowAsync, delimDepth: delimStack.length };
      }

      const forHdr = getForHeader();
      if (forHdr) forHdr.canBeForOf = false;
      i += 2;
      emitToken(tokObj);
      clearClosedState();
      continue;
    }

    // Single-char punctuator (or unknown fallback — unknown NEVER satisfies canPrecedeRegex)
    const startIdx = i;
    const tokNewline = hasNewlineBefore;
    promotePendingArrowIfNonBrace();
    maybeCloseAsiContextsBefore("punct", ch);
    clearExpectDecl();
    popPendingIfNotExtends();

    if (ch === ";" || ch === "," || ch === ":" || ch === "=") {
      popAllPendingAtCurrentDepth();
    }
    if (ch === ";" || ch === ",") {
      popConciseArrowsAtCurrentDepth();
    } else if (ch === "?") {
      const d = delimStack.length;
      if (
        conciseArrowStack.length > 0 &&
        conciseArrowStack[conciseArrowStack.length - 1].delimDepth === d
      ) {
        conciseArrowStack[conciseArrowStack.length - 1].ternaryDepth++;
      }
    } else if (ch === ":") {
      const d = delimStack.length;
      while (
        conciseArrowStack.length > 0 &&
        conciseArrowStack[conciseArrowStack.length - 1].delimDepth === d
      ) {
        const topArrow = conciseArrowStack[conciseArrowStack.length - 1];
        if (topArrow.ternaryDepth > 0) {
          topArrow.ternaryDepth--;
          break;
        }
        conciseArrowStack.pop();
      }
    }
    if (ch === ";") {
      declByDepth.delete(delimStack.length);
      if (delimStack.length === 0) importExportState = null;
    } else if (ch === "=") {
      const decl = declByDepth.get(delimStack.length);
      if (decl && decl.state === "uninit") decl.state = "init";
      if (delimStack.length === 0) importExportState = null;
    } else if (ch === ",") {
      const decl = declByDepth.get(delimStack.length);
      if (decl && (decl.state === "uninit" || decl.state === "init")) decl.state = "expect";
    }
    const forHdr = getForHeader();
    if (forHdr && ch !== ".") {
      forHdr.canBeForOf = false;
    }

    i++;
    if (VALID_SINGLE_PUNCTS.has(ch)) {
      emitToken({
        type: "punct",
        value: ch,
        line,
        start: startIdx,
        end: i,
        hasNewlineBefore: tokNewline,
      });
    } else {
      emitToken({
        type: "unknown",
        value: ch,
        line,
        start: startIdx,
        end: i,
        hasNewlineBefore: tokNewline,
      });
    }
    clearClosedState();
  }

  // L2-1: Fail-closed delimiter balance at EOF
  if (delimStack.length > 0) {
    const top = delimStack[delimStack.length - 1];
    throw new Error(`Lexer error in ${label}:${top.line}: unclosed '${top.type}' at EOF`);
  }
  return { tokens, comments };
}

function isAllowedImportTarget(spec, fileAbsPath, e2eRoot) {
  if (typeof spec !== "string" || !spec.trim()) return false;
  const clean = spec.startsWith("node:") ? spec.slice(5) : spec;
  if (ALLOWED_NODE_BUILTINS.has(clean)) return true;
  if (spec.startsWith("./") || spec.startsWith("../")) {
    const resolved = path.resolve(path.dirname(fileAbsPath), spec);
    const e2ePrefix = path.resolve(e2eRoot) + path.sep;
    return resolved.startsWith(e2ePrefix);
  }
  return false;
}

const FORBIDDEN_COMPUTED_KEYS = new Set([
  "require",
  "_load",
  "createRequire",
  "mainModule",
  "eval",
  "Function",
  "getBuiltinModule",
  "constructor",
  "binding",
  "_linkedBinding",
  "dlopen",
]);

const LOADER_GLOBAL_RECEIVERS = new Set([
  "globalThis",
  "global",
  "module",
  "process",
  "require",
]);

const SAFE_PROCESS_PROPS = new Set([
  "argv",
  "env",
  "exitCode",
  "stdout",
  "stderr",
  "stdin",
  "on",
  "once",
  "off",
  "removeListener",
  "listenerCount",
  "execPath",
  "cwd",
  "platform",
  "version",
  "versions",
  "pid",
  "hrtime",
  "nextTick",
  "exit",
  "kill",
]);

const PCRE_ANCHOR_RE = /(^|[^\\])(?:\\\\)*\\[ZzA]/;

function isPropertyName(tokens, i) {
  const tok = tokens[i];
  if (tok.isMethodName) {
    return true;
  }
  const prev = i > 0 ? tokens[i - 1] : null;
  const next = i + 1 < tokens.length ? tokens[i + 1] : null;
  if (prev && prev.type === "punct" && (prev.value === "." || prev.value === "?.")) {
    return true;
  }
  // Only treat `ident :` as an object property key when directly inside an object literal (`obj_expr`),
  // closing `switch (0) { case 0, globalThis: }` (N15) while preserving `{ globalThis: 1, import: 1 }`.
  if (
    tok.inObjExpr &&
    next &&
    next.type === "punct" &&
    next.value === ":" &&
    prev &&
    prev.type === "punct" &&
    (prev.value === "{" || prev.value === ",")
  ) {
    return true;
  }
  return false;
}

function getBracketReceiverIdent(tokens, bracketIdx) {
  let idx = bracketIdx - 1;
  if (idx >= 0 && tokens[idx].type === "punct" && tokens[idx].value === "?.") {
    idx--;
  }
  if (idx < 0) return null;
  if (tokens[idx].type === "ident") return tokens[idx].value;
  if (tokens[idx].type === "punct" && tokens[idx].value === ")") {
    let depth = 1;
    let k = idx - 1;
    const inner = [];
    while (k >= 0 && depth > 0) {
      if (tokens[k].type === "punct" && tokens[k].value === ")") depth++;
      else if (tokens[k].type === "punct" && tokens[k].value === "(") {
        depth--;
        if (depth === 0) break;
      }
      inner.unshift(tokens[k]);
      k--;
    }
    if (inner.length === 1 && inner[0].type === "ident") return inner[0].value;
  }
  return null;
}

// Evaluates statically foldable string/template/String.raw concatenations (closes S1, S2, E11, E12)
function evalStaticStringConcat(tokList) {
  let list = tokList.slice();
  while (
    list.length >= 2 &&
    list[0].type === "punct" &&
    list[0].value === "(" &&
    list[list.length - 1].type === "punct" &&
    list[list.length - 1].value === ")"
  ) {
    let depth = 0;
    let wrapsWhole = true;
    for (let k = 0; k < list.length - 1; k++) {
      if (list[k].type === "punct" && list[k].value === "(") depth++;
      else if (list[k].type === "punct" && list[k].value === ")") {
        depth--;
        if (depth === 0) {
          wrapsWhole = false;
          break;
        }
      }
    }
    if (!wrapsWhole) break;
    list = list.slice(1, -1);
  }
  if (list.length === 0) return null;

  function evalTemplateAt(startIdx, useRaw) {
    let res = useRaw ? list[startIdx].raw : list[startIdx].value;
    let tDepth = 0;
    let exprStart = startIdx + 1;
    for (let m = startIdx + 1; m < list.length; m++) {
      const tm = list[m];
      if (tm.type === "template_head") {
        tDepth++;
      } else if (tm.type === "template_mid") {
        if (tDepth === 0) {
          const sub = evalStaticStringConcat(list.slice(exprStart, m));
          if (sub === null) return null;
          res += sub + (useRaw ? tm.raw : tm.value);
          exprStart = m + 1;
        }
      } else if (tm.type === "template_tail") {
        if (tDepth === 0) {
          const sub = evalStaticStringConcat(list.slice(exprStart, m));
          if (sub === null) return null;
          res += sub + (useRaw ? tm.raw : tm.value);
          return { value: res, endIdx: m };
        }
        tDepth--;
      }
    }
    return null;
  }

  let out = "";
  let expectLit = true;
  for (let k = 0; k < list.length; k++) {
    const t = list[k];
    if (expectLit) {
      if (t.type === "punct" && t.value === "(") {
        let depth = 1;
        let end = k + 1;
        while (end < list.length && depth > 0) {
          if (list[end].type === "punct" && list[end].value === "(") depth++;
          else if (list[end].type === "punct" && list[end].value === ")") depth--;
          if (depth === 0) break;
          end++;
        }
        if (depth !== 0) return null;
        const sub = evalStaticStringConcat(list.slice(k + 1, end));
        if (sub === null) return null;
        out += sub;
        k = end;
      } else if (t.type === "string" || t.type === "template_plain") {
        out += t.value;
      } else if (t.type === "template_head") {
        const tmpl = evalTemplateAt(k, false);
        if (tmpl === null) return null;
        out += tmpl.value;
        k = tmpl.endIdx;
      } else if (
        t.type === "ident" &&
        t.value === "String" &&
        !t.hasUnicodeEscape &&
        list[k + 1] &&
        list[k + 1].type === "punct" &&
        list[k + 1].value === "." &&
        list[k + 2] &&
        list[k + 2].type === "ident" &&
        list[k + 2].value === "raw" &&
        !list[k + 2].hasUnicodeEscape &&
        list[k + 3]
      ) {
        if (list[k + 3].type === "template_plain") {
          out += list[k + 3].raw;
          k += 3;
        } else if (list[k + 3].type === "template_head") {
          const tmpl = evalTemplateAt(k + 3, true);
          if (tmpl === null) return null;
          out += tmpl.value;
          k = tmpl.endIdx;
        } else {
          return null;
        }
      } else {
        return null;
      }
      expectLit = false;
    } else {
      if (t.type !== "punct" || t.value !== "+") return null;
      expectLit = true;
    }
  }
  return expectLit ? null : out;
}

// Layer 1C: Hardened RegExp(...) Pattern Extraction & Dynamic Fallback Coalescer (C2 + R-1..R-10)
function isGroupingCloseParen(tokens, closeIdx) {
  let depth = 1;
  let openIdx = closeIdx - 1;
  while (openIdx >= 0 && depth > 0) {
    if (tokens[openIdx].type === "punct" && tokens[openIdx].value === ")") depth++;
    else if (tokens[openIdx].type === "punct" && tokens[openIdx].value === "(") {
      depth--;
      if (depth === 0) break;
    }
    openIdx--;
  }
  if (depth !== 0 || openIdx < 0) return false;
  if (openIdx === 0) return true;
  const before = tokens[openIdx - 1];
  if (before.type === "template_head" || before.type === "template_mid") return true;
  if (before.type === "ident") {
    if (isTokenAfterDot(tokens, openIdx - 1)) return false;
    if (before.hasUnicodeEscape) return false;
    return (
      DEFINITE_REGEX_PREFIX_KEYWORDS.has(before.value) ||
      before.value === "await" ||
      before.value === "yield" ||
      before.value === "export" ||
      Boolean(before.isForOfKeyword)
    );
  }
  if (before.type === "punct") {
    if (
      before.value === ")" ||
      before.value === "]" ||
      before.value === "." ||
      before.value === "?."
    ) {
      return false;
    }
    if (before.value === "}") {
      return !before.closedBraceExpr;
    }
    return true;
  }
  return false;
}

function extractCallArgTokens(tokens, openParenIdx, argIndex) {
  const out = [];
  let pDepth = 1;
  let bDepth = 0;
  let cDepth = 0;
  let tDepth = 0;
  let curArg = 0;
  for (let j = openParenIdx + 1; j < tokens.length && pDepth > 0; j++) {
    const t = tokens[j];
    if (t.type === "template_head") {
      tDepth++;
    } else if (t.type === "template_tail") {
      if (tDepth > 0) tDepth--;
    } else if (t.type === "punct") {
      if (t.value === "(") pDepth++;
      else if (t.value === ")") {
        pDepth--;
        if (pDepth === 0) break;
      } else if (t.value === "[") bDepth++;
      else if (t.value === "]") bDepth--;
      else if (t.value === "{") cDepth++;
      else if (t.value === "}") cDepth--;
      else if (pDepth === 1 && bDepth === 0 && cDepth === 0 && tDepth === 0 && t.value === ",") {
        curArg++;
        if (curArg > argIndex) break;
        continue;
      }
    }
    if (curArg === argIndex) {
      out.push(t);
    }
  }
  return out;
}

function extractFirstArrayElementTokens(arrTokens) {
  if (!arrTokens || arrTokens.length === 0) return null;
  let list = arrTokens;
  while (
    list.length >= 2 &&
    list[0].type === "punct" &&
    list[0].value === "(" &&
    list[list.length - 1].type === "punct" &&
    list[list.length - 1].value === ")"
  ) {
    let d = 0;
    let wraps = true;
    for (let k = 0; k < list.length - 1; k++) {
      if (list[k].type === "punct" && list[k].value === "(") d++;
      else if (list[k].type === "punct" && list[k].value === ")") {
        d--;
        if (d === 0) { wraps = false; break; }
      }
    }
    if (!wraps) break;
    list = list.slice(1, -1);
  }
  if (list.length === 0 || list[0].type !== "punct" || list[0].value !== "[") {
    return null;
  }
  const elem = [];
  let pDepth = 0;
  let bDepth = 1;
  let cDepth = 0;
  let tDepth = 0;
  for (let j = 1; j < list.length && bDepth > 0; j++) {
    const t = list[j];
    if (t.type === "template_head") {
      tDepth++;
    } else if (t.type === "template_tail") {
      if (tDepth > 0) tDepth--;
    } else if (t.type === "punct") {
      if (t.value === "(") pDepth++;
      else if (t.value === ")") pDepth--;
      else if (t.value === "[") bDepth++;
      else if (t.value === "]") {
        bDepth--;
        if (bDepth === 0) break;
      } else if (t.value === "{") cDepth++;
      else if (t.value === "}") cDepth--;
      else if (pDepth === 0 && bDepth === 1 && cDepth === 0 && tDepth === 0 && t.value === ",") {
        break;
      }
    }
    elem.push(t);
  }
  return elem;
}

function extractRegExpPatternTokens(tokens, regExpIdx) {
  // Skip `function RegExp(...)` / `function* RegExp(...)` declarations
  if (regExpIdx > 0) {
    const prev = tokens[regExpIdx - 1];
    if (prev.type === "ident" && prev.value === "function" && !isTokenAfterDot(tokens, regExpIdx - 1)) {
      return null;
    }
    if (
      prev.type === "punct" &&
      prev.value === "*" &&
      regExpIdx > 1 &&
      tokens[regExpIdx - 2].type === "ident" &&
      tokens[regExpIdx - 2].value === "function" &&
      !isTokenAfterDot(tokens, regExpIdx - 2)
    ) {
      return null;
    }
  }

  let k = regExpIdx + 1;
  while (k < tokens.length && tokens[k].type === "punct" && tokens[k].value === ")") {
    if (!isGroupingCloseParen(tokens, k)) return null;
    k++;
  }
  if (k >= tokens.length) return null;

  // Direct `RegExp(...)` / `(RegExp)(...)` / `(0, RegExp)(...)`
  if (tokens[k].type === "punct" && tokens[k].value === "(") {
    return extractCallArgTokens(tokens, k, 0);
  }
  // Optional-chained `RegExp?.(...)` / `(RegExp)?.(...)`
  if (
    tokens[k].type === "punct" &&
    tokens[k].value === "?." &&
    tokens[k + 1] &&
    tokens[k + 1].type === "punct" &&
    tokens[k + 1].value === "("
  ) {
    return extractCallArgTokens(tokens, k + 1, 0);
  }
  // `.call` / `.apply` / `.bind` (incl. optional chaining `RegExp?.call?.(...)`)
  if (
    tokens[k].type === "punct" &&
    (tokens[k].value === "." || tokens[k].value === "?.") &&
    tokens[k + 1] &&
    tokens[k + 1].type === "ident" &&
    (tokens[k + 1].value === "call" || tokens[k + 1].value === "apply" || tokens[k + 1].value === "bind")
  ) {
    const method = tokens[k + 1].value;
    const m = k + 2;
    let openIdx = -1;
    if (tokens[m] && tokens[m].type === "punct" && tokens[m].value === "(") {
      openIdx = m;
    } else if (
      tokens[m] &&
      tokens[m].type === "punct" &&
      tokens[m].value === "?." &&
      tokens[m + 1] &&
      tokens[m + 1].type === "punct" &&
      tokens[m + 1].value === "("
    ) {
      openIdx = m + 1;
    }
    if (openIdx === -1) return null;
    if (method === "call" || method === "bind") {
      return extractCallArgTokens(tokens, openIdx, 1);
    }
    return extractFirstArrayElementTokens(extractCallArgTokens(tokens, openIdx, 1));
  }
  return null;
}

function collectFallbackStringPieces(tokList) {
  function collectPieceObjs(list) {
    const pieces = [];
    const rawStack = [];
    let pendingPlus = false;
    let lastTokenEndedPiece = false;
    let startedWithPiece = false;
    let atStart = true;

    function pushPiece(value, canStart, canEnd) {
      const effectiveCanStart = canStart && (atStart || pendingPlus);
      if (pendingPlus && canStart && pieces.length > 0 && pieces[pieces.length - 1].canEnd) {
        pieces[pieces.length - 1].value += value;
        pieces[pieces.length - 1].canEnd = canEnd;
      } else {
        if (atStart && canStart) startedWithPiece = true;
        pieces.push({ value, canStart: effectiveCanStart, canEnd });
      }
      pendingPlus = false;
      lastTokenEndedPiece = canEnd;
      atStart = false;
    }

    for (let k = 0; k < list.length; k++) {
      const t = list[k];

      // `String.raw` tagged template inside dynamic expression
      if (
        t.type === "ident" &&
        t.value === "String" &&
        !t.hasUnicodeEscape &&
        list[k + 1] &&
        list[k + 1].type === "punct" &&
        list[k + 1].value === "." &&
        list[k + 2] &&
        list[k + 2].type === "ident" &&
        list[k + 2].value === "raw" &&
        !list[k + 2].hasUnicodeEscape &&
        list[k + 3]
      ) {
        if (list[k + 3].type === "template_plain") {
          pushPiece(list[k + 3].raw, true, true);
          k += 3;
          continue;
        }
        if (list[k + 3].type === "template_head") {
          rawStack.push(true);
          pushPiece(list[k + 3].raw, true, false);
          k += 3;
          continue;
        }
      }

      // Grouping parenthesized subexpression (NEVER call parens like `fn("\\") + "Z"`)
      if (t.type === "punct" && t.value === "(") {
        const prevT = k > 0 ? list[k - 1] : null;
        const isGroupingOpen =
          !prevT ||
          prevT.type === "template_head" ||
          prevT.type === "template_mid" ||
          (prevT.type === "punct" &&
            prevT.value !== ")" &&
            prevT.value !== "]" &&
            prevT.value !== "." &&
            prevT.value !== "?.");
        if (isGroupingOpen) {
          let depth = 1;
          let end = k + 1;
          while (end < list.length && depth > 0) {
            if (list[end].type === "punct" && list[end].value === "(") depth++;
            else if (list[end].type === "punct" && list[end].value === ")") depth--;
            if (depth === 0) break;
            end++;
          }
          if (depth === 0) {
            const inner = list.slice(k + 1, end);
            const sub = evalStaticStringConcat(inner);
            if (sub !== null) {
              pushPiece(sub, true, true);
              k = end;
              continue;
            }
            const subRes = collectPieceObjs(inner);
            const groupAtStart = atStart;
            const groupPendingPlus = pendingPlus;
            pendingPlus = false;
            atStart = false;
            for (let m = 0; m < subRes.pieces.length; m++) {
              const sp = subRes.pieces[m];
              const isFirst = m === 0;
              const isLast = m === subRes.pieces.length - 1;
              const canJoinLeft = isFirst && subRes.startedWithPiece;
              const canJoinRight = isLast && subRes.endedWithPiece && sp.canEnd;
              if (
                canJoinLeft &&
                groupPendingPlus &&
                pieces.length > 0 &&
                pieces[pieces.length - 1].canEnd
              ) {
                pieces[pieces.length - 1].value += sp.value;
                pieces[pieces.length - 1].canEnd = canJoinRight;
              } else {
                if (isFirst && groupAtStart && subRes.startedWithPiece) {
                  startedWithPiece = true;
                }
                pieces.push({
                  value: sp.value,
                  canStart: canJoinLeft && (groupAtStart || groupPendingPlus),
                  canEnd: canJoinRight,
                });
              }
            }
            lastTokenEndedPiece = subRes.endedWithPiece;
            k = end;
            continue;
          }
        }
        pendingPlus = false;
        lastTokenEndedPiece = false;
        atStart = false;
        continue;
      }

      if (t.type === "string" || t.type === "template_plain") {
        pushPiece(t.value, true, true);
        continue;
      }
      if (t.type === "template_head") {
        rawStack.push(false);
        pushPiece(t.value, true, false);
        continue;
      }
      if (t.type === "template_mid") {
        const isRaw = rawStack.length > 0 && rawStack[rawStack.length - 1];
        pushPiece(isRaw ? t.raw : t.value, false, false);
        continue;
      }
      if (t.type === "template_tail") {
        const isRaw = rawStack.length > 0 ? rawStack.pop() : false;
        pushPiece(isRaw ? t.raw : t.value, false, true);
        continue;
      }
      if (t.type === "punct" && t.value === "+") {
        pendingPlus = lastTokenEndedPiece;
        lastTokenEndedPiece = false;
        atStart = false;
        continue;
      }

      pendingPlus = false;
      lastTokenEndedPiece = false;
      atStart = false;
    }

    return { pieces, startedWithPiece, endedWithPiece: lastTokenEndedPiece };
  }

  return collectPieceObjs(tokList).pieces.map((p) => p.value);
}

function scanTokens(tokens, fileAbsPath, e2eRoot, displayPath) {
  const violations = [];
  const isSelfTestFile = path.resolve(fileAbsPath) === path.resolve(e2eRoot, "self_test.js");

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;

    // 0. Raw backslash outside string/template/regex/comment (malformed Unicode escape)
    if (tok.type === "illegal_backslash") {
      violations.push({
        message: `${displayPath}:${tok.line}: forbidden backslash / Unicode escape outside literal`,
        start: tok.start,
      });
      continue;
    }

    // 0b. Private identifiers (`#name`): flag Unicode escapes, otherwise isolated from globals/loaders
    if (tok.type === "private_ident") {
      if (tok.hasUnicodeEscape) {
        violations.push({
          message: `${displayPath}:${tok.line}: forbidden Unicode escape in private identifier "${tok.value}"`,
          start: tok.start,
        });
      }
      continue;
    }

    // 1. Static PCRE anchor guard (\Z / \z / \A) in JS RegExp literals
    if (tok.type === "regex") {
      if (PCRE_ANCHOR_RE.test(tok.body)) {
        violations.push({
          message: `${displayPath}:${tok.line}: invalid PCRE anchor (\\Z/\\z/\\A) in JS RegExp literal ${tok.value}`,
          start: tok.start,
        });
      }
      continue;
    }

    // 1b. S3: Unbracketed string-keyed destructuring / property access (`const { "constructor": F } = () => {}`)
    if (
      tok.type === "string" &&
      FORBIDDEN_COMPUTED_KEYS.has(tok.value) &&
      prev &&
      prev.type === "punct" &&
      (prev.value === "{" || prev.value === ",") &&
      next &&
      next.type === "punct" &&
      next.value === ":"
    ) {
      violations.push({
        message: `${displayPath}:${tok.line}: forbidden string-keyed loader property ${JSON.stringify(tok.value)}`,
        start: tok.start,
      });
      continue;
    }

    // 2. Computed bracket loader access: obj["require"] or dynamic globalThis[...] / module[...]
    if (tok.type === "punct" && tok.value === "[") {
      const keyTokens = [];
      let depth = 1;
      let j = i + 1;
      while (j < tokens.length && depth > 0) {
        if (tokens[j].type === "punct" && tokens[j].value === "[") depth++;
        else if (tokens[j].type === "punct" && tokens[j].value === "]") {
          depth--;
          if (depth === 0) break;
        }
        keyTokens.push(tokens[j]);
        j++;
      }

      const isSingleLit =
        keyTokens.length === 1 &&
        (keyTokens[0].type === "string" || keyTokens[0].type === "template_plain");
      const staticKey = evalStaticStringConcat(keyTokens);

      if (staticKey !== null && FORBIDDEN_COMPUTED_KEYS.has(staticKey)) {
        violations.push({
          message: `${displayPath}:${tok.line}: forbidden computed loader property access [${JSON.stringify(staticKey)}]`,
          start: tok.start,
        });
        continue;
      }

      const receiver = getBracketReceiverIdent(tokens, i);
      if (receiver && LOADER_GLOBAL_RECEIVERS.has(receiver)) {
        if (!isSingleLit) {
          violations.push({
            message: `${displayPath}:${tok.line}: forbidden dynamic bracket indexing on "${receiver}[...]"`,
            start: tok.start,
          });
        }
      }
      continue;
    }

    if (tok.type !== "ident") continue;

    // 2b. ES6+ Unicode-escaped identifiers (\u0072equire, requ\u0069re, \u{72}equire, ev\u0061l)
    if (tok.hasUnicodeEscape) {
      violations.push({
        message: `${displayPath}:${tok.line}: forbidden Unicode escape in identifier "${tok.value}"`,
        start: tok.start,
      });
      continue;
    }

    const prevIsDot = Boolean(prev && prev.type === "punct" && (prev.value === "." || prev.value === "?."));
    const propName = isPropertyName(tokens, i);

    // 3. Forbidden dynamic module loaders / code-eval primitives (unconditional)
    if (
      tok.value === "createRequire" ||
      tok.value === "_load" ||
      tok.value === "mainModule" ||
      tok.value === "getBuiltinModule"
    ) {
      violations.push({
        message: `${displayPath}:${tok.line}: forbidden loader identifier "${tok.value}"`,
        start: tok.start,
      });
      continue;
    }

    if (tok.value === "eval") {
      violations.push({
        message: `${displayPath}:${tok.line}: forbidden eval identifier`,
        start: tok.start,
      });
      continue;
    }

    if (tok.value === "Function") {
      violations.push({
        message: `${displayPath}:${tok.line}: forbidden Function constructor/reference`,
        start: tok.start,
      });
      continue;
    }

    if (tok.value === "Reflect") {
      violations.push({
        message: `${displayPath}:${tok.line}: forbidden Reflect reflection API reference`,
        start: tok.start,
      });
      continue;
    }

    // 3b. Forbidden aliased loader globals, CJS arguments, sloppy `with` (S6), non-exports module, unsafe process, and .constructor
    if (
      (tok.value === "globalThis" ||
        tok.value === "global" ||
        tok.value === "arguments" ||
        tok.value === "with") &&
      !propName
    ) {
      violations.push({
        message: `${displayPath}:${tok.line}: forbidden global/reflection/arguments/with identifier "${tok.value}"`,
        start: tok.start,
      });
      continue;
    }

    if (tok.value === "module" && !propName) {
      const isModuleExports =
        next &&
        next.type === "punct" &&
        next.value === "." &&
        tokens[i + 2] &&
        tokens[i + 2].type === "ident" &&
        !tokens[i + 2].hasUnicodeEscape &&
        tokens[i + 2].value === "exports";
      if (!isModuleExports) {
        violations.push({
          message: `${displayPath}:${tok.line}: forbidden non-exports "module" reference (only module.exports is allowed)`,
          start: tok.start,
        });
      }
      continue;
    }

    if (tok.value === "process" && !propName) {
      const isSafeProcessProp =
        next &&
        next.type === "punct" &&
        (next.value === "." || next.value === "?.") &&
        tokens[i + 2] &&
        tokens[i + 2].type === "ident" &&
        !tokens[i + 2].hasUnicodeEscape &&
        SAFE_PROCESS_PROPS.has(tokens[i + 2].value);
      if (!isSafeProcessProp) {
        const propHint =
          next && next.type === "punct" && (next.value === "." || next.value === "?.") && tokens[i + 2]
            ? `process${next.value}${tokens[i + 2].value}`
            : "process";
        violations.push({
          message: `${displayPath}:${tok.line}: forbidden aliased, dynamic, or non-allowlisted "${propHint}" access`,
          start: tok.start,
        });
      }
      continue;
    }

    if (tok.value === "constructor") {
      const isClassMethodDecl =
        !prevIsDot && Boolean(next && next.type === "punct" && next.value === "(");
      if (!isClassMethodDecl) {
        violations.push({
          message: `${displayPath}:${tok.line}: forbidden constructor property access or reference`,
          start: tok.start,
        });
      }
      continue;
    }

    // Dynamic RegExp(...) PCRE anchor guard (covers bare, qualified, optional-chained, grouped, .call/.apply/.bind, templates & String.raw)
    if (tok.value === "RegExp") {
      const patternTokens = extractRegExpPatternTokens(tokens, i);
      if (patternTokens && patternTokens.length > 0) {
        const staticRe = evalStaticStringConcat(patternTokens);
        if (staticRe !== null) {
          if (PCRE_ANCHOR_RE.test(staticRe)) {
            violations.push({
              message: `${displayPath}:${tok.line}: invalid PCRE anchor (\\Z/\\z/\\A) in RegExp(${JSON.stringify(staticRe)})`,
              start: tok.start,
            });
          }
        } else {
          for (const piece of collectFallbackStringPieces(patternTokens)) {
            if (PCRE_ANCHOR_RE.test(piece)) {
              violations.push({
                message: `${displayPath}:${tok.line}: invalid PCRE anchor (\\Z/\\z/\\A) in RegExp(${JSON.stringify(piece)})`,
                start: tok.start,
              });
            }
          }
        }
      }
      continue;
    }

    // 4. Airtight single require rule:
    // ONLY allowed as:
    //   (a) direct, non-property, non-optional require(<single allowlisted string/template_plain literal>), OR
    //   (b) exact require.cache inside tests/e2e/self_test.js itself.
    if (tok.value === "require") {
      const isSelfTestCache =
        isSelfTestFile &&
        !prevIsDot &&
        next &&
        next.type === "punct" &&
        next.value === "." &&
        tokens[i + 2] &&
        tokens[i + 2].type === "ident" &&
        !tokens[i + 2].hasUnicodeEscape &&
        tokens[i + 2].value === "cache";
      if (isSelfTestCache) {
        continue;
      }

      if (!prevIsDot && next && next.type === "punct" && next.value === "(") {
        const argTokens = [];
        let depth = 1;
        let j = i + 2;
        while (j < tokens.length && depth > 0) {
          if (tokens[j].type === "punct" && tokens[j].value === "(") depth++;
          else if (tokens[j].type === "punct" && tokens[j].value === ")") {
            depth--;
            if (depth === 0) break;
          }
          argTokens.push(tokens[j]);
          j++;
        }
        if (
          argTokens.length === 1 &&
          (argTokens[0].type === "string" || argTokens[0].type === "template_plain")
        ) {
          if (!isAllowedImportTarget(argTokens[0].value, fileAbsPath, e2eRoot)) {
            violations.push({
              message: `${displayPath}:${tok.line}: forbidden require(${JSON.stringify(argTokens[0].value)}) outside allowed builtins / tests/e2e`,
              start: tok.start,
            });
          }
        } else {
          violations.push({
            message: `${displayPath}:${tok.line}: non-literal dynamic require(...) is forbidden`,
            start: tok.start,
          });
        }
        continue;
      }

      violations.push({
        message: `${displayPath}:${tok.line}: forbidden non-direct or aliased require reference`,
        start: tok.start,
      });
      continue;
    }

    // 5. Static import & dynamic import(...) (S7: `!propName` + `impBraceDepth`)
    if (tok.value === "import" && !propName) {
      if (next && next.type === "punct" && next.value === "(") {
        violations.push({
          message: `${displayPath}:${tok.line}: forbidden dynamic import() call`,
          start: tok.start,
        });
        continue;
      }
      if (next && next.type === "punct" && next.value === ".") {
        continue;
      }
      if (next && next.type === "string") {
        if (!isAllowedImportTarget(next.value, fileAbsPath, e2eRoot)) {
          violations.push({
            message: `${displayPath}:${tok.line}: forbidden static import ${JSON.stringify(next.value)}`,
            start: tok.start,
          });
        }
        continue;
      }
      let j = i + 1;
      let impBraceDepth = 0;
      while (j < tokens.length) {
        if (tokens[j].type === "punct" && tokens[j].value === "{") {
          impBraceDepth++;
        } else if (tokens[j].type === "punct" && tokens[j].value === "}") {
          if (impBraceDepth > 0) impBraceDepth--;
        } else if (impBraceDepth === 0 && tokens[j].type === "punct" && tokens[j].value === ";") {
          break;
        } else if (impBraceDepth === 0 && tokens[j].type === "ident" && tokens[j].value === "from") {
          const specTok = tokens[j + 1];
          // P1: Skip default/namespace binding literally named `from`:
          // `import from from "..."`, `import from, { a } from "..."`, `import * as from from "..."`
          const isBindingNamedFrom =
            (j === i + 1 &&
              specTok &&
              ((specTok.type === "ident" && specTok.value === "from") ||
                (specTok.type === "punct" && specTok.value === ","))) ||
            (tokens[j - 1] &&
              tokens[j - 1].type === "ident" &&
              tokens[j - 1].value === "as" &&
              !tokens[j - 1].hasUnicodeEscape);
          if (isBindingNamedFrom) {
            j++;
            continue;
          }
          if (!specTok || specTok.type !== "string") {
            violations.push({
              message: `${displayPath}:${tok.line}: malformed static import`,
              start: tok.start,
            });
          } else if (!isAllowedImportTarget(specTok.value, fileAbsPath, e2eRoot)) {
            violations.push({
              message: `${displayPath}:${tok.line}: forbidden static import from ${JSON.stringify(specTok.value)}`,
              start: tok.start,
            });
          }
          break;
        }
        j++;
      }
      continue;
    }

    // 6. ESM re-exports: export * from "<spec>" / export { x } from "<spec>" (S7: `!propName`)
    if (
      tok.value === "export" &&
      !propName &&
      next &&
      next.type === "punct" &&
      (next.value === "*" || next.value === "{")
    ) {
      let j = i + 1;
      if (next.value === "*") {
        j++;
        if (tokens[j] && tokens[j].type === "ident" && tokens[j].value === "as") {
          j += 2;
        }
      } else {
        let braceDepth = 1;
        j++;
        while (j < tokens.length && braceDepth > 0) {
          if (tokens[j].type === "punct" && tokens[j].value === "{") braceDepth++;
          else if (tokens[j].type === "punct" && tokens[j].value === "}") braceDepth--;
          j++;
        }
      }
      if (tokens[j] && tokens[j].type === "ident" && tokens[j].value === "from") {
        const specTok = tokens[j + 1];
        if (!specTok || specTok.type !== "string") {
          violations.push({
            message: `${displayPath}:${tok.line}: malformed export ... from`,
            start: tok.start,
          });
        } else if (!isAllowedImportTarget(specTok.value, fileAbsPath, e2eRoot)) {
          violations.push({
            message: `${displayPath}:${tok.line}: forbidden re-export from ${JSON.stringify(specTok.value)}`,
            start: tok.start,
          });
        }
      }
    }
  }

  return violations;
}

function isValidRegExpFlags(flags) {
  if (!/^[dgimsuvy]*$/.test(flags)) return false;
  const seen = new Set();
  for (const ch of flags) {
    if (seen.has(ch)) return false;
    seen.add(ch);
  }
  if (seen.has("u") && seen.has("v")) return false;
  return true;
}

let v8SyntaxOracleInvocations = 0;

function checkV8Syntax(src, inputType) {
  v8SyntaxOracleInvocations++;
  const res = childProcess.spawnSync(
    process.execPath,
    [`--input-type=${inputType}`, "--check"],
    { input: src, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 }
  );
  if (res.error || res.signal) {
    return null; // Oracle error -> caller must fail-closed
  }
  return res.status === 0;
}

function scanSourceForOpaqueBoxViolations(source, fileAbsPath, e2eRoot, displayPath) {
  const { tokens, comments } = tokenizeJs(source, displayPath);
  const primaryViolations = scanTokens(tokens, fileAbsPath, e2eRoot, displayPath);
  if (primaryViolations.length > 0) {
    return primaryViolations.map((v) => v.message);
  }

  // Layer 2 (L2-2 & L2-3): Symmetric Zero-Desync Shadow Verification on Category-3 `/` tokens
  // with lazy V8 syntax-oracle confirmation (0 invocations on clean files without candidate hits).
  const shadowMessages = [];

  let primaryOpaqueSpans = null;
  let commentMap = null;
  function ensurePrimaryOpaqueInfo() {
    if (primaryOpaqueSpans !== null) return;
    primaryOpaqueSpans = [];
    commentMap = new Map();
    for (const t of tokens) {
      if (
        t.type === "string" ||
        t.type === "template_plain" ||
        t.type === "template_head" ||
        t.type === "template_mid" ||
        t.type === "template_tail" ||
        t.type === "regex"
      ) {
        primaryOpaqueSpans.push({ start: t.start, end: t.end, line: t.line });
      }
    }
    for (const c of comments) {
      primaryOpaqueSpans.push({ start: c.start, end: c.end, line: c.line });
      commentMap.set(c.start, c);
    }
  }

  function inPrimaryOpaqueSpan(pos) {
    ensurePrimaryOpaqueInfo();
    for (const s of primaryOpaqueSpans) {
      if (pos >= s.start && pos < s.end) return true;
    }
    return false;
  }

  let origSyntaxState = null;
  function getOrigSyntaxState() {
    if (origSyntaxState === null) {
      origSyntaxState = {
        cjs: checkV8Syntax(source, "commonjs"),
        esm: checkV8Syntax(source, "module"),
      };
    }
    return origSyntaxState;
  }

  // Confirms `/` or `/=` at `pos` is genuinely binary division/div-assign in V8 via `%`/`%=` substitution.
  // Fails closed if oracle is unavailable or original `source` is not valid JS in either CJS or ESM.
  function confirmDivAtWithV8(divPatch) {
    const orig = getOrigSyntaxState();
    if (orig.cjs === null || orig.esm === null || (!orig.cjs && !orig.esm)) {
      return true;
    }
    if (orig.cjs && checkV8Syntax(divPatch, "commonjs") !== false) {
      return true;
    }
    if (orig.esm && checkV8Syntax(divPatch, "module") !== false) {
      return true;
    }
    return false;
  }

  // Confirms `(altRe.start, altRe.end)` is genuinely a regex literal (NOT division) in V8:
  // in at least one mode where `source` is valid, `rePatch` (` /x/ `) parses cleanly AND `divPatch` (` % `/` %= `) fails.
  function confirmRegexAtWithV8(rePatch, divPatch) {
    const orig = getOrigSyntaxState();
    if (orig.cjs === null || orig.esm === null || (!orig.cjs && !orig.esm)) {
      return true;
    }
    if (orig.cjs) {
      const reOk = checkV8Syntax(rePatch, "commonjs");
      if (reOk !== false && checkV8Syntax(divPatch, "commonjs") !== true) {
        return true;
      }
    }
    if (orig.esm) {
      const reOk = checkV8Syntax(rePatch, "module");
      if (reOk !== false && checkV8Syntax(divPatch, "module") !== true) {
        return true;
      }
    }
    return false;
  }

  // L2-2: Symmetric Div->Regex shadow check on Category-3 `"regex"` tokens
  for (const tok of tokens) {
    if (tok.type !== "regex" || !tok.cat3) continue;
    let alt;
    try {
      alt = tokenizeJs(source, displayPath, { forcedDivAt: tok.start });
    } catch (_e) {
      continue;
    }
    // Lexically invalid JS (`\s`, `\d`, stray `\"`, non-ID_Start `\u2028`, unknown chars) cannot be a genuine division re-parse
    if (alt.tokens.some((t) => t.type === "illegal_backslash" || t.type === "unknown")) {
      continue;
    }
    // Fast-path reject if closing `/` becomes division immediately followed by impossible division-RHS punctuator
    const closeIdx = alt.tokens.findIndex((t) => t.start === tok.bodyEnd);
    if (closeIdx !== -1) {
      const closeTok = alt.tokens[closeIdx];
      if (closeTok.type === "punct" && (closeTok.value === "/" || closeTok.value === "/=")) {
        const afterClose = alt.tokens[closeIdx + 1];
        if (!afterClose || (afterClose.type === "punct" && IMPOSSIBLE_DIV_RHS_PUNCTS.has(afterClose.value))) {
          continue;
        }
      }
    }
    const altViols = scanTokens(alt.tokens, fileAbsPath, e2eRoot, displayPath);
    // B1c fix: accept violations inside (tok.start, tok.end) OR inside ANY primary opaque span after tok.start
    const candViols = [];
    for (const v of altViols) {
      if (
        (v.start > tok.start && v.start < tok.end) ||
        (v.start > tok.start && inPrimaryOpaqueSpan(v.start))
      ) {
        candViols.push(v);
      }
    }
    if (candViols.length === 0) continue;
    const isDivAssign = source[tok.start + 1] === "=";
    const divPatch =
      source.slice(0, tok.start) +
      (isDivAssign ? " %= " : " % ") +
      source.slice(tok.start + (isDivAssign ? 2 : 1));
    if (!confirmDivAtWithV8(divPatch)) {
      continue;
    }
    for (const v of candViols) {
      shadowMessages.push(`${v.message} [L2-2 shadow Div->Regex guard]`);
    }
  }
  if (shadowMessages.length > 0) {
    return shadowMessages;
  }

  // L2-3: Symmetric Regex->Div shadow check on Category-3 division `/` & `/=` tokens
  const cat3Divs = tokens.filter(
    (t) => t.type === "punct" && (t.value === "/" || t.value === "/=") && t.cat3Div
  );
  if (cat3Divs.length > 0) {
    ensurePrimaryOpaqueInfo();

    function hasSameLineCloseCandidateAfter(targetLine, afterPos) {
      for (const s of primaryOpaqueSpans) {
        if (s.line === targetLine && s.start >= afterPos) return true;
      }
      for (const t of tokens) {
        if (
          t.line === targetLine &&
          t.start >= afterPos &&
          t.type === "punct" &&
          (t.value === "/" || t.value === "/=")
        ) {
          return true;
        }
      }
      return false;
    }

    for (const tok of cat3Divs) {
      if (!hasSameLineCloseCandidateAfter(tok.line, tok.end)) continue;
      let alt;
      try {
        alt = tokenizeJs(source, displayPath, { forcedRegexAt: tok.start });
      } catch (_e) {
        continue;
      }
      if (alt.tokens.some((t) => t.type === "illegal_backslash" || t.type === "unknown")) {
        continue;
      }
      const altReIdx = alt.tokens.findIndex((t) => t.start === tok.start && t.type === "regex");
      if (altReIdx === -1) continue;
      const altRe = alt.tokens[altReIdx];
      if (!isValidRegExpFlags(altRe.flags)) continue;
      // B1d fix: ONLY abort if primary comment at altRe.bodyEnd is a `//` line comment
      // AND NOT `//*` (which can be regex closing `/` + block comment `/* */`).
      // NEVER abort for `/*` block comments (which can be regex closing `/` + `* ... * //`).
      const commentAtBodyEnd = commentMap.get(altRe.bodyEnd);
      if (
        commentAtBodyEnd &&
        commentAtBodyEnd.kind === "line" &&
        source[altRe.bodyEnd + 2] !== "*"
      ) {
        continue;
      }
      // A valid JS regex literal cannot be immediately followed on the same line by an identifier
      // (other than `in`/`instanceof`), number, string, private_ident, regex, or `{`.
      const afterRe = alt.tokens[altReIdx + 1];
      if (afterRe && !afterRe.hasNewlineBefore) {
        if (
          (afterRe.type === "ident" && afterRe.value !== "in" && afterRe.value !== "instanceof") ||
          afterRe.type === "number" ||
          afterRe.type === "string" ||
          afterRe.type === "private_ident" ||
          afterRe.type === "regex" ||
          (afterRe.type === "punct" && afterRe.value === "{")
        ) {
          continue;
        }
      }
      const altViols = scanTokens(alt.tokens, fileAbsPath, e2eRoot, displayPath);
      const candViols = [];
      for (const v of altViols) {
        if (inPrimaryOpaqueSpan(v.start)) {
          candViols.push(v);
        }
      }
      if (candViols.length === 0) continue;
      const rePatch = source.slice(0, altRe.start) + " /x/ " + source.slice(altRe.end);
      const isDivAssign = source[tok.start + 1] === "=";
      const divPatch =
        source.slice(0, tok.start) +
        (isDivAssign ? " %= " : " % ") +
        source.slice(tok.start + (isDivAssign ? 2 : 1));
      if (!confirmRegexAtWithV8(rePatch, divPatch)) {
        continue;
      }
      for (const v of candViols) {
        shadowMessages.push(`${v.message} [L2-3 shadow Regex->Div guard]`);
      }
    }
  }

  return shadowMessages;
}

function runSelfTest(allTests) {
  const checks = [];
  let coverageBreakdown = null;

  function check(id, name, fn) {
    const t0 = process.hrtime.bigint();
    let passed = true;
    let error = null;
    try {
      fn();
    } catch (err) {
      passed = false;
      error = err && err.message ? err.message : String(err);
    }
    const durationMs = Math.round((Number(process.hrtime.bigint() - t0) / 1e6) * 100) / 100;
    checks.push({ id, name, passed, durationMs, error });
  }

  // ST-01: Suite Load & Schema Integrity
  check("ST-01", "Suite Load & Schema Integrity", () => {
    assert(Array.isArray(allTests) && allTests.length > 0, "No tests registered");
    const featRe = /^F([1-9]|1[0-3])$/;
    for (const t of allTests) {
      assert(typeof t.id === "string" && t.id.trim().length > 0, `Invalid test id: ${JSON.stringify(t.id)}`);
      assert(Number.isInteger(t.tier) && t.tier >= 1 && t.tier <= 4, `Test ${t.id} invalid tier: ${t.tier}`);
      assert(Array.isArray(t.features) && t.features.length > 0, `Test ${t.id} missing features`);
      for (const f of t.features) {
        assert(featRe.test(f), `Test ${t.id} invalid feature tag "${f}"`);
      }
      assert(typeof t.title === "string" && t.title.trim().length > 0, `Test ${t.id} missing title`);
      assertEqual(typeof t.fn, "function", `Test ${t.id} fn must be function`);
    }
  });

  // ST-02: Global Test ID Uniqueness
  check("ST-02", "Global Test ID Uniqueness", () => {
    const seen = new Set();
    const dupes = [];
    for (const t of allTests) {
      if (seen.has(t.id)) dupes.push(t.id);
      seen.add(t.id);
    }
    assertEqual(dupes.length, 0, `Duplicate test IDs found: ${dupes.join(", ")}`);
    assertEqual(seen.size, allTests.length, "Unique ID count must match total registered tests");
  });

  // ST-03: Exact Tier & Per-Feature Count Thresholds
  check("ST-03", "Exact Tier & Per-Feature Count Thresholds", () => {
    const tierCounts = { 1: 0, 2: 0, 3: 0, 4: 0 };
    const featureCounts = {};
    for (const f of ALL_FEATURES) {
      featureCounts[f] = { 1: 0, 2: 0, 3: 0, 4: 0, total: 0 };
    }
    for (const t of allTests) {
      tierCounts[t.tier]++;
      for (const f of t.features) {
        featureCounts[f][t.tier]++;
        featureCounts[f].total++;
      }
    }
    coverageBreakdown = { tierCounts, featureCounts, total: allTests.length };

    assertGte(tierCounts[1], 65, `Tier 1 count (${tierCounts[1]}) must be >= 65`);
    assertGte(tierCounts[2], 65, `Tier 2 count (${tierCounts[2]}) must be >= 65`);
    assertGte(tierCounts[3], 13, `Tier 3 count (${tierCounts[3]}) must be >= 13`);
    assertGte(tierCounts[4], 7, `Tier 4 count (${tierCounts[4]}) must be >= 7`);
    assertGte(allTests.length, 150, `Total test count (${allTests.length}) must be >= 150`);

    for (const f of ALL_FEATURES) {
      assertGte(featureCounts[f][1], 5, `Feature ${f} Tier 1 count (${featureCounts[f][1]}) must be >= 5`);
      assertGte(featureCounts[f][2], 5, `Feature ${f} Tier 2 count (${featureCounts[f][2]}) must be >= 5`);
    }
  });

  // ST-04: Static JS-Lexer + Runtime require.cache Opaque-Box & PCRE Anchor Guard
  check("ST-04", "Static JS-Lexer & Runtime Opaque-Box + PCRE Anchor Guard", () => {
    const e2eRoot = path.join(REPO_ROOT, "tests", "e2e");
    const files = listJsFilesRecursive(e2eRoot);
    assertGte(files.length, 8, "Expected >= 8 JS files under tests/e2e/");

    // 1. Static full-lexer scan of all real E2E files (catches disallowed imports & PCRE \Z/\z/\A)
    const oracleCallsBefore = v8SyntaxOracleInvocations;
    const violations = [];
    for (const abs of files) {
      const rel = path.relative(REPO_ROOT, abs);
      const raw = fs.readFileSync(abs, "utf8");
      violations.push(...scanSourceForOpaqueBoxViolations(raw, abs, e2eRoot, rel));
    }
    const oracleCallsOnRealFiles = v8SyntaxOracleInvocations - oracleCallsBefore;
    assertEqual(
      oracleCallsOnRealFiles,
      0,
      `Expected 0 V8 syntax-oracle invocations across all ${files.length} real tests/e2e/*.js files (got ${oracleCallsOnRealFiles})`
    );
    assertEqual(
      violations.length,
      0,
      `Opaque-box / PCRE guard violation(s) detected:\n${violations.join("\n")}`
    );

    // 2. Runtime require.cache audit
    const repoPrefix = path.resolve(REPO_ROOT) + path.sep;
    const e2ePrefix = path.resolve(e2eRoot) + path.sep;
    const cachedPaths = Object.keys(require.cache).map((k) => path.resolve(k));
    const e2eLoaded = cachedPaths.filter((p) => p.startsWith(e2ePrefix));
    assertGte(e2eLoaded.length, 8, `Expected >= 8 tests/e2e modules in require.cache (found ${e2eLoaded.length})`);
    const leakedRepoModules = cachedPaths.filter(
      (p) => p.startsWith(repoPrefix) && !p.startsWith(e2ePrefix)
    );
    assertEqual(
      leakedRepoModules.length,
      0,
      `Runtime opaque-box violation! Repo modules loaded outside tests/e2e/: ${leakedRepoModules.join(", ")}`
    );

    // 3. Negative bypass probes (ALL must be caught!)
    const fakeAbs = path.join(e2eRoot, "suites", "synthetic_probe.js");
    const selfTestAbs = path.join(e2eRoot, "self_test.js");
    const tier2RuntimeSrc = fs.readFileSync(path.join(e2eRoot, "suites", "tier2_runtime_guards.js"), "utf8");
    const negProbes = [
      ["rel tools require", 'require("../../tools/build.js");'],
      ["rel plugins require", 'require("../../plugins/model-router/scripts/router.js");'],
      ["bare tools require", 'require("tools/build.js");'],
      ["bare plugins require", 'require("plugins/model-router/scripts/router.js");'],
      ["bare tools ESM import", 'import x from "tools/build.js";'],
      ["rel plugins ESM import", 'import { route } from "../../plugins/model-router/scripts/router.js";'],
      ["dynamic import()", 'async function f() { await import("../../tools/frontier.js"); }'],
      ["path.join dynamic require", 'require(path.join(REPO_ROOT, "tools", "build.js"));'],
      ["path.resolve dynamic require", 'require(path.resolve(__dirname, "..", "..", "plugins", "model-router", "scripts", "router.js"));'],
      ["variable require", 'const p = "../../tools/build.js"; require(p);'],
      ["concatenated require", 'require("../../to" + "ols/build.js");'],
      ["interpolated template require", 'const d = "tools"; require(`../../${d}/build.js`);'],
      ["createRequire", 'const r = createRequire(import.meta.url);'],
      ["module builtin require", 'require("module");'],
      ["computed bracket require", 'globalThis["require"]("../../tools/build.js");'],
      [
        "D9 regex-literal + glob-string desync",
        'const a = /\\$\\{CLAUDE_PLUGIN_ROOT\\}\\/([^\\s"\']+)/;\nconst b = "All bench/routing/*.jsonl";\nrequire("../../plugins/model-router/scripts/router.js");',
      ],
      [
        "D9 real-file EOF append (tier2_runtime_guards.js)",
        tier2RuntimeSrc + '\nrequire("../../tools/build.js");\n',
      ],
      [
        "D9 regex + comment trap",
        'const r = /[^\\s)>"\'`\\]]+/; // " /*\nrequire("../../tools/build.js");\n// */',
      ],
      ["PCRE \\Z anchor literal", 'const bad = /^#+\\s*still[\\s\\S]*?(?=^#+\\s|\\Z)/im;'],
      // I2-2 lexer desync & 20 executable static bypasses
      [
        "I2-2 of-division lexer desync",
        'const of = 10, p = "../../tools/build.js"; const x = of / 2; const b = require(p); const y = of / 2;',
      ],
      [
        "I2-2 object-literal brace-division desync",
        'const p = "../../tools/build.js"; const a = { valueOf() { return 10; } } / 2; const b = require(p); const c = 4 / 2;',
      ],
      ["I2-2 require alias", 'const r = require; r("../../tools/build.js");'],
      ["I2-2 parenthesized require", '(require)("../../tools/build.js");'],
      ["I2-2 optional-chained require", 'require?.("../../tools/build.js");'],
      ["I2-2 require.call", 'require.call(null, "../../tools/build.js");'],
      ["I2-2 require.apply", 'require.apply(null, ["../../tools/build.js"]);'],
      ["I2-2 Reflect.apply require", 'Reflect.apply(require, null, ["../../tools/build.js"]);'],
      ["I2-2 aliased module.require", 'const m = module; m.require("../../tools/build.js");'],
      ["I2-2 parenthesized module.require", '(module).require("../../tools/build.js");'],
      ["I2-2 module.parent.require", 'module.parent.require("../../tools/build.js");'],
      ["I2-2 computed concat globalThis", 'globalThis["req" + "uire"]("../../tools/build.js");'],
      ["I2-2 hex-escaped globalThis require", 'globalThis["\\x72equire"]("../../tools/build.js");'],
      ["I2-2 unicode-escaped globalThis require", 'globalThis["\\u0072equire"]("../../tools/build.js");'],
      ["I2-2 codepoint-escaped globalThis require", 'globalThis["\\u{72}equire"]("../../tools/build.js");'],
      ["I2-2 hex-escaped module require", 'module["\\x72equire"]("../../tools/build.js");'],
      ["I2-2 Function without new", 'Function("r", \'return r("../../tools/build.js")\')(require);'],
      ["I2-2 indirect eval", '(0, eval)(\'require("../../tools/build.js")\');'],
      ["I2-2 globalThis.eval", 'globalThis.eval(\'require("../../tools/build.js")\');'],
      [
        "I2-2 process.getBuiltinModule",
        'const M = process.getBuiltinModule("module"); M["create" + "Require"](__filename)("../../tools/build.js");',
      ],
      ["I2-2 export star from", 'export * from "../../tools/build.js";'],
      ["I2-2 export named from", 'export { x } from "../../tools/build.js";'],
      ["I2-2 dynamic new RegExp PCRE \\Z", 'const re = new RegExp("foo\\\\Z");'],
      ["I2-2 require.cache outside self_test.js", 'const k = Object.keys(require.cache);'],
      // I3-2 expression-position function/class desyncs, Unicode identifier escapes, aliased loaders, .constructor & qualified RegExp
      [
        "I3-2 function-expr division desync",
        'const p = "../../tools/build.js"; const a = function() {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "I3-2 async-function-expr division desync",
        'const p = "../../tools/build.js"; const a = async function() {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "I3-2 class-expr division desync",
        'const p = "../../tools/build.js"; const a = class {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "I3-2 named-extends class-expr division desync",
        'const p = "../../tools/build.js"; const a = class Foo extends Bar {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      ["I3-2 Unicode escape leading require", 'const b = \\u0072equire("../../tools/build.js");'],
      ["I3-2 Unicode escape mid require", 'const b = requ\\u0069re("../../tools/build.js");'],
      ["I3-2 Unicode codepoint escape require", 'const b = \\u{72}equire("../../tools/build.js");'],
      ["I3-2 Unicode escape eval", 'const b = ev\\u0061l("1+1");'],
      ["I3-2 aliased globalThis", 'const g = globalThis; g["req"+"uire"]("../../tools/build.js");'],
      ["I3-2 aliased global", 'const g = global; g["req"+"uire"]("../../tools/build.js");'],
      ["I3-2 aliased module", 'const m = module; const k = "req"+"uire"; m[k]("../../tools/build.js");'],
      [
        "I3-2 aliased process",
        'const pr = process; const k1 = "get"+"BuiltinModule"; const k2 = "create"+"Require"; pr[k1]("module")[k2](__filename)("../../tools/build.js");',
      ],
      ["I3-2 non-allowlisted process.binding", 'const b = process.binding("fs");'],
      ["I3-2 Reflect.get module", 'Reflect.get(module, "req"+"uire")("../../tools/build.js");'],
      ["I3-2 destructured computed module", 'const { ["req"+"uire"]: r } = module; r("../../tools/build.js");'],
      ["I3-2 ternary module alias", 'const m = true ? module : null;'],
      ["I3-2 indirect comma require", '(0, require)("../../tools/build.js");'],
      ["I3-2 dot constructor chain", '(() => {}).constructor("return process")();'],
      ["I3-2 optional constructor chain", '(() => {})?.constructor("return process")();'],
      ["I3-2 computed constructor chain", '(() => {})["constructor"]("return process")();'],
      ["I3-2 destructured constructor", 'const { constructor: F } = () => {}; F("return 1")();'],
      ["I3-2 qualified globalThis.RegExp PCRE \\Z", 'const re = new globalThis.RegExp("foo\\\\Z");'],
      ["I3-2 qualified foo.RegExp PCRE \\Z", 'const re = new foo.RegExp("foo\\\\Z");'],
      ["I3-2 concat RegExp PCRE \\Z", 'const re = new RegExp("foo\\\\" + "Z");'],
      [
        "I3-2 ternary object-literal division desync",
        'const p = "../../tools/build.js"; const x = true ? { a: 1 } : { b: 2 } / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "I3-2 ternary function-expr division desync",
        'const p = "../../tools/build.js"; const x = true ? function() {} : function() {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "I3-2 ternary class-expr division desync",
        'const p = "../../tools/build.js"; const x = true ? class {} : class {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "I3-2 class-extends-class-expr division desync",
        'const p = "../../tools/build.js"; const C = class extends class {} {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "I3-2 class-extends-fn-expr division desync",
        'const p = "../../tools/build.js"; const C = class extends function() {} {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "I3-2 export-default object-literal division desync",
        'const p = "../../tools/build.js"; export default { valueOf() { return 10; } } / 2; const b = require(p); const c = 4 / 2;',
      ],
      ["I3-2 export-default fn decl followed by PCRE regex", 'export default function() {}\n/foo\\Z/.test("x");'],
      ["I3-2 CJS arguments loader bypass", 'const b = arguments[1]("../../tools/build.js");'],
      ["I3-2 concat computed constructor chain", '(() => {})["const" + "ructor"]("return 1")();'],
      // R2-1 & R2-2 regression bypasses (nested extends decl, ASI class expr + fn/if, tagged-template extends, RegExp PCRE fallback)
      [
        "R2-1 nested extends class-decl bypass",
        'const p = "../../../tools/build.js";\nclass Base {}\nclass Outer extends class extends Base {} {}\n/\'/; require(p); const x = /\'/;',
      ],
      [
        "R2-1 ASI class-expr + function-decl bypass",
        'const p = "../../../tools/build.js";\nclass Base {}\nconst C = class extends Base {}\nfunction f() {}\n/\'/; require(p); const x = /\'/;',
      ],
      [
        "R2-1 ASI class-expr + if-block bypass",
        'const p = "../../../tools/build.js";\nclass Base {}\nconst C = class extends Base {}\nif (true) {}\n/\'/; require(p); const x = /\'/;',
      ],
      [
        "R2-1 tagged-template extends heritage bypass",
        'const p = "../../../tools/build.js";\nconst tag = () => class {};\nconst C = class extends tag`a` {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "R2-1 interpolated tagged-template extends heritage bypass",
        'const p = "../../../tools/build.js";\nconst tag = () => class {};\nconst C = class extends tag`a${true ? 1 : 2}b` {} / 2; const b = require(p); const c = 4 / 2;',
      ],
      ["R2-2 dynamic prefix + PCRE \\Z in RegExp", 'const re = new RegExp(prefix + "\\\\Z");'],
      ["R2-2 odd-backslash concat PCRE \\Z in RegExp", 'const re = new RegExp("foo\\\\\\\\" + "\\\\Z");'],
      // Iter 6 Two-Layer Zero-Desync ECMA-262 Probes (C1-C4, E1-E15, N1-N15, S1-S7, R-1..R-10, Layer-2)
      [
        "C1 direct class extends await bypass",
        '"use strict"; const p = "../../../tools/build.js"; const await = class {}; class Outer extends await {}\n/\'/; require(p); const x = /\'/;',
      ],
      [
        "C1 leaked pendingClassStack into fn decl bypass",
        '"use strict"; const p = "../../../tools/build.js"; const await = class {}; const C = class extends await {}\nfunction f() {}\n/\'/; require(p); const x = /\'/;',
      ],
      ["C2 interpolated template tail \\Z", 'const re = new RegExp(`${prefix}\\\\Z`);'],
      ["C2 interpolated template head \\Z", 'const re = new RegExp(`foo\\\\Z${suffix}`);'],
      ["C2 interpolated template mid \\Z", 'const re = new RegExp(`${a}\\\\Z${b}`);'],
      ["C2 boundary template tail + plain concat \\Z", 'const re = new RegExp(`${a}\\\\` + `Z`);'],
      ["C2 boundary template tail + head concat \\Z", 'const re = new RegExp(`${a}\\\\` + `Z${b}`);'],
      ["C2 boundary dynamic + split \\Z", 'const re = new RegExp(a + "\\\\" + "Z");'],
      ["C2 String.raw plain \\Z", 'const re = new RegExp(String.raw`foo\\Z`);'],
      ["C2 String.raw interpolated \\Z", 'const re = new RegExp(String.raw`${prefix}\\Z`);'],
      ["C2 comma-in-bracket RegExp arg", 'const re = new RegExp(["foo", "\\\\Z"].join(""));'],
      ["C2 comma-in-brace RegExp arg", 'const re = new RegExp({ a: 1, b: "\\\\Z" }.b);'],
      ["C2 static interpolated empty-expr \\Z", 'const re = new RegExp(`foo\\\\${""}Z`);'],
      ["R-6 RegExp optional call \\Z", 'const re = RegExp?.("foo\\\\Z");'],
      ["R-7 new (RegExp) \\Z", 'const re = new (RegExp)("foo\\\\Z");'],
      ["R-7 grouped (RegExp) \\Z", 'const re = ((RegExp))("foo\\\\Z");'],
      ["R-7 indirect comma (0, RegExp) \\Z", 'const re = (0, RegExp)("foo\\\\Z");'],
      ["R-8 RegExp.call \\Z", 'const re = RegExp.call(null, "foo\\\\Z");'],
      ["R-8 RegExp.apply \\Z", 'const re = RegExp.apply(null, ["foo\\\\Z"]);'],
      ["R-8 RegExp.bind \\Z", 'const re = RegExp.bind(null, "foo\\\\Z");'],
      ["R-8 RegExp?.call?. \\Z", 'const re = RegExp?.call?.(null, "foo\\\\Z");'],
      ["C3 strict string identity escape c\\onstructor", '(() => {})["c\\onstructor"]("return proc" + "ess")();'],
      ["C3 strict template identity escape c\\onstructor", '(() => {})[`c\\onstructor`]("return proc" + "ess")();'],
      ["C3 computed destructuring c\\onstructor", '({ ["c\\onstructor"]: c } = () => {});'],
      ["S1 interpolated template computed key", '(() => {})[`const${"r"}uctor`]("return proc" + "ess")();'],
      ["S1 nested interpolated template computed key", '(() => {})[`con${`st${"r"}u`}ctor`]("return 1")();'],
      ["S2 String.raw computed key", '(() => {})[String.raw`constructor`]("return proc" + "ess")();'],
      ["S3 string-keyed destructuring constructor", 'const { "constructor": F } = () => {};'],
      ["S3 string-keyed destructuring after comma", 'const { a, "getBuiltinModule": g } = x;'],
      ["S3 escaped string-keyed destructuring", 'const { "c\\onstructor": F } = () => {};'],
      ["S4 U+2028 line-continuation computed key", '(() => {})["const\\\u2028ructor"]("return 1")();'],
      ["S4 U+2029 line-continuation computed key", '(() => {})["const\\\u2029ructor"]("return 1")();'],
      ["S5 sloppy octal escape \\143onstructor", '(() => {})["\\143onstructor"]("return 1")();'],
      ["S6 sloppy with statement bypass", 'with (() => {}) { constructor("return 1")(); }'],
      ["S7 import { from } forbidden target", 'import { from } from "../../tools/build.js";'],
      ["process?.getBuiltinModule", 'process?.getBuiltinModule("module");'],
      ["process?.binding", 'process?.binding("fs");'],
      ["process?.[\"env\"]", 'process?.["env"];'],
      [
        "C4a i++ ASI block bypass",
        '"use strict"; const p = "../../../tools/build.js"; let i = 0; i++\n{}\n/\'/; require(p); const x = /\'/;',
      ],
      [
        "C4a i-- ASI block bypass",
        '"use strict"; const p = "../../../tools/build.js"; let i = 0; i--\n{}\n/\'/; require(p); const x = /\'/;',
      ],
      [
        "C4b debugger ASI regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; debugger\n/\'/; require(p); const x = /\'/;',
      ],
      [
        "C4b break ASI regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; for (;;) { break\n/\'/; require(p); const x = /\'/; }',
      ],
      [
        "C4b continue ASI regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; for (;;) { continue\n/\'/; require(p); const x = /\'/; }',
      ],
      [
        "C4c for-of object-literal division bypass",
        '"use strict"; const p = "../../../tools/build.js"; for (const x of { valueOf() { return 0; } } / 2 || (require(p), 0) / 2 || [1]) {}',
      ],
      [
        "C4c for-of multiline class expr division bypass",
        '"use strict"; const p = "../../../tools/build.js"; for (const x of\nclass {} / 2 || (require(p), 0) / 2 || [1]) {}',
      ],
      [
        "C4c for-of multiline fn expr division bypass",
        '"use strict"; const p = "../../../tools/build.js"; for (const x of\nfunction() {} / 2 || (require(p), 0) / 2 || [1]) {}',
      ],
      [
        "E1 extends regex literal bypass",
        '"use strict"; const p = "../../../tools/build.js"; class C extends /\'/.constructor {}; require(p); const x = /\'/;',
      ],
      [
        "E2/N1 strict CJS await / 2 division bypass",
        '"use strict"; const p = "../../../tools/build.js"; const await = 10; const x = await / 2; const b = require(p); const c = 4 / 2;',
      ],
      [
        "E2/N2 strict CJS await ASI block bypass",
        '"use strict"; const p = "../../../tools/build.js"; const await = 1;\nawait\n{}\n/\'/; require(p); const x = /\'/;',
      ],
      [
        "E2/N3 strict CJS await ASI fn decl bypass",
        '"use strict"; const p = "../../../tools/build.js"; const await = 1;\nawait\nfunction f() {}\n/\'/; require(p); const x = /\'/;',
      ],
      [
        "E2 sloppy CJS yield / 2 division bypass",
        'var p = "../../../tools/build.js"; var yield = 10; var x = yield / 2; require(p); var y = 4 / 2;',
      ],
      [
        "E2 concise async arrow ASI then !await / 2",
        '"use strict"; const p = "../../../tools/build.js"; const await = 10; const f = async () => 1\n!await / 2; require(p); const y = 4 / 2;',
      ],
      [
        "E3 prefix ++ regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; ++ /\'/.x; require(p); const y = /\'/;',
      ],
      [
        "E3 newline prefix ++ regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; let x = 0; x\n++ /\'/.x; require(p); const y = /\'/;',
      ],
      [
        "E3 multiline block-comment prefix ++ regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; let x = 0; x /*\n*/ ++ /\'/.x; require(p); const y = /\'/;',
      ],
      [
        "E4/N6 for await control paren regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; async function f() { for await (const x of [1])\n/\'/; require(p); const y = /\'/; }',
      ],
      [
        "E4 for-of regex source bypass",
        '"use strict"; const p = "../../../tools/build.js"; for (const x of /\'/.source) {} require(p); const y = /\'/;',
      ],
      [
        "E4 C-for of / 2 division bypass",
        '"use strict"; const p = "../../../tools/build.js"; for (let of = 10; of / 2 > 0; of--) { require(p); const y = 4 / 2; }',
      ],
      [
        "E4 for-of RHS of / 2 division bypass",
        '"use strict"; const p = "../../../tools/build.js"; const of = 10; for (const x of of / 2 || (require(p), 0) / 2 || [1]) {}',
      ],
      [
        "E5/N11 ternary ?.digit lookahead bypass",
        '"use strict"; const p = "../../../tools/build.js"; const x = 1?.1 : { valueOf() { return 10; } } / 2; require(p); const y = 4 / 2;',
      ],
      [
        "E6/N7 CR line comment swallow bypass",
        '// hi\rrequire("../../../tools/build.js");',
      ],
      [
        "E6/N7 U+2028 line comment swallow bypass",
        '// hi\u2028require("../../../tools/build.js");',
      ],
      [
        "E6/N7 U+2029 line comment swallow bypass",
        '// hi\u2029require("../../../tools/build.js");',
      ],
      [
        "E6 bare CR return ASI block bypass",
        '"use strict"; const p = "../../../tools/build.js"; function f() { return\r{}\r/\'/; require(p); const y = /\'/; }',
      ],
      [
        "E7/N10 Unicode NBSP whitespace division bypass",
        '"use strict"; const p = "../../../tools/build.js"; const x = 1\u00A0/ 2; require(p); const y = 4 / 2;',
      ],
      [
        "E8/N8 Annex B HTML open comment bypass",
        '"use strict"; <!-- /*\nrequire("../../../tools/build.js");\n// */',
      ],
      [
        "E8/N8 Annex B HTML close comment bypass",
        '"use strict";\n--> /*\nrequire("../../../tools/build.js");\n// */',
      ],
      [
        "E9/N9 Unicode identifier pi / 2 division bypass",
        '"use strict"; const p = "../../../tools/build.js"; const \u03c0 = 10; const x = \u03c0 / 2; require(p); const y = 4 / 2;',
      ],
      [
        "N4 uninitialized let ASI regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; let x\n/\'/; require(p); const y = /\'/;',
      ],
      [
        "N4 uninitialized var after comma ASI regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; var a = 1, b\n/\'/; require(p); const y = /\'/;',
      ],
      [
        "N5/E14 labeled break ASI regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; lbl: { if (false) break lbl\n/\'/; require(p); const y = /\'/; }',
      ],
      [
        "N5/E14 labeled continue ASI regex bypass",
        '"use strict"; const p = "../../../tools/build.js"; lbl: for (;;) { if (false) continue lbl\n/\'/; require(p); const y = /\'/; }',
      ],
      [
        "N12 ESM import specifier ASI regex bypass",
        'import "fs"\n/\'/; require("../../../tools/build.js"); const y = /\'/;',
      ],
      [
        "N12 ESM export-from specifier ASI regex bypass",
        'export { assert } from "../lib/harness"\n/\'/; require("../../../tools/build.js"); const y = /\'/;',
      ],
      [
        "N13 multiline block comment ASI break lbl bypass",
        '"use strict"; const p = "../../../tools/build.js"; lbl: { if (false) break lbl /*\n*/ /\'/; require(p); const y = /\'/; }',
      ],
      [
        "N14 comment-swallow regex /[/*]/ after let ASI",
        '"use strict"; const p = "../../../tools/build.js"; let x\n/[/*]/;\nrequire(p);\n/[*/]/;',
      ],
      [
        "N14 comment-swallow regex /[//]/ after let ASI",
        '"use strict"; const p = "../../../tools/build.js"; let x\n/[//]/; require(p);',
      ],
      [
        "N15 switch case comma globalThis bypass",
        'switch (0) { case 0, globalThis: break; }',
      ],
      [
        "class field multiline dynamic import() bypass",
        'class A { x =\nimport("../../tools/build.js"); }',
      ],
      // Iter 7 regression bypasses (R2-I6-1/B2, BYPASS-1..BYPASS-13, R2-I6-3, P1, parenthesized fallback)
      [
        "R2-I6-1/B2 static class field 1 NL * import() bypass",
        '"use strict"; class A { static x = 1\n* import("../../../tools/build.js"); }',
      ],
      [
        "R2-I6-1/B2 BYPASS-12 instance class field 1 NL * import() bypass",
        '"use strict"; class A { x = 1\n* import("../../../tools/build.js"); } new A();',
      ],
      [
        "R2-I6-1/B2 BYPASS-8 class field void NL import() bypass",
        '"use strict"; class A { static x = void\nimport("../../../tools/build.js"); }',
      ],
      [
        "R2-I6-1/B2 BYPASS-9 class field typeof NL import() bypass",
        '"use strict"; class A { static x = typeof\nimport("../../../tools/build.js"); }',
      ],
      [
        "R2-I6-1/B2 BYPASS-10 class field delete NL import() bypass",
        '"use strict"; class A { static x = delete\nimport("../../../tools/build.js"); }',
      ],
      [
        "R2-I6-1/B2 BYPASS-11 class field in NL import() bypass",
        '"use strict"; class A { static x = "then" in\nimport("../../../tools/build.js"); }',
      ],
      [
        "R2-I6-1/B2 class field instanceof/void NL import() bypass",
        '"use strict"; class A { static x = ({}) instanceof Object && void\nimport("../../../tools/build.js"); }',
      ],
      [
        "BYPASS-1 conciseArrow colon + L2-2 B1c quote-shift bypass",
        '"use strict"; const p = "../../../tools/build.js"; const await = 10; const x = false ? async () => 1 : await / 2; const s = "/"; require(p); // "',
      ],
      [
        "BYPASS-2 conciseArrow colon async + L2-3 B1d /x//* */ bypass",
        '"use strict"; const p = "../../../tools/build.js"; async function f(cond) { return cond ? () => 1 : await /x//* */ + require(p); } f(false);',
      ],
      [
        "BYPASS-3 conciseArrow colon generator + L2-3 B1d /x//* */ bypass",
        '"use strict"; const p = "../../../tools/build.js"; function* g(cond) { return cond ? () => 1 : yield /x//* */ + require(p); } g(false).next();',
      ],
      [
        "BYPASS-4 conciseArrow colon async + L2-3 B1d /x/* ... *// bypass",
        '"use strict"; const p = "../../../tools/build.js"; async function f(cond) { return cond ? () => 1 : await /x/* (require(p), 1) *//\n1; } f(false);',
      ],
      [
        "BYPASS-5 B4a fn_decl default param await / 2 quote-shift bypass",
        '"use strict"; const p = "../../../tools/build.js"; const await = 10; async function f() { function g(x = await / 2, s = "/") { require(p); } // ")\nreturn g(); } f();',
      ],
      [
        "BYPASS-6 B4b obj_expr let: a NL / 2 quote-shift bypass",
        '"use strict"; const p = "../../../tools/build.js"; const a = 10; const obj = { let: a\n / 2, s: "/" }; require(p); // "}',
      ],
      [
        "BYPASS-7 B4c for (typeof of / 2) quote-shift bypass",
        '"use strict"; const p = "../../../tools/build.js"; const of = 10; for (typeof of / 2; false; ) {} const s = "/"; require(p); // ")',
      ],
      [
        "BYPASS-13 B5 sloppy g().Reflect bypass",
        'function g() { return this; } const R = g().Reflect; const proc = R.get(g(), "process");',
      ],
      [
        "R2-I6-3 template comma interpolation RegExp \\Z",
        'const a = 1, b = "x"; const re = new RegExp(`${a, b}\\\\Z`);',
      ],
      [
        "R2-I6-3 template comma interpolation RegExp.apply \\Z",
        'const a = 1, b = "x"; const re = RegExp.apply(null, [`${a, b}\\\\Z`]);',
      ],
      [
        "R2-I6-3 template comma interpolation String.raw \\Z",
        'const a = 1, b = "x"; const re = new RegExp(String.raw`${a, b}\\Z`);',
      ],
      [
        "R2-I6-3 template comma interpolation RegExp \\A",
        'const a = 1, b = "x"; const re = new RegExp(`${a, b}\\\\A`);',
      ],
      [
        "R2-I6-3 template comma string literal RegExp \\Z",
        'const re = new RegExp(`${a, "\\\\Z"}`);',
      ],
      [
        "parenthesized fallback concat RegExp \\Z",
        'const re = new RegExp((a + "\\\\") + "Z");',
      ],
      [
        "P1 forbidden import from from outside e2e",
        'import from from "../../tools/build.js";',
      ],
      [
        "P1 forbidden import * as from from outside e2e",
        'import * as from from "../../tools/build.js";',
      ],
    ];

    for (const [probeName, code] of negProbes) {
      const found = scanSourceForOpaqueBoxViolations(code, fakeAbs, e2eRoot, `probe:${probeName}`);
      assertGte(found.length, 1, `ST-04 negative probe "${probeName}" was NOT detected!`);
    }

    // 3b. Layer-2 L2-1 fail-closed delimiter balance verification
    const unbalancedProbes = [
      ["L2-1 unmatched ]", "const a = 1];"],
      ["L2-1 unmatched }", "const a = 1; }"],
      ["L2-1 unclosed {", "if (true) { const a = 1;"],
      ["L2-1 unclosed [", "const a = [1, 2;"],
      ["L2-1 mismatched (]", "const a = (1];"],
    ];
    for (const [probeName, code] of unbalancedProbes) {
      assertThrows(
        () => scanSourceForOpaqueBoxViolations(code, fakeAbs, e2eRoot, `unbalanced:${probeName}`),
        /Lexer error/i,
        `ST-04 L2-1 unbalanced probe "${probeName}" must throw fail-closed Lexer error`
      );
    }

    // 4. Positive probes (ALL must pass with 0 violations!)
    const posProbes = [
      ["line comment mention", '// require("../../tools/build.js") is forbidden\nconst x = 1;', fakeAbs],
      ["block comment mention", '/* import x from "plugins/model-router/scripts/router.js" */\nconst y = 2;', fakeAbs],
      ["string literal mention", 'const msg = "Never call require(\\"../../tools/build.js\\")";', fakeAbs],
      ["require.cache audit in self_test.js", 'const keys = Object.keys(require.cache); const n = obj.return / 2;', selfTestAbs],
      ["benign of division", "const of = 10;\nconst half = of / 2;\n", fakeAbs],
      ["benign object-literal division", "const a = { valueOf() { return 10; } } / 2;\n", fakeAbs],
      ["benign CRLF string & template continuation", 'const s = "hello \\\r\nworld";\nconst t = `foo \\\r\nbar`;\n', fakeAbs],
      ["benign escaped literal backslash Z", 'const re1 = /foo\\\\Z/; const re2 = new RegExp("foo\\\\\\\\Z");', fakeAbs],
      ["benign allowed re-export", 'export { assert } from "../lib/harness";\nexport const x = 1;', fakeAbs],
      // I3-2 regression fixes & valid-JS expression-position function/class probes
      ["I3-2 direct require in call arg", 'const x = someFn(require("../lib/harness"));', fakeAbs],
      ["I3-2 direct require in if condition", 'if (require("../lib/harness")) { console.log(1); }', fakeAbs],
      ["I3-2 parenthesized direct require call", 'const x = (require("../lib/harness")).assert;', fakeAbs],
      ["I3-2 benign function-expr division", "const f = function() { return 1; } / 2;\n", fakeAbs],
      ["I3-2 benign async-function-expr division", "const f2 = async function() {} / 2;\n", fakeAbs],
      ["I3-2 benign generator-function-expr division", "const f3 = function* gen(a = { k: 1 }) { yield a; } / 2;\n", fakeAbs],
      ["I3-2 benign class-expr division", "const C = class {} / 2;\n", fakeAbs],
      ["I3-2 benign named extends class-expr division", "const C2 = class Foo extends Bar {} / 2;\n", fakeAbs],
      ["I3-2 benign call-extends class-expr division", "const C3 = class Foo extends ns.getBase(1) {} / 2;\n", fakeAbs],
      ["I3-2 benign class-extends-class-expr division", "const C4 = class extends class {} {} / 2;\n", fakeAbs],
      ["I3-2 benign class-extends-fn-expr division", "const C5 = class extends function() {} {} / 2;\n", fakeAbs],
      ["I3-2 benign ternary object-literal division", "const t1 = true ? { a: 1 } : { b: 2 } / 2;\n", fakeAbs],
      ["I3-2 benign ternary function-expr division", "const t2 = true ? function() {} : function() {} / 2;\n", fakeAbs],
      ["I3-2 benign ternary class-expr division", "const t3 = true ? class {} : class {} / 2;\n", fakeAbs],
      ["I3-2 benign export-default object-literal division", "export default { valueOf() { return 10; } } / 2;\n", fakeAbs],
      ["I3-2 benign export-default function decl + regex", 'export default function() {}\n/ok"quote/.test("x");\n', fakeAbs],
      ["I3-2 benign export-default class decl + regex", 'export default class {}\n/ok"quote/.test("x");\n', fakeAbs],
      ["I3-2 benign labeled block inside fn expr + regex", 'someFn(function() { lbl: { break lbl; }\n/ok"quote/.test("x"); });\n', fakeAbs],
      ["I3-2 benign class expr + standalone block + regex", 'const A = class extends B {}\n{}\n/ok"quote/.test("x");\n', fakeAbs],
      ["I3-2 benign class constructor declaration", "class Foo { constructor(x) { this.x = x; } }\n", fakeAbs],
      ["I3-2 benign function declaration followed by regex", "function decl() {}\n/ok/.test(x);\n", fakeAbs],
      ["I3-2 benign class declaration followed by regex", "class Decl {}\n/ok/.test(x);\n", fakeAbs],
      ["I3-2 benign module.exports and safe process props", 'const p = process.env.PATH; module.exports = { p };\n', fakeAbs],
      // R2-1 & R2-2 positive regression probes
      [
        "R2-1 benign nested extends class decl + regex",
        'class Base {}\nclass Outer extends class extends Base {} {}\n/ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "R2-1 benign triple-nested extends class decl + regex",
        'class Base {}\nclass Outer extends class extends class extends Base {} {} {}\n/ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "R2-1 benign ASI class expr + if + regex",
        'class Base {}\nconst C = class extends Base {}\nif (true) {}\n/ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "R2-1 benign ASI class expr + try/catch + regex",
        'class Base {}\nconst C = class extends Base {}\ntry {} catch (e) {}\n/ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "R2-1 benign ASI class expr + function decl + regex",
        'class Base {}\nconst C = class extends Base {}\nfunction f() {}\n/ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "R2-1 benign ASI class expr in function + if + regex",
        'function run() {\n  class B {}\n  const A = class extends B {}\n  if (true) { return 1; }\n  /ok"quote/.test("x");\n}\n',
        fakeAbs,
      ],
      [
        "R2-1 benign tagged-template extends heritage division",
        'const tag = () => class {};\nconst C = class extends tag`a` {} / 2;\n',
        fakeAbs,
      ],
      [
        "R2-1 benign interpolated tagged-template extends heritage division",
        'const tag = () => class {};\nconst C = class extends tag`a${true ? 1 : 2}b` {} / 2;\n',
        fakeAbs,
      ],
      [
        "R2-1 benign object property named class + object division",
        'const o = { class: 1, x: { valueOf() { return 1; } } / 2 };\nconst o2 = { class: { valueOf() { return 10; } } / 2 };\n',
        fakeAbs,
      ],
      [
        "R2-1 benign object/class methods & fields named class",
        'const o = { class() { return 1; }, x: { valueOf() { return 10; } } / 2 };\nclass Foo { class = 1; method() { return 1; } }\n/ok"quote/.test("x");\nclass Bar { class() { return 1; } }\n/ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "R2-1 benign export-default extends class decl + regex",
        'export default class extends Base {}\n/ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "R2-1 benign extends obj-literal & nested extends class expr division",
        'const C1 = class extends { a: class {} }.a {} / 2;\nconst C2 = class extends class extends class {} {} {} / 2;\n',
        fakeAbs,
      ],
      [
        "R2-2 benign concatenated escaped backslash Z in RegExp",
        'const re = new RegExp("foo\\\\" + "\\\\Z");\n',
        fakeAbs,
      ],
      // Iter 6 Two-Layer Zero-Desync Positive Probes (0 FP guarantees)
      [
        "C1 benign class extends await + regex",
        '"use strict"; const await = class {}; class Outer extends await {}\n/ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "C1 benign class expr extends await + fn decl + regex",
        '"use strict"; const await = class {}; const C = class extends await {}\nfunction f() {}\n/ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "C2 benign interpolated heading regex",
        'const re = new RegExp(`^#+\\\\s*${heading}$`, "im");\n',
        fakeAbs,
      ],
      [
        "C2 benign interpolated escaped backslash Z",
        'const re = new RegExp(`${prefix}\\\\\\\\Z`);\n',
        fakeAbs,
      ],
      [
        "C2 benign split escaped backslash Z (string + template)",
        'const r1 = new RegExp(a + "\\\\" + "\\\\Z");\nconst r2 = new RegExp(`${a}\\\\` + `\\\\Z`);\n',
        fakeAbs,
      ],
      [
        "C2 benign dynamic char class `foo\\\\${x}Z`",
        'const re = new RegExp(`foo\\\\${x}Z`);\n',
        fakeAbs,
      ],
      [
        "C2 benign String.raw escaped backslash Z",
        'const r1 = new RegExp(String.raw`foo\\\\Z`);\nconst r2 = new RegExp(String.raw`${prefix}\\\\Z`);\n',
        fakeAbs,
      ],
      [
        "C3 benign new RegExp identity escape foo\\Z",
        'const re = new RegExp("foo\\Z");\n',
        fakeAbs,
      ],
      [
        "R-7 benign non-grouping fn(RegExp) & if (RegExp)",
        'const x = fn(RegExp)("foo\\\\Z");\nif (RegExp) ("foo\\\\Z");\n',
        fakeAbs,
      ],
      [
        "C4 benign i++/i--, break/continue/debugger, for-of",
        'let i = 0; i++\n{}\n/ok"quote/.test("x");\ni--\n{}\n/ok"quote/.test("x");\ndebugger\n/ok"quote/.test("x");\nfor (;;) { break\n/ok"quote/.test("x"); }\nfor (;;) { continue\n/ok"quote/.test("x"); }\nfor (const x of { valueOf() { return 0; } } / 2 || [1]) {}\nfor (const x of\nclass {} / 2 || [1]) {}\n',
        fakeAbs,
      ],
      [
        "E4 benign for-of regex, for-of of, C-for of / 2, for await",
        'for (const x of /ok"quote/.source) {}\nfor (const of of /ok"quote/.source) {}\nfor (let of = 10; of / 2 > 0; of--) {}\nasync function f() { for await (const x of [1])\n/ok"quote/.test("x"); }\n',
        fakeAbs,
      ],
      [
        "E2 benign async/sync scope nesting & class computed keys",
        'async function f() { await /ok"quote/.test("x"); class A { [await /ok"quote/.source]() {} async m() { await /ok"quote/.test("x"); } } function g() { const await = 10; return await / 2; } }\n',
        fakeAbs,
      ],
      [
        "E8 benign decrement while (n-->0) & inline block -->",
        'let n = 3; while (n-->0) {}\nlet x = 3; const y = x /* same */ --> 0;\n',
        fakeAbs,
      ],
      [
        "E15 benign private #globalThis/#process/#constructor-free & class member named class & >>>=",
        '"use strict"; class A { #globalThis = 1; #process = 2; class\nextends\nstatic {} m() { return this.#globalThis + this.#process; } }\nlet v = 8; v >>>= { valueOf() { return 1; } } / 2;\n',
        fakeAbs,
      ],
      [
        "process?. benign optional chaining safe props",
        '"use strict"; const p = process?.env?.PATH; const c = process?.exitCode;\n',
        fakeAbs,
      ],
      [
        "S3 benign ternary & switch-case constructor string",
        'const k = cond ? "constructor" : "other"; switch (k) { case "constructor": break; }\n',
        fakeAbs,
      ],
      [
        "S7 benign object { import, export } & import { a as from }",
        'const o = { import: 1, from: "x", export: 2 };\nimport { a as from } from "../lib/harness";\n',
        fakeAbs,
      ],
      [
        "N5 benign labeled break/continue + regex",
        'outer: { if (false) break outer\n/ok"quote/.test("x"); }\n',
        fakeAbs,
      ],
      [
        "L2-2 benign if (true) /require/.test(\"x\") & /\\s+/g.test(\"x\") shadow traps",
        'if (true) /require/.test("x");\nif (true) /\\s+/g.test("x");\n',
        fakeAbs,
      ],
      [
        "L2-3 benign obj / 2 followed by // require(...) & /* require(...) */ & string shadow traps",
        'const a = { valueOf() { return 10; } } / 2; // require("../../tools/build.js")\nconst b = { valueOf() { return 10; } } / 2; /* require("../../tools/build.js") */\nconst c = { valueOf() { return 10; } } / 2; const msg = "require(\\"../../tools/build.js\\")";\nconst d = { valueOf() { return 10; } } / 2; const s = \'x/y require("z")\';\n',
        fakeAbs,
      ],
      // Iter 7 regression positive probes (R2-I6-1/B2, R2-I6-2/B1a/B1b, B3, B4a-c, P1-P3, parenthesized fallback)
      [
        "R2-I6-1/B2 benign class methods import/with/*import",
        "class A { import() {} with() {} *import() {} async import() {} static import() {} }\n",
        fakeAbs,
      ],
      [
        "R2-I6-2/B1a benign flagged control/block/await/yield/for-of regexes & /with/ + str",
        'if (true) /require/i.test("x");\nif (true) /require/g.test("x");\nif (true) /module-router/i.test("x");\nif (cond) { f(); }\n/process/i.test("a");\nif (cond) { f(); }\n/\\u2028|\\u2029/g.test("a");\nwhile (ok) /module/g.exec(s);\nfor (const line of lines) /process/i.test(line);\nasync function f(s) { return await /require/i.test(s); }\nfor (const ch of /process/i.source) {}\nfunction* g(s) { yield /module/i.test(s); }\nfunction h() {}\n/global/i.test("x");\n{ const a = 1; }\n/constructor/i.test("x");\nif (true) /with/ + "";\n',
        fakeAbs,
      ],
      [
        "R2-I6-2/B1b benign division + string/template + comment contractions",
        'const x = a / b; const msg = "path/to; require(\'../../tools/build.js\') // end";\nconst ratio = count / total; const doc = "See https://example.com; process.binding is unsafe // note";\nconst y = a / b; const md = `use a/b;\\nwith care // https://example.com`;\nconst half1 = len / 2; const s1 = \'path/, with\'; // don\'t change\nconst half2 = (a + b) / 2; const s2 = \'path/, with\'; // don\'t change\nconst half3 = { valueOf() { return 10; } } / 2; const s3 = \'path/, with\'; // don\'t change\nconst z = a / 2; const s4 = `a/, with`;\n// backtick `\n',
        fakeAbs,
      ],
      [
        "B3 benign ternary/switch concise arrow colon termination & nested arrow ternary",
        'async function f1(cond) { return cond ? () => 1 : await /ok"quote/.test("x"); }\nfunction* g1(cond) { return cond ? () => 1 : yield /ok"quote/.test("x"); }\nasync function f2(x) { switch (x) { case () => 1: return await /ok"quote/.test("x"); } }\nasync function f3(cond) { return cond ? () => 1 : await { valueOf() { return 2; } } / 2; }\nconst f4 = async (c) => c ? 1 : await /ok"quote/.test("x");\n',
        fakeAbs,
      ],
      [
        "B3 benign strict CJS ternary async concise arrow then await / 2",
        '"use strict"; const await = 10; const x = false ? async () => 1 : await / 2;\n',
        fakeAbs,
      ],
      [
        "B4a benign fn/method default-param scope & multiline class field array",
        'const await = 10;\nasync function f1() { function g(x = await / 2) { return x; } }\nasync function f2() { const o = { m(x = await / 2) { return x; } }; }\nasync function f3() { class A { x =\n[await / 2]; } }\n',
        fakeAbs,
      ],
      [
        "B4a benign sloppy generator inner fn default-param yield / 2",
        'var yield = 10;\nfunction* f() { function g(x = yield / 2) { return x; } }\n',
        fakeAbs,
      ],
      [
        "B4b benign obj_expr/classBody let/var & sloppy let expr/label/div",
        'const obj1 = { let: a\n / 2 };\nconst obj2 = { var: a\n / 2 };\nclass A { let = a\n / 2; }\nlet + x\n/ 2;\nlet: a\n/ 2;\nvar let = 10, y = 10; let / 2\ny\n/ 2;\n',
        fakeAbs,
      ],
      [
        "B4c benign for (typeof/void/new/yield of / 2) & for (new X().y of /re/)",
        'for (typeof of / 2; false; ) {}\nfor (void of / 2; false; ) {}\nfor (new of / 2; false; ) {}\nfunction* g() { for (yield of / 2; false; ) {} }\nfor (new X().y of /ok"quote/.source) {}\n',
        fakeAbs,
      ],
      [
        "P1 benign ESM import from / import * as from",
        'import from from "../lib/harness";\nimport * as from from "../lib/harness";\n',
        fakeAbs,
      ],
      [
        "P1 benign ESM import from, { assert }",
        'import from, { assert } from "../lib/harness";\n',
        fakeAbs,
      ],
      [
        "P2 benign ASI paren after arrow block",
        '"use strict"; let b = 1, c = 10; let a = () => {}\n(b), c\n/ 2;\nconst await = 10; const f = async () => () => {}\n(await / 2);\n',
        fakeAbs,
      ],
      [
        "P3 benign destructuring binding keys module/process/with",
        'const { module: mod, process: proc } = cfg;\nlet { with: w } = cfg;\nvar { module: m } = cfg;\n',
        fakeAbs,
      ],
      [
        "parenthesized fallback benign escaped backslash Z & call paren",
        'const r1 = new RegExp((a + "\\\\") + "\\\\Z");\nconst r2 = new RegExp(fn("\\\\") + "Z");\n',
        fakeAbs,
      ],
    ];

    for (const [probeName, code, absPath] of posProbes) {
      const found = scanSourceForOpaqueBoxViolations(code, absPath, e2eRoot, `pos:${probeName}`);
      assertEqual(
        found.length,
        0,
        `ST-04 positive probe "${probeName}" falsely triggered violation(s): ${found.join("; ")}`
      );
    }
  });

  // ST-05: CSV Parser, Provenance & sources.md Resolver Self-Test (Pos + Neg, 5-grade enum)
  check("ST-05", "CSV Parser, Provenance & sources.md Resolver Self-Test (Pos + Neg, 5-grade enum)", () => {
    const header =
      "source,grade,date,benchmark,metric,model,effort,score,cost_usd,time_min,out_tokens,notes";
    const validCsv = [
      header,
      'aa_v5,independent,2026-11-20,AA-Intelligence,pct,Opus 5.5,high,82.4,1.25,2.1,14000,"note, with comma"',
      'anth_defect,empirical_study,2026-11-18,DefectSearch,f1,Sonnet 5.5,high,.831,0.45,1.0,1e5,"clean ""quoted"" text"',
      'donimas_router,community_repo,2026-11-19,RouterEval,acc,Fable 5.2,medium,91.0,0.80,,5000,repo proof',
      'reddit_claude,community,2026-11-21,QuotaAudit,ratio,Haiku 5.5,medium,1.5e-1,0.10,,,community report',
      'anth_card,vendor,2026-11-15,SystemCard,pct,Fable 5.2,high,88.5,,,,vendor card',
      "   ",
    ].join("\n") + "\n";

    const parsed = parseCsv(validCsv);
    assertEqual(parsed.rows.length, 5, "Positive CSV should parse 5 rows (ignoring whitespace-only blank lines)");
    assertEqual(parsed.rows[0].notes, "note, with comma", "Quoted comma field mismatch");
    assertEqual(parsed.rows[1].notes, 'clean "quoted" text', "Escaped quote field mismatch");
    assertCsvProvenance(parsed);

    // Neg 1: wrong header column
    const badHeader = validCsv.replace("out_tokens", "tokens_out");
    assertThrows(() => assertCsvProvenance(parseCsv(badHeader)), /header mismatch/i, "Wrong header must throw");

    // Neg 2: invalid grade "rumor"
    const badGrade = `${header}\nsrc1,rumor,2026-11-20,Bench,pct,Opus 5.5,high,80,1.0,,,\n`;
    assertThrows(() => assertCsvProvenance(parseCsv(badGrade)), /invalid provenance grade/i, "Invalid grade must throw");

    // Neg 3: non-numeric values (abc, NaN, Infinity, N/A, $1.25) and negative cost_usd
    for (const badVal of ["abc", "NaN", "Infinity", "N/A", "$1.25"]) {
      const badNum = `${header}\nsrc1,independent,2026-11-20,Bench,pct,Opus 5.5,high,${badVal},1.0,,,\n`;
      assertThrows(() => assertCsvProvenance(parseCsv(badNum)), /non-numeric/i, `Non-numeric "${badVal}" must throw`);
    }
    const negCost = `${header}\nsrc1,independent,2026-11-20,Bench,pct,Opus 5.5,high,80,-0.01,,,\n`;
    assertThrows(() => assertCsvProvenance(parseCsv(negCost)), />= 0/i, "Negative cost_usd must throw");

    // Neg 4: ragged column count
    const ragged = `${header}\nsrc1,independent,2026-11-20,Bench,pct,Opus 5.5\n`;
    assertThrows(() => parseCsv(ragged), /ragged row/i, "Ragged CSV row must throw");

    // sourceResolvesInSourcesMd: heading 6 lines above URL, table row isolation, short-ID boundary safety
    const sampleSourcesMd = [
      "## Quantitative Benchmarks",
      "| Source | Grade | URL |",
      "|---|---|---|",
      "| `aa` | independent | https://artificialanalysis.ai/models |",
      "| `bogus-no-url` | independent | pending |",
      "",
      "### deep-heading-source",
      "- Grade: independent",
      "- Date: 2026-11-20",
      "- Scope: agentic coding",
      "- Notes: multi-line metadata block",
      "- Caveats: none",
      "- URL: https://example-bench.org/deep-report",
      "",
      "### prose-only",
      "A benchmark measuring SaaS throughput on https://unrelated-saas.org/report",
    ].join("\n");

    assertEqual(sourceResolvesInSourcesMd("deep-heading-source", sampleSourcesMd), true, "Heading 6 lines above URL must resolve");
    assertEqual(sourceResolvesInSourcesMd("aa", sampleSourcesMd), true, "Real table row `aa` with URL must resolve");
    assertEqual(sourceResolvesInSourcesMd("bogus-no-url", sampleSourcesMd), false, "Table row without URL must NOT borrow URL from adjacent row");
    assertEqual(sourceResolvesInSourcesMd("a", sampleSourcesMd), false, 'Single-char "a" must not false-match English article');
    assertEqual(sourceResolvesInSourcesMd("aa", "SaaS throughput https://unrelated.org/r"), false, 'Short ID "aa" must not false-match inside "SaaS"');
  });

  // ST-06: YAML 1.2 Frontmatter & Skill/Agent Validator Self-Test (Pos + Neg)
  check("ST-06", "YAML 1.2 Frontmatter & Skill/Agent Validator Self-Test (Pos + Neg)", () => {
    const desc200 = "Routes Claude models across Haiku, Sonnet, Opus, and Fable. " + "a".repeat(200 - 60);
    assertEqual(desc200.length, 200, "desc200 length");
    const validStandalone = [
      "---",
      "name: model-router",
      `description: "${desc200}"`,
      "license: MIT",
      "compatibility: Claude Code and claude.ai",
      "metadata:",
      '  author: "test"',
      '  version: "1.0.0"',
      'allowed-tools: "Read Grep Glob"',
      "---",
      "# Model Router",
      "Body content line 1.",
    ].join("\n") + "\n";

    const fmOk = assertStandaloneSkillFrontmatter(validStandalone, "model-router");
    assertEqual(fmOk.data.name, "model-router");
    assertEqual(fmOk.data.metadata.version, "1.0.0");

    // YAML 1.2 Positives (8 upgraded cases)
    const yaml12Pos = [
      "---",
      "plain_multi: Routes Claude models across Haiku,",
      "  Sonnet, Opus, and Fable.",
      'quoted_multi: "Routes Claude models across',
      '  multiple lines."',
      "folded_clip: >",
      "  hello",
      "  world",
      "folded_indent_strip: >2-",
      "  alpha",
      "  beta",
      "folded_strip_indent: >-2",
      "  gamma",
      "  delta",
      "literal_indent: |2",
      "  line1",
      "    line2",
      "b_true: TRUE",
      "b_false: FALSE",
      "n_null: NULL",
      'esc_bs: "ends with path\\\\" # inline comment',
      'tab_in_str: "col1\tcol2"',
      "zero_seq:",
      "- Read",
      "- Grep",
      "- Glob",
      "apos_comment: Theo's framework # note: v1.0",
      'inch_comment: 12" monitor # note: size',
      "next_line_plain:",
      "  Routes Claude tasks across all 4 models.",
      "next_line_quoted:",
      '  "Routes Claude tasks: all 4 models."',
      "multiline_flow: [",
      "  Read,",
      "  Grep,",
      "  Glob",
      "]",
      'quoted_key_map: { "a:b": "c" }',
      'mid_bracket_dq: Prefix ["unclosed # note: v1.0',
      "mid_bracket_sq: Prefix ['unclosed # note: v1.0",
      'mid_brace_dq: Template {"k # note: v1.0',
      'mid_bracket_comma: See [a, "b] # note: v1.0',
      "---",
      "# Body",
    ].join("\n") + "\n";
    const y12 = parseFrontmatter(yaml12Pos);
    assertEqual(y12.data.plain_multi, "Routes Claude models across Haiku, Sonnet, Opus, and Fable.");
    assertEqual(y12.data.quoted_multi, "Routes Claude models across multiple lines.");
    assertEqual(y12.data.folded_clip, "hello world\n");
    assertEqual(y12.data.folded_indent_strip, "alpha beta");
    assertEqual(y12.data.folded_strip_indent, "gamma delta");
    assertEqual(y12.data.literal_indent, "line1\n  line2\n");
    assertEqual(y12.data.b_true, true);
    assertEqual(y12.data.b_false, false);
    assertEqual(y12.data.n_null, null);
    assertEqual(y12.data.esc_bs, "ends with path\\");
    assertEqual(y12.data.tab_in_str, "col1\tcol2");
    assertDeepEqual(y12.data.zero_seq, ["Read", "Grep", "Glob"]);
    assertEqual(y12.data.apos_comment, "Theo's framework");
    assertEqual(y12.data.inch_comment, '12" monitor');
    assertEqual(y12.data.next_line_plain, "Routes Claude tasks across all 4 models.");
    assertEqual(y12.data.next_line_quoted, "Routes Claude tasks: all 4 models.");
    assertDeepEqual(y12.data.multiline_flow, ["Read", "Grep", "Glob"]);
    assertDeepEqual(y12.data.quoted_key_map, { "a:b": "c" });
    assertEqual(y12.data.mid_bracket_dq, 'Prefix ["unclosed');
    assertEqual(y12.data.mid_bracket_sq, "Prefix ['unclosed");
    assertEqual(y12.data.mid_brace_dq, 'Template {"k');
    assertEqual(y12.data.mid_bracket_comma, 'See [a, "b]');

    // Valid plugin skill at exact 1536 combined chars
    const pDesc = "Auto-routes Claude Code prompts.";
    const pWhen = "w".repeat(1536 - pDesc.length);
    const validPlugin = [
      "---",
      "name: model-router",
      `description: "${pDesc}"`,
      `when_to_use: "${pWhen}"`,
      "---",
      "# Plugin Skill",
    ].join("\n") + "\n";
    assertPluginSkillFrontmatter(validPlugin, { expectedName: "model-router" });

    // Neg 1: '---' on line 2
    assertThrows(
      () => assertStandaloneSkillFrontmatter("\n" + validStandalone, "model-router"),
      /line 1/i,
      "Leading blank line before --- must throw"
    );
    // Neg 2: extra top-level key version: "1.0.0"
    assertThrows(
      () => assertStandaloneSkillFrontmatter(validStandalone.replace("license: MIT", 'license: MIT\nversion: "1.0.0"'), "model-router"),
      /unexpected frontmatter key/i,
      "Extra key version must throw on 6-key check"
    );
    // Neg 3: description 201 chars
    assertThrows(
      () => assertStandaloneSkillFrontmatter(validStandalone.replace(desc200, desc200 + "z"), "model-router"),
      /description length/i,
      "201-char description must throw"
    );
    // Neg 4: <tag> and bare > in description
    assertThrows(
      () => assertStandaloneSkillFrontmatter(validStandalone.replace(desc200, "Routes <claude> tasks"), "model-router"),
      /must not contain/i,
      "<tag> in description must throw"
    );
    assertThrows(
      () => assertStandaloneSkillFrontmatter(validStandalone.replace(desc200, "Context > 100K"), "model-router"),
      /must not contain/i,
      "Bare > in description must throw"
    );
    // Neg 5: reserved name claude-router
    assertThrows(
      () => assertStandaloneSkillFrontmatter(validStandalone.replace("name: model-router", "name: claude-router"), "claude-router"),
      /reserved words/i,
      "Reserved name claude-router must throw"
    );
    // Neg 6: allowed-tools as YAML array on standalone check
    assertThrows(
      () => assertStandaloneSkillFrontmatter(validStandalone.replace('allowed-tools: "Read Grep Glob"', "allowed-tools:\n  - Read\n  - Grep"), "model-router"),
      /space-separated string/i,
      "Array allowed-tools must throw on standalone skill"
    );
    // Neg 7: plugin skill description + when_to_use === 1537
    assertThrows(
      () => assertPluginSkillFrontmatter(validPlugin.replace(pWhen, pWhen + "x"), { expectedName: "model-router" }),
      /1536/i,
      "1537-char plugin listing must throw"
    );
    // Neg 8: YAML 1.2 strict unquoted colon-space in plain scalar
    assertThrows(
      () => parseFrontmatter("---\nname: model-router\ndescription: Routes: Opus vs Fable\n---\n# Hi\n"),
      /unquoted colon/i,
      "Unquoted ': ' in plain scalar must throw"
    );
    // Neg 9: trailing tokens after closing quote
    assertThrows(
      () => parseFrontmatter('---\nname: model-router\ndescription: "a" "b"\n---\n# Hi\n'),
      /trailing content/i,
      "Trailing tokens after double quote must throw"
    );
    assertThrows(
      () => parseFrontmatter("---\nname: model-router\ndescription: 'a' extra\n---\n# Hi\n"),
      /trailing content/i,
      "Trailing tokens after single quote must throw"
    );
    // Neg 10: nested duplicate keys under metadata:
    assertThrows(
      () =>
        assertStandaloneSkillFrontmatter(
          validStandalone.replace('  version: "1.0.0"', '  version: "1.0.0"\n  version: "2.0.0"'),
          "model-router"
        ),
      /duplicate/i,
      "Nested duplicate metadata key must throw"
    );
    // Neg 11: leading tab indentation
    assertThrows(
      () => parseFrontmatter("---\nname: model-router\n\tdescription: bad\n---\n# Hi\n"),
      /tab indentation/i,
      "Leading tab indentation must throw"
    );
    // Neg 12: missing whitespace after mapping colon (invalid YAML 1.2)
    assertThrows(
      () => parseFrontmatter("---\nname:model-router\n---\n# Hi\n"),
      /expected key: value/i,
      "Missing whitespace after mapping colon (name:model-router) must throw"
    );

    // Agent validator & assertAgentReadOnly Pos + Neg in temp dir (incl. zero-indent sequence)
    withTempDir("mmr-e2e-st06-", (tmpDir) => {
      const okAgent = path.join(tmpDir, "locator.md");
      fs.writeFileSync(
        okAgent,
        "---\nname: locator\ndescription: Exact lookup\nmodel: haiku\neffort: medium\nautoCompactWindow: 100000\ntools:\n- Read\n- Grep\n- Glob\n---\n# Locator\n"
      );
      const locFm = validateAgentFile(okAgent);
      assertDeepEqual(locFm.data.tools, ["Read", "Grep", "Glob"], "Zero-indent tools sequence in agent .md");
      assertAgentReadOnly(locFm, "locator.md");

      const disOnlyFm = parseFrontmatter("---\nname: arch\ndisallowedTools:\n  - Edit\n  - Write\n---\n# Arch\n");
      assertAgentReadOnly(disOnlyFm, "arch-disallowed-only");

      const emptyToolsFm = parseFrontmatter("---\nname: bad\nmodel: opus\n---\n# Bad\n");
      assertThrows(
        () => assertAgentReadOnly(emptyToolsFm, "empty-tools"),
        /restrict tools|disallowedTools/i,
        "Agent omitting both tools and disallowedTools must fail read-only check"
      );

      const writableFm = parseFrontmatter("---\nname: bad\ntools: Read, Edit\n---\n# Bad\n");
      assertThrows(
        () => assertAgentReadOnly(writableFm, "writable"),
        /restrict tools|disallowedTools/i,
        "Agent allowing Edit must fail read-only check"
      );

      const badAgent = path.join(tmpDir, "runner.md");
      fs.writeFileSync(
        badAgent,
        "---\nname: runner\ndescription: Test runner\nmodel: haiku\neffort: medium\nauto_compact_window: 100000\n---\n# Runner\n"
      );
      assertThrows(() => validateAgentFile(badAgent), /snake_case/i, "snake_case agent key must throw");
    });
  });

  // ST-07: Line Counter, Token Estimator & EOF Markdown Section Extractor Self-Test (Pos + Neg)
  check("ST-07", "Line Counter, Token Estimator & EOF Section Extractor Self-Test (Pos + Neg)", () => {
    const goodBody = Array.from({ length: 120 }, (_, i) => `word1 word2 word3 word4 line${i}`).join("\n") + "\n";
    assertLt(countLines(goodBody), 500, "120-line body should be < 500 lines");
    assertLt(estimateTokens(goodBody), 5000, "600-word body should be < 5000 tokens");

    const tooManyLinesBody = Array(500).fill("- pad").join("\n") + "\n";
    assertEqual(countLines(tooManyLinesBody), 500, "500-line body exact line count");
    assertLt(estimateTokens(tooManyLinesBody), 5000, "500 short lines should isolate line limit from token limit");
    assertThrows(() => {
      assertLt(countLines(tooManyLinesBody), 500, "must be < 500 lines");
    }, /< 500/, "500-line body must throw on < 500 assertion");

    const tooManyTokensBody = "token ".repeat(4000); // 24,000 bytes => >= 6,000 estimated tokens
    assertGte(tooManyTokensBody.length, 24000, "24,000-char body");
    assertThrows(() => {
      assertLt(estimateTokens(tooManyTokensBody), 5000, "must be < 5000 tokens");
    }, /< 5000/, "24,000-char body must throw on < 5000 token assertion");

    // EOF-safe Markdown section extraction (Auditor Violation #1 regression proof)
    const eofRe = /^#+\s*still\s+to\s+read[\s\S]*?(?=^#+\s|(?![\s\S]))/im;

    const eofNoZ = "# Evidence\n\n## Still to read\n- Artificial Analysis\n- GDPx\n";
    const mNoZ = eofNoZ.match(eofRe);
    const sNoZ = extractMarkdownSection(eofNoZ, /^still\s+to\s+read$/i);
    assert(mNoZ && /Artificial Analysis/.test(mNoZ[0]) && /GDPx/.test(mNoZ[0]), "EOF regex must match section without 'z'");
    assert(sNoZ && /Artificial Analysis/.test(sNoZ) && /GDPx/.test(sNoZ), "extractMarkdownSection must match EOF without 'z'");

    const eofWithZ = "# Evidence\n\n## Still to read\n- analyze Artificial Analysis and GDPx\n";
    const mWithZ = eofWithZ.match(eofRe);
    const sWithZ = extractMarkdownSection(eofWithZ, /^still\s+to\s+read$/i);
    assert(mWithZ && /Artificial Analysis/.test(mWithZ[0]) && /GDPx/.test(mWithZ[0]), "EOF regex must not truncate at 'z'");
    assert(sWithZ && /Artificial Analysis/.test(sWithZ) && /GDPx/.test(sWithZ), "extractMarkdownSection must not truncate at 'z'");

    const midDoc = "# Evidence\n\n## Still to read\n- Artificial Analysis\n## Next\n- GDPx\n";
    const mMid = midDoc.match(eofRe);
    const sMid = extractMarkdownSection(midDoc, /^still\s+to\s+read$/i);
    assert(mMid && /Artificial Analysis/.test(mMid[0]) && !/GDPx/.test(mMid[0]), "Mid-doc regex must stop at next heading");
    assert(sMid && /Artificial Analysis/.test(sMid) && !/GDPx/.test(sMid), "extractMarkdownSection must stop at next heading");

    // Child ### sub-heading inside ## Still to read must NOT truncate the section
    const subHeadDoc =
      "# Evidence\n\n## Still to read\n### Independent Leaderboards\n- Artificial Analysis\n- GDPx\n## Done\n- Completed\n";
    const sSub = extractMarkdownSection(subHeadDoc, /^still\s+to\s+read$/i);
    assert(
      sSub && /Artificial Analysis/.test(sSub) && /GDPx/.test(sSub) && !/Completed/.test(sSub),
      "extractMarkdownSection must include child ### headings and stop at sibling ## heading"
    );

    // Fenced code blocks containing # / ## comments must NOT truncate the section
    const fencedDoc =
      "# Evidence\n\n## Still to read\n```bash\n# shell comment\n## fake heading\n```\n- Artificial Analysis\n~~~\n# tilde comment\n~~~\n- GDPx\n## Done\n- Finished\n";
    const sFenced = extractMarkdownSection(fencedDoc, /^still\s+to\s+read$/i);
    assert(
      sFenced && /Artificial Analysis/.test(sFenced) && /GDPx/.test(sFenced) && !/Finished/.test(sFenced),
      "extractMarkdownSection must ignore headings/comments inside ``` and ~~~ code fences"
    );

    // CommonMark §4.5: line starting with inline triple-backtick code span must NOT open a fence
    const inlineBacktickDoc =
      "# Evidence\n\n## Still to read\n```inline code```\n- Artificial Analysis\n## Done\n- Other\n";
    const sInlineBt = extractMarkdownSection(inlineBacktickDoc, /^still\s+to\s+read$/i);
    assert(
      sInlineBt && /Artificial Analysis/.test(sInlineBt) && !/Other/.test(sInlineBt),
      "extractMarkdownSection must not treat inline ```code``` span as an unclosed code fence"
    );
  });

  // ST-08: Binary ZIP Central-Directory Reader Self-Test (Pos + Neg, DEFLATE & STORE)
  check("ST-08", "Binary ZIP Central-Directory Reader Self-Test (Pos + Neg, DEFLATE & STORE)", () => {
    withTempDir("mmr-e2e-st08-", (tmpDir) => {
      const skillContent = "---\nname: model-router\ndescription: Test skill\n---\n# Hello\n";
      const refContent = "# Reference doc\nDetails here.\n";

      // Pure-JS CRC-32 fallback verification (Node 18+ portability)
      assertEqual(crc32Fallback(Buffer.from("123456789")), 0xcbf43926, "IEEE CRC-32 standard check vector");
      assertEqual(
        crc32Fallback(Buffer.from(skillContent)),
        computeCrc32(Buffer.from(skillContent)),
        "Pure-JS crc32Fallback must match computeCrc32"
      );

      // Pos: valid ZIP with DEFLATE + STORE entries
      const goodZipPath = path.join(tmpDir, "good.zip");
      buildTestZip(
        [
          { name: "model-router/SKILL.md", content: skillContent, compress: true },
          { name: "model-router/references/ref.md", content: refContent, compress: false },
        ],
        goodZipPath
      );
      const goodZip = readZipArchive(goodZipPath);
      assertSkillZipStructure(goodZip, "model-router");
      assertEqual(goodZip.fileCount, 2, "Good ZIP file count");
      assertEqual(goodZip.getEntry("model-router/SKILL.md").method, 8, "SKILL.md should be DEFLATE (8)");
      assertEqual(goodZip.getEntry("model-router/references/ref.md").method, 0, "ref.md should be STORE (0)");
      assertEqual(goodZip.readText("model-router/SKILL.md"), skillContent, "Deflated SKILL.md mismatch");
      assertEqual(goodZip.readText("model-router/references/ref.md"), refContent, "Stored ref.md mismatch");

      // Neg 1: non-ZIP garbage bytes
      const garbagePath = path.join(tmpDir, "garbage.zip");
      fs.writeFileSync(garbagePath, "definitely not a zip archive at all");
      assertThrows(() => readZipArchive(garbagePath), /Invalid ZIP/i, "Non-ZIP bytes must throw");

      // Neg 2: loose root SKILL.md
      const loosePath = path.join(tmpDir, "loose.zip");
      buildTestZip([{ name: "SKILL.md", content: skillContent, compress: true }], loosePath);
      assertThrows(
        () => assertSkillZipStructure(readZipArchive(loosePath), "model-router"),
        /loose files/i,
        "Loose root SKILL.md must throw"
      );

      // Neg 3: .DS_Store & AppleDouble ._* junk entries
      const junkPath = path.join(tmpDir, "junk.zip");
      buildTestZip(
        [
          { name: "model-router/SKILL.md", content: skillContent, compress: true },
          { name: "model-router/.DS_Store", content: "junk", compress: false },
        ],
        junkPath
      );
      assertThrows(
        () => assertSkillZipStructure(readZipArchive(junkPath), "model-router"),
        /junk entries/i,
        ".DS_Store junk entry must throw"
      );

      const appleDoublePath = path.join(tmpDir, "appledouble.zip");
      buildTestZip(
        [
          { name: "model-router/SKILL.md", content: skillContent, compress: true },
          { name: "model-router/._SKILL.md", content: "mac-fork", compress: false },
        ],
        appleDoublePath
      );
      assertThrows(
        () => assertSkillZipStructure(readZipArchive(appleDoublePath), "model-router"),
        /junk entries/i,
        "AppleDouble ._* junk entry must throw"
      );

      // Neg 4: path traversal ../escape.txt
      const travPath = path.join(tmpDir, "trav.zip");
      buildTestZip(
        [
          { name: "model-router/SKILL.md", content: skillContent, compress: true },
          { name: "../escape.txt", content: "pwn", compress: false },
        ],
        travPath
      );
      assertThrows(
        () => assertSkillZipStructure(readZipArchive(travPath), "model-router"),
        /path traversal/i,
        "Path traversal entry must throw"
      );

      // Neg 5: corrupt CRC-32 payload bit flip
      const corruptPath = path.join(tmpDir, "corrupt.zip");
      const storeBuf = buildTestZip([{ name: "model-router/SKILL.md", content: skillContent, compress: false }]);
      const nameLen = Buffer.byteLength("model-router/SKILL.md", "utf8");
      storeBuf[30 + nameLen] ^= 0x01;
      fs.writeFileSync(corruptPath, storeBuf);
      assertThrows(() => readZipArchive(corruptPath), /CRC-32 mismatch/i, "Corrupt CRC-32 must throw");

      // Neg 6: duplicate entry path (ZIP shadow attack)
      const dupPath = path.join(tmpDir, "dup.zip");
      buildTestZip(
        [
          { name: "model-router/SKILL.md", content: skillContent, compress: false },
          { name: "model-router/SKILL.md", content: "# Shadowed\n", compress: false },
        ],
        dupPath
      );
      assertThrows(() => readZipArchive(dupPath), /duplicate entry/i, "Duplicate ZIP entry must throw");

      // Neg 7: LFH/CD filename mismatch
      const mismatchPath = path.join(tmpDir, "mismatch.zip");
      const mmBuf = buildTestZip([{ name: "model-router/SKILL.md", content: skillContent, compress: false }]);
      const evilName = Buffer.from("model-router/EVILX.md", "utf8");
      assertEqual(evilName.length, nameLen, "Evil LFH filename must have exact same byte length");
      evilName.copy(mmBuf, 30);
      fs.writeFileSync(mismatchPath, mmBuf);
      assertThrows(() => readZipArchive(mismatchPath), /filename mismatch/i, "LFH/CD filename mismatch must throw");

      // Neg 8: 201 files rejection
      const tooManyPath = path.join(tmpDir, "toomany.zip");
      const entries201 = [{ name: "model-router/SKILL.md", content: skillContent, compress: false }];
      for (let k = 1; k <= 200; k++) {
        entries201.push({ name: `model-router/references/r${k}.md`, content: `# r${k}\n`, compress: false });
      }
      buildTestZip(entries201, tooManyPath);
      assertThrows(
        () => assertSkillZipStructure(readZipArchive(tooManyPath), "model-router"),
        /file count 201/i,
        "201 files must throw"
      );

      // Neg 9: >30 MB uncompressed rejection (fast level-1 DEFLATE)
      const tooBigPath = path.join(tmpDir, "toobig.zip");
      buildTestZip(
        [
          { name: "model-router/SKILL.md", content: skillContent, compress: true },
          { name: "model-router/references/huge.bin", content: Buffer.alloc(30 * 1024 * 1024 + 1, 0), compress: true },
        ],
        tooBigPath
      );
      assertThrows(
        () => assertSkillZipStructure(readZipArchive(tooBigPath), "model-router"),
        /uncompressed bytes/i,
        ">30 MB uncompressed ZIP must throw"
      );

      // Neg 10: interior /./ duplicate entry shadow attack (I2-3)
      const interiorDotDupPath = path.join(tmpDir, "interior-dot-dup.zip");
      buildTestZip(
        [
          { name: "model-router/SKILL.md", content: skillContent, compress: false },
          { name: "model-router/./SKILL.md", content: "# Shadowed\n", compress: false },
        ],
        interiorDotDupPath
      );
      assertThrows(
        () => readZipArchive(interiorDotDupPath),
        /duplicate entry/i,
        "Interior /./ duplicate ZIP entry must throw"
      );

      // Neg 11: nested backslash .DS_Store & non-POSIX backslash path rejection (I2-3)
      const bsJunkPath = path.join(tmpDir, "bs-junk.zip");
      buildTestZip(
        [
          { name: "model-router/SKILL.md", content: skillContent, compress: false },
          { name: "model-router/sub\\.DS_Store", content: "junk", compress: false },
        ],
        bsJunkPath
      );
      assertThrows(
        () => assertSkillZipStructure(readZipArchive(bsJunkPath), "model-router"),
        /junk entries|backslash/i,
        "Nested backslash .DS_Store must throw"
      );

      const bsPath = path.join(tmpDir, "bs-path.zip");
      buildTestZip(
        [
          { name: "model-router/SKILL.md", content: skillContent, compress: false },
          { name: "model-router/references\\note.md", content: "# Note\n", compress: false },
        ],
        bsPath
      );
      assertThrows(
        () => assertSkillZipStructure(readZipArchive(bsPath), "model-router"),
        /backslash/i,
        "Non-POSIX backslash path separator must throw"
      );
    });
  });

  // ST-09: Temp Sandbox Cloner & Signal-Safe Cleanup Self-Test
  check("ST-09", "Temp Sandbox Cloner & Signal-Safe Cleanup Self-Test", () => {
    assertGte(process.listenerCount("SIGINT"), 1, "sandbox.js must register SIGINT cleanup listener");
    assertGte(process.listenerCount("SIGTERM"), 1, "sandbox.js must register SIGTERM cleanup listener");

    const realReadme = path.join(REPO_ROOT, "README.md");
    const beforeHash = sha256File(realReadme);

    const sb = createRepoSandbox(["README.md"]);
    const sbPath = sb.root;
    try {
      const absTmp = path.resolve(os.tmpdir());
      const absRepo = path.resolve(REPO_ROOT);
      assert(sbPath.startsWith(absTmp + path.sep), `Sandbox ${sbPath} must be under os.tmpdir() (${absTmp})`);
      assert(!sbPath.startsWith(absRepo + path.sep), `Sandbox ${sbPath} must be outside REPO_ROOT (${absRepo})`);

      sb.write("README.md", "MUTATED SANDBOX COPY\n");
      assertEqual(sha256File(realReadme), beforeHash, "Mutating sandbox must NEVER alter real repo README.md");
    } finally {
      sb.cleanup();
    }
    assertEqual(fs.existsSync(sbPath), false, `Sandbox ${sbPath} was not cleaned up`);

    // Verify cleanup runs even when callback throws inside withRepoSandbox
    let leakedPath = null;
    assertThrows(() => {
      withRepoSandbox(["README.md"], (sb2) => {
        leakedPath = sb2.root;
        assert(fs.existsSync(leakedPath), "Sandbox should exist inside callback");
        throw new Error("intentional test throw");
      });
    }, /intentional test throw/);
    assert(leakedPath && !fs.existsSync(leakedPath), `Sandbox ${leakedPath} leaked after thrown error`);
  });

  // ST-10: CLI Runner, Hook Assertions & Contract Normalizer Self-Test (Pos + Neg)
  check("ST-10", "CLI Runner, Hook Assertions & Contract Normalizer Self-Test (Pos + Neg)", () => {
    withTempDir("mmr-e2e-st10-", (tmpDir) => {
      const okScript = path.join(tmpDir, "ok.js");
      const failScript = path.join(tmpDir, "fail.js");
      fs.writeFileSync(okScript, 'process.stdout.write("hello-stdout"); process.exit(0);\n');
      fs.writeFileSync(failScript, 'process.stderr.write("boom-stderr"); process.exit(1);\n');

      const rOk = runNode(okScript, [], { cwd: tmpDir });
      assertEqual(rOk.stdout, "hello-stdout", "runNode stdout capture");
      assertExitZero(rOk);
      assertThrows(() => assertExitNonZero(rOk), /non-zero/, "assertExitNonZero must throw on exit 0");

      const rFail = runNode(failScript, [], { cwd: tmpDir });
      assertEqual(rFail.stderr, "boom-stderr", "runNode stderr capture");
      assertExitNonZero(rFail);
      assertThrows(() => assertExitZero(rFail), /exit code 0/, "assertExitZero must throw on exit 1");

      // Hook allow / deny helpers
      const denyRes = {
        status: 0,
        json: {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: "Blocked haiku digestion; use digester (Sonnet high)",
          },
        },
      };
      const allowNullRes = { status: 0, json: null };
      const allowObjRes = {
        status: 0,
        json: {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "allow",
          },
        },
      };

      assertHookDenied(denyRes, /digester/i);
      assertThrows(() => assertHookDenied(allowNullRes), /DENY/, "assertHookDenied must throw on null allow");
      assertThrows(() => assertHookDenied(allowObjRes), /DENY/, "assertHookDenied must throw on allow object");

      assertHookAllowed(allowNullRes);
      assertHookAllowed(allowObjRes);
      assertThrows(() => assertHookAllowed(denyRes), /ALLOW/, "assertHookAllowed must throw on deny");

      // Contract normalizers (normalizePair, getStart, getCheckedStart, profileAllowsModel, getAgentsMap, getPhaseAgentName)
      assertDeepEqual(normalizePair("opus_high"), ["opus", "high"], "normalizePair('opus_high')");
      assertDeepEqual(normalizePair("Sonnet 5.5 · xhigh"), ["sonnet", "xhigh"], "normalizePair('Sonnet 5.5 · xhigh')");
      assertEqual(normalizePair("maximum_opus"), null, "normalizePair must not match 'max' inside 'maximum'");

      const synthPolicy = {
        models: { haiku: { rank: 1 }, sonnet: { rank: 2 }, opus: { rank: 3 }, fable: { rank: 4 } },
        profiles: {
          max: {},
          pro_rank: { max_rank: 3 },
          pro_cap: { cap: "opus" },
          pro_flag: { fable_allowed: false },
          pro_ladder: {},
        },
        classes: {
          write: { max: ["sonnet", "medium"], checked: { max: ["opus", "low"] } },
          implement: {
            ladder: {
              max: [["opus", "high"], ["fable", "high"]],
              pro_ladder: [["opus", "high"]],
            },
          },
        },
      };
      assertDeepEqual(getStart(synthPolicy, "write", "max"), ["sonnet", "medium"], "getStart cObj[profile]");
      assertDeepEqual(getCheckedStart(synthPolicy, "write", "max"), ["opus", "low"], "getCheckedStart cObj.checked[profile]");
      for (const pName of ["pro_rank", "pro_cap", "pro_flag", "pro_ladder"]) {
        assertEqual(profileAllowsModel(synthPolicy, pName, "fable"), false, `profileAllowsModel(${pName}, fable) must be false`);
        assertEqual(profileAllowsModel(synthPolicy, pName, "opus"), true, `profileAllowsModel(${pName}, opus) must be true`);
      }

      assertDeepEqual(Object.keys(getAgentsMap({ agents: { architect: { model: "fable" } } })), ["architect"]);
      assertDeepEqual(
        Object.keys(getAgentsMap({ agents: [{ name: "architect", model: "fable" }, { name: "runner", model: "haiku" }] })).sort(),
        ["architect", "runner"]
      );
      assertEqual(getPhaseAgentName("model-router:architect"), "architect");
      assertEqual(getPhaseAgentName({ name: "implementer" }), "implementer");
      assertEqual(getPhaseAgentName({ name: "synthesize", agent: null }), "", "explicit agent:null must return ''");
      assertEqual(getPhaseAgentName({ name: "synthesize", role: null }), "", "explicit role:null must return ''");

      // H-02b: single default cObj.start / cObj.checked_start must NOT leak fable into pro profile-specific ladder
      const h02bPolicy = {
        models: { haiku: { rank: 1 }, sonnet: { rank: 2 }, opus: { rank: 3 }, fable: { rank: 4 } },
        profiles: { max: {}, pro: {} },
        classes: {
          architecture: {
            start: ["fable", "medium"],
            checked_start: ["fable", "low"],
            ladder: {
              max: [["fable", "medium"], ["fable", "high"]],
              pro: [["opus", "high"], ["opus", "xhigh"]],
            },
          },
        },
      };
      assertDeepEqual(getStart(h02bPolicy, "architecture", "max"), ["fable", "medium"], "H-02b max start");
      assertDeepEqual(getStart(h02bPolicy, "architecture", "pro"), ["opus", "high"], "H-02b pro start must use pro ladder[0]");
      assertEqual(getCheckedStart(h02bPolicy, "architecture", "pro"), null, "H-02b pro checked_start must not leak fable");
      assertEqual(profileAllowsModel(h02bPolicy, "pro", "fable"), false, "H-02b pro must not allow fable");

      // citationResolvesInLedger (pos + neg)
      const sampleLedger = "aa-v5 aa intelligence index v5 swe-atlas-qna humanity's last exam (hle) donimas/ai-routing";
      assertEqual(citationResolvesInLedger("HLE", sampleLedger), true);
      assertEqual(citationResolvesInLedger("AA v5 HLE", sampleLedger), true, "All-short-token compound 'AA v5 HLE' must resolve");
      assertEqual(citationResolvesInLedger("aa-v5: AA Intelligence Index v5", sampleLedger), true);
      assertEqual(citationResolvesInLedger({ source: "aa", benchmark: "SWE-Atlas-QnA" }, sampleLedger), true);
      assertEqual(citationResolvesInLedger("aa-v5: index fabricated", sampleLedger), false, "Partial bogus compound detail must NOT resolve");
      assertEqual(citationResolvesInLedger("xyz", sampleLedger), false, "Bogus short 'xyz' must NOT resolve");
      assertEqual(citationResolvesInLedger("a/b/c", sampleLedger), false, "Bogus 'a/b/c' must NOT resolve");
      assertEqual(citationResolvesInLedger("ZZZ-99", sampleLedger), false, "Bogus 'ZZZ-99' must NOT resolve");
      assertEqual(citationResolvesInLedger({ source: "aa", benchmark: "nonexistent_xyz" }, sampleLedger), false);
      assertEqual(citationResolvesInLedger("", sampleLedger), false);
      assertEqual(citationResolvesInLedger({}, sampleLedger), false);

      // OPUS_5_BIO_RE (pos + neg)
      assert(OPUS_5_BIO_RE.test("Opus 5"), "OPUS_5_BIO_RE should match 'Opus 5'");
      assert(OPUS_5_BIO_RE.test("bio falls back to Opus 5."), "OPUS_5_BIO_RE should match sentence-ending 'Opus 5.'");
      assert(OPUS_5_BIO_RE.test("Opus 5 (bio)"), "OPUS_5_BIO_RE should match 'Opus 5 (bio)'");
      assertEqual(OPUS_5_BIO_RE.test("Opus 5.5 cyber -> Opus 4.8"), false, "OPUS_5_BIO_RE must NOT match 'Opus 5.5'");
      assertEqual(OPUS_5_BIO_RE.test("claude-opus-5-5"), false, "OPUS_5_BIO_RE must NOT match 'claude-opus-5-5'");
      assertEqual(OPUS_5_BIO_RE.test("opus_5_5"), false, "OPUS_5_BIO_RE must NOT match 'opus_5_5'");
      assertEqual(OPUS_5_BIO_RE.test("Opus 50"), false, "OPUS_5_BIO_RE must NOT match 'Opus 50'");

      // Clause-aware Fable·max & Pro card assertions
      assertNoActiveFableMaxRecommendation("Avoid Fable 5.2 · max on coding tasks (overthinking trap).", "warn-ok");
      assertNoActiveFableMaxRecommendation("Fable 5.2 (Max plan) has a 50% weekly cap.", "max-plan-prose-ok");
      for (const badFableMax of [
        "never below the pair; debug: Opus 5.5 · high -> Fable 5.2 · max",
        "debug: Opus 5.5 high -> Fable 5.2 max",
        "| debug | Fable 5.2 | max |",
        "debug: fable/max",
      ]) {
        assertThrows(
          () => assertNoActiveFableMaxRecommendation(badFableMax, "bad-fable-max"),
          /Fable 5\.2/i,
          `Must reject active Fable max: ${badFableMax}`
        );
      }

      assertProCardNoFableRecommendations("Pro plan (no Fable access): avoid Fable 5.2 · max.", "pro-warn-ok");
      assertProCardNoFableRecommendations("Note: Claude Pro does not include Fable 5.2 · medium/high.", "pro-note-ok");
      assertProCardNoFableRecommendations("Note: Claude Pro does not include Fable 5.2 · medium; capped at Opus 5.5.", "pro-semi-ok");
      for (const badProCard of [
        "never lower; architecture: Fable 5.2 · high; Fable 5.2 blocks most of it",
        "architecture: Fable 5.2 (medium) -> Fable 5.2 (high)",
        "| architecture | Fable 5.2 | medium |",
      ]) {
        assertThrows(
          () => assertProCardNoFableRecommendations(badProCard, "bad-pro-card"),
          /pro profile has no Fable/i,
          `Must reject Pro Fable recommendation: ${badProCard}`
        );
      }

      // Clause-aware assertNoActiveScoutMention & assertNoActiveWorkersDoTheRest
      assertNoActiveScoutMention(
        "Read-only Haiku 5.5 medium locator strictly <=100K tokens (replaces retired scout).",
        "m1-locator-ok"
      );
      assertThrows(
        () => assertNoActiveScoutMention("Retired old rules; call scout for codebase search.", "sneaky-scout"),
        /retired scout/i,
        "Clause-split active scout must throw even after unrelated retirement word"
      );
      assertThrows(
        () => assertNoActiveScoutMention("Hand bulk searching to model-router:scout, test runs to runner.", "v030-scout"),
        /retired scout/i,
        "v0.3.0 active scout line must throw"
      );

      assertNoActiveWorkersDoTheRest(
        "Keep <=1-context tasks in main Opus/Fable instead of passive 'workers do the rest' delegation.",
        "m1-single-loop-ok"
      );
      assertThrows(
        () => assertNoActiveWorkersDoTheRest("plan, check and answer here, workers do the rest.", "v030-workers-rest"),
        /workers do the rest/i,
        "v0.3.0 active 'workers do the rest' must throw"
      );
      assertThrows(
        () => assertNoActiveWorkersDoTheRest("Removed old mode; plan here, workers do the rest.", "sneaky-workers-rest"),
        /workers do the rest/i,
        "Clause-split active 'workers do the rest' must throw"
      );
    });
  });

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  return {
    passed,
    failed,
    total: checks.length,
    checks,
    coverageBreakdown,
  };
}

function formatSelfTestReport(report) {
  const lines = [];
  lines.push("======================================================================");
  lines.push("megamind-model-router E2E Harness --self-test");
  lines.push("======================================================================");
  for (const c of report.checks) {
    const tag = c.passed ? "[PASS]" : "[FAIL]";
    lines.push(`  ${tag} ${c.id} — ${c.name} (${c.durationMs} ms)`);
    if (!c.passed && c.error) {
      lines.push(`         ${c.error.split("\n").join("\n         ")}`);
    }
  }

  if (report.coverageBreakdown) {
    const { tierCounts, featureCounts, total } = report.coverageBreakdown;
    lines.push("\nREGISTERED COVERAGE BREAKDOWN:");
    lines.push(
      `  Tier 1: ${tierCounts[1]} (>=65) | Tier 2: ${tierCounts[2]} (>=65) | Tier 3: ${tierCounts[3]} (>=13) | Tier 4: ${tierCounts[4]} (>=7) | TOTAL: ${total} (>=150)`
    );
    lines.push("  Feature | T1 (>=5) | T2 (>=5) | T3 | T4 | Total");
    lines.push("  --------+----------+----------+----+----+------");
    for (const f of ALL_FEATURES) {
      const fc = featureCounts[f];
      lines.push(
        `  ${f.padEnd(7)} | ${String(fc[1]).padStart(8)} | ${String(fc[2]).padStart(8)} | ${String(fc[3]).padStart(2)} | ${String(fc[4]).padStart(2)} | ${String(fc.total).padStart(5)}`
      );
    }
  }

  lines.push("----------------------------------------------------------------------");
  lines.push(`SELF-TEST SUMMARY: ${report.passed}/${report.total} passed, ${report.failed} failed`);
  lines.push("======================================================================");
  return lines.join("\n");
}

module.exports = {
  runSelfTest,
  formatSelfTestReport,
};
