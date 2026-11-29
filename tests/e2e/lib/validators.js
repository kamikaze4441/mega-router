"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const CSV_EXPECTED_HEADER = [
  "source",
  "grade",
  "date",
  "benchmark",
  "metric",
  "model",
  "effort",
  "score",
  "cost_usd",
  "time_min",
  "out_tokens",
  "notes",
];

const VALID_GRADES = new Set([
  "independent",
  "empirical_study",
  "community_repo",
  "vendor",
  "community",
]);

const STANDALONE_ALLOWED_KEYS = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools",
]);

const PLUGIN_SKILL_ALLOWED_KEYS = new Set([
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
]);

const CLAUDE_CODE_EXTENSION_KEYS = [
  "when_to_use",
  "disable-model-invocation",
  "argument-hint",
  "arguments",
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
];

const AGENT_ALLOWED_KEYS = new Set([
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
]);

const VALID_AGENT_MODELS = new Set(["haiku", "sonnet", "opus", "fable"]);
const VALID_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

const ZIP_JUNK_RE =
  /(^|\/)(\.DS_Store|__MACOSX|\.git|\.agents|node_modules|\._[^/]+)(\/|$)/;

// Matches "Opus 5" (bio fallback) without matching "Opus 5.5", "Opus 5.2", "claude-opus-5-5",
// "opus_5_5", or "Opus 50", while allowing sentence-ending "Opus 5." and "Opus 5 (bio)".
const OPUS_5_BIO_RE = /opus[\s_-]*5(?!\.\d|[-_]\d|\w)/i;

/**
 * Independent strict RFC-4180 CSV parser.
 * Supports quoted fields, embedded commas/newlines, "" escapes, CRLF/LF.
 * Throws on unclosed quotes, unexpected trailing chars after quotes, or ragged rows.
 */
function parseCsv(text) {
  if (typeof text !== "string") {
    throw new Error("CSV input must be a string");
  }
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!src.trim()) {
    throw new Error("CSV input is empty");
  }

  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let fieldStart = true;
  let afterQuote = false;
  let lineNum = 1;
  let rowStartLine = 1;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];

    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        if (ch === "\n") lineNum++;
        field += ch;
      }
      continue;
    }

    if (afterQuote) {
      if (ch === ",") {
        row.push(field);
        field = "";
        fieldStart = true;
        afterQuote = false;
        continue;
      }
      if (ch === "\r") {
        if (src[i + 1] === "\n") i++;
        row.push(field);
        records.push({ fields: row, line: rowStartLine });
        row = [];
        field = "";
        fieldStart = true;
        afterQuote = false;
        lineNum++;
        rowStartLine = lineNum;
        continue;
      }
      if (ch === "\n") {
        row.push(field);
        records.push({ fields: row, line: rowStartLine });
        row = [];
        field = "";
        fieldStart = true;
        afterQuote = false;
        lineNum++;
        rowStartLine = lineNum;
        continue;
      }
      throw new Error(
        `CSV syntax error at line ${lineNum}: unexpected character "${ch}" after closing quote`
      );
    }

    if (fieldStart && ch === '"') {
      inQuotes = true;
      fieldStart = false;
      continue;
    }

    if (ch === ",") {
      row.push(field);
      field = "";
      fieldStart = true;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      if (row.length > 0 || afterQuote || field.trim().length > 0) {
        row.push(field);
        records.push({ fields: row, line: rowStartLine });
      }
      row = [];
      field = "";
      fieldStart = true;
      lineNum++;
      rowStartLine = lineNum;
      continue;
    }

    if (ch === '"') {
      throw new Error(
        `CSV syntax error at line ${lineNum}: unescaped quote inside unquoted field`
      );
    }

    field += ch;
    fieldStart = false;
  }

  if (inQuotes) {
    throw new Error(`CSV syntax error: unclosed quote starting at line ${rowStartLine}`);
  }
  if (row.length > 0 || afterQuote || field.trim().length > 0) {
    row.push(field);
    records.push({ fields: row, line: rowStartLine });
  }

  if (records.length === 0) {
    throw new Error("CSV contains no header row");
  }

  const headers = records[0].fields.map((h) => h.trim());
  const rows = [];

  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    if (rec.fields.length !== headers.length) {
      throw new Error(
        `CSV ragged row at line ${rec.line}: expected ${headers.length} columns, got ${rec.fields.length}`
      );
    }
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = rec.fields[c];
    }
    Object.defineProperty(obj, "_line", {
      value: rec.line,
      enumerable: false,
    });
    rows.push(obj);
  }

  return { headers, header: headers, rows };
}

/**
 * Validate 12-column schema, provenance grade enum, required identity fields, and numeric integrity.
 */
function assertCsvProvenance(parsed) {
  if (!parsed || !Array.isArray(parsed.headers) || !Array.isArray(parsed.rows)) {
    throw new Error("assertCsvProvenance requires parsed CSV object");
  }
  if (
    parsed.headers.length !== CSV_EXPECTED_HEADER.length ||
    parsed.headers.some((h, idx) => h !== CSV_EXPECTED_HEADER[idx])
  ) {
    throw new Error(
      `CSV header mismatch.\nExpected: ${CSV_EXPECTED_HEADER.join(",")}\nActual:   ${parsed.headers.join(",")}`
    );
  }
  if (parsed.rows.length === 0) {
    throw new Error("CSV has zero data rows");
  }

  const numericCols = ["score", "cost_usd", "time_min", "out_tokens"];
  const nonNegCols = new Set(["cost_usd", "time_min", "out_tokens"]);

  for (const row of parsed.rows) {
    const line = row._line || "?";
    const grade = String(row.grade || "").trim();
    if (!VALID_GRADES.has(grade)) {
      throw new Error(
        `CSV line ${line}: invalid provenance grade "${grade}" (allowed: ${Array.from(VALID_GRADES).join(", ")})`
      );
    }
    for (const reqCol of ["source", "benchmark", "metric", "model"]) {
      if (!String(row[reqCol] || "").trim()) {
        throw new Error(`CSV line ${line}: required column "${reqCol}" is empty`);
      }
    }
    for (const col of numericCols) {
      const raw = String(row[col] ?? "").trim();
      if (raw === "") continue;
      if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) {
        throw new Error(
          `CSV line ${line}: column "${col}" has non-numeric value "${raw}"`
        );
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        throw new Error(`CSV line ${line}: column "${col}" is not finite ("${raw}")`);
      }
      if (nonNegCols.has(col) && num < 0) {
        throw new Error(
          `CSV line ${line}: column "${col}" must be >= 0 (got ${num})`
        );
      }
    }
  }
  return true;
}

/**
 * Deterministic conservative token estimator aligned with Anthropic's 4.7+ tokenizer ratio.
 */
function estimateTokens(text) {
  if (!text || typeof text !== "string") return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const byteEstimate = Math.ceil(Buffer.byteLength(text, "utf8") / 4);
  const wordCount = trimmed.split(/\s+/).length;
  const wordEstimate = Math.ceil(wordCount * 1.33);
  return Math.max(byteEstimate, wordEstimate);
}

/**
 * Count logical lines matching wc -l / editor convention (final trailing newline does not add an extra line).
 */
function countLines(text) {
  if (!text) return 0;
  return text.replace(/\r?\n$/, "").split(/\r?\n/).length;
}

function isEscaped(str, idx) {
  let bs = 0;
  for (let k = idx - 1; k >= 0 && str[k] === "\\"; k--) bs++;
  return bs % 2 === 1;
}

function hasLeadingTab(line) {
  return /^ *\t/.test(line);
}

function isSeqStart(content) {
  return content === "-" || /^-\s/.test(content);
}

