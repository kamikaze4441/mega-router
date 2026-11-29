#!/usr/bin/env node
"use strict";
// megamind-model-router v1.0.0 — Standalone Skill & Plugin Validator + Deterministic ZIP Packager
// Zero external dependencies (Node 18+ built-ins ONLY: fs, path, zlib, crypto).
//
// Usage:
//   node tools/package-skill.js                      # validate all & write dist/<skill-name>.zip
//   node tools/package-skill.js --check              # validate all + in-memory ZIP self-check (no disk writes)
//   node tools/package-skill.js --out <zipPath>      # validate all & write deterministic ZIP to <zipPath>
//   node tools/package-skill.js --skill-dir <dir>    # validate/package explicit standalone skill dir
//   node tools/package-skill.js --plugin-dir <dir>   # override plugin directory
//   node tools/package-skill.js --agents-dir <dir>   # override agents directory
//   node tools/package-skill.js --standalone-only    # validate Categories 1-5 only (skip plugin checks)
//   node tools/package-skill.js --json               # emit machine-readable JSON report to stdout
//   node tools/package-skill.js --help | -h          # show usage

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

process.stdout.on("error", (err) => {
  if (err && err.code === "EPIPE") process.exit(0);
  throw err;
});

const REPO_ROOT = path.resolve(__dirname, "..");

const LIMITS = {
  STANDALONE_ALLOWED_KEYS: new Set([
    "name",
    "description",
    "license",
    "compatibility",
    "metadata",
    "allowed-tools",
  ]),
  STANDALONE_ALLOWED_KEYS_SORTED: [
    "allowed-tools",
    "compatibility",
    "description",
    "license",
    "metadata",
    "name",
  ],
  PLUGIN_SKILL_ALLOWED_KEYS: new Set([
    "name",
    "description",
    "license",
    "compatibility",
    "metadata",
    "allowed-tools",
    "when_to_use",
    "argument-hint",
    "arguments",
    "disable-model-invocation",
    "user-invocable",
    "disallowed-tools",
    "model",
    "effort",
    "context",
    "agent",
    "background",
    "hooks",
    "paths",
    "shell",
  ]),
  SUBAGENT_ALLOWED_KEYS: new Set([
    "name",
    "description",
    "tools",
    "disallowedTools",
    "model",
    "permissionMode",
    "maxTurns",
    "autoCompactWindow",
    "skills",
    "mcpServers",
    "hooks",
    "memory",
    "background",
    "effort",
    "isolation",
    "color",
    "initialPrompt",
    "omitClaudeMd",
    "experimental",
  ]),
  NAME_MAX_CHARS: 64,
  NAME_REGEX: /^[a-z0-9]+(-[a-z0-9]+)*$/,
  FORBIDDEN_NAME_SUBSTRINGS: ["claude", "anthropic"],
  RESERVED_CC_SKILL_NAMES: new Set(["synced", "anthropic-skills", "ship", "ship-local", "steward"]),
  STANDALONE_DESC_MAX_CHARS: 200,
  COMPATIBILITY_MAX_CHARS: 500,
  PLUGIN_LISTING_MAX_CHARS: 1536,
  BODY_MAX_LINES_EXCLUSIVE: 500, // valid iff bodyLines < 500 (499 PASS, 500 FAIL)
  BODY_MAX_TOKENS_EXCLUSIVE: 5000, // valid iff estimatedTokens < 5000 (4999 PASS, 5000 FAIL)
  ZIP_MAX_FILES: 200, // valid iff fileCount <= 200 (200 PASS, 201 FAIL)
  ZIP_MAX_UNCOMPRESSED_BYTES: 30 * 1024 * 1024, // 31,457,280 bytes
  VALID_MODELS: new Set(["haiku", "sonnet", "opus", "fable"]),
  VALID_EFFORTS: new Set(["low", "medium", "high", "xhigh", "max"]),
  MIN_AUTO_COMPACT_WINDOW: 100000,
  RETIRED_AGENTS: new Set(["scout.md"]),
  JUNK_EXACT_NAMES: new Set([
    ".DS_Store",
    "Thumbs.db",
    "thumbs.db",
    "desktop.ini",
    ".git",
    ".agents",
    "node_modules",
    "__MACOSX",
  ]),
};

// Hidden, zero-width, bidi, and control characters
const HIDDEN_OR_CONTROL_RE =
  /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0]/;
const DESC_HIDDEN_OR_CONTROL_BLOCK_RE =
  /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0]/;

function isJunkName(name) {
  if (LIMITS.JUNK_EXACT_NAMES.has(name)) return true;
  if (/\.zip$/i.test(name)) return true;
  return false;
}

function cmpCodepoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isOutsideDir(rel) {
  return (
    rel === ".." ||
    rel.startsWith(".." + path.sep) ||
    rel.startsWith("../") ||
    path.isAbsolute(rel)
  );
}

function relLabel(filePath) {
  if (!filePath) return "<unknown>";
  const rel = path.relative(REPO_ROOT, filePath);
  if (rel && !isOutsideDir(rel)) {
    return rel.split(path.sep).join("/");
  }
  return filePath;
}

// ============================================================================
// CRC-32 (Native zlib.crc32 on Node 20.15+/22+ with Pure-JS IEEE Fallback)
// ============================================================================
let CRC32_TABLE = null;
function getCrc32Table() {
  if (CRC32_TABLE) return CRC32_TABLE;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  CRC32_TABLE = table;
  return table;
}

function crc32(buf) {
  if (typeof zlib.crc32 === "function") {
    return zlib.crc32(buf) >>> 0;
  }
  const table = getCrc32Table();
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ============================================================================
// TOKEN ESTIMATOR
// ============================================================================
function estimateTokens(text) {
  if (!text) return 0;
  const utf8Bytes = Buffer.byteLength(text, "utf8");
  const trimmed = text.trim();
  const words = trimmed === "" ? 0 : trimmed.split(/\s+/).length;
  return Math.max(Math.ceil(utf8Bytes / 4), words);
}

// ============================================================================
// ZERO-DEPENDENCY STRICT YAML 1.2 FRONTMATTER PARSER
// ============================================================================
function parseDoubleQuoted(str, startIdx, lineNum, yamlErrors) {
  let i = startIdx + 1;
  let out = "";
  let closed = false;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '"') {
      closed = true;
      i++;
      break;
    }
    if (ch === "\\") {
      if (i + 1 >= str.length) {
        yamlErrors.push({
          code: "YAML_BAD_ESCAPE",
          message: `Line ${lineNum}: trailing backslash in double-quoted string`,
        });
        i++;
        break;
      }
      const next = str[i + 1];
      switch (next) {
        case "\\":
          out += "\\";
          i += 2;
          break;
        case '"':
          out += '"';
          i += 2;
          break;
        case "/":
          out += "/";
          i += 2;
          break;
        case "n":
          out += "\n";
          i += 2;
          break;
        case "r":
          out += "\r";
          i += 2;
          break;
        case "t":
          out += "\t";
          i += 2;
          break;
        case "0":
          out += "\0";
          i += 2;
          break;
        case "b":
          out += "\b";
          i += 2;
          break;
        case "f":
          out += "\f";
          i += 2;
          break;
        case "a":
          out += "\x07";
          i += 2;
          break;
        case "v":
          out += "\v";
          i += 2;
          break;
        case "e":
          out += "\x1b";
          i += 2;
          break;
        case " ":
          out += " ";
          i += 2;
          break;
        case "_":
          out += "\u00A0";
          i += 2;
          break;
        case "N":
          out += "\u0085";
          i += 2;
          break;
        case "L":
          out += "\u2028";
          i += 2;
          break;
        case "P":
          out += "\u2029";
          i += 2;
          break;
        case "x": {
          const hex = str.slice(i + 2, i + 4);
          if (/^[0-9a-fA-F]{2}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
          } else {
            yamlErrors.push({
              code: "YAML_BAD_ESCAPE",
              message: `Line ${lineNum}: invalid \\x escape sequence`,
            });
            i += 2;
          }
          break;
        }
        case "u": {
          const hex = str.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 6;
          } else {
            yamlErrors.push({
              code: "YAML_BAD_ESCAPE",
              message: `Line ${lineNum}: invalid \\u escape sequence`,
            });
            i += 2;
          }
          break;
        }
        case "U": {
          const hex = str.slice(i + 2, i + 10);
          if (/^[0-9a-fA-F]{8}$/.test(hex)) {
            const cp = parseInt(hex, 16);
            if (cp <= 0x10ffff) {
              out += String.fromCodePoint(cp);
            } else {
              yamlErrors.push({
                code: "YAML_BAD_ESCAPE",
                message: `Line ${lineNum}: \\U codepoint out of range`,
              });
            }
            i += 10;
          } else {
            yamlErrors.push({
              code: "YAML_BAD_ESCAPE",
              message: `Line ${lineNum}: invalid \\U escape sequence`,
            });
            i += 2;
          }
          break;
        }
        default:
          yamlErrors.push({
            code: "YAML_BAD_ESCAPE",
            message: `Line ${lineNum}: invalid YAML escape "\\${next}"`,
          });
          out += next;
          i += 2;
          break;
      }
      continue;
    }
    out += ch;
    i++;
  }
  if (!closed) {
    yamlErrors.push({
      code: "YAML_UNCLOSED_QUOTE",
      message: `Line ${lineNum}: unclosed double-quoted string`,
    });
  }
  return { value: out, nextIdx: i };
}

