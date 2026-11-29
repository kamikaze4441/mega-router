"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");

const DEFAULT_SANDBOX_ENTRIES = [
  "tools",
  "evidence",
  "plugins",
  "skill",
  "chat",
  ".claude-plugin",
  "README.md",
  "NOTICE.md",
  "LICENSE",
];

const ACTIVE_TEMP_DIRS = new Set();

function cleanupActiveTempDirs() {
  for (const dir of Array.from(ACTIVE_TEMP_DIRS)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {
      // Best-effort process-exit/signal fallback cleanup
    }
    ACTIVE_TEMP_DIRS.delete(dir);
  }
}

function registerExitCleanup() {
  if (registerExitCleanup._registered) return;
  registerExitCleanup._registered = true;
  process.on("exit", cleanupActiveTempDirs);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    const onSignal = () => {
      cleanupActiveTempDirs();
      process.removeListener(sig, onSignal);
      if (process.listenerCount(sig) === 0) {
        process.kill(process.pid, sig);
      }
    };
    process.on(sig, onSignal);
  }
}

registerExitCleanup();

function ensureOutsideRepo(dirPath) {
  const abs = path.resolve(dirPath);
  const absRepo = path.resolve(REPO_ROOT);
  const absTmp = path.resolve(os.tmpdir());
  if (abs === absRepo || abs.startsWith(absRepo + path.sep)) {
    throw new Error(`Safety violation: temp dir ${abs} must be outside REPO_ROOT (${absRepo})`);
  }
  if (abs !== absTmp && !abs.startsWith(absTmp + path.sep)) {
    throw new Error(`Safety violation: temp dir ${abs} must reside inside os.tmpdir() (${absTmp})`);
  }
  return abs;
}

function createTempDir(prefix = "mmr-e2e-") {
  const base = path.join(os.tmpdir(), prefix);
  const dir = ensureOutsideRepo(fs.mkdtempSync(base));
  ACTIVE_TEMP_DIRS.add(dir);

  const cleanup = () => {
    ACTIVE_TEMP_DIRS.delete(dir);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {
      // Ignore cleanup race
    }
  };

  return { dir, root: dir, cleanup };
}

function withTempDir(prefixOrFn, maybeFn) {
  const prefix = typeof prefixOrFn === "string" ? prefixOrFn : "mmr-e2e-";
  const fn = typeof prefixOrFn === "function" ? prefixOrFn : maybeFn;
  if (typeof fn !== "function") {
    throw new Error("withTempDir requires a callback function");
  }
  const tmp = createTempDir(prefix);
  try {
    return fn(tmp.dir);
  } finally {
    tmp.cleanup();
  }
}

function safeResolveInSandbox(sandboxRoot, relPath) {
  const absRoot = path.resolve(sandboxRoot);
  const absTarget = path.resolve(absRoot, relPath);
  if (absTarget !== absRoot && !absTarget.startsWith(absRoot + path.sep)) {
    throw new Error(`Sandbox escape refused: "${relPath}" resolves outside ${absRoot}`);
  }
  return absTarget;
}

/**
 * Create an isolated repository sandbox under os.tmpdir() containing the lightweight
 * repo subset so __dirname-relative scripts in <sandbox>/tools/*.js never touch REPO_ROOT.
 */
function createRepoSandbox(entries = DEFAULT_SANDBOX_ENTRIES) {
  const tmp = createTempDir("mmr-e2e-sb-");
  const root = tmp.dir;

  try {
    for (const rel of entries) {
      const src = path.join(REPO_ROOT, rel);
      if (!fs.existsSync(src)) continue;
      const dst = safeResolveInSandbox(root, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.cpSync(src, dst, {
        recursive: true,
        filter: (srcPath) => {
          const base = path.basename(srcPath);
          return base !== ".git" && base !== ".agents" && base !== "node_modules";
        },
      });
    }
  } catch (err) {
    tmp.cleanup();
    throw err;
  }

  const sb = {
    root,
    dir: root,
    resolve(...parts) {
      return safeResolveInSandbox(root, path.join(...parts));
    },
    exists(rel) {
      return fs.existsSync(safeResolveInSandbox(root, rel));
    },
    read(rel) {
      return fs.readFileSync(safeResolveInSandbox(root, rel), "utf8");
    },
    readBuffer(rel) {
      return fs.readFileSync(safeResolveInSandbox(root, rel));
    },
    write(rel, content) {
      const abs = safeResolveInSandbox(root, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
      return abs;
    },
    remove(rel) {
      const abs = safeResolveInSandbox(root, rel);
      fs.rmSync(abs, { recursive: true, force: true });
    },
    mkdir(rel) {
      const abs = safeResolveInSandbox(root, rel);
      fs.mkdirSync(abs, { recursive: true });
      return abs;
    },
    cleanup: tmp.cleanup,
  };

  return sb;
}

function withRepoSandbox(entriesOrFn, maybeFn) {
  const entries = Array.isArray(entriesOrFn) ? entriesOrFn : DEFAULT_SANDBOX_ENTRIES;
  const fn = typeof entriesOrFn === "function" ? entriesOrFn : maybeFn;
  if (typeof fn !== "function") {
    throw new Error("withRepoSandbox requires a callback function");
  }
  const sb = createRepoSandbox(entries);
  try {
    return fn(sb);
  } finally {
    sb.cleanup();
  }
}

/**
 * Replace the YAML frontmatter block (and optionally body) of a markdown file inside a sandbox.
 */
function replaceFrontmatter(sb, relPath, rawYamlBlock, bodyOverride) {
  const original = sb.read(relPath);
  const lines = original.split(/\r?\n/);
  if (lines[0] !== "---") {
    throw new Error(`replaceFrontmatter: ${relPath} does not start with '---' on line 1`);
  }
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "---") {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) {
    throw new Error(`replaceFrontmatter: ${relPath} missing closing '---'`);
  }
  const body =
    bodyOverride !== undefined ? bodyOverride : lines.slice(closeIdx + 1).join("\n");
  const cleanYaml = rawYamlBlock.replace(/^\n+|\n+$/g, "");
  const updated = `---\n${cleanYaml}\n---\n${body}`;
  sb.write(relPath, updated);
  return updated;
}

/**
 * Mutate the YAML frontmatter text of a file inside a sandbox using a transform function.
 */
function mutateFrontmatter(sb, relPath, transformYamlFn, bodyOverride) {
  const original = sb.read(relPath);
  const lines = original.split(/\r?\n/);
  if (lines[0] !== "---") {
    throw new Error(`mutateFrontmatter: ${relPath} does not start with '---' on line 1`);
  }
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "---") {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) {
    throw new Error(`mutateFrontmatter: ${relPath} missing closing '---'`);
  }
  const origYaml = lines.slice(1, closeIdx).join("\n");
  const newYaml = transformYamlFn(origYaml);
  const body =
    bodyOverride !== undefined ? bodyOverride : lines.slice(closeIdx + 1).join("\n");
  const updated = `---\n${newYaml.replace(/^\n+|\n+$/g, "")}\n---\n${body}`;
  sb.write(relPath, updated);
  return updated;
}