function findClosingDoubleQuote(str, startIdx = 0) {
  for (let i = startIdx + 1; i < str.length; i++) {
    if (str[i] === '"' && !isEscaped(str, i)) return i;
  }
  return -1;
}

function findClosingSingleQuote(str, startIdx = 0) {
  for (let i = startIdx + 1; i < str.length; i++) {
    if (str[i] === "'") {
      if (str[i + 1] === "'") {
        i++;
        continue;
      }
      return i;
    }
  }
  return -1;
}

function assertValidTrailingAfterQuote(after, kind) {
  if (!after || after.trim() === "") return;
  if (/^\s+#/.test(after)) return;
  throw new Error(
    `YAML syntax error: unexpected trailing content after closing ${kind} quote: ${after.trim()}`
  );
}

function unescapeDoubleQuoted(inner) {
  let out = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "\\" && i + 1 < inner.length) {
      const esc = inner[i + 1];
      if (esc === "n") {
        out += "\n";
        i++;
        continue;
      }
      if (esc === "t") {
        out += "\t";
        i++;
        continue;
      }
      if (esc === "r") {
        out += "\r";
        i++;
        continue;
      }
      if (esc === "0") {
        out += "\0";
        i++;
        continue;
      }
      if (esc === '"' || esc === "\\" || esc === "/") {
        out += esc;
        i++;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function stripInlineCommentWithMeta(raw) {
  let inSingle = false;
  let inDouble = false;
  let flowDepth = 0;
  let expectScalarStart = true;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inSingle) {
      if (ch === "'") {
        if (raw[i + 1] === "'") {
          i++;
          continue;
        }
        inSingle = false;
        expectScalarStart = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && !isEscaped(raw, i)) {
        inDouble = false;
        expectScalarStart = false;
      }
      continue;
    }
    if (ch === " " || ch === "\t") {
      continue;
    }
    if (ch === "'" && expectScalarStart) {
      inSingle = true;
      expectScalarStart = false;
      continue;
    }
    if (ch === '"' && expectScalarStart) {
      inDouble = true;
      expectScalarStart = false;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(raw[i - 1]))) {
      return { text: raw.slice(0, i).trimEnd(), hadComment: true };
    }
    if ((ch === "[" || ch === "{") && expectScalarStart) {
      flowDepth++;
      expectScalarStart = true;
      continue;
    }
    if (ch === "]" || ch === "}") {
      if (flowDepth > 0) flowDepth--;
      expectScalarStart = false;
      continue;
    }
    if (flowDepth > 0 && (ch === "," || ch === ":")) {
      expectScalarStart = true;
      continue;
    }
    expectScalarStart = false;
  }
  return { text: raw.trimEnd(), hadComment: false };
}

function stripInlineComment(raw) {
  return stripInlineCommentWithMeta(raw).text;
}

function splitFlowItems(inner) {
  const items = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  let expectScalarStart = true;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inSingle) {
      if (ch === "'") {
        if (inner[i + 1] === "'") {
          cur += "''";
          i++;
          continue;
        }
        inSingle = false;
        expectScalarStart = false;
      }
      cur += ch;
      continue;
    }
    if (inDouble) {
      if (ch === '"' && !isEscaped(inner, i)) {
        inDouble = false;
        expectScalarStart = false;
      }
      cur += ch;
      continue;
    }
    if (ch === " " || ch === "\t") {
      cur += ch;
      continue;
    }
    if (ch === "'" && expectScalarStart) {
      inSingle = true;
      expectScalarStart = false;
      cur += ch;
      continue;
    }
    if (ch === '"' && expectScalarStart) {
      inDouble = true;
      expectScalarStart = false;
      cur += ch;
      continue;
    }
    if (ch === "[" || ch === "{") {
      depth++;
      expectScalarStart = true;
      cur += ch;
      continue;
    }
    if (ch === "]" || ch === "}") {
      depth--;
      expectScalarStart = false;
      cur += ch;
      continue;
    }
    if (ch === "," && depth === 0) {
      items.push(cur.trim());
      cur = "";
      expectScalarStart = true;
      continue;
    }
    if (ch === "," || ch === ":") {
      expectScalarStart = true;
      cur += ch;
      continue;
    }
    expectScalarStart = false;
    cur += ch;
  }
  if (inSingle || inDouble || depth !== 0) {
    throw new Error(`Invalid YAML flow collection: ${inner}`);
  }
  if (cur.trim() !== "") items.push(cur.trim());
  return items;
}

function findFlowColonIndex(entry) {
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  let expectScalarStart = true;
  for (let i = 0; i < entry.length; i++) {
    const ch = entry[i];
    if (inSingle) {
      if (ch === "'") {
        if (entry[i + 1] === "'") {
          i++;
          continue;
        }
        inSingle = false;
        expectScalarStart = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && !isEscaped(entry, i)) {
        inDouble = false;
        expectScalarStart = false;
      }
      continue;
    }
    if (ch === " " || ch === "\t") continue;
    if (ch === "'" && expectScalarStart) {
      inSingle = true;
      expectScalarStart = false;
      continue;
    }
    if (ch === '"' && expectScalarStart) {
      inDouble = true;
      expectScalarStart = false;
      continue;
    }
    if (ch === "[" || ch === "{") {
      depth++;
      expectScalarStart = true;
      continue;
    }
    if (ch === "]" || ch === "}") {
      if (depth > 0) depth--;
      expectScalarStart = false;
      continue;
    }
    if (ch === ":" && depth === 0) return i;
    expectScalarStart = false;
  }
  return -1;
}

function parseYamlScalar(raw) {
  const trimmedRaw = String(raw || "").trim();
  if (trimmedRaw === "") return "";

  if (trimmedRaw.startsWith('"')) {
    const closeIdx = findClosingDoubleQuote(trimmedRaw, 0);
    if (closeIdx === -1) {
      throw new Error(`Unclosed double-quoted YAML scalar: ${trimmedRaw}`);
    }
    assertValidTrailingAfterQuote(trimmedRaw.slice(closeIdx + 1), "double");
    return unescapeDoubleQuoted(trimmedRaw.slice(1, closeIdx));
  }

  if (trimmedRaw.startsWith("'")) {
    const closeIdx = findClosingSingleQuote(trimmedRaw, 0);
    if (closeIdx === -1) {
      throw new Error(`Unclosed single-quoted YAML scalar: ${trimmedRaw}`);
    }
    assertValidTrailingAfterQuote(trimmedRaw.slice(closeIdx + 1), "single");
    return trimmedRaw.slice(1, closeIdx).replace(/''/g, "'");
  }

  const cleaned = stripInlineComment(raw).trim();
  if (cleaned === "") return "";

  if (cleaned.startsWith("[")) {
    if (!cleaned.endsWith("]")) {
      throw new Error(`Unclosed YAML inline array: ${cleaned}`);
    }
    const inner = cleaned.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowItems(inner).map((item) => parseYamlScalar(item));
  }

  if (cleaned.startsWith("{")) {
    if (!cleaned.endsWith("}")) {
      throw new Error(`Unclosed YAML inline map: ${cleaned}`);
    }
    const inner = cleaned.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    const seen = new Set();
    for (const part of splitFlowItems(inner)) {
      const idx = findFlowColonIndex(part);
      if (idx === -1) {
        throw new Error(`Invalid YAML inline map entry: ${part}`);
      }
      const rawKey = part.slice(0, idx).trim();
      const k =
        rawKey.startsWith('"') || rawKey.startsWith("'")
          ? String(parseYamlScalar(rawKey))
          : rawKey;
      if (seen.has(k)) {
        throw new Error(`YAML duplicate key "${k}" in inline map`);
      }
      seen.add(k);
      const v = part.slice(idx + 1).trim();
      obj[k] = parseYamlScalar(v);
    }
    return obj;
  }

  if (/:(?:\s|$)/.test(cleaned)) {
    throw new Error(
      `YAML syntax error: unquoted colon followed by whitespace or end-of-line in plain scalar: ${cleaned}`
    );
  }

  if (cleaned === "true" || cleaned === "True" || cleaned === "TRUE") return true;
  if (cleaned === "false" || cleaned === "False" || cleaned === "FALSE") return false;
  if (cleaned === "null" || cleaned === "Null" || cleaned === "NULL" || cleaned === "~") return null;
  if (/^-?\d+$/.test(cleaned)) return Number.parseInt(cleaned, 10);
  if (/^-?\d+\.\d+$/.test(cleaned)) return Number.parseFloat(cleaned);

  return cleaned;
}