function parseSingleQuoted(str, startIdx, lineNum, yamlErrors) {
  let i = startIdx + 1;
  let out = "";
  let closed = false;
  while (i < str.length) {
    const ch = str[i];
    if (ch === "'") {
      if (str[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      closed = true;
      i++;
      break;
    }
    out += ch;
    i++;
  }
  if (!closed) {
    yamlErrors.push({
      code: "YAML_UNCLOSED_QUOTE",
      message: `Line ${lineNum}: unclosed single-quoted string`,
    });
  }
  return { value: out, nextIdx: i };
}

function stripInlineComment(raw) {
  // Remove " #..." only when # is preceded by whitespace (preserves C#, #1, https://a#b)
  let out = raw;
  const idx = out.search(/[ \t]+#/);
  if (idx !== -1) {
    out = out.slice(0, idx);
  }
  return out.replace(/[ \t]+$/, "");
}

function coerceYaml12PlainScalar(s) {
  if (s === "" || s === "null" || s === "Null" || s === "NULL" || s === "~") {
    return null;
  }
  if (s === "true" || s === "True" || s === "TRUE") return true;
  if (s === "false" || s === "False" || s === "FALSE") return false;
  if (/^[+-]?(?:0|[1-9][0-9]*)$/.test(s)) {
    const n = Number(s);
    if (Number.isSafeInteger(n)) return n;
  }
  if (/^[+-]?(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  if (/^[+-]?(?:0|[1-9][0-9]*)[eE][+-]?\d+$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return s;
}

function checkTrailingAfterClosed(restAfter, lineNum, yamlErrors) {
  if (restAfter.length === 0 || /^[ \t]+(?:#.*)?$/.test(restAfter)) {
    return;
  }
  yamlErrors.push({
    code: "YAML_TRAILING_CONTENT",
    message: `Line ${lineNum}: unexpected trailing content "${restAfter.trim()}"`,
  });
}

function parseFlowValue(str, startIdx, lineNum, yamlErrors) {
  let i = startIdx;
  while (i < str.length && (str[i] === " " || str[i] === "\t")) i++;
  if (i >= str.length) return { value: null, nextIdx: i };
  const ch = str[i];
  if (ch === '"') {
    return parseDoubleQuoted(str, i, lineNum, yamlErrors);
  }
  if (ch === "'") {
    return parseSingleQuoted(str, i, lineNum, yamlErrors);
  }
  if (ch === "[") {
    return parseFlowSequence(str, i, lineNum, yamlErrors);
  }
  if (ch === "{") {
    return parseFlowMapping(str, i, lineNum, yamlErrors);
  }
  // Plain flow scalar until comma, ], or }
  let j = i;
  while (j < str.length && str[j] !== "," && str[j] !== "]" && str[j] !== "}") {
    j++;
  }
  const token = str.slice(i, j).trim();
  if (/^[&*!%@`?,|>]/.test(token)) {
    yamlErrors.push({
      code: "YAML_INVALID_PLAIN_SCALAR",
      message: `Line ${lineNum}: invalid leading indicator in flow scalar "${token}"`,
    });
  }
  if (/:(?:[ \t]|$)/.test(token)) {
    yamlErrors.push({
      code: "YAML_UNQUOTED_COLON",
      message: `Line ${lineNum}: unquoted ":" in flow scalar "${token}"`,
    });
  }
  return { value: coerceYaml12PlainScalar(token), nextIdx: j };
}

function parseFlowSequence(str, startIdx, lineNum, yamlErrors) {
  let i = startIdx + 1; // skip '['
  const arr = [];
  let closed = false;
  while (i < str.length) {
    while (i < str.length && (str[i] === " " || str[i] === "\t")) i++;
    if (i < str.length && str[i] === "]") {
      closed = true;
      i++;
      break;
    }
    const item = parseFlowValue(str, i, lineNum, yamlErrors);
    arr.push(item.value);
    i = item.nextIdx;
    while (i < str.length && (str[i] === " " || str[i] === "\t")) i++;
    if (i < str.length && str[i] === ",") {
      i++;
      while (i < str.length && (str[i] === " " || str[i] === "\t")) i++;
      if (i < str.length && str[i] === "]") {
        // YAML 1.2 permits trailing comma in flow sequences
        closed = true;
        i++;
        break;
      }
      continue;
    }
    if (i < str.length && str[i] === "]") {
      closed = true;
      i++;
      break;
    }
    yamlErrors.push({
      code: "YAML_FLOW_SYNTAX",
      message: `Line ${lineNum}: expected "," or "]" in flow sequence`,
    });
    break;
  }
  if (!closed) {
    yamlErrors.push({
      code: "YAML_UNCLOSED_FLOW",
      message: `Line ${lineNum}: unclosed flow sequence "["`,
    });
  }
  return { value: arr, nextIdx: i };
}

function parseFlowMapping(str, startIdx, lineNum, yamlErrors) {
  let i = startIdx + 1; // skip '{'
  const obj = Object.create(null);
  const seen = new Set();
  let closed = false;
  while (i < str.length) {
    while (i < str.length && (str[i] === " " || str[i] === "\t")) i++;
    if (i < str.length && str[i] === "}") {
      closed = true;
      i++;
      break;
    }
    // Parse key (quoted or plain up to ':')
    let key;
    if (str[i] === '"') {
      const kRes = parseDoubleQuoted(str, i, lineNum, yamlErrors);
      key = kRes.value;
      i = kRes.nextIdx;
    } else if (str[i] === "'") {
      const kRes = parseSingleQuoted(str, i, lineNum, yamlErrors);
      key = kRes.value;
      i = kRes.nextIdx;
    } else {
      let j = i;
      while (j < str.length && str[j] !== ":" && str[j] !== "," && str[j] !== "}") j++;
      key = str.slice(i, j).trim();
      i = j;
    }
    while (i < str.length && (str[i] === " " || str[i] === "\t")) i++;
    if (str[i] !== ":") {
      yamlErrors.push({
        code: "YAML_FLOW_SYNTAX",
        message: `Line ${lineNum}: expected ":" after key "${key}" in flow mapping`,
      });
      break;
    }
    i++; // skip ':'
    const vRes = parseFlowValue(str, i, lineNum, yamlErrors);
    i = vRes.nextIdx;
    if (seen.has(key)) {
      yamlErrors.push({
        code: "YAML_DUPLICATE_KEY",
        message: `Line ${lineNum}: duplicate YAML key "${key}" in flow mapping`,
      });
    }
    seen.add(key);
    obj[key] = vRes.value;

    while (i < str.length && (str[i] === " " || str[i] === "\t")) i++;
    if (i < str.length && str[i] === ",") {
      i++;
      while (i < str.length && (str[i] === " " || str[i] === "\t")) i++;
      if (i < str.length && str[i] === "}") {
        closed = true;
        i++;
        break;
      }
      continue;
    }
    if (i < str.length && str[i] === "}") {
      closed = true;
      i++;
      break;
    }
    yamlErrors.push({
      code: "YAML_FLOW_SYNTAX",
      message: `Line ${lineNum}: expected "," or "}" in flow mapping`,
    });
    break;
  }
  if (!closed) {
    yamlErrors.push({
      code: "YAML_UNCLOSED_FLOW",
      message: `Line ${lineNum}: unclosed flow mapping "{"`,
    });
  }
  return { value: obj, nextIdx: i };
}

function getIndent(line) {
  let n = 0;
  while (n < line.length && line[n] === " ") n++;
  return n;
}

function isBlankOrComment(line) {
  return /^[ \t]*$/.test(line) || /^[ \t]*#/.test(line);
}

function parseBlockScalar(lines, headerIdx, parentIndent, headerText, startLineNum, yamlErrors) {
  const m = headerText.match(/^([|>])([+-])?([1-9])?(?:([+-]))?(?:[ \t]+(?:#.*)?)?$/);
  const styleChar = m[1]; // '|' or '>'
  const chomp = m[2] || m[4] || ""; // '', '-', '+'
  const explicitIndent = m[3] ? Number(m[3]) : null;

  let blockIndent = explicitIndent !== null ? parentIndent + explicitIndent : null;
  const rawContentLines = [];
  let idx = headerIdx + 1;

  while (idx < lines.length) {
    const ln = lines[idx];
    const lineNum = startLineNum + idx;
    if (/^[ \t]*$/.test(ln)) {
      rawContentLines.push({ blank: true, text: ln });
      idx++;
      continue;
    }
    if (/^ *\t/.test(ln)) {
      yamlErrors.push({
        code: "YAML_TAB_INDENT",
        message: `Line ${lineNum}: tabs are forbidden for YAML indentation`,
      });
    }
    const ind = getIndent(ln);
    if (blockIndent === null) {
      if (ind <= parentIndent) break;
      blockIndent = ind;
    } else if (ind < blockIndent) {
      break;
    }
    rawContentLines.push({ blank: false, text: ln.slice(blockIndent) });
    idx++;
  }

  // Separate trailing blank lines for chomping
  let trailingBlanks = 0;
  while (
    rawContentLines.length > 0 &&
    rawContentLines[rawContentLines.length - 1].blank
  ) {
    rawContentLines.pop();
    trailingBlanks++;
  }

  const contentStrings = rawContentLines.map((item) => {
    if (item.blank) {
      if (blockIndent !== null && item.text.length > blockIndent) {
        return item.text.slice(blockIndent);
      }
      return "";
    }
    return item.text;
  });

  let joined = "";
  if (contentStrings.length === 0) {
    joined = chomp === "+" ? "\n".repeat(trailingBlanks) : "";
  } else if (styleChar === "|") {
    joined = contentStrings.join("\n");
    if (chomp === "") joined += "\n";
    else if (chomp === "+") joined += "\n" + "\n".repeat(trailingBlanks);
  } else {
    // Folded scalar ('>') per YAML 1.2 §8.1.3 ([178]–[182])
    let out = "";
    let hasPrev = false;
    let prevMoreIndented = false;
    let emptyCount = 0;
    for (let k = 0; k < contentStrings.length; k++) {
      const cur = contentStrings[k];
      if (cur === "") {
        emptyCount++;
        continue;
      }
      const curMoreIndented = /^[ \t]/.test(cur);
      if (!hasPrev) {
        out += "\n".repeat(emptyCount) + cur;
      } else if (!prevMoreIndented && !curMoreIndented) {
        out += (emptyCount === 0 ? " " : "\n".repeat(emptyCount)) + cur;
      } else {
        out += "\n".repeat(emptyCount + 1) + cur;
      }
      hasPrev = true;
      prevMoreIndented = curMoreIndented;
      emptyCount = 0;
    }
    if (emptyCount > 0) {
      out += "\n".repeat(emptyCount);
    }
    joined = out;
    if (chomp === "") joined += "\n";
    else if (chomp === "+") joined += "\n" + "\n".repeat(trailingBlanks);
  }

  const styleTag = chomp === "-" ? "block-strip" : chomp === "+" ? "block-keep" : "block-clip";
  return { value: joined, nextIdx: idx, style: styleTag };
}

function peekNextSignificant(lines, startIdx) {
  let idx = startIdx;
  while (idx < lines.length && isBlankOrComment(lines[idx])) idx++;
  if (idx >= lines.length) return null;
  return { idx, line: lines[idx], indent: getIndent(lines[idx]) };
}

function parseYamlValueInline(
  rest,
  lines,
  curIdx,
  parentIndent,
  keyName,
  startLineNum,
  yamlErrors
) {
  const lineNum = startLineNum + curIdx;
  const trimmed = rest.replace(/^[ \t]+/, "");

  // Case A: Block scalar
  if (/^[|>](?:[+-][1-9]?|[1-9][+-]?)?(?:[ \t]+(?:#.*)?)?$/.test(trimmed)) {
    return parseBlockScalar(lines, curIdx, parentIndent, trimmed, startLineNum, yamlErrors);
  }

  // Case B: Double-quoted string
  if (trimmed.startsWith('"')) {
    const res = parseDoubleQuoted(trimmed, 0, lineNum, yamlErrors);
    checkTrailingAfterClosed(trimmed.slice(res.nextIdx), lineNum, yamlErrors);
    return { value: res.value, nextIdx: curIdx + 1, style: "double" };
  }

  // Case C: Single-quoted string
  if (trimmed.startsWith("'")) {
    const res = parseSingleQuoted(trimmed, 0, lineNum, yamlErrors);
    checkTrailingAfterClosed(trimmed.slice(res.nextIdx), lineNum, yamlErrors);
    return { value: res.value, nextIdx: curIdx + 1, style: "single" };
  }

  // Case D: Flow sequence
  if (trimmed.startsWith("[")) {
    const res = parseFlowSequence(trimmed, 0, lineNum, yamlErrors);
    checkTrailingAfterClosed(trimmed.slice(res.nextIdx), lineNum, yamlErrors);
    return { value: res.value, nextIdx: curIdx + 1, style: "flow-seq" };
  }

  // Case E: Flow mapping
  if (trimmed.startsWith("{")) {
    const res = parseFlowMapping(trimmed, 0, lineNum, yamlErrors);
    checkTrailingAfterClosed(trimmed.slice(res.nextIdx), lineNum, yamlErrors);
    return { value: res.value, nextIdx: curIdx + 1, style: "flow-map" };
  }

  // Case F: Empty value (possible nested block sequence or mapping)
  if (trimmed === "" || trimmed.startsWith("#")) {
    const next = peekNextSignificant(lines, curIdx + 1);
    if (next && next.indent > parentIndent) {
      const nextTrim = next.line.slice(next.indent);
      if (nextTrim === "-" || nextTrim.startsWith("- ")) {
        const seqRes = parseYamlBlockSequence(lines, next.idx, next.indent, startLineNum, yamlErrors);
        return { value: seqRes.value, nextIdx: seqRes.nextIdx, style: "block-seq" };
      }
      const mapRes = parseYamlBlockMapping(lines, next.idx, next.indent, startLineNum, yamlErrors, false);
      return { value: mapRes.value, nextIdx: mapRes.nextIdx, style: "block-map" };
    }
    return { value: null, nextIdx: curIdx + 1, style: "empty" };
  }

  // Case G: Plain scalar (+ optional indented continuation lines)
  const parts = [stripInlineComment(trimmed)];
  let nextIdx = curIdx + 1;
  while (nextIdx < lines.length) {
    const ln = lines[nextIdx];
    if (isBlankOrComment(ln)) {
      // Only continue past blank line if the next non-blank line is also a plain continuation
      const look = peekNextSignificant(lines, nextIdx + 1);
      if (!look || look.indent <= parentIndent) break;
      const lt = look.line.slice(look.indent);
      if (lt === "-" || lt.startsWith("- ") || /^[A-Za-z_][A-Za-z0-9_-]*[ \t]*:(?:[ \t]|$)/.test(lt)) {
        break;
      }
      nextIdx++;
      continue;
    }
    const ind = getIndent(ln);
    if (ind <= parentIndent) break;
    const lt = ln.slice(ind);
    if (lt === "-" || lt.startsWith("- ") || /^[A-Za-z_][A-Za-z0-9_-]*[ \t]*:(?:[ \t]|$)/.test(lt)) {
      break;
    }
    if (/^ *\t/.test(ln)) {
      yamlErrors.push({
        code: "YAML_TAB_INDENT",
        message: `Line ${startLineNum + nextIdx}: tabs are forbidden for YAML indentation`,
      });
    }
    parts.push(stripInlineComment(lt));
    nextIdx++;
  }

  const combined = parts.join(" ").trim();
  if (/^[&*!%@`?,|>]/.test(combined)) {
    yamlErrors.push({
      code: "YAML_INVALID_PLAIN_SCALAR",
      message: `Line ${lineNum}: forbidden leading YAML indicator in plain scalar for "${keyName}"`,
    });
  }
  if (/:(?:[ \t]|$)/.test(combined)) {
    yamlErrors.push({
      code: "YAML_UNQUOTED_COLON",
      message: `Line ${lineNum}: unquoted ":" followed by whitespace or end-of-line in plain scalar for "${keyName}" — wrap value in quotes`,
    });
  }
  return { value: coerceYaml12PlainScalar(combined), nextIdx, style: "plain" };
}

function parseYamlBlockSequence(lines, startIdx, seqIndent, startLineNum, yamlErrors) {
  const arr = [];
  let idx = startIdx;
  while (idx < lines.length) {
    if (isBlankOrComment(lines[idx])) {
      idx++;
      continue;
    }
    const ln = lines[idx];
    const lineNum = startLineNum + idx;
    if (/^ *\t/.test(ln)) {
      yamlErrors.push({
        code: "YAML_TAB_INDENT",
        message: `Line ${lineNum}: tabs are forbidden for YAML indentation`,
      });
    }
    const ind = getIndent(ln);
    if (ind < seqIndent) break;
    if (ind > seqIndent) {
      yamlErrors.push({
        code: "YAML_BAD_INDENT",
        message: `Line ${lineNum}: unexpected indentation in block sequence`,
      });
      idx++;
      continue;
    }
    const content = ln.slice(ind);
    if (content !== "-" && !content.startsWith("- ")) break;
    const afterDash = content === "-" ? "" : content.slice(2);
    const valRes = parseYamlValueInline(
      afterDash,
      lines,
      idx,
      seqIndent,
      `[${arr.length}]`,
      startLineNum,
      yamlErrors
    );
    arr.push(valRes.value);
    idx = valRes.nextIdx;
  }
  return { value: arr, nextIdx: idx };
}

function parseYamlBlockMapping(lines, startIdx, mapIndent, startLineNum, yamlErrors, isRoot) {
  const obj = Object.create(null);
  const meta = Object.create(null);
  const seen = new Set();
  let idx = startIdx;

  while (idx < lines.length) {
    if (isBlankOrComment(lines[idx])) {
      idx++;
      continue;
    }
    const ln = lines[idx];
    const lineNum = startLineNum + idx;
    if (/^ *\t/.test(ln)) {
      yamlErrors.push({
        code: "YAML_TAB_INDENT",
        message: `Line ${lineNum}: tabs are forbidden for YAML indentation`,
      });
    }
    const ind = getIndent(ln);
    if (ind < mapIndent) break;
    if (ind > mapIndent) {
      yamlErrors.push({
        code: isRoot ? "YAML_NOT_MAPPING" : "YAML_BAD_INDENT",
        message: `Line ${lineNum}: unexpected indentation (${ind}, expected ${mapIndent})`,
      });
      idx++;
      continue;
    }

    const content = ln.slice(ind);
    if (content === "-" || content.startsWith("- ")) {
      yamlErrors.push({
        code: "YAML_NOT_MAPPING",
        message: `Line ${lineNum}: expected YAML key: value mapping, found sequence item`,
      });
      idx++;
      continue;
    }

    const kv = content.match(/^([A-Za-z0-9_.-]+)[ \t]*:(?:([ \t]+.*)|[ \t]*)$/);
    if (!kv) {
      yamlErrors.push({
        code: "YAML_NOT_MAPPING",
        message: `Line ${lineNum}: invalid YAML mapping line "${content}"`,
      });
      idx++;
      continue;
    }

    const key = kv[1];
    const rest = kv[2] || "";
    if (seen.has(key)) {
      yamlErrors.push({
        code: "YAML_DUPLICATE_KEY",
        message: `Line ${lineNum}: duplicate YAML key "${key}"`,
      });
    }
    seen.add(key);

    const valRes = parseYamlValueInline(rest, lines, idx, mapIndent, key, startLineNum, yamlErrors);
    obj[key] = valRes.value;
    meta[key] = { line: lineNum, style: valRes.style };
    idx = valRes.nextIdx;
  }

  return { value: obj, meta, nextIdx: idx };
}

function parseFrontmatterDocument(filePath, rawBuf) {
  const yamlErrors = [];
  let buf = rawBuf;
  let hasBom = false;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    hasBom = true;
    yamlErrors.push({
      code: "FRONTMATTER_BOM",
      message: 'File must not start with a UTF-8 BOM before opening "---" on line 1',
    });
    buf = buf.slice(3);
  }

  const text = buf.toString("utf8");
  const lines = text.split(/\r\n|\n/);

  if (lines.length === 0 || !/^---[ \t]*$/.test(lines[0])) {
    yamlErrors.push({
      code: "FRONTMATTER_OPENING_MISSING",
      message: 'YAML frontmatter must open with exact "---" on line 1',
    });
    const fallbackLines = lines.slice();
    if (fallbackLines.length > 0 && fallbackLines[fallbackLines.length - 1] === "") {
      fallbackLines.pop();
    }
    return {
      ok: false,
      hasBom,
      data: null,
      meta: Object.create(null),
      bodyLines: fallbackLines,
      bodyLineCount: fallbackLines.length,
      bodyText: fallbackLines.join("\n"),
      yamlErrors,
    };
  }

  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^---[ \t]*$/.test(lines[i])) {
      closeIdx = i;
      break;
    }
  }

  if (closeIdx === -1) {
    yamlErrors.push({
      code: "FRONTMATTER_CLOSING_MISSING",
      message: 'YAML frontmatter is missing closing "---" delimiter',
    });
    return {
      ok: false,
      hasBom,
      data: null,
      meta: Object.create(null),
      bodyLines: [],
      bodyLineCount: 0,
      bodyText: "",
      yamlErrors,
    };
  }

  const fmLines = lines.slice(1, closeIdx);
  if (fmLines.some((l) => l.includes("\u0000"))) {
    yamlErrors.push({
      code: "YAML_NUL_BYTE",
      message: "YAML frontmatter contains a NUL byte",
    });
  }

  const rawBodyLines = lines.slice(closeIdx + 1);
  if (rawBodyLines.length > 0 && rawBodyLines[rawBodyLines.length - 1] === "") {
    rawBodyLines.pop();
  }
  const bodyText = rawBodyLines.join("\n");

  const firstSig = peekNextSignificant(fmLines, 0);
  if (!firstSig) {
    yamlErrors.push({
      code: "YAML_EMPTY_FRONTMATTER",
      message: "YAML frontmatter mapping is empty",
    });
    return {
      ok: false,
      hasBom,
      data: Object.create(null),
      meta: Object.create(null),
      bodyLines: rawBodyLines,
      bodyLineCount: rawBodyLines.length,
      bodyText,
      yamlErrors,
    };
  }

  if (firstSig.indent !== 0) {
    yamlErrors.push({
      code: "YAML_NOT_MAPPING",
      message: `Line ${2 + firstSig.idx}: top-level frontmatter key must start at column 0`,
    });
  }

  const parsed = parseYamlBlockMapping(fmLines, firstSig.idx, 0, 2, yamlErrors, true);
  return {
    ok: yamlErrors.length === 0,
    hasBom,
    data: parsed.value,
    meta: parsed.meta,
    bodyLines: rawBodyLines,
    bodyLineCount: rawBodyLines.length,
    bodyText,
    yamlErrors,
  };
}

// ============================================================================
// CLI ARGUMENT PARSER
// ============================================================================
function printUsage() {
  process.stdout.write(
    [
      "Usage: node tools/package-skill.js [options]",
      "",
      "Options:",
      "  --check               Validate all targets + in-memory ZIP self-check (no disk writes unless --out)",
      "  --out <zipPath>       Validate all targets and write deterministic ZIP to <zipPath>",
      "  --skill-dir <dir>     Explicit standalone skill directory (bypasses <repo>/skill/ discovery)",
      "  --plugin-dir <dir>    Override plugin directory (default: plugins/model-router)",
      "  --agents-dir <dir>    Override agents directory (default: <plugin-dir>/agents)",
      "  --standalone-only     Validate standalone skill + ZIP only (skip plugin skills/agents/hooks)",
      "  --json                Emit machine-readable JSON report to stdout",
      "  --help, -h            Print this usage help",
      "",
    ].join("\n")
  );
}

function parseArgs(argv) {
  const opts = {
    check: false,
    out: null,
    skillDir: null,
    pluginDir: null,
    agentsDir: null,
    standaloneOnly: false,
    json: false,
    help: false,
  };
  const cliErrors = [];
  const valueFlags = new Set(["--out", "--skill-dir", "--plugin-dir", "--agents-dir"]);
  const flagToKey = {
    "--out": "out",
    "--skill-dir": "skillDir",
    "--plugin-dir": "pluginDir",
    "--agents-dir": "agentsDir",
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (arg === "--check") {
      opts.check = true;
      continue;
    }
    if (arg === "--standalone-only") {
      opts.standaloneOnly = true;
      continue;
    }
    if (arg === "--json") {
      opts.json = true;
      continue;
    }

    const eqIdx = arg.indexOf("=");
    if (eqIdx !== -1) {
      const flag = arg.slice(0, eqIdx);
      const val = arg.slice(eqIdx + 1);
      if (valueFlags.has(flag)) {
        if (val === "") {
          cliErrors.push({
            category: "cli",
            code: "CLI_MISSING_VALUE",
            file: "cli",
            message: `Option ${flag} requires a non-empty value`,
          });
        } else {
          opts[flagToKey[flag]] = val;
        }
        continue;
      }
      cliErrors.push({
        category: "cli",
        code: "CLI_UNKNOWN_ARG",
        file: "cli",
        message: `Unknown argument: ${arg}`,
      });
      continue;
    }

    if (valueFlags.has(arg)) {
      const next = argv[i + 1];
      if (next === undefined || next === "" || next.startsWith("--")) {
        cliErrors.push({
          category: "cli",
          code: "CLI_MISSING_VALUE",
          file: "cli",
          message: `Option ${arg} requires a value`,
        });
      } else {
        opts[flagToKey[arg]] = next;
        i++;
      }
      continue;
    }

    cliErrors.push({
      category: "cli",
      code: "CLI_UNKNOWN_ARG",
      file: "cli",
      message: `Unknown argument: ${arg}`,
    });
  }

  return { opts, cliErrors };
}

// ============================================================================
// DYNAMIC STANDALONE SKILL DISCOVERY
// ============================================================================
function resolveSkillDir(opts, errors) {
  if (opts.skillDir) {
    const dir = path.resolve(process.cwd(), opts.skillDir);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      errors.push({
        category: "standalone",
        code: "SKILL_DIR_NOT_FOUND",
        file: relLabel(dir),
        message: `Specified --skill-dir does not exist or is not a directory: ${dir}`,
      });
      return null;
    }
    return dir;
  }

  const skillRoot = path.join(REPO_ROOT, "skill");
  if (!fs.existsSync(skillRoot) || !fs.statSync(skillRoot).isDirectory()) {
    errors.push({
      category: "standalone",
      code: "SKILL_ROOT_MISSING",
      file: relLabel(skillRoot),
      message: `Standalone skill root directory not found: ${skillRoot}`,
    });
    return null;
  }

  const rawEntries = fs
    .readdirSync(skillRoot, { withFileTypes: true })
    .sort((a, b) => cmpCodepoint(a.name, b.name));

  const subdirs = [];
  const looseFiles = [];
  for (const entry of rawEntries) {
    const full = path.join(skillRoot, entry.name);
    let isDir = entry.isDirectory();
    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = fs.statSync(full).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (isDir) {
      subdirs.push(entry);
    } else {
      looseFiles.push(entry);
    }
  }

  for (const f of looseFiles) {
    if (/^skill\.md$/i.test(f.name)) {
      errors.push({
        category: "standalone",
        code: "STANDALONE_LOOSE_SKILL_MD",
        file: relLabel(path.join(skillRoot, f.name)),
        message: `Found loose "${f.name}" directly under skill/; standalone skills must live inside a single named subdirectory skill/<skill-name>/SKILL.md`,
      });
    } else if (isJunkName(f.name)) {
      errors.push({
        category: "bundle",
        code: "BUNDLE_JUNK_ENTRY",
        file: relLabel(path.join(skillRoot, f.name)),
        message: `Junk file "${f.name}" found under skill/`,
      });
    }
  }

  if (subdirs.length === 1) {
    return path.join(skillRoot, subdirs[0].name);
  }
  if (subdirs.length === 0) {
    errors.push({
      category: "standalone",
      code: "STANDALONE_SKILL_DIR_MISSING",
      file: relLabel(skillRoot),
      message: `No standalone skill subdirectory found under ${skillRoot}; expected exactly one directory such as skill/model-router/`,
    });
    return null;
  }

  errors.push({
    category: "standalone",
    code: "STANDALONE_MULTIPLE_SKILL_DIRS",
    file: relLabel(skillRoot),
    message: `Expected exactly one standalone skill subdirectory under ${skillRoot}, found ${subdirs.length}: ${subdirs.map((d) => d.name).join(", ")}`,
  });
  return subdirs.some((d) => d.name === "model-router")
    ? path.join(skillRoot, "model-router")
    : null;
}

// ============================================================================
// MARKDOWN LINK INTEGRITY (CASE-EXACT SEGMENT VERIFICATION)
// ============================================================================
function stripInlineCodeSpans(text) {
  if (!text.includes("`")) return text;
  // CommonMark §6.1: opening run of N backticks matches ONLY the next exact run of N backticks.
  // Pre-indexed O(n) pass guarantees linear worst-case runtime (zero regex backtracking / ReDoS).
  const runs = [];
  const byLen = new Map();
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "`") {
      i++;
      continue;
    }
    const start = i;
    while (i < text.length && text[i] === "`") i++;
    const len = i - start;
    const runIdx = runs.length;
    runs.push({ start, end: i, len });
    if (!byLen.has(len)) byLen.set(len, []);
    byLen.get(len).push(runIdx);
  }

  const cursorByLen = new Map();
  let out = "";
  let pos = 0;
  let r = 0;
  while (r < runs.length) {
    const open = runs[r];
    out += text.slice(pos, open.start);
    const list = byLen.get(open.len);
    let c = cursorByLen.get(open.len) || 0;
    while (c < list.length && list[c] <= r) c++;
    cursorByLen.set(open.len, c);
    if (c < list.length) {
      const closeIdx = list[c];
      cursorByLen.set(open.len, c + 1);
      // Emit a single space so adjacent tokens (e.g. `[foo]` + `` `x` `` + `(bar)`) never fuse into a link
      out += " ";
      pos = runs[closeIdx].end;
      r = closeIdx + 1;
    } else {
      // Unclosed backtick string is literal text per CommonMark §6.1
      out += text.slice(open.start, open.end);
      pos = open.end;
      r++;
    }
  }
  out += text.slice(pos);
  return out;
}

function stripMarkdownCode(md) {
  // Remove fenced code blocks (``` or ~~~) per CommonMark §4.5, then strip inline code spans per §6.1.
  // Backtick fence info strings cannot contain backticks (prevents col-0 ```inline``` from opening a fence).
  const lines = md.split(/\r\n|\n/);
  const paragraphs = [];
  let currentPara = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  const flushPara = () => {
    if (currentPara.length > 0) {
      paragraphs.push(stripInlineCodeSpans(currentPara.join("\n")));
      currentPara = [];
    }
  };

  for (const ln of lines) {
    const open =
      ln.match(/^[ \t]{0,3}(`{3,})[^`]*$/) || ln.match(/^[ \t]{0,3}(~{3,})/);
    if (!inFence && open) {
      flushPara();
      inFence = true;
      fenceChar = open[1][0];
      fenceLen = open[1].length;
      continue;
    }
    if (inFence) {
      const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(ln)) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    if (/^[ \t]*$/.test(ln)) {
      flushPara();
      continue;
    }
    currentPara.push(ln);
  }
  flushPara();
  return paragraphs.join("\n\n");
}

function checkExactCasePath(baseDir, relPath) {
  const segments = relPath.split("/").filter((s) => s.length > 0 && s !== ".");
  let current = baseDir;
  for (const seg of segments) {
    let entries;
    try {
      entries = fs.readdirSync(current);
    } catch {
      return { exists: false, caseMismatch: false, actual: null };
    }
    if (entries.includes(seg)) {
      current = path.join(current, seg);
      continue;
    }
    const ciMatch = entries.find((e) => e.toLowerCase() === seg.toLowerCase());
    if (ciMatch) {
      return { exists: true, caseMismatch: true, actual: ciMatch, expected: seg };
    }
    return { exists: false, caseMismatch: false, actual: null };
  }
  return { exists: true, caseMismatch: false, actual: current };
}

function validateMarkdownLinks(mdFilePath, bodyText, skillDir, errors) {
  const cleaned = stripMarkdownCode(bodyText);
  const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;
  let checked = 0;
  let m;
  while ((m = linkRe.exec(cleaned)) !== null) {
    let target = m[1].trim();
    if (!target) continue;
    // Strip optional title ("..." or '...')
    const titleMatch = target.match(/^(\S+)(?:\s+(?:"[^"]*"|'[^']*'))$/);
    if (titleMatch) target = titleMatch[1];
    if (target.startsWith("<") && target.endsWith(">")) {
      target = target.slice(1, -1).trim();
    }
    // Strip #anchor and ?query
    target = target.split("#")[0].split("?")[0].trim();
    if (!target) continue;
    // Ignore external URI schemes (https:, http:, mailto:, etc.)
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) continue;

    checked++;
    if (path.isAbsolute(target) || target.startsWith("/")) {
      errors.push({
        category: "body",
        code: "REFERENCE_ABSOLUTE_PATH",
        file: relLabel(mdFilePath),
        message: `Local markdown link "${target}" must be a relative path inside the skill bundle`,
      });
      continue;
    }

    const resolved = path.resolve(path.dirname(mdFilePath), target);
    const relFromSkill = path.relative(path.resolve(skillDir), resolved);
    if (isOutsideDir(relFromSkill)) {
      errors.push({
        category: "body",
        code: "REFERENCE_PATH_ESCAPE",
        file: relLabel(mdFilePath),
        message: `Local markdown link "${target}" escapes the skill bundle directory`,
      });
      continue;
    }

    const posixRel = relFromSkill.split(path.sep).join("/");
    const exact = checkExactCasePath(skillDir, posixRel);
    if (!exact.exists) {
      errors.push({
        category: "body",
        code: "REFERENCE_MISSING",
        file: relLabel(mdFilePath),
        message: `Local markdown link "${target}" does not resolve to an existing file in bundle`,
      });
    } else if (exact.caseMismatch) {
      errors.push({
        category: "body",
        code: "REFERENCE_CASE_MISMATCH",
        file: relLabel(mdFilePath),
        message: `Local markdown link "${target}" has case mismatch ("${exact.expected}" vs "${exact.actual}" on disk)`,
      });
    } else {
      let targetStat = null;
      try {
        targetStat = fs.lstatSync(exact.actual);
      } catch {
        targetStat = null;
      }
      if (!targetStat || !targetStat.isFile()) {
        errors.push({
          category: "body",
          code: "REFERENCE_NOT_A_FILE",
          file: relLabel(mdFilePath),
          message: `Local markdown link "${target}" must resolve to a regular file, not a directory or special entry`,
        });
      }
    }
  }
  return checked;
}

// ============================================================================
// CATEGORIES 1-4: STANDALONE SKILL VALIDATION
// ============================================================================
function effectiveScalarLen(str, fieldMeta) {
  if (typeof str !== "string") return 0;
  return fieldMeta && fieldMeta.style === "block-clip" && str.endsWith("\n")
    ? str.length - 1
    : str.length;
}

function validateStandaloneSkill(skillDir, errors, warnings) {
  const stats = {
    skill_dir: relLabel(skillDir),
    skill_name: null,
    frontmatter_keys: [],
    description_chars: 0,
    body_lines: 0,
    body_chars: 0,
    body_bytes: 0,
    body_words: 0,
    estimated_body_tokens: 0,
    references_checked: 0,
    bundle_file_count: 0,
    bundle_uncompressed_bytes: 0,
  };

  let topEntries;
  try {
    topEntries = fs.readdirSync(skillDir);
  } catch (err) {
    errors.push({
      category: "standalone",
      code: "SKILL_DIR_UNREADABLE",
      file: relLabel(skillDir),
      message: `Cannot read skill directory: ${err.message}`,
    });
    return { stats, validName: null };
  }

  const hasExactSkillMd = topEntries.includes("SKILL.md");
  const wrongCaseVariants = topEntries.filter(
    (e) => e.toLowerCase() === "skill.md" && e !== "SKILL.md"
  );

  if (hasExactSkillMd && wrongCaseVariants.length > 0) {
    errors.push({
      category: "standalone",
      code: "SKILL_MD_DUPLICATE_CASE",
      file: relLabel(skillDir),
      message: `Found case-variant file(s) alongside SKILL.md: ${wrongCaseVariants.join(", ")}`,
    });
  } else if (!hasExactSkillMd && wrongCaseVariants.length > 0) {
    errors.push({
      category: "standalone",
      code: "SKILL_MD_WRONG_CASE",
      file: relLabel(path.join(skillDir, wrongCaseVariants[0])),
      message: `Standalone skill entrypoint must be exact uppercase "SKILL.md", found "${wrongCaseVariants[0]}"`,
    });
  } else if (!hasExactSkillMd) {
    errors.push({
      category: "standalone",
      code: "SKILL_MD_MISSING",
      file: relLabel(path.join(skillDir, "SKILL.md")),
      message: `Required "SKILL.md" not found in ${relLabel(skillDir)}`,
    });
    return { stats, validName: null };
  }

  const targetFilename = hasExactSkillMd ? "SKILL.md" : wrongCaseVariants[0];
  const skillMdPath = path.join(skillDir, targetFilename);
  let rawBuf;
  try {
    rawBuf = fs.readFileSync(skillMdPath);
  } catch (err) {
    errors.push({
      category: "standalone",
      code: "SKILL_MD_UNREADABLE",
      file: relLabel(skillMdPath),
      message: `Cannot read ${targetFilename}: ${err.message}`,
    });
    return { stats, validName: null };
  }

  const parsed = parseFrontmatterDocument(skillMdPath, rawBuf);
  for (const ye of parsed.yamlErrors) {
    errors.push({
      category: "frontmatter",
      code: ye.code,
      file: relLabel(skillMdPath),
      message: ye.message,
    });
  }

  let validName = null;
  const fm = parsed.data;
  if (fm && typeof fm === "object" && !Array.isArray(fm)) {
    const keys = Object.keys(fm);
    stats.frontmatter_keys = keys;

    // Category 1: Strict 6-key open-spec allowlist
    const unexpected = keys.filter((k) => !LIMITS.STANDALONE_ALLOWED_KEYS.has(k));
    if (unexpected.length > 0) {
      errors.push({
        category: "frontmatter",
        code: "STANDALONE_UNEXPECTED_KEYS",
        file: relLabel(skillMdPath),
        message: `Unexpected key(s) in SKILL.md frontmatter: ${unexpected.join(", ")}. Allowed properties are: ${LIMITS.STANDALONE_ALLOWED_KEYS_SORTED.join(", ")}`,
      });
    }

    // Required: name
    if (!Object.prototype.hasOwnProperty.call(fm, "name") || fm.name === null || fm.name === undefined) {
      errors.push({
        category: "name",
        code: "STANDALONE_NAME_MISSING",
        file: relLabel(skillMdPath),
        message: 'Required frontmatter key "name" is missing',
      });
    } else if (typeof fm.name !== "string") {
      errors.push({
        category: "name",
        code: "STANDALONE_NAME_TYPE",
        file: relLabel(skillMdPath),
        message: `Frontmatter key "name" must be a string (got ${typeof fm.name})`,
      });
    } else {
      // Category 2: Standalone name rules (EXACT ORDER, collect-all, reserved BEFORE folder match!)
      const name = fm.name;
      stats.skill_name = name;
      let nameOk = true;

      if (name.length < 1 || name.length > LIMITS.NAME_MAX_CHARS) {
        nameOk = false;
        errors.push({
          category: "name",
          code: "STANDALONE_NAME_LENGTH",
          file: relLabel(skillMdPath),
          message: `Skill name length must be 1..${LIMITS.NAME_MAX_CHARS} chars (got ${name.length})`,
        });
      }
      if (/[<>]/.test(name)) {
        nameOk = false;
        errors.push({
          category: "name",
          code: "STANDALONE_NAME_ANGLE_BRACKETS",
          file: relLabel(skillMdPath),
          message: `Skill name "${name}" must not contain "<" or ">"`,
        });
      }
      if (HIDDEN_OR_CONTROL_RE.test(name)) {
        nameOk = false;
        errors.push({
          category: "name",
          code: "STANDALONE_NAME_HIDDEN_CHARS",
          file: relLabel(skillMdPath),
          message: `Skill name "${name}" contains forbidden control, zero-width, or hidden characters`,
        });
      }
      if (!LIMITS.NAME_REGEX.test(name)) {
        nameOk = false;
        errors.push({
          category: "name",
          code: "STANDALONE_NAME_FORMAT",
          file: relLabel(skillMdPath),
          message: `Skill name "${name}" must match /^[a-z0-9]+(-[a-z0-9]+)*$/`,
        });
      }
      // Step 5: Reserved words BEFORE enclosing folder match!
      if (/(?:claude|anthropic)/i.test(name)) {
        nameOk = false;
        errors.push({
          category: "name",
          code: "STANDALONE_NAME_RESERVED",
          file: relLabel(skillMdPath),
          message: `Skill name "${name}" must not contain reserved word "claude" or "anthropic"`,
        });
      }
      if (LIMITS.RESERVED_CC_SKILL_NAMES.has(name) || name.startsWith("anthropic-skills:")) {
        nameOk = false;
        errors.push({
          category: "name",
          code: "STANDALONE_NAME_RESERVED_CC",
          file: relLabel(skillMdPath),
          message: `Skill name "${name}" is a reserved Claude Code skill name`,
        });
      }
      // Step 6: Enclosing folder match
      const folderName = path.basename(skillDir);
      if (name !== folderName) {
        nameOk = false;
        errors.push({
          category: "name",
          code: "STANDALONE_NAME_FOLDER_MISMATCH",
          file: relLabel(skillMdPath),
          message: `Skill name "${name}" must match enclosing folder "${folderName}"`,
        });
      }
      if (nameOk) validName = name;
    }

    // Category 3: description
    if (
      !Object.prototype.hasOwnProperty.call(fm, "description") ||
      fm.description === null ||
      fm.description === undefined
    ) {
      errors.push({
        category: "description",
        code: "STANDALONE_DESCRIPTION_MISSING",
        file: relLabel(skillMdPath),
        message: 'Required frontmatter key "description" is missing',
      });
    } else if (typeof fm.description !== "string") {
      errors.push({
        category: "description",
        code: "STANDALONE_DESCRIPTION_TYPE",
        file: relLabel(skillMdPath),
        message: `Frontmatter key "description" must be a string (got ${typeof fm.description})`,
      });
    } else {
      const desc = fm.description;
      const descMeta = parsed.meta.description || {};
      const effectiveLen = effectiveScalarLen(desc, descMeta);
      stats.description_chars = effectiveLen;

      if (desc.trim().length === 0) {
        errors.push({
          category: "description",
          code: "STANDALONE_DESCRIPTION_EMPTY",
          file: relLabel(skillMdPath),
          message: 'Frontmatter "description" must not be empty',
        });
      }
      if (effectiveLen > LIMITS.STANDALONE_DESC_MAX_CHARS) {
        errors.push({
          category: "description",
          code: "STANDALONE_DESCRIPTION_TOO_LONG",
          file: relLabel(skillMdPath),
          message: `Standalone SKILL.md description length is ${effectiveLen} chars, exceeding claude.ai max of ${LIMITS.STANDALONE_DESC_MAX_CHARS} chars`,
        });
      }
      if (/[<>]/.test(desc)) {
        errors.push({
          category: "description",
          code: "STANDALONE_DESCRIPTION_ANGLE_BRACKETS",
          file: relLabel(skillMdPath),
          message: 'Standalone SKILL.md description must not contain "<" or ">"',
        });
      }
      if (DESC_HIDDEN_OR_CONTROL_BLOCK_RE.test(desc)) {
        errors.push({
          category: "description",
          code: "STANDALONE_DESCRIPTION_HIDDEN_CHARS",
          file: relLabel(skillMdPath),
          message: 'Standalone SKILL.md description contains forbidden control, zero-width, or hidden characters',
        });
      }
    }

    // Optional: license
    if (Object.prototype.hasOwnProperty.call(fm, "license")) {
      if (typeof fm.license !== "string" || fm.license.trim().length === 0) {
        errors.push({
          category: "frontmatter",
          code: "STANDALONE_LICENSE_INVALID",
          file: relLabel(skillMdPath),
          message: 'Frontmatter "license" must be a non-empty string',
        });
      }
    }

    // Optional: compatibility (1..500 chars)
    if (Object.prototype.hasOwnProperty.call(fm, "compatibility")) {
      if (
        typeof fm.compatibility !== "string" ||
        fm.compatibility.trim().length < 1 ||
        fm.compatibility.length > LIMITS.COMPATIBILITY_MAX_CHARS ||
        HIDDEN_OR_CONTROL_RE.test(fm.compatibility)
      ) {
        errors.push({
          category: "frontmatter",
          code: "STANDALONE_COMPATIBILITY_INVALID",
          file: relLabel(skillMdPath),
          message: `Frontmatter "compatibility" must be a clean string of 1..${LIMITS.COMPATIBILITY_MAX_CHARS} chars`,
        });
      }
    }

    // Optional: metadata (flat string -> string map ONLY)
    if (Object.prototype.hasOwnProperty.call(fm, "metadata")) {
      const md = fm.metadata;
      if (!md || typeof md !== "object" || Array.isArray(md)) {
        errors.push({
          category: "frontmatter",
          code: "STANDALONE_METADATA_INVALID",
          file: relLabel(skillMdPath),
          message: 'Frontmatter "metadata" must be a flat string-to-string mapping',
        });
      } else {
        for (const [mk, mv] of Object.entries(md)) {
          if (!mk || typeof mv !== "string") {
            errors.push({
              category: "frontmatter",
              code: "STANDALONE_METADATA_INVALID",
              file: relLabel(skillMdPath),
              message: `Frontmatter metadata.${mk} must be a string value (got ${mv === null ? "null" : Array.isArray(mv) ? "array" : typeof mv}); quote scalars like version: "1.0.0" and forbid nested maps`,
            });
          }
        }
      }
    }

    // Optional: allowed-tools (MUST be space-separated string, NOT YAML array)
    if (Object.prototype.hasOwnProperty.call(fm, "allowed-tools")) {
      const at = fm["allowed-tools"];
      if (Array.isArray(at)) {
        errors.push({
          category: "frontmatter",
          code: "STANDALONE_ALLOWED_TOOLS_NOT_STRING",
          file: relLabel(skillMdPath),
          message:
            'Frontmatter "allowed-tools" in standalone SKILL.md must be a space-separated string, not a YAML array',
        });
      } else if (typeof at !== "string" || at.trim().length === 0) {
        errors.push({
          category: "frontmatter",
          code: "STANDALONE_ALLOWED_TOOLS_NOT_STRING",
          file: relLabel(skillMdPath),
          message: 'Frontmatter "allowed-tools" must be a non-empty space-separated string',
        });
      }
    }
  }

  // Category 4: Body line count (<500), estimated tokens (<5000), local link integrity
  const bodyText = parsed.bodyText || "";
  const bodyLinesCount = parsed.bodyLineCount || 0;
  const bodyBytes = Buffer.byteLength(bodyText, "utf8");
  const bodyWords = bodyText.trim() === "" ? 0 : bodyText.trim().split(/\s+/).length;
  const estTokens = estimateTokens(bodyText);

  stats.body_lines = bodyLinesCount;
  stats.body_chars = bodyText.length;
  stats.body_bytes = bodyBytes;
  stats.body_words = bodyWords;
  stats.estimated_body_tokens = estTokens;

  if (bodyText.trim().length === 0) {
    errors.push({
      category: "body",
      code: "BODY_EMPTY",
      file: relLabel(skillMdPath),
      message: "SKILL.md markdown body must not be empty",
    });
  }
  if (bodyLinesCount >= LIMITS.BODY_MAX_LINES_EXCLUSIVE) {
    errors.push({
      category: "body",
      code: "BODY_LINE_LIMIT_EXCEEDED",
      file: relLabel(skillMdPath),
      message: `SKILL.md body has ${bodyLinesCount} lines, must be strictly < ${LIMITS.BODY_MAX_LINES_EXCLUSIVE}`,
    });
  }
  if (estTokens >= LIMITS.BODY_MAX_TOKENS_EXCLUSIVE) {
    errors.push({
      category: "body",
      code: "BODY_TOKEN_LIMIT_EXCEEDED",
      file: relLabel(skillMdPath),
      message: `SKILL.md body has ${estTokens} estimated tokens, must be strictly < ${LIMITS.BODY_MAX_TOKENS_EXCLUSIVE}`,
    });
  }

  let refsChecked = validateMarkdownLinks(skillMdPath, bodyText, skillDir, errors);

  // Optional references/ validation (never required for minimal fixtures)
  const refsDir = path.join(skillDir, "references");
  if (fs.existsSync(refsDir)) {
    let refStat;
    try {
      refStat = fs.lstatSync(refsDir);
    } catch {
      refStat = null;
    }
    if (refStat && refStat.isDirectory()) {
      const refEntries = fs.readdirSync(refsDir).sort(cmpCodepoint);
      for (const rf of refEntries) {
        if (!rf.endsWith(".md")) continue;
        const rfPath = path.join(refsDir, rf);
        let st;
        try {
          st = fs.lstatSync(rfPath);
        } catch {
          continue;
        }
        if (!st.isFile()) continue;
        const content = fs.readFileSync(rfPath, "utf8");
        if (content.trim().length === 0) {
          errors.push({
            category: "body",
            code: "REFERENCE_EMPTY",
            file: relLabel(rfPath),
            message: `Reference file "${rf}" must not be empty`,
          });
        }
        refsChecked += validateMarkdownLinks(rfPath, content, skillDir, errors);
      }
    }
  }
  stats.references_checked = refsChecked;

  if (warnings && bodyLinesCount >= 400 && bodyLinesCount < LIMITS.BODY_MAX_LINES_EXCLUSIVE) {
    warnings.push({
      category: "body",
      code: "BODY_NEAR_LINE_LIMIT",
      file: relLabel(skillMdPath),
      message: `SKILL.md body has ${bodyLinesCount} lines (approaching <500 limit)`,
    });
  }

  return { stats, validName };
}

// ============================================================================
// CATEGORY 5: BUNDLE FILE TREE SCAN (O(1) RAM PRE-SUM)
// ============================================================================
function scanSkillBundle(skillDir, errors) {
  const files = []; // { absPath, relPosixPath, size }
  let totalUncompressedBytes = 0;
  const seenExact = new Set();
  const seenLower = new Set();
  let realSkillDir;
  try {
    realSkillDir = fs.realpathSync(skillDir);
  } catch {
    realSkillDir = path.resolve(skillDir);
  }

  function walk(curDir, relPrefix) {
    let entries;
    try {
      entries = fs.readdirSync(curDir).sort(cmpCodepoint);
    } catch (err) {
      errors.push({
        category: "bundle",
        code: "BUNDLE_DIR_UNREADABLE",
        file: relLabel(curDir),
        message: `Cannot read bundle directory: ${err.message}`,
      });
      return;
    }

    for (const entryName of entries) {
      const abs = path.join(curDir, entryName);
      const relPosix = relPrefix ? `${relPrefix}/${entryName}` : entryName;

      if (isJunkName(entryName)) {
        errors.push({
          category: "bundle",
          code: "BUNDLE_JUNK_ENTRY",
          file: relLabel(abs),
          message: `Forbidden junk entry "${relPosix}" in skill bundle`,
        });
        // Do NOT recurse into junk directories (.git, node_modules, .agents, __MACOSX)
        continue;
      }

      let st;
      try {
        st = fs.lstatSync(abs);
      } catch (err) {
        errors.push({
          category: "bundle",
          code: "BUNDLE_STAT_FAILED",
          file: relLabel(abs),
          message: `Cannot stat "${relPosix}": ${err.message}`,
        });
        continue;
      }

      if (st.isSymbolicLink()) {
        let targetReal = null;
        try {
          targetReal = fs.realpathSync(abs);
        } catch {
          errors.push({
            category: "bundle",
            code: "BUNDLE_BROKEN_SYMLINK",
            file: relLabel(abs),
            message: `Broken symlink "${relPosix}" is forbidden in skill bundle`,
          });
          continue;
        }
        const relTarget = path.relative(realSkillDir, targetReal);
        if (isOutsideDir(relTarget)) {
          errors.push({
            category: "bundle",
            code: "BUNDLE_SYMLINK_ESCAPE",
            file: relLabel(abs),
            message: `Symlink "${relPosix}" escapes skill bundle root`,
          });
        } else {
          errors.push({
            category: "bundle",
            code: "BUNDLE_SYMLINK_FORBIDDEN",
            file: relLabel(abs),
            message: `Symlink "${relPosix}" is non-portable and forbidden in skill ZIP bundles`,
          });
        }
        continue;
      }

      if (st.isDirectory()) {
        walk(abs, relPosix);
        continue;
      }

      if (!st.isFile()) {
        errors.push({
          category: "bundle",
          code: "BUNDLE_NON_REGULAR_FILE",
          file: relLabel(abs),
          message: `Non-regular filesystem entry "${relPosix}" is not allowed in skill bundle`,
        });
        continue;
      }

      // Path hygiene
      if (
        relPosix.startsWith("/") ||
        relPosix.includes("\\") ||
        relPosix.split("/").some((seg) => seg === "." || seg === ".." || seg === "")
      ) {
        errors.push({
          category: "bundle",
          code: "BUNDLE_BAD_PATH",
          file: relLabel(abs),
          message: `Invalid relative archive path "${relPosix}"`,
        });
        continue;
      }

      const lower = relPosix.toLowerCase();
      if (seenExact.has(relPosix) || seenLower.has(lower)) {
        errors.push({
          category: "bundle",
          code: "BUNDLE_DUPLICATE_PATH",
          file: relLabel(abs),
          message: `Duplicate or case-colliding bundle path "${relPosix}"`,
        });
      }
      seenExact.add(relPosix);
      seenLower.add(lower);

      totalUncompressedBytes += st.size;
      files.push({ absPath: abs, relPosixPath: relPosix, size: st.size });
    }
  }

  walk(skillDir, "");
  files.sort((a, b) => cmpCodepoint(a.relPosixPath, b.relPosixPath));

  if (files.length === 0) {
    errors.push({
      category: "bundle",
      code: "BUNDLE_EMPTY",
      file: relLabel(skillDir),
      message: "Skill bundle contains zero files",
    });
  }
  if (files.length > LIMITS.ZIP_MAX_FILES) {
    errors.push({
      category: "bundle",
      code: "BUNDLE_TOO_MANY_FILES",
      file: relLabel(skillDir),
      message: `Skill bundle contains ${files.length} files, exceeding maximum of ${LIMITS.ZIP_MAX_FILES}`,
    });
  }
  if (totalUncompressedBytes > LIMITS.ZIP_MAX_UNCOMPRESSED_BYTES) {
    errors.push({
      category: "bundle",
      code: "BUNDLE_TOO_LARGE",
      file: relLabel(skillDir),
      message: `Skill bundle uncompressed size is ${totalUncompressedBytes} bytes, exceeding maximum of ${LIMITS.ZIP_MAX_UNCOMPRESSED_BYTES} bytes (30 MiB)`,
    });
  }

  return { files, fileCount: files.length, totalUncompressedBytes };
}

// ============================================================================
// PURE-NODE DETERMINISTIC BINARY ZIP BUILDER + SELF-VERIFIER
// ============================================================================
function buildZipBuffer(fileList, rootName) {
  const sorted = fileList
    .slice()
    .sort((a, b) => cmpCodepoint(a.relPosixPath, b.relPosixPath));

  const VERSION_MADE_BY = 0x0314; // UNIX + ZIP 2.0
  const VERSION_NEEDED = 20; // 0x0014
  const FLAGS = 0x0800; // UTF-8 filename flag, no data descriptor
  const DOS_TIME = 0x0000; // 00:00:00
  const DOS_DATE = 0x0021; // 1980-01-01
  const EXTERNAL_ATTR = (0o100644 << 16) >>> 0; // regular file rw-r--r--

  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of sorted) {
    const entryName = `${rootName}/${item.relPosixPath}`;
    const nameBuf = Buffer.from(entryName, "utf8");
    const raw = item.buffer;
    const checksum = crc32(raw);

    let method = 0;
    let comp = raw;
    if (raw.length > 0) {
      const deflated = zlib.deflateRawSync(raw, { level: 6 });
      if (deflated.length < raw.length) {
        method = 8;
        comp = deflated;
      }
    }

    // Local File Header (30 + N bytes)
    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(VERSION_NEEDED, 4);
    lfh.writeUInt16LE(FLAGS, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(DOS_TIME, 10);
    lfh.writeUInt16LE(DOS_DATE, 12);
    lfh.writeUInt32LE(checksum, 14);
    lfh.writeUInt32LE(comp.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extraLen
    nameBuf.copy(lfh, 30);

    const lfhOffset = offset;
    localParts.push(lfh, comp);
    offset += lfh.length + comp.length;

    // Central Directory File Header (46 + N bytes)
    const cdfh = Buffer.alloc(46 + nameBuf.length);
    cdfh.writeUInt32LE(0x02014b50, 0);
    cdfh.writeUInt16LE(VERSION_MADE_BY, 4);
    cdfh.writeUInt16LE(VERSION_NEEDED, 6);
    cdfh.writeUInt16LE(FLAGS, 8);
    cdfh.writeUInt16LE(method, 10);
    cdfh.writeUInt16LE(DOS_TIME, 12);
    cdfh.writeUInt16LE(DOS_DATE, 14);
    cdfh.writeUInt32LE(checksum, 16);
    cdfh.writeUInt32LE(comp.length, 20);
    cdfh.writeUInt32LE(raw.length, 24);
    cdfh.writeUInt16LE(nameBuf.length, 28);
    cdfh.writeUInt16LE(0, 30); // extraLen
    cdfh.writeUInt16LE(0, 32); // commentLen
    cdfh.writeUInt16LE(0, 34); // diskStart
    cdfh.writeUInt16LE(0, 36); // internalAttr
    cdfh.writeUInt32LE(EXTERNAL_ATTR, 38);
    cdfh.writeUInt32LE(lfhOffset, 42);
    nameBuf.copy(cdfh, 46);

    cdParts.push(cdfh);
  }

  const cdOffset = offset;
  const cdBuf = Buffer.concat(cdParts);
  const cdSize = cdBuf.length;

  // End of Central Directory (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // diskNum
  eocd.writeUInt16LE(0, 6); // cdDisk
  eocd.writeUInt16LE(sorted.length, 8); // diskEntries
  eocd.writeUInt16LE(sorted.length, 10); // totalEntries
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20); // commentLen

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function verifyZipBuffer(zipBuf, expectedRootName) {
  const issues = [];
  if (!Buffer.isBuffer(zipBuf) || zipBuf.length < 22) {
    return { ok: false, issues: ["ZIP buffer too small (<22 bytes)"] };
  }

  // Locate EOCD scanning backward (max 65,557 bytes)
  const minPos = Math.max(0, zipBuf.length - 65557);
  let eocdOffset = -1;
  for (let pos = zipBuf.length - 22; pos >= minPos; pos--) {
    if (zipBuf.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = zipBuf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === zipBuf.length) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    return { ok: false, issues: ["EOCD signature 0x06054b50 not found"] };
  }

  const diskNum = zipBuf.readUInt16LE(eocdOffset + 4);
  const cdDisk = zipBuf.readUInt16LE(eocdOffset + 6);
  const diskEntries = zipBuf.readUInt16LE(eocdOffset + 8);
  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  if (diskNum !== 0 || cdDisk !== 0) {
    issues.push("Multi-disk ZIP archives are not permitted");
  }
  if (diskEntries !== totalEntries) {
    issues.push(`EOCD diskEntries (${diskEntries}) !== totalEntries (${totalEntries})`);
  }
  if (cdOffset + cdSize !== eocdOffset) {
    issues.push(`CD bounds (${cdOffset} + ${cdSize}) !== eocdOffset (${eocdOffset})`);
  }
  if (totalEntries < 1 || totalEntries > LIMITS.ZIP_MAX_FILES) {
    issues.push(`ZIP entry count ${totalEntries} out of bounds (1..${LIMITS.ZIP_MAX_FILES})`);
  }

  const seenExact = new Set();
  const seenLower = new Set();
  let cursor = cdOffset;
  let totalUncompressed = 0;
  let hasRootSkillMd = false;
  const expectedPrefix = `${expectedRootName}/`;
  const expectedSkillEntry = `${expectedRootName}/SKILL.md`;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > cdOffset + cdSize) {
      issues.push(`Central directory truncated at entry ${idx}`);
      break;
    }
    if (zipBuf.readUInt32LE(cursor) !== 0x02014b50) {
      issues.push(`Invalid CD header signature at offset ${cursor}`);
      break;
    }
    const cdFlags = zipBuf.readUInt16LE(cursor + 8);
    const cdMethod = zipBuf.readUInt16LE(cursor + 10);
    const cdCrc = zipBuf.readUInt32LE(cursor + 16);
    const cdCompSize = zipBuf.readUInt32LE(cursor + 20);
    const cdUncompSize = zipBuf.readUInt32LE(cursor + 24);
    const cdNameLen = zipBuf.readUInt16LE(cursor + 28);
    const cdExtraLen = zipBuf.readUInt16LE(cursor + 30);
    const cdCommentLen = zipBuf.readUInt16LE(cursor + 32);
    const lfhOffset = zipBuf.readUInt32LE(cursor + 42);

    const cdName = zipBuf.slice(cursor + 46, cursor + 46 + cdNameLen).toString("utf8");
    cursor += 46 + cdNameLen + cdExtraLen + cdCommentLen;

    if ((cdFlags & 0x0800) === 0) {
      issues.push(`Entry "${cdName}" missing UTF-8 bit (0x0800)`);
    }
    if (!cdName.startsWith(expectedPrefix)) {
      issues.push(`Entry "${cdName}" does not reside under root "${expectedPrefix}"`);
    }
    if (
      cdName.startsWith("/") ||
      cdName.includes("\\") ||
      cdName.split("/").some((s) => s === "." || s === ".." || s === "")
    ) {
      issues.push(`Entry "${cdName}" violates POSIX path hygiene`);
    }
    const lower = cdName.toLowerCase();
    if (seenExact.has(cdName) || seenLower.has(lower)) {
      issues.push(`Duplicate archive entry "${cdName}"`);
    }
    seenExact.add(cdName);
    seenLower.add(lower);

    if (cdName === expectedSkillEntry) {
      hasRootSkillMd = true;
    }

    // Verify LFH parity
    if (lfhOffset + 30 > cdOffset) {
      issues.push(`LFH offset ${lfhOffset} out of bounds for "${cdName}"`);
      continue;
    }
    if (zipBuf.readUInt32LE(lfhOffset) !== 0x04034b50) {
      issues.push(`Invalid LFH signature at ${lfhOffset} for "${cdName}"`);
      continue;
    }
    const lfhFlags = zipBuf.readUInt16LE(lfhOffset + 6);
    const lfhMethod = zipBuf.readUInt16LE(lfhOffset + 8);
    const lfhCrc = zipBuf.readUInt32LE(lfhOffset + 14);
    const lfhCompSize = zipBuf.readUInt32LE(lfhOffset + 18);
    const lfhUncompSize = zipBuf.readUInt32LE(lfhOffset + 22);
    const lfhNameLen = zipBuf.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = zipBuf.readUInt16LE(lfhOffset + 28);
    const lfhName = zipBuf.slice(lfhOffset + 30, lfhOffset + 30 + lfhNameLen).toString("utf8");

    if (
      lfhFlags !== cdFlags ||
      lfhMethod !== cdMethod ||
      lfhCrc !== cdCrc ||
      lfhCompSize !== cdCompSize ||
      lfhUncompSize !== cdUncompSize ||
      lfhName !== cdName
    ) {
      issues.push(`LFH/CD header mismatch on entry "${cdName}"`);
      continue;
    }

    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + lfhCompSize;
    if (dataEnd > cdOffset) {
      issues.push(`Payload exceeds CD offset for "${cdName}"`);
      continue;
    }
    const payload = zipBuf.slice(dataStart, dataEnd);
    let raw;
    try {
      if (lfhMethod === 0) {
        raw = payload;
      } else if (lfhMethod === 8) {
        raw = zlib.inflateRawSync(payload);
      } else {
        issues.push(`Unsupported compression method ${lfhMethod} for "${cdName}"`);
        continue;
      }
    } catch (err) {
      issues.push(`Inflate failed for "${cdName}": ${err.message}`);
      continue;
    }

    if (raw.length !== lfhUncompSize) {
      issues.push(`Inflated length mismatch for "${cdName}" (${raw.length} !== ${lfhUncompSize})`);
    }
    if (crc32(raw) !== lfhCrc) {
      issues.push(`CRC-32 mismatch for "${cdName}"`);
    }
    totalUncompressed += lfhUncompSize;
  }

  if (cursor !== cdOffset + cdSize) {
    issues.push(`Central directory cursor ended at ${cursor}, expected ${cdOffset + cdSize}`);
  }
  if (!hasRootSkillMd) {
    issues.push(`Required entrypoint "${expectedSkillEntry}" missing from ZIP archive`);
  }
  if (totalUncompressed > LIMITS.ZIP_MAX_UNCOMPRESSED_BYTES) {
    issues.push(
      `Total uncompressed ZIP size ${totalUncompressed} exceeds ${LIMITS.ZIP_MAX_UNCOMPRESSED_BYTES}`
    );
  }

  return {
    ok: issues.length === 0,
    issues,
    entryCount: totalEntries,
    totalUncompressed,
  };
}

// ============================================================================
// CATEGORY 6: CLAUDE CODE PLUGIN SKILLS, SUBAGENTS & HOOKS
// ============================================================================
const HOOKS_FORBIDDEN_TOOL_PROBES = [
  "Bash",
  "Write",
  "Edit",
  "NotebookEdit",
  "Read",
  "Grep",
  "Glob",
  "WebFetch",
  "WebSearch",
  "Skill",
  "LSP",
  "TodoWrite",
  "MultiEdit",
  "LS",
  "mcp__any__tool",
  "OtherTool",
];

function parseStrictToolBranches(matcher) {
  let inner = matcher;
  if (inner.startsWith("^")) inner = inner.slice(1);
  if (inner.endsWith("$")) inner = inner.slice(0, -1);
  if (inner.startsWith("(?:") && inner.endsWith(")")) {
    inner = inner.slice(3, -1);
  } else if (inner.startsWith("(") && inner.endsWith(")")) {
    inner = inner.slice(1, -1);
  }
  const branches = inner.split("|");
  if (branches.length === 0) return null;
  const ALLOWED = new Set(["Agent", "Task"]);
  const out = new Set();
  for (const rawBranch of branches) {
    const b = rawBranch.replace(/^\^/, "").replace(/\$$/, "");
    if (!ALLOWED.has(b)) return null;
    out.add(b);
  }
  return out;
}

function validatePluginSurface(pluginDir, agentsDir, errors, warnings) {
  const pluginSkillStats = [];
  const agentStats = [];

  if (!fs.existsSync(pluginDir) || !fs.statSync(pluginDir).isDirectory()) {
    errors.push({
      category: "plugin",
      code: "PLUGIN_DIR_MISSING",
      file: relLabel(pluginDir),
      message: `Plugin directory not found: ${pluginDir}`,
    });
  } else {
    // 6A. Plugin skills (<pluginDir>/skills/*/SKILL.md)
    const skillsRoot = path.join(pluginDir, "skills");
    if (!fs.existsSync(skillsRoot) || !fs.statSync(skillsRoot).isDirectory()) {
      errors.push({
        category: "plugin_skill",
        code: "PLUGIN_SKILLS_DIR_MISSING",
        file: relLabel(skillsRoot),
        message: `Plugin skills directory not found: ${skillsRoot}`,
      });
    } else {
      const skillEntries = fs
        .readdirSync(skillsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort(cmpCodepoint);

      for (const reqSkill of ["model-router", "route"]) {
        if (!skillEntries.includes(reqSkill)) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_MISSING",
            file: relLabel(path.join(skillsRoot, reqSkill)),
            message: `Required plugin skill directory "${reqSkill}" missing under ${relLabel(skillsRoot)}`,
          });
        }
      }

      for (const dirName of skillEntries) {
        const sDir = path.join(skillsRoot, dirName);
        const dirFiles = fs.readdirSync(sDir);
        const hasExact = dirFiles.includes("SKILL.md");
        const wrongCase = dirFiles.filter((f) => f.toLowerCase() === "skill.md" && f !== "SKILL.md");

        if (hasExact && wrongCase.length > 0) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_MD_DUPLICATE_CASE",
            file: relLabel(sDir),
            message: `Found case-variant file(s) alongside SKILL.md in plugin skill "${dirName}": ${wrongCase.join(", ")}`,
          });
        } else if (!hasExact && wrongCase.length > 0) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_MD_WRONG_CASE",
            file: relLabel(path.join(sDir, wrongCase[0])),
            message: `Plugin skill entrypoint must be exact uppercase "SKILL.md", found "${wrongCase[0]}"`,
          });
        } else if (!hasExact) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_MD_MISSING",
            file: relLabel(path.join(sDir, "SKILL.md")),
            message: `Missing SKILL.md in plugin skill directory "${dirName}"`,
          });
          continue;
        }

        const skillFile = path.join(sDir, hasExact ? "SKILL.md" : wrongCase[0]);
        const parsed = parseFrontmatterDocument(skillFile, fs.readFileSync(skillFile));
        for (const ye of parsed.yamlErrors) {
          errors.push({
            category: "plugin_skill",
            code: ye.code,
            file: relLabel(skillFile),
            message: ye.message,
          });
        }

        const fm = parsed.data || Object.create(null);
        for (const k of Object.keys(fm)) {
          if (!LIMITS.PLUGIN_SKILL_ALLOWED_KEYS.has(k)) {
            warnings.push({
              category: "plugin_skill",
              code: "PLUGIN_SKILL_UNKNOWN_KEY",
              file: relLabel(skillFile),
              message: `Non-standard Claude Code plugin skill key "${k}"`,
            });
          }
        }

        const descStr = typeof fm.description === "string" ? fm.description : "";
        const whenStr = typeof fm.when_to_use === "string" ? fm.when_to_use : "";
        if (!Object.prototype.hasOwnProperty.call(fm, "description") || typeof fm.description !== "string" || descStr.trim().length === 0) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_DESCRIPTION_INVALID",
            file: relLabel(skillFile),
            message: 'Plugin SKILL.md requires a non-empty string "description"',
          });
        }
        if (Object.prototype.hasOwnProperty.call(fm, "when_to_use") && typeof fm.when_to_use !== "string") {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_WHEN_TO_USE_INVALID",
            file: relLabel(skillFile),
            message: 'Plugin SKILL.md "when_to_use" must be a string',
          });
        }
        if (Object.prototype.hasOwnProperty.call(fm, "disable-model-invocation") && typeof fm["disable-model-invocation"] !== "boolean") {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_FIELD_TYPE",
            file: relLabel(skillFile),
            message: '"disable-model-invocation" must be a boolean',
          });
        }
        if (Object.prototype.hasOwnProperty.call(fm, "user-invocable") && typeof fm["user-invocable"] !== "boolean") {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_FIELD_TYPE",
            file: relLabel(skillFile),
            message: '"user-invocable" must be a boolean',
          });
        }
        if (Object.prototype.hasOwnProperty.call(fm, "background") && typeof fm.background !== "boolean") {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_FIELD_TYPE",
            file: relLabel(skillFile),
            message: '"background" must be a boolean',
          });
        }
        if (Object.prototype.hasOwnProperty.call(fm, "model") && (typeof fm.model !== "string" || !LIMITS.VALID_MODELS.has(fm.model))) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_INVALID_MODEL",
            file: relLabel(skillFile),
            message: `Invalid plugin skill model ${JSON.stringify(fm.model)}`,
          });
        }
        if (Object.prototype.hasOwnProperty.call(fm, "effort") && (typeof fm.effort !== "string" || !LIMITS.VALID_EFFORTS.has(fm.effort))) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_INVALID_EFFORT",
            file: relLabel(skillFile),
            message: `Invalid plugin skill effort ${JSON.stringify(fm.effort)}`,
          });
        }
        if (Object.prototype.hasOwnProperty.call(fm, "context") && fm.context !== "fork") {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_INVALID_CONTEXT",
            file: relLabel(skillFile),
            message: `Invalid plugin skill context ${JSON.stringify(fm.context)} (expected "fork")`,
          });
        }

        const descEffLen = effectiveScalarLen(descStr, parsed.meta && parsed.meta.description);
        const whenEffLen = effectiveScalarLen(whenStr, parsed.meta && parsed.meta.when_to_use);
        const combinedChars = descEffLen + whenEffLen;
        if (combinedChars > LIMITS.PLUGIN_LISTING_MAX_CHARS) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_LISTING_TOO_LONG",
            file: relLabel(skillFile),
            message: `Plugin skill description (${descEffLen}) + when_to_use (${whenEffLen}) = ${combinedChars} chars, exceeding ${LIMITS.PLUGIN_LISTING_MAX_CHARS} char cap`,
          });
        }

        const bodyText = parsed.bodyText || "";
        const bodyLinesCount = parsed.bodyLineCount || 0;
        const estTokens = estimateTokens(bodyText);

        if (bodyText.trim().length === 0) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_BODY_EMPTY",
            file: relLabel(skillFile),
            message: `Plugin skill "${dirName}" body must not be empty`,
          });
        }
        if (bodyLinesCount >= LIMITS.BODY_MAX_LINES_EXCLUSIVE) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_BODY_LINES_EXCEEDED",
            file: relLabel(skillFile),
            message: `Plugin skill "${dirName}" body has ${bodyLinesCount} lines, must be strictly < ${LIMITS.BODY_MAX_LINES_EXCLUSIVE}`,
          });
        }
        if (estTokens >= LIMITS.BODY_MAX_TOKENS_EXCLUSIVE) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_SKILL_BODY_TOKENS_EXCEEDED",
            file: relLabel(skillFile),
            message: `Plugin skill "${dirName}" body has ${estTokens} estimated tokens, must be strictly < ${LIMITS.BODY_MAX_TOKENS_EXCLUSIVE}`,
          });
        }

        // Role-specific invocation rules
        if (dirName === "model-router" && fm["disable-model-invocation"] === true) {
          errors.push({
            category: "plugin_skill",
            code: "PLUGIN_AUTO_SKILL_DISABLED",
            file: relLabel(skillFile),
            message: 'Auto-invocable plugin skill "model-router" must NOT set disable-model-invocation: true',
          });
        }
        if (dirName === "route") {
          if (fm["disable-model-invocation"] !== true) {
            errors.push({
              category: "plugin_skill",
              code: "PLUGIN_ROUTE_NOT_MANUAL",
              file: relLabel(skillFile),
              message: 'Manual command skill "route" must set disable-model-invocation: true',
            });
          }
          if (typeof fm["argument-hint"] !== "string" || fm["argument-hint"].trim().length === 0) {
            errors.push({
              category: "plugin_skill",
              code: "PLUGIN_ROUTE_ARGUMENT_HINT_MISSING",
              file: relLabel(skillFile),
              message: 'Manual command skill "route" must declare a non-empty string "argument-hint"',
            });
          }
        }

        pluginSkillStats.push({
          name: dirName,
          file: relLabel(skillFile),
          description_chars: descEffLen,
          when_to_use_chars: whenEffLen,
          listing_chars: combinedChars,
          body_lines: bodyLinesCount,
          estimated_body_tokens: estTokens,
          disable_model_invocation: Boolean(fm["disable-model-invocation"]),
        });
      }
    }

    // 6B. Hooks validation (<pluginDir>/hooks/hooks.json is required unless --standalone-only)
    const hooksPath = path.join(pluginDir, "hooks", "hooks.json");
    if (!fs.existsSync(hooksPath) || !fs.statSync(hooksPath).isFile()) {
      errors.push({
        category: "plugin_hooks",
        code: "PLUGIN_HOOKS_MISSING",
        file: relLabel(hooksPath),
        message: `Required plugin hooks configuration not found: ${relLabel(hooksPath)}`,
      });
    } else {
      let hooksJson = null;
      let parseOk = false;
      try {
        hooksJson = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
        parseOk = true;
      } catch (err) {
        errors.push({
          category: "plugin_hooks",
          code: "PLUGIN_HOOKS_INVALID_JSON",
          file: relLabel(hooksPath),
          message: `hooks.json is not valid JSON: ${err.message}`,
        });
      }

      if (parseOk) {
        if (
          !hooksJson ||
          typeof hooksJson !== "object" ||
          Array.isArray(hooksJson) ||
          !hooksJson.hooks ||
          typeof hooksJson.hooks !== "object" ||
          Array.isArray(hooksJson.hooks)
        ) {
          errors.push({
            category: "plugin_hooks",
            code: "PLUGIN_HOOKS_INVALID_STRUCTURE",
            file: relLabel(hooksPath),
            message: 'hooks.json must contain a top-level "hooks" object',
          });
        } else {
          const pre = hooksJson.hooks.PreToolUse;
          if (!Array.isArray(pre) || pre.length === 0) {
            errors.push({
              category: "plugin_hooks",
              code: "PLUGIN_HOOKS_PRETOOLUSE_MISSING",
              file: relLabel(hooksPath),
              message: "hooks.json must configure PreToolUse hook for Agent|Task",
            });
          } else {
            let matchesAgent = false;
            let matchesTask = false;
            for (const entry of pre) {
              if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
                errors.push({
                  category: "plugin_hooks",
                  code: "PLUGIN_HOOKS_INVALID_SCHEMA",
                  file: relLabel(hooksPath),
                  message: "Each PreToolUse entry in hooks.json must be a JSON object",
                });
                continue;
              }
              const matcher = typeof entry.matcher === "string" ? entry.matcher : "";
              if (!matcher || matcher === "*" || matcher === ".*") {
                errors.push({
                  category: "plugin_hooks",
                  code: "PLUGIN_HOOKS_FORBIDDEN_PRETOOLUSE_MATCHER",
                  file: relLabel(hooksPath),
                  message: `PreToolUse matcher "${matcher}" is too broad; must scope strictly to Agent|Task and never match non-Agent/Task tools`,
                });
                continue;
              }
              let re;
              try {
                re = new RegExp(`^(?:${matcher})$`);
              } catch {
                errors.push({
                  category: "plugin_hooks",
                  code: "PLUGIN_HOOKS_INVALID_MATCHER",
                  file: relLabel(hooksPath),
                  message: `Invalid PreToolUse matcher regex "${matcher}"`,
                });
                continue;
              }
              let matchedForbidden = false;
              for (const forbidden of HOOKS_FORBIDDEN_TOOL_PROBES) {
                if (re.test(forbidden)) {
                  matchedForbidden = true;
                  errors.push({
                    category: "plugin_hooks",
                    code: "PLUGIN_HOOKS_FORBIDDEN_PRETOOLUSE_MATCHER",
                    file: relLabel(hooksPath),
                    message: `PreToolUse matcher "${matcher}" must NOT match "${forbidden}"`,
                  });
                }
              }
              if (!matchedForbidden && !parseStrictToolBranches(matcher)) {
                errors.push({
                  category: "plugin_hooks",
                  code: "PLUGIN_HOOKS_FORBIDDEN_PRETOOLUSE_MATCHER",
                  file: relLabel(hooksPath),
                  message: `PreToolUse matcher "${matcher}" must scope strictly to "Agent" and "Task" only (e.g. "Agent|Task")`,
                });
              }
              if (re.test("Agent")) matchesAgent = true;
              if (re.test("Task")) matchesTask = true;
            }
            if (!(matchesAgent && matchesTask)) {
              errors.push({
                category: "plugin_hooks",
                code: "PLUGIN_HOOKS_PRETOOLUSE_NO_AGENT_TASK",
                file: relLabel(hooksPath),
                message: 'PreToolUse hooks must match both "Agent" and "Task"',
              });
            }
          }
        }
      }
    }
  }

  // 6C. Plugin subagents (<agentsDir>/*.md)
  if (!fs.existsSync(agentsDir) || !fs.statSync(agentsDir).isDirectory()) {
    errors.push({
      category: "agent",
      code: "AGENTS_DIR_MISSING",
      file: relLabel(agentsDir),
      message: `Agents directory not found: ${agentsDir}`,
    });
  } else {
    const allEntries = fs.readdirSync(agentsDir).sort(cmpCodepoint);
    const mdFiles = allEntries.filter((f) => f.endsWith(".md"));

    if (mdFiles.length === 0) {
      errors.push({
        category: "agent",
        code: "AGENTS_EMPTY",
        file: relLabel(agentsDir),
        message: `No agent .md files found in ${relLabel(agentsDir)}`,
      });
    }

    for (const f of allEntries) {
      if (LIMITS.RETIRED_AGENTS.has(f.toLowerCase())) {
        errors.push({
          category: "agent",
          code: "AGENT_RETIRED_SCOUT",
          file: relLabel(path.join(agentsDir, f)),
          message: `Retired agent "${f}" must be removed (replaced by locator + digester)`,
        });
      }
    }

    for (const f of mdFiles) {
      const aPath = path.join(agentsDir, f);
      const stem = f.slice(0, -3);
      const parsed = parseFrontmatterDocument(aPath, fs.readFileSync(aPath));
      for (const ye of parsed.yamlErrors) {
        errors.push({
          category: "agent",
          code: ye.code,
          file: relLabel(aPath),
          message: ye.message,
        });
      }

      const fm = parsed.data || Object.create(null);
      const keys = Object.keys(fm);
      for (const k of keys) {
        if (/^[a-z0-9]+(?:_[a-z0-9]+)+$/i.test(k)) {
          errors.push({
            category: "agent",
            code: "AGENT_SNAKE_CASE_KEY",
            file: relLabel(aPath),
            message: `Agent frontmatter key "${k}" uses forbidden snake_case; Claude Code subagent fields must be camelCase`,
          });
        } else if (!LIMITS.SUBAGENT_ALLOWED_KEYS.has(k)) {
          errors.push({
            category: "agent",
            code: "AGENT_UNEXPECTED_KEY",
            file: relLabel(aPath),
            message: `Unexpected agent frontmatter key "${k}" (not in official 19-key camelCase subagent schema)`,
          });
        }
      }

      if (typeof fm.name !== "string" || !LIMITS.NAME_REGEX.test(fm.name)) {
        errors.push({
          category: "agent",
          code: "AGENT_INVALID_NAME",
          file: relLabel(aPath),
          message: `Agent frontmatter "name" must match /^[a-z0-9]+(-[a-z0-9]+)*$/ (got ${JSON.stringify(fm.name)})`,
        });
      } else if (fm.name !== stem) {
        warnings.push({
          category: "agent",
          code: "AGENT_NAME_FILENAME_MISMATCH",
          file: relLabel(aPath),
          message: `Agent name "${fm.name}" does not match filename stem "${stem}"`,
        });
      }

      if (typeof fm.description !== "string" || fm.description.trim().length === 0) {
        errors.push({
          category: "agent",
          code: "AGENT_DESCRIPTION_MISSING",
          file: relLabel(aPath),
          message: 'Agent frontmatter requires a non-empty string "description"',
        });
      }

      const model = fm.model;
      if (typeof model !== "string" || !LIMITS.VALID_MODELS.has(model)) {
        errors.push({
          category: "agent",
          code: "AGENT_INVALID_MODEL",
          file: relLabel(aPath),
          message: `Agent frontmatter "model" must be one of haiku|sonnet|opus|fable (got ${JSON.stringify(model)})`,
        });
      }

      const effort = fm.effort;
      if (typeof effort !== "string" || !LIMITS.VALID_EFFORTS.has(effort)) {
        errors.push({
          category: "agent",
          code: "AGENT_INVALID_EFFORT",
          file: relLabel(aPath),
          message: `Agent frontmatter "effort" must be one of low|medium|high|xhigh|max (got ${JSON.stringify(effort)})`,
        });
      } else if (model === "haiku" && effort === "low") {
        warnings.push({
          category: "agent",
          code: "AGENT_HAIKU_LOW_EFFORT",
          file: relLabel(aPath),
          message: 'Haiku subagent uses effort "low" (Anthropic warns of early-stopping; repo policy uses "medium")',
        });
      }

      // autoCompactWindow rule
      const hasAcw = Object.prototype.hasOwnProperty.call(fm, "autoCompactWindow");
      const acw = fm.autoCompactWindow;
      if (model === "haiku") {
        if (!hasAcw || acw === null || acw === undefined) {
          errors.push({
            category: "agent",
            code: "AGENT_HAIKU_MISSING_AUTO_COMPACT",
            file: relLabel(aPath),
            message: `Haiku agent "${f}" must declare integer autoCompactWindow >= ${LIMITS.MIN_AUTO_COMPACT_WINDOW}`,
          });
        } else if (typeof acw !== "number" || !Number.isInteger(acw)) {
          errors.push({
            category: "agent",
            code: "AGENT_INVALID_AUTO_COMPACT",
            file: relLabel(aPath),
            message: `Agent autoCompactWindow must be an integer >= ${LIMITS.MIN_AUTO_COMPACT_WINDOW} (got ${JSON.stringify(acw)})`,
          });
        } else if (acw < LIMITS.MIN_AUTO_COMPACT_WINDOW) {
          errors.push({
            category: "agent",
            code: "AGENT_AUTO_COMPACT_TOO_LOW",
            file: relLabel(aPath),
            message: `Agent autoCompactWindow (${acw}) must be >= ${LIMITS.MIN_AUTO_COMPACT_WINDOW}`,
          });
        }
      } else if (hasAcw && acw !== null && acw !== undefined) {
        if (typeof acw !== "number" || !Number.isInteger(acw)) {
          errors.push({
            category: "agent",
            code: "AGENT_INVALID_AUTO_COMPACT",
            file: relLabel(aPath),
            message: `Agent autoCompactWindow must be an integer >= ${LIMITS.MIN_AUTO_COMPACT_WINDOW} (got ${JSON.stringify(acw)})`,
          });
        } else if (acw < LIMITS.MIN_AUTO_COMPACT_WINDOW) {
          errors.push({
            category: "agent",
            code: "AGENT_AUTO_COMPACT_TOO_LOW",
            file: relLabel(aPath),
            message: `Agent autoCompactWindow (${acw}) must be >= ${LIMITS.MIN_AUTO_COMPACT_WINDOW}`,
          });
        }
      }

      // Optional field type checks
      for (const toolField of ["tools", "disallowedTools"]) {
        if (Object.prototype.hasOwnProperty.call(fm, toolField)) {
          const val = fm[toolField];
          const validStr = typeof val === "string" && val.trim().length > 0;
          const validArr =
            Array.isArray(val) &&
            val.length > 0 &&
            val.every((x) => typeof x === "string" && x.trim().length > 0);
          if (!validStr && !validArr) {
            errors.push({
              category: "agent",
              code: "AGENT_INVALID_TOOLS_FIELD",
              file: relLabel(aPath),
              message: `Agent "${toolField}" must be a non-empty comma-separated string or non-empty array of strings`,
            });
          }
        }
      }

      if (Object.prototype.hasOwnProperty.call(fm, "maxTurns")) {
        if (typeof fm.maxTurns !== "number" || !Number.isInteger(fm.maxTurns) || fm.maxTurns < 1) {
          errors.push({
            category: "agent",
            code: "AGENT_INVALID_FIELD_TYPE",
            file: relLabel(aPath),
            message: 'Agent "maxTurns" must be an integer >= 1',
          });
        }
      }
      for (const boolField of ["background", "omitClaudeMd"]) {
        if (Object.prototype.hasOwnProperty.call(fm, boolField) && typeof fm[boolField] !== "boolean") {
          errors.push({
            category: "agent",
            code: "AGENT_INVALID_FIELD_TYPE",
            file: relLabel(aPath),
            message: `Agent "${boolField}" must be a boolean`,
          });
        }
      }
      if (Object.prototype.hasOwnProperty.call(fm, "skills")) {
        const val = fm.skills;
        const ok =
          typeof val === "string" ||
          (Array.isArray(val) && val.every((x) => typeof x === "string"));
        if (!ok) {
          errors.push({
            category: "agent",
            code: "AGENT_INVALID_FIELD_TYPE",
            file: relLabel(aPath),
            message: 'Agent "skills" must be a string or array of strings',
          });
        }
      }

      if ((parsed.bodyText || "").trim().length === 0) {
        errors.push({
          category: "agent",
          code: "AGENT_BODY_EMPTY",
          file: relLabel(aPath),
          message: `Agent "${f}" markdown body must not be empty`,
        });
      }

      agentStats.push({
        file: relLabel(aPath),
        name: fm.name || stem,
        model: model || null,
        effort: effort || null,
        autoCompactWindow: hasAcw ? acw : null,
      });
    }
  }

  return { pluginSkillStats, agentStats };
}