function countFilesRecursive(dir) {
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) count += countFilesRecursive(full);
    else if (entry.isFile()) count += 1;
  }
  return count;
}

/**
 * Add tiny dummy files under skill/model-router/references/ until total file count reaches targetTotalFiles.
 */
function addExtraSkillFiles(sb, targetTotalFiles, skillRelDir = "skill/model-router") {
  const absDir = sb.resolve(skillRelDir);
  const existing = countFilesRecursive(absDir);
  const toCreate = Math.max(0, targetTotalFiles - existing);
  for (let i = 1; i <= toCreate; i++) {
    const num = String(i).padStart(3, "0");
    sb.write(`${skillRelDir}/references/pad_${num}.md`, `# Pad ${num}\n`);
  }
  return { existing, created: toCreate, total: existing + toCreate };
}

/**
 * Create a sparse zero-filled file of exact sizeBytes using fs.openSync + fs.ftruncateSync (<1ms).
 */
function createSparseOversizedFile(sb, relPath, sizeBytes) {
  const abs = sb.resolve(relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const fd = fs.openSync(abs, "w");
  try {
    fs.ftruncateSync(fd, sizeBytes);
  } finally {
    fs.closeSync(fd);
  }
  return abs;
}

function renameFileExact(sb, fromRel, toRel) {
  const fromAbs = sb.resolve(fromRel);
  const toAbs = sb.resolve(toRel);
  fs.mkdirSync(path.dirname(toAbs), { recursive: true });
  fs.renameSync(fromAbs, toAbs);
  return toAbs;
}

/**
 * Isolated environment sandbox for Claude Code hook executions:
 * isolates CLAUDE_PLUGIN_DATA, HOME, CLAUDE_PROJECT_DIR, TMPDIR, and transcript files.
 */
function createHookEnvSandbox() {
  const tmp = createTempDir("mmr-e2e-hook-");
  const root = tmp.dir;
  const dataDir = path.join(root, "plugin-data");
  const homeDir = path.join(root, "home");
  const projectDir = path.join(root, "project");
  const tmpDir = path.join(root, "tmp");
  const transcriptPath = path.join(root, "transcript.jsonl");

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  return {
    root,
    dataDir,
    homeDir,
    projectDir,
    tmpDir,
    transcriptPath,
    writeTranscript(records, filename = "transcript.jsonl") {
      const target = safeResolveInSandbox(root, filename);
      const lines = records.map((r) => (typeof r === "string" ? r : JSON.stringify(r)));
      fs.writeFileSync(target, lines.join("\n") + "\n", "utf8");
      return target;
    },
    writeProjectAgent(agentName, markdownContent) {
      const target = path.join(projectDir, ".claude", "agents", `${agentName}.md`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, markdownContent, "utf8");
      return target;
    },
    cleanup: tmp.cleanup,
  };
}

function withHookEnvSandbox(fn) {
  const envSb = createHookEnvSandbox();
  try {
    return fn(envSb);
  } finally {
    envSb.cleanup();
  }
}

module.exports = {
  REPO_ROOT,
  DEFAULT_SANDBOX_ENTRIES,
  createTempDir,
  withTempDir,
  createRepoSandbox,
  withRepoSandbox,
  replaceFrontmatter,
  mutateFrontmatter,
  addExtraSkillFiles,
  createSparseOversizedFile,
  renameFileExact,
  createHookEnvSandbox,
  withHookEnvSandbox,
};