function getIndent(line) {
  const m = line.match(/^( *)/);
  return m ? m[1].length : 0;
}

function parseBlockScalar(lines, startIdx, parentIndent, { style, indentHint, chomp }) {
  const blockLines = [];
  let i = startIdx;
  let contentIndent = indentHint !== null ? parentIndent + indentHint : null;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      if (contentIndent !== null && hasLeadingTab(line.slice(0, contentIndent))) {
        throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${i + 1}`);
      }
      blockLines.push("");
      i++;
      continue;
    }
    const indPrefix = contentIndent !== null ? line.slice(0, contentIndent) : line;
    if (hasLeadingTab(indPrefix)) {
      throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${i + 1}`);
    }
    const ind = getIndent(line);
    if (ind <= parentIndent) break;
    if (contentIndent === null) {
      contentIndent = ind;
    } else if (ind < contentIndent) {
      throw new Error(
        `YAML block scalar indentation error at YAML line ${i + 1}: expected >= ${contentIndent} spaces, got ${ind}`
      );
    }
    blockLines.push(line.slice(contentIndent));
    i++;
  }

  let trailingNewlines = 0;
  while (blockLines.length > 0 && blockLines[blockLines.length - 1] === "") {
    blockLines.pop();
    trailingNewlines++;
  }

  let text;
  if (style === "|") {
    text = blockLines.join("\n");
  } else {
    let out = "";
    for (let j = 0; j < blockLines.length; j++) {
      const cur = blockLines[j];
      if (cur === "") {
        out += "\n";
      } else if (j === 0) {
        out += cur;
      } else if (blockLines[j - 1] === "") {
        out += (out.endsWith("\n") ? "" : "\n") + cur;
      } else {
        out += " " + cur;
      }
    }
    text = out;
  }

  if (chomp === "-") {
    // strip all trailing newlines
  } else if (chomp === "+") {
    text += "\n".repeat(blockLines.length > 0 ? 1 + trailingNewlines : trailingNewlines);
  } else if (blockLines.length > 0) {
    // YAML 1.2 clip chomping retains a single trailing newline for BOTH '|' and '>'
    text += "\n";
  }

  return { value: text, nextIndex: i };
}

function parseMultilineQuotedScalar(lines, startIdx, baseIndent, initialTrimmed, quoteChar) {
  const isDouble = quoteChar === '"';
  const kind = isDouble ? "double" : "single";
  const findClose = isDouble ? findClosingDoubleQuote : findClosingSingleQuote;

  let acc = initialTrimmed.slice(1);
  let escapedBreak = isDouble && acc.endsWith("\\") && !isEscaped(acc, acc.length - 1);
  if (escapedBreak) {
    acc = acc.slice(0, -1);
  }

  let i = startIdx + 1;
  let blankCount = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      blankCount++;
      i++;
      continue;
    }
    if (hasLeadingTab(line)) {
      throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${i + 1}`);
    }
    const ind = getIndent(line);
    if (ind <= baseIndent) {
      throw new Error(`Unclosed ${kind}-quoted YAML scalar starting at YAML line ${startIdx + 1}`);
    }

    const trimmedLeft = line.slice(ind);
    const closeIdx = findClose(trimmedLeft, -1);

    if (escapedBreak) {
      // Escaped trailing backslash joins next line directly without inserting whitespace
      escapedBreak = false;
      blankCount = 0;
    } else if (blankCount > 0) {
      acc += "\n".repeat(blankCount);
      blankCount = 0;
    } else {
      acc += " ";
    }

    if (closeIdx !== -1) {
      const before = trimmedLeft.slice(0, closeIdx);
      const after = trimmedLeft.slice(closeIdx + 1);
      assertValidTrailingAfterQuote(after, kind);
      acc += before;
      const value = isDouble ? unescapeDoubleQuoted(acc) : acc.replace(/''/g, "'");
      return { value, nextIndex: i + 1 };
    }

    let chunk = trimmedLeft.trimEnd();
    if (isDouble && chunk.endsWith("\\") && !isEscaped(chunk, chunk.length - 1)) {
      escapedBreak = true;
      chunk = chunk.slice(0, -1);
    }
    acc += chunk;
    i++;
  }

  throw new Error(`Unclosed ${kind}-quoted YAML scalar starting at YAML line ${startIdx + 1}`);
}

const MAPPING_LINE_RE = /^([A-Za-z0-9_.-]+|"[^"]+"|'[^']+')\s*:(?:[ \t]+(.*)|[ \t]*)$/;

function parsePlainScalarFrom(lines, startLineIdx, baseIndent, initialRaw) {
  const firstMeta = stripInlineCommentWithMeta(initialRaw);
  let combined = firstMeta.text.trim();
  if (firstMeta.hadComment) {
    return { value: parseYamlScalar(combined), nextIndex: startLineIdx + 1 };
  }

  let j = startLineIdx + 1;
  let blankCount = 0;
  let consumedTo = startLineIdx;

  while (j < lines.length) {
    const nl = lines[j];
    if (nl.trim() === "") {
      blankCount++;
      j++;
      continue;
    }
    if (nl.trim().startsWith("#")) break;
    if (hasLeadingTab(nl)) {
      throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${j + 1}`);
    }
    const nInd = getIndent(nl);
    if (nInd <= baseIndent) break;

    const contMeta = stripInlineCommentWithMeta(nl.slice(nInd));
    const contText = contMeta.text.trim();
    if (contText === "") break;

    if (blankCount > 0) {
      combined += "\n".repeat(blankCount);
      blankCount = 0;
    } else {
      combined += " ";
    }
    combined += contText;
    consumedTo = j;
    j++;
    if (contMeta.hadComment) break;
  }

  return { value: parseYamlScalar(combined), nextIndex: consumedTo + 1 };
}