// ============================================================================
// OPTIONAL ROUTING-INPUTS.JSON CONSTRAINT DRIFT CHECK
// ============================================================================
function checkInputsConstraintsParity(warnings) {
  const inputsPath = path.join(REPO_ROOT, "evidence", "routing-inputs.json");
  if (!fs.existsSync(inputsPath)) return;
  try {
    const inputs = JSON.parse(fs.readFileSync(inputsPath, "utf8"));
    const cs = inputs.constraints && inputs.constraints.standalone_skill;
    const cp = inputs.constraints && inputs.constraints.claude_code_plugin_skill;
    const ca = inputs.constraints && inputs.constraints.claude_code_subagent;
    if (cs && cs.description_max_chars_claude_ai !== LIMITS.STANDALONE_DESC_MAX_CHARS) {
      warnings.push({
        category: "config",
        code: "CONSTRAINT_MISMATCH",
        file: "evidence/routing-inputs.json",
        message: "standalone description cap differs from packager built-in constant",
      });
    }
    if (cp && cp.listing_desc_plus_when_to_use_max_chars !== LIMITS.PLUGIN_LISTING_MAX_CHARS) {
      warnings.push({
        category: "config",
        code: "CONSTRAINT_MISMATCH",
        file: "evidence/routing-inputs.json",
        message: "plugin listing cap differs from packager built-in constant",
      });
    }
    if (ca && ca.min_auto_compact_window !== LIMITS.MIN_AUTO_COMPACT_WINDOW) {
      warnings.push({
        category: "config",
        code: "CONSTRAINT_MISMATCH",
        file: "evidence/routing-inputs.json",
        message: "subagent min_auto_compact_window differs from packager built-in constant",
      });
    }
  } catch {
    // Ignore parse errors in optional cross-check (build.js/frontier.js own routing-inputs.json validation)
  }
}