function parseFlowCollection(lines, startLineIdx, baseIndent, firstRaw) {
  const firstPart = String(firstRaw || "").trimStart();
  const kind = firstPart.startsWith("[") ? "array" : "map";
  let acc = "";
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let expectScalarStart = true;

  function scanLine(text) {
    for (let k = 0; k < text.length; k++) {
      const ch = text[k];
      if (inSingle) {
        if (ch === "'") {
          if (text[k + 1] === "'") {
            acc += "''";
            k++;
            continue;
          }
          inSingle = false;
          expectScalarStart = false;
        }
        acc += ch;
        continue;
      }
      if (inDouble) {
        if (ch === '"' && !isEscaped(text, k)) {
          inDouble = false;
          expectScalarStart = false;
        }
        acc += ch;
        continue;
      }
      if (ch === "#" && (k === 0 || /\s/.test(text[k - 1]))) {
        break;
      }
      if (ch === " " || ch === "\t") {
        acc += ch;
        continue;
      }
      if (ch === "'" && expectScalarStart) {
        inSingle = true;
        expectScalarStart = false;
        acc += ch;
        continue;
      }
      if (ch === '"' && expectScalarStart) {
        inDouble = true;
        expectScalarStart = false;
        acc += ch;
        continue;
      }
      if (ch === "[" || ch === "{") {
        depth++;
        expectScalarStart = true;
        acc += ch;
        continue;
      }
      if (ch === "]" || ch === "}") {
        depth--;
        expectScalarStart = false;
        acc += ch;
        if (depth < 0) {
          throw new Error(`Invalid YAML flow collection: ${firstPart.trim()}`);
        }
        if (depth === 0) {
          const rest = text.slice(k + 1);
          if (rest.trim() !== "" && !/^\s+#/.test(rest)) {
            throw new Error(
              `YAML syntax error: unexpected trailing content after closing flow ${kind}: ${rest.trim()}`
            );
          }
          return true;
        }
        continue;
      }
      if (ch === "," || ch === ":") {
        expectScalarStart = true;
        acc += ch;
        continue;
      }
      expectScalarStart = false;
      acc += ch;
    }
    return false;
  }

  if (scanLine(firstPart)) {
    return { value: parseYamlScalar(acc.trim()), nextIndex: startLineIdx + 1 };
  }

  let j = startLineIdx + 1;
  while (j < lines.length) {
    const nl = lines[j];
    if (!inSingle && !inDouble && (nl.trim() === "" || nl.trim().startsWith("#"))) {
      j++;
      continue;
    }
    if (hasLeadingTab(nl)) {
      throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${j + 1}`);
    }
    const nInd = getIndent(nl);
    const trimmed = nl.slice(nInd);
    if (nInd < baseIndent) break;
    if (nInd === baseIndent && baseIndent > 0 && !trimmed.startsWith("]") && !trimmed.startsWith("}")) {
      break;
    }
    acc += " ";
    if (scanLine(trimmed)) {
      return { value: parseYamlScalar(acc.trim()), nextIndex: j + 1 };
    }
    j++;
  }

  throw new Error(`Unclosed YAML inline ${kind}: ${stripInlineComment(firstPart).trim()}`);
}

function parseYamlBlock(lines, startIdx, minIndent) {
  let peek = startIdx;
  while (peek < lines.length && (lines[peek].trim() === "" || lines[peek].trim().startsWith("#"))) {
    peek++;
  }
  if (peek >= lines.length) {
    return { value: null, nextIndex: peek, keys: [], duplicateKeys: [] };
  }
  if (hasLeadingTab(lines[peek])) {
    throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${peek + 1}`);
  }
  if (getIndent(lines[peek]) < minIndent) {
    return { value: null, nextIndex: peek, keys: [], duplicateKeys: [] };
  }

  const baseIndent = getIndent(lines[peek]);
  const firstTrim = lines[peek].trim();

  if (isSeqStart(firstTrim)) {
    const arr = [];
    const duplicateKeys = [];
    let i = peek;
    while (i < lines.length) {
      const line = lines[i];
      if (line.trim() === "" || line.trim().startsWith("#")) {
        i++;
        continue;
      }
      if (hasLeadingTab(line)) {
        throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${i + 1}`);
      }
      const ind = getIndent(line);
      if (ind < baseIndent) break;
      if (ind > baseIndent) {
        throw new Error(`YAML indentation error in list at YAML line ${i + 1}: "${line}"`);
      }
      const trimmed = line.slice(ind);
      if (!isSeqStart(trimmed)) break;

      const rest = trimmed.length > 1 ? trimmed.slice(1).trimStart() : "";
      if (rest.trim() === "") {
        const nested = parseYamlBlock(lines, i + 1, baseIndent + 1);
        for (const dk of nested.duplicateKeys || []) {
          duplicateKeys.push(`[${arr.length}].${dk}`);
        }
        arr.push(nested.value);
        i = nested.nextIndex;
      } else if (MAPPING_LINE_RE.test(rest.trim())) {
        const synthetic = [" ".repeat(baseIndent + 2) + rest.trim()];
        let j = i + 1;
        while (j < lines.length) {
          if (lines[j].trim() === "" || lines[j].trim().startsWith("#")) {
            synthetic.push(lines[j]);
            j++;
            continue;
          }
          if (hasLeadingTab(lines[j])) {
            throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${j + 1}`);
          }
          if (getIndent(lines[j]) <= baseIndent) break;
          synthetic.push(lines[j]);
          j++;
        }
        const nested = parseYamlBlock(synthetic, 0, baseIndent + 2);
        for (const dk of nested.duplicateKeys || []) {
          duplicateKeys.push(`[${arr.length}].${dk}`);
        }
        arr.push(nested.value);
        i = j;
      } else {
        arr.push(parseYamlScalar(rest));
        i++;
      }
    }
    return { value: arr, nextIndex: i, keys: [], duplicateKeys };
  }

  // Mapping block
  const obj = {};
  const keys = [];
  const seen = new Set();
  const duplicateKeys = [];
  let i = peek;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "" || line.trim().startsWith("#")) {
      i++;
      continue;
    }
    if (hasLeadingTab(line)) {
      throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${i + 1}`);
    }
    const ind = getIndent(line);
    if (ind < baseIndent) break;
    if (ind > baseIndent) {
      throw new Error(`YAML unexpected indentation at YAML line ${i + 1}: "${line}"`);
    }

    const content = line.slice(ind);
    const colonMatch = content.match(MAPPING_LINE_RE);
    if (!colonMatch) {
      throw new Error(`YAML syntax error at YAML line ${i + 1}: expected key: value, got "${content}"`);
    }

    let key = colonMatch[1];
    if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
      key = key.slice(1, -1);
    }
    const rawVal = colonMatch[2] || "";
    const rawValTrim = rawVal.trim();
    const valMeta = stripInlineCommentWithMeta(rawVal);
    const valTrim = valMeta.text.trim();

    if (seen.has(key)) {
      duplicateKeys.push(key);
    } else {
      seen.add(key);
      keys.push(key);
    }

    if (valTrim.startsWith("|") || valTrim.startsWith(">")) {
      const hdr = valTrim.match(/^([|>])(?:([1-9])([+-]?)|([+-]?)([1-9]?))$/);
      if (!hdr) {
        throw new Error(`YAML syntax error at YAML line ${i + 1}: invalid block scalar header "${valTrim}"`);
      }
      const style = hdr[1];
      const indentHint = hdr[2] ? Number(hdr[2]) : hdr[5] ? Number(hdr[5]) : null;
      const chomp = hdr[3] || hdr[4] || "";
      const blk = parseBlockScalar(lines, i + 1, baseIndent, { style, indentHint, chomp });
      obj[key] = blk.value;
      i = blk.nextIndex;
    } else if (valTrim === "") {
      let next = i + 1;
      while (next < lines.length && (lines[next].trim() === "" || lines[next].trim().startsWith("#"))) {
        next++;
      }
      if (next < lines.length && hasLeadingTab(lines[next])) {
        throw new Error(`YAML syntax error: tab indentation not allowed at YAML line ${next + 1}`);
      }
      if (next < lines.length && getIndent(lines[next]) > baseIndent) {
        const nextInd = getIndent(lines[next]);
        const nextContent = lines[next].slice(nextInd);
        const nextTrim = nextContent.trim();
        if (isSeqStart(nextTrim) || MAPPING_LINE_RE.test(nextContent)) {
          const nested = parseYamlBlock(lines, next, baseIndent + 1);
          for (const dk of nested.duplicateKeys || []) {
            duplicateKeys.push(`${key}.${dk}`);
          }
          obj[key] = nested.value;
          i = nested.nextIndex;
        } else if (nextTrim.startsWith('"')) {
          if (findClosingDoubleQuote(nextTrim, 0) === -1) {
            const mq = parseMultilineQuotedScalar(lines, next, baseIndent, nextTrim, '"');
            obj[key] = mq.value;
            i = mq.nextIndex;
          } else {
            obj[key] = parseYamlScalar(nextContent);
            i = next + 1;
          }
        } else if (nextTrim.startsWith("'")) {
          if (findClosingSingleQuote(nextTrim, 0) === -1) {
            const mq = parseMultilineQuotedScalar(lines, next, baseIndent, nextTrim, "'");
            obj[key] = mq.value;
            i = mq.nextIndex;
          } else {
            obj[key] = parseYamlScalar(nextContent);
            i = next + 1;
          }
        } else if (nextTrim.startsWith("[") || nextTrim.startsWith("{")) {
          const fc = parseFlowCollection(lines, next, baseIndent, nextContent);
          obj[key] = fc.value;
          i = fc.nextIndex;
        } else {
          const ps = parsePlainScalarFrom(lines, next, baseIndent, nextContent);
          obj[key] = ps.value;
          i = ps.nextIndex;
        }
      } else if (next < lines.length && getIndent(lines[next]) === baseIndent && isSeqStart(lines[next].trim())) {
        // YAML 1.2 zero-indent block sequence under a mapping key (e.g. tools:\n- Read\n- Grep)
        const nested = parseYamlBlock(lines, next, baseIndent);
        for (const dk of nested.duplicateKeys || []) {
          duplicateKeys.push(`${key}.${dk}`);
        }
        obj[key] = nested.value;
        i = nested.nextIndex;
      } else {
        obj[key] = null;
        i++;
      }
    } else if (rawValTrim.startsWith('"') && findClosingDoubleQuote(rawValTrim, 0) === -1) {
      const mq = parseMultilineQuotedScalar(lines, i, baseIndent, rawValTrim, '"');
      obj[key] = mq.value;
      i = mq.nextIndex;
    } else if (rawValTrim.startsWith("'") && findClosingSingleQuote(rawValTrim, 0) === -1) {
      const mq = parseMultilineQuotedScalar(lines, i, baseIndent, rawValTrim, "'");
      obj[key] = mq.value;
      i = mq.nextIndex;
    } else if (rawValTrim.startsWith("[") || rawValTrim.startsWith("{")) {
      const fc = parseFlowCollection(lines, i, baseIndent, rawVal);
      obj[key] = fc.value;
      i = fc.nextIndex;
    } else if (
      !valMeta.hadComment &&
      !rawValTrim.startsWith('"') &&
      !rawValTrim.startsWith("'")
    ) {
      const ps = parsePlainScalarFrom(lines, i, baseIndent, rawVal);
      obj[key] = ps.value;
      i = ps.nextIndex;
    } else {
      obj[key] = parseYamlScalar(rawVal);
      i++;
    }
  }

  return { value: obj, nextIndex: i, keys, duplicateKeys };
}

/**
 * Strict line-1 YAML frontmatter parser for SKILL.md and agent .md files.
 * Enforces '---' strictly on line 1 (no BOM, no leading blank line) and closing '---'.
 */
function parseFrontmatter(mdText) {
  if (typeof mdText !== "string") {
    throw new Error("Frontmatter input must be a string");
  }
  if (mdText.charCodeAt(0) === 0xfeff) {
    throw new Error("Frontmatter error: UTF-8 BOM found before opening '---' on line 1");
  }

  const allLines = mdText.split(/\r?\n/);
  if (allLines[0] !== "---") {
    throw new Error(
      `Frontmatter error: opening '---' must be strictly on line 1 (found: ${JSON.stringify(allLines[0])})`
    );
  }

  let closeIdx = -1;
  for (let i = 1; i < allLines.length; i++) {
    if (allLines[i] === "---") {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) {
    throw new Error("Frontmatter error: missing closing '---' delimiter");
  }

  const yamlLines = allLines.slice(1, closeIdx);
  const rawYaml = yamlLines.join("\n");
  const parsed = parseYamlBlock(yamlLines, 0, 0);

  if (parsed.value === null || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    throw new Error("Frontmatter error: top-level YAML must be a mapping");
  }

  const bodyRawLines = allLines.slice(closeIdx + 1);
  const body = bodyRawLines.join("\n");
  const bodyLineCount = countLines(body);
  const bodyLines = bodyLineCount === 0 ? [] : body.replace(/\r?\n$/, "").split(/\r?\n/);
  const totalLines = countLines(mdText);
  const estTokens = estimateTokens(body);

  return {
    ok: true,
    rawYaml,
    raw: rawYaml,
    data: parsed.value,
    keys: parsed.keys,
    duplicateKeys: parsed.duplicateKeys,
    body,
    bodyLines,
    bodyLineCount,
    totalLines,
    estTokens,
  };
}

/**
 * Strict standalone skill (claude.ai / Desktop / Skills API open-spec 6-key) frontmatter & body assertion.
 */
function assertStandaloneSkillFrontmatter(mdText, expectedFolderName) {
  const fm = parseFrontmatter(mdText);
  if (fm.duplicateKeys.length > 0) {
    throw new Error(`Standalone SKILL.md has duplicate frontmatter keys: ${fm.duplicateKeys.join(", ")}`);
  }

  const extraKeys = fm.keys.filter((k) => !STANDALONE_ALLOWED_KEYS.has(k));
  if (extraKeys.length > 0) {
    throw new Error(
      `Standalone SKILL.md has unexpected frontmatter key(s): ${extraKeys.join(", ")} (only allowed: ${Array.from(STANDALONE_ALLOWED_KEYS).join(", ")})`
    );
  }

  const data = fm.data;
  if (typeof data.name !== "string" || data.name.length < 1 || data.name.length > 64) {
    throw new Error(`Standalone SKILL.md invalid name: ${JSON.stringify(data.name)} (must be 1..64 chars)`);
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(data.name)) {
    throw new Error(`Standalone SKILL.md name "${data.name}" must match /^[a-z0-9]+(-[a-z0-9]+)*$/`);
  }
  if (/claude|anthropic/i.test(data.name)) {
    throw new Error(`Standalone SKILL.md name "${data.name}" must not contain reserved words "claude" or "anthropic"`);
  }
  if (/[\u200B-\u200F\u202A-\u202E\uFEFF<>]/.test(data.name)) {
    throw new Error(`Standalone SKILL.md name "${data.name}" contains forbidden XML or hidden Unicode chars`);
  }
  if (expectedFolderName && data.name !== expectedFolderName) {
    throw new Error(
      `Standalone SKILL.md name "${data.name}" must match enclosing folder "${expectedFolderName}"`
    );
  }

  if (typeof data.description !== "string" || data.description.length < 1 || data.description.length > 200) {
    throw new Error(
      `Standalone SKILL.md description length ${typeof data.description === "string" ? data.description.length : "non-string"} out of bounds (must be 1..200 chars)`
    );
  }
  if (/[<>]/.test(data.description)) {
    throw new Error(`Standalone SKILL.md description must not contain '<' or '>': ${data.description}`);
  }

  if (data.compatibility !== undefined) {
    if (typeof data.compatibility !== "string" || data.compatibility.length > 500) {
      throw new Error("Standalone SKILL.md compatibility must be a string <= 500 chars");
    }
  }

  if (data.metadata !== undefined) {
    if (!data.metadata || typeof data.metadata !== "object" || Array.isArray(data.metadata)) {
      throw new Error("Standalone SKILL.md metadata must be a flat string->string object");
    }
    for (const [mk, mv] of Object.entries(data.metadata)) {
      if (typeof mv !== "string") {
        throw new Error(`Standalone SKILL.md metadata.${mk} must be a string (got ${typeof mv})`);
      }
    }
  }

  if (data["allowed-tools"] !== undefined) {
    if (typeof data["allowed-tools"] !== "string") {
      throw new Error(
        `Standalone SKILL.md allowed-tools must be a space-separated string, not ${Array.isArray(data["allowed-tools"]) ? "array" : typeof data["allowed-tools"]}`
      );
    }
  }

  if (fm.bodyLineCount >= 500) {
    throw new Error(`Standalone SKILL.md body has ${fm.bodyLineCount} lines (must be < 500)`);
  }
  if (fm.estTokens >= 5000) {
    throw new Error(`Standalone SKILL.md body has ~${fm.estTokens} tokens (must be < 5000)`);
  }

  return fm;
}

function validateStandaloneSkill(skillDir) {
  if (!fs.existsSync(skillDir) || !fs.statSync(skillDir).isDirectory()) {
    throw new Error(`Skill directory does not exist: ${skillDir}`);
  }
  const entries = fs.readdirSync(skillDir);
  if (!entries.includes("SKILL.md")) {
    throw new Error(`Exact uppercase "SKILL.md" not found in ${skillDir} (found: ${entries.join(", ")})`);
  }
  const raw = fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8");
  const folderName = path.basename(skillDir);
  return assertStandaloneSkillFrontmatter(raw, folderName);
}

/**
 * Claude Code plugin skill (20-key schema + 1,536-char listing budget + <500 lines / <5000 tokens).
 */
function assertPluginSkillFrontmatter(mdText, opts = {}) {
  const fm = parseFrontmatter(mdText);
  if (fm.duplicateKeys.length > 0) {
    throw new Error(`Plugin SKILL.md has duplicate frontmatter keys: ${fm.duplicateKeys.join(", ")}`);
  }
  const extraKeys = fm.keys.filter((k) => !PLUGIN_SKILL_ALLOWED_KEYS.has(k));
  if (extraKeys.length > 0) {
    throw new Error(
      `Plugin SKILL.md has invalid frontmatter key(s): ${extraKeys.join(", ")}`
    );
  }
  const data = fm.data;
  if (typeof data.name !== "string" || !data.name.trim()) {
    throw new Error("Plugin SKILL.md missing valid name");
  }
  if (opts.expectedName && data.name !== opts.expectedName) {
    throw new Error(`Plugin SKILL.md name "${data.name}" !== expected "${opts.expectedName}"`);
  }
  if (typeof data.description !== "string" || !data.description.trim()) {
    throw new Error("Plugin SKILL.md missing non-empty description");
  }
  const whenLen = typeof data.when_to_use === "string" ? data.when_to_use.length : 0;
  const combinedLen = data.description.length + whenLen;
  if (combinedLen > 1536) {
    throw new Error(
      `Plugin SKILL.md description + when_to_use length is ${combinedLen} (exceeds 1536-char Claude Code listing cap)`
    );
  }
  if (fm.bodyLineCount >= 500) {
    throw new Error(`Plugin SKILL.md body has ${fm.bodyLineCount} lines (must be < 500)`);
  }
  if (fm.estTokens >= 5000) {
    throw new Error(`Plugin SKILL.md body has ~${fm.estTokens} tokens (must be < 5000)`);
  }
  return fm;
}

function validatePluginSkill(skillDir, opts = {}) {
  if (!fs.existsSync(skillDir) || !fs.statSync(skillDir).isDirectory()) {
    throw new Error(`Plugin skill directory does not exist: ${skillDir}`);
  }
  const entries = fs.readdirSync(skillDir);
  if (!entries.includes("SKILL.md")) {
    throw new Error(`Exact uppercase "SKILL.md" not found in ${skillDir}`);
  }
  const raw = fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8");
  return assertPluginSkillFrontmatter(raw, {
    expectedName: opts.expectedName || path.basename(skillDir),
    ...opts,
  });
}

/**
 * Validate a Claude Code camelCase subagent .md file.
 */
function validateAgentFile(agentPath) {
  if (!fs.existsSync(agentPath)) {
    throw new Error(`Agent file does not exist: ${agentPath}`);
  }
  const raw = fs.readFileSync(agentPath, "utf8");
  const fm = parseFrontmatter(raw);
  if (fm.duplicateKeys.length > 0) {
    throw new Error(`Agent ${agentPath} has duplicate keys: ${fm.duplicateKeys.join(", ")}`);
  }
  for (const k of fm.keys) {
    if (k.includes("_")) {
      throw new Error(`Agent ${agentPath} has snake_case key "${k}" (must use camelCase)`);
    }
    if (!AGENT_ALLOWED_KEYS.has(k)) {
      throw new Error(`Agent ${agentPath} has invalid frontmatter key "${k}"`);
    }
  }
  const expectedName = path.basename(agentPath, ".md");
  if (fm.data.name !== expectedName) {
    throw new Error(
      `Agent ${agentPath} frontmatter name "${fm.data.name}" !== filename "${expectedName}"`
    );
  }
  if (typeof fm.data.description !== "string" || !fm.data.description.trim()) {
    throw new Error(`Agent ${agentPath} missing non-empty description`);
  }
  if (!VALID_AGENT_MODELS.has(fm.data.model)) {
    throw new Error(
      `Agent ${agentPath} invalid model "${fm.data.model}" (allowed: ${Array.from(VALID_AGENT_MODELS).join(", ")})`
    );
  }
  if (!VALID_EFFORTS.has(fm.data.effort)) {
    throw new Error(
      `Agent ${agentPath} invalid effort "${fm.data.effort}" (allowed: ${Array.from(VALID_EFFORTS).join(", ")})`
    );
  }
  if (fm.data.model === "haiku") {
    const w = fm.data.autoCompactWindow;
    if (typeof w !== "number" || !Number.isInteger(w) || w < 100000) {
      throw new Error(
        `Haiku agent ${agentPath} must set integer autoCompactWindow >= 100000 (got ${JSON.stringify(w)})`
      );
    }
  }
  return fm;
}

/**
 * Normalize agent tools / disallowedTools field (accepts comma-separated string or array of strings).
 */
function parseToolList(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
  if (typeof val === "string") {
    return val
      .split(/[,\s]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Non-vacuous read-only check for Claude Code subagent frontmatter:
 * omitting BOTH tools and disallowedTools inherits all tools (including Edit/Write).
 */
function assertAgentReadOnly(fm, label) {
  const tools = parseToolList(fm && fm.data && fm.data.tools);
  const disallowed = parseToolList(fm && fm.data && fm.data.disallowedTools);
  const restrictedAllowlist =
    tools.length > 0 && !tools.includes("Edit") && !tools.includes("Write");
  const explicitDisallowed =
    disallowed.includes("Edit") && disallowed.includes("Write");
  if (!restrictedAllowlist && !explicitDisallowed) {
    throw new Error(
      `${label} must explicitly restrict tools (non-empty tools excluding Edit & Write) or list Edit & Write in disallowedTools`
    );
  }
  return true;
}

let CRC32_TABLE = null;
function crc32Fallback(buf) {
  if (!CRC32_TABLE) {
    CRC32_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      CRC32_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function computeCrc32(buf) {
  if (typeof zlib.crc32 === "function") {
    return zlib.crc32(buf) >>> 0;
  }
  return crc32Fallback(buf);
}

function normalizeZipEntryName(rawName) {
  let n = String(rawName || "").replace(/\\/g, "/");
  while (n.startsWith("./")) n = n.slice(2);
  n = n.replace(/\/{2,}/g, "/");
  while (n.includes("/./")) n = n.replace(/\/\.\//g, "/");
  n = n.replace(/\/\.$/, "");
  return n;
}

/**
 * Pure-Node binary ZIP archive reader (EOCD + Central Directory + Local File Header + STORE/DEFLATE + CRC32).
 */
function readZipArchive(zipPath) {
  if (!fs.existsSync(zipPath)) {
    throw new Error(`ZIP archive does not exist: ${zipPath}`);
  }
  const buf = fs.readFileSync(zipPath);
  if (buf.length < 22) {
    throw new Error(`Invalid ZIP archive (too small: ${buf.length} bytes): ${zipPath}`);
  }

  // Locate End of Central Directory (0x06054b50) scanning backwards from end
  const minEocd = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let pos = buf.length - 22; pos >= minEocd; pos--) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buf.length) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw new Error(`Invalid ZIP archive: End-of-Central-Directory signature not found in ${zipPath}`);
  }

  const diskNum = buf.readUInt16LE(eocdOffset + 4);
  const cdDisk = buf.readUInt16LE(eocdOffset + 6);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (diskNum !== 0 || cdDisk !== 0) {
    throw new Error("Multi-disk ZIP archives are not supported");
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error("ZIP central directory extends past EOCD");
  }

  const entries = [];
  const entryMap = new Map();
  const seenNormalized = new Set();
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > buf.length) {
      throw new Error(`Truncated central directory entry #${i}`);
    }
    const sig = buf.readUInt32LE(ptr);
    if (sig !== 0x02014b50) {
      throw new Error(`Bad central directory signature 0x${sig.toString(16)} at entry #${i}`);
    }

    const method = buf.readUInt16LE(ptr + 10);
    const crc32 = buf.readUInt32LE(ptr + 16);
    const compressedSize = buf.readUInt32LE(ptr + 20);
    const uncompressedSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);

    const nameStart = ptr + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd + extraLen + commentLen > buf.length) {
      throw new Error(`Truncated central directory metadata at entry #${i}`);
    }
    const name = buf.toString("utf8", nameStart, nameEnd);
    ptr = nameEnd + extraLen + commentLen;

    const normName = normalizeZipEntryName(name);
    if (seenNormalized.has(normName)) {
      throw new Error(`ZIP contains duplicate entry path "${name}" (normalized: "${normName}")`);
    }
    seenNormalized.add(normName);

    // Validate local file header & decompress payload
    if (localHeaderOffset + 30 > buf.length) {
      throw new Error(`Local header out of bounds for "${name}"`);
    }
    const localSig = buf.readUInt32LE(localHeaderOffset);
    if (localSig !== 0x04034b50) {
      throw new Error(`Bad local file header signature for "${name}"`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const localNameStart = localHeaderOffset + 30;
    const localNameEnd = localNameStart + localNameLen;
    if (localNameEnd + localExtraLen > buf.length) {
      throw new Error(`Truncated local file header metadata for "${name}"`);
    }
    const localName = buf.toString("utf8", localNameStart, localNameEnd);
    if (localName !== name) {
      throw new Error(
        `ZIP local file header filename mismatch: CD="${name}", LFH="${localName}"`
      );
    }
    const dataStart = localNameEnd + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) {
      throw new Error(`Compressed data out of bounds for "${name}"`);
    }
    const rawSlice = buf.subarray(dataStart, dataEnd);

    let data;
    if (method === 0) {
      data = Buffer.from(rawSlice);
    } else if (method === 8) {
      data = zlib.inflateRawSync(rawSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${name}"`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error(
        `ZIP size mismatch for "${name}": header says ${uncompressedSize}, decompressed ${data.length}`
      );
    }

    const actualCrc = computeCrc32(data);
    if (actualCrc !== crc32 >>> 0) {
      throw new Error(
        `ZIP CRC-32 mismatch for "${name}": expected 0x${crc32.toString(16)}, got 0x${actualCrc.toString(16)}`
      );
    }

    const isDir = name.endsWith("/");
    const entry = {
      name,
      normName,
      isDir,
      method,
      crc32,
      compressedSize,
      uncompressedSize,
      data,
    };
    entries.push(entry);
    entryMap.set(name, entry);
  }

  const files = entries.filter((e) => !e.isDir);
  const totalUncompressedBytes = files.reduce((acc, e) => acc + e.uncompressedSize, 0);
  const topLevelDirs = new Set();
  let hasLooseRootFiles = false;
  const junkFiles = [];
  const traversalEntries = [];
  const backslashEntries = [];

  for (const e of entries) {
    if (e.name.includes("\\")) {
      backslashEntries.push(e.name);
    }
    if (
      e.name.startsWith("/") ||
      e.name.startsWith("\\") ||
      /^[A-Za-z]:/.test(e.name) ||
      e.name.split(/[\\/]/).includes("..")
    ) {
      traversalEntries.push(e.name);
    }
    if (ZIP_JUNK_RE.test(e.name) || ZIP_JUNK_RE.test(e.normName)) {
      junkFiles.push(e.name);
    }
    const slashIdx = e.name.indexOf("/");
    if (slashIdx === -1) {
      if (!e.isDir) hasLooseRootFiles = true;
    } else {
      topLevelDirs.add(e.name.slice(0, slashIdx));
    }
  }

  return {
    entries,
    files,
    fileCount: files.length,
    totalUncompressedBytes,
    topLevelDirs: Array.from(topLevelDirs),
    hasLooseRootFiles,
    junkFiles,
    traversalEntries,
    backslashEntries,
    getEntry(name) {
      return entryMap.get(name) || null;
    },
    readBuffer(name) {
      const e = entryMap.get(name);
      if (!e) throw new Error(`Entry "${name}" not found in ZIP`);
      return e.data;
    },
    readText(name) {
      return this.readBuffer(name).toString("utf8");
    },
    extractTo(destDir) {
      if (traversalEntries.length > 0) {
        throw new Error(`Refusing to extract ZIP with path traversal entries: ${traversalEntries.join(", ")}`);
      }
      const absDest = path.resolve(destDir);
      fs.mkdirSync(absDest, { recursive: true });
      for (const e of entries) {
        const target = path.resolve(absDest, e.name);
        if (target !== absDest && !target.startsWith(absDest + path.sep)) {
          throw new Error(`ZIP entry escapes destination directory: ${e.name}`);
        }
        if (e.isDir) {
          fs.mkdirSync(target, { recursive: true });
        } else {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, e.data);
        }
      }
    },
  };
}

/**
 * Validate Anthropic skill upload ZIP structure invariants.
 */
function assertSkillZipStructure(zip, expectedRootDir = "model-router") {
  if (zip.traversalEntries.length > 0) {
    throw new Error(`ZIP contains path traversal entries: ${zip.traversalEntries.join(", ")}`);
  }
  if (zip.junkFiles.length > 0) {
    throw new Error(`ZIP contains forbidden junk entries: ${zip.junkFiles.join(", ")}`);
  }
  if (zip.backslashEntries && zip.backslashEntries.length > 0) {
    throw new Error(
      `ZIP contains non-POSIX backslash path separator(s): ${zip.backslashEntries.join(", ")}`
    );
  }
  if (zip.hasLooseRootFiles) {
    throw new Error(
      `ZIP contains loose files at archive root instead of inside "${expectedRootDir}/"`
    );
  }
  if (zip.topLevelDirs.length !== 1 || zip.topLevelDirs[0] !== expectedRootDir) {
    throw new Error(
      `ZIP must have single root directory "${expectedRootDir}/" (found: ${JSON.stringify(zip.topLevelDirs)})`
    );
  }
  const skillEntry = `${expectedRootDir}/SKILL.md`;
  if (!zip.getEntry(skillEntry)) {
    throw new Error(`ZIP missing required exact entry "${skillEntry}"`);
  }
  if (zip.fileCount < 1 || zip.fileCount > 200) {
    throw new Error(`ZIP file count ${zip.fileCount} out of bounds (must be 1..200)`);
  }
  const maxBytes = 30 * 1024 * 1024;
  if (zip.totalUncompressedBytes <= 0 || zip.totalUncompressedBytes > maxBytes) {
    throw new Error(
      `ZIP total uncompressed bytes ${zip.totalUncompressedBytes} out of bounds (must be 1..${maxBytes})`
    );
  }
  return true;
}