// ============================================================================
// MAIN ORCHESTRATOR
// ============================================================================
function main() {
  const { opts, cliErrors } = parseArgs(process.argv.slice(2));

  if (opts.help && cliErrors.length === 0) {
    printUsage();
    process.exitCode = 0;
    return;
  }

  const errors = [...cliErrors];
  const warnings = [];

  const mode = opts.out
    ? "package"
    : opts.check
      ? "check"
      : opts.skillDir
        ? "check"
        : "package";

  if (cliErrors.length > 0) {
    emitReport({ ok: false, mode, errors, warnings, stats: null, zip: null }, opts.json);
    process.exitCode = 1;
    return;
  }

  checkInputsConstraintsParity(warnings);

  const skillDir = resolveSkillDir(opts, errors);
  const pluginDir = opts.pluginDir
    ? path.resolve(process.cwd(), opts.pluginDir)
    : path.join(REPO_ROOT, "plugins", "model-router");
  const agentsDir = opts.agentsDir
    ? path.resolve(process.cwd(), opts.agentsDir)
    : path.join(pluginDir, "agents");

  let standaloneStats = null;
  let validName = null;
  let bundleInfo = null;

  if (skillDir) {
    const sRes = validateStandaloneSkill(skillDir, errors, warnings);
    standaloneStats = sRes.stats;
    validName = sRes.validName;

    bundleInfo = scanSkillBundle(skillDir, errors);
    standaloneStats.bundle_file_count = bundleInfo.fileCount;
    standaloneStats.bundle_uncompressed_bytes = bundleInfo.totalUncompressedBytes;
  }

  let pluginSkillStats = [];
  let agentStats = [];
  if (!opts.standaloneOnly) {
    const pRes = validatePluginSurface(pluginDir, agentsDir, errors, warnings);
    pluginSkillStats = pRes.pluginSkillStats;
    agentStats = pRes.agentStats;
  }

  // Resolve target output path (if any) & validate before writing
  const rootName = validName || (skillDir ? path.basename(skillDir) : "model-router");
  let outPath = null;
  if (opts.out) {
    outPath = path.resolve(process.cwd(), opts.out);
  } else if (!opts.check && !opts.skillDir) {
    outPath = path.join(REPO_ROOT, "dist", `${rootName}.zip`);
  }

  if (outPath) {
    if (fs.existsSync(outPath)) {
      try {
        if (fs.statSync(outPath).isDirectory()) {
          errors.push({
            category: "cli",
            code: "CLI_INVALID_OUT_PATH",
            file: outPath,
            message: `--out path is an existing directory: ${outPath}`,
          });
        }
      } catch {
        // Handled on write
      }
    }
    if (skillDir) {
      const relOut = path.relative(path.resolve(skillDir), path.resolve(outPath));
      if (!isOutsideDir(relOut)) {
        errors.push({
          category: "cli",
          code: "CLI_OUT_INSIDE_SKILL_DIR",
          file: outPath,
          message: `--out path "${outPath}" must not reside inside skill directory "${skillDir}"`,
        });
      }
    }
  }

  // In-memory ZIP assembly & binary self-check (skip allocation if bundle exceeds file/byte caps)
  let zipInfo = {
    written: false,
    path: null,
    root_dir: `${rootName}/`,
    entry_count: 0,
    uncompressed_bytes: bundleInfo ? bundleInfo.totalUncompressedBytes : 0,
    compressed_bytes: 0,
    sha256: null,
    self_check_passed: false,
  };
  let zipBuf = null;

  const canBuildZip =
    Boolean(skillDir) &&
    Boolean(bundleInfo) &&
    bundleInfo.fileCount > 0 &&
    bundleInfo.fileCount <= LIMITS.ZIP_MAX_FILES &&
    bundleInfo.totalUncompressedBytes <= LIMITS.ZIP_MAX_UNCOMPRESSED_BYTES;

  if (canBuildZip) {
    try {
      const loadedFiles = bundleInfo.files.map((f) => ({
        relPosixPath: f.relPosixPath,
        buffer: fs.readFileSync(f.absPath),
      }));
      zipBuf = buildZipBuffer(loadedFiles, rootName);
      const verify = verifyZipBuffer(zipBuf, rootName);
      zipInfo.entry_count = loadedFiles.length;
      zipInfo.compressed_bytes = zipBuf.length;
      zipInfo.sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");
      zipInfo.self_check_passed = verify.ok;
      if (!verify.ok) {
        for (const iss of verify.issues) {
          errors.push({
            category: "zip",
            code: "ZIP_SELF_CHECK_FAILED",
            file: `${rootName}.zip`,
            message: `In-memory ZIP self-check failed: ${iss}`,
          });
        }
      }
    } catch (err) {
      errors.push({
        category: "zip",
        code: "ZIP_BUILD_FAILED",
        file: `${rootName}.zip`,
        message: `Failed to assemble ZIP buffer: ${err.message}`,
      });
    }
  }

  // Write ZIP ONLY if errors.length === 0 and outPath is set
  if (outPath && errors.length === 0 && zipBuf) {
    try {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, zipBuf);
      zipInfo.written = true;
      zipInfo.path = outPath;
    } catch (err) {
      errors.push({
        category: "zip",
        code: "ZIP_WRITE_FAILED",
        file: outPath,
        message: `Failed to write ZIP to "${outPath}": ${err.message}`,
      });
    }
  }

  const ok = errors.length === 0;
  const report = {
    ok,
    mode,
    errors,
    warnings,
    stats: {
      standalone: standaloneStats,
      plugin_skills: pluginSkillStats,
      agents: agentStats,
    },
    zip: zipInfo,
  };

  emitReport(report, opts.json);
  process.exitCode = ok ? 0 : 1;
}