/**
 * Pure-Node ZIP builder supporting both STORE (compress: false) and DEFLATE (compress: true)
 * for --self-test synthetic archive verification.
 */
function buildTestZip(entries, outPath) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of entries) {
    const nameBuf = Buffer.from(item.name, "utf8");
    const rawBuf = Buffer.isBuffer(item.content)
      ? item.content
      : Buffer.from(String(item.content ?? ""), "utf8");
    const useDeflate = item.compress !== false;
    const method = useDeflate ? 8 : 0;
    const compBuf = useDeflate ? zlib.deflateRawSync(rawBuf, { level: 1 }) : rawBuf;
    const crc = computeCrc32(rawBuf);

    // Local file header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0, 6); // flags
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10); // mod time
    lfh.writeUInt16LE(0, 12); // mod date
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, compBuf);

    // Central directory header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0, 8); // flags
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    cdParts.push(cdh, nameBuf);
    offset += 30 + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const full = Buffer.concat([...localParts, cdBuf, eocd]);
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, full);
  }
  return full;
}

/**
 * Extract normalized https:// URLs from markdown text (e.g. evidence/sources.md).
 */
function extractUrls(markdownText) {
  if (!markdownText || typeof markdownText !== "string") return [];
  const matches = markdownText.match(/https?:\/\/[^\s)>"'`\]]+/g) || [];
  const cleaned = matches.map((u) => u.replace(/[.,;:]+$/, ""));
  return Array.from(new Set(cleaned));
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function lineMatchesSourceId(line, rawSource) {
  const low = line.toLowerCase();
  const needle = rawSource.toLowerCase();
  const slugNeedle = needle.replace(/[_\s]+/g, "-");
  const spaceNeedle = needle.replace(/[-_]+/g, " ");
  const variants = Array.from(new Set([needle, slugNeedle, spaceNeedle])).filter(Boolean);

  for (const val of variants) {
    if (val.length < 2) {
      const esc = escapeRegExp(val);
      const re = new RegExp(
        `(?:\`${esc}\`|\\*\\*${esc}\\*\\*|^\\s*#+\\s+${esc}(?:$|[^a-z0-9_-])|^\\s*\\|\\s*\`?${esc}\`?\\s*\\||(?:source|id)\\s*[:=]\\s*\`?${esc}\`?(?:$|[^a-z0-9_-]))`,
        "i"
      );
      if (re.test(line)) return true;
    } else if (val.length < 4) {
      const re = new RegExp(`(^|[^a-z0-9_-])${escapeRegExp(val)}($|[^a-z0-9_-])`, "i");
      if (re.test(line)) return true;
    } else {
      if (low.includes(val)) return true;
    }
  }
  return false;
}

const HTTPS_URL_RE = /https:\/\/[^\s)>"'`\]]+/;

/**
 * Check whether a CSV `source` identifier resolves to an https:// URL inside sources.md.
 * Table-isolated (no cross-row bleed), heading-section-aware, and short-ID word-boundary safe.
 */
function sourceResolvesInSourcesMd(sourceVal, sourcesMdText) {
  const src = String(sourceVal || "").trim();
  if (!src || typeof sourcesMdText !== "string") return false;
  if (src.startsWith("https://")) {
    return sourcesMdText.includes(src);
  }
  const lines = sourcesMdText.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    if (!lineMatchesSourceId(lines[i], src)) continue;

    // 1. Same-line URL (covers Markdown tables cleanly without cross-row bleed)
    if (HTTPS_URL_RE.test(lines[i])) return true;

    // Table rows must carry their URL on the same row — never borrow from adjacent rows
    if (/^\s*\|/.test(lines[i])) continue;

    // 2. Heading line: scan entire section forward until the next heading or HR
    if (/^\s*#+\s/.test(lines[i])) {
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*#+\s/.test(lines[j]) || /^\s*---+\s*$/.test(lines[j])) break;
        if (HTTPS_URL_RE.test(lines[j])) return true;
      }
      continue;
    }

    // 3. Non-table, non-heading entry: scan +/-10 lines bounded by headings, HRs, or tables
    for (let j = i - 1; j >= Math.max(0, i - 10); j--) {
      if (/^\s*#+\s/.test(lines[j]) || /^\s*---+\s*$/.test(lines[j]) || /^\s*\|/.test(lines[j])) break;
      if (HTTPS_URL_RE.test(lines[j])) return true;
    }
    for (let j = i + 1; j <= Math.min(lines.length - 1, i + 10); j++) {
      if (/^\s*#+\s/.test(lines[j]) || /^\s*---+\s*$/.test(lines[j]) || /^\s*\|/.test(lines[j])) break;
      if (HTTPS_URL_RE.test(lines[j])) return true;
    }
  }
  return false;
}

/**
 * EOF-safe, heading-level-aware, code-fence-aware Markdown section extractor
 * (matches heading through next heading of equal or higher level outside fences, or EOF).
 */
function extractMarkdownSection(mdText, headingTextRegex) {
  if (typeof mdText !== "string") return null;
  const lines = mdText.split(/\r?\n/);
  let startIdx = -1;
  let startLevel = 0;
  let inFence = null;

  function updateFence(line) {
    const trimmed = line.trimStart();
    const fm = trimmed.match(/^(`{3,}|~{3,})/);
    if (!fm) return;
    const marker = fm[1];
    if (!inFence) {
      if (marker[0] === "`" && trimmed.slice(marker.length).includes("`")) return;
      inFence = { char: marker[0], len: marker.length };
    } else if (
      marker[0] === inFence.char &&
      marker.length >= inFence.len &&
      trimmed.slice(marker.length).trim() === ""
    ) {
      inFence = null;
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const wasInFence = Boolean(inFence);
    updateFence(lines[i]);
    if (wasInFence || inFence) continue;
    const m = lines[i].match(/^(#+)\s+(.*)$/);
    if (m && headingTextRegex.test(m[2].trim())) {
      startIdx = i;
      startLevel = m[1].length;
      break;
    }
  }
  if (startIdx === -1) return null;

  let endIdx = lines.length;
  inFence = null;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const wasInFence = Boolean(inFence);
    updateFence(lines[i]);
    if (wasInFence || inFence) continue;
    const hm = lines[i].match(/^(#+)\s+/);
    if (hm && hm[1].length <= startLevel) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join("\n");
}

module.exports = {
  CSV_EXPECTED_HEADER,
  VALID_GRADES,
  STANDALONE_ALLOWED_KEYS,
  PLUGIN_SKILL_ALLOWED_KEYS,
  CLAUDE_CODE_EXTENSION_KEYS,
  AGENT_ALLOWED_KEYS,
  VALID_AGENT_MODELS,
  VALID_EFFORTS,
  ZIP_JUNK_RE,
  OPUS_5_BIO_RE,
  parseCsv,
  assertCsvProvenance,
  estimateTokens,
  countLines,
  parseFrontmatter,
  assertStandaloneSkillFrontmatter,
  validateStandaloneSkill,
  assertPluginSkillFrontmatter,
  validatePluginSkill,
  validateAgentFile,
  parseToolList,
  assertAgentReadOnly,
  crc32Fallback,
  computeCrc32,
  readZipArchive,
  assertSkillZipStructure,
  buildTestZip,
  extractUrls,
  sourceResolvesInSourcesMd,
  extractMarkdownSection,
};