function emitReport(report, asJson) {
  if (asJson) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return;
  }

  if (report.ok) {
    const s = report.stats.standalone;
    const z = report.zip;
    const lines = [];
    if (s) {
      lines.push(
        `OK standalone "${s.skill_name}" (${s.description_chars}/${LIMITS.STANDALONE_DESC_MAX_CHARS} desc chars, ${s.body_lines}/<500 lines, ${s.estimated_body_tokens}/<5000 est. tokens, ${s.bundle_file_count}/200 files, ${s.bundle_uncompressed_bytes} bytes)`
      );
    }
    if (report.stats.plugin_skills.length > 0 || report.stats.agents.length > 0) {
      lines.push(
        `OK plugin (${report.stats.plugin_skills.length} skills, ${report.stats.agents.length} camelCase agents)`
      );
    }
    if (z.written) {
      lines.push(
        `WROTE ${z.path} (${z.entry_count} entries, ${z.uncompressed_bytes} -> ${z.compressed_bytes} bytes, sha256:${z.sha256.slice(0, 12)})`
      );
    } else if (z.self_check_passed) {
      lines.push(
        `VERIFIED in-memory ZIP ${z.root_dir} (${z.entry_count} entries, ${z.uncompressed_bytes} -> ${z.compressed_bytes} bytes, sha256:${z.sha256.slice(0, 12)})`
      );
    }
    for (const w of report.warnings) {
      lines.push(`WARN [${w.category}/${w.code}] ${w.file}: ${w.message}`);
    }
    process.stdout.write(lines.join("\n") + "\n");
  } else {
    const lines = report.errors.map(
      (e) => `[${e.category}/${e.code}] ${e.file}: ${e.message}`
    );
    lines.push(`Validation failed: ${report.errors.length} error(s)`);
    process.stderr.write(lines.join("\n") + "\n");
  }
}

main();
