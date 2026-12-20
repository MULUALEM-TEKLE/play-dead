#!/usr/bin/env node
/**
 * Guard script for licensed animal assets and keys.
 *
 * Refuses:
 *   - .glb, .fbx, .blend (anywhere in working tree, index, or commits), except
 *     assets/own/bear.glb and assets/own/eagle.glb (our own models, see
 *     docs/CREDITS.md and assets/own/EAGLE-SOURCES.md)
 *   - a1.bin, index.bin (tracked, staged, or in commits)
 *   - *.key (tracked, staged, or in commits)
 *   - anything under the restricted asset directory (tracked, staged, or in commits)
 *
 * Used both as a git pre-push hook (.githooks/pre-push) and inside `pnpm test`.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ZERO_SHA = '0000000000000000000000000000000000000000';

const RAW_MODEL_EXT_RE = /\.(glb|fbx|blend)$/i;
const KEY_EXT_RE = /\.key$/i;
const PACKED_FILE_RE = /(?:^|\/)(?:a\d+\.bin|index\.bin)$/i;
const LICENSED_DIR_RE = /(?:^|\/)assets\/licensed(?:\/|$)/i;
// Allow only the finished bear and eagle. Source rigs and other models remain private.
const OWNED_MODEL_RE = /^assets\/own\/(?:bear|eagle)\.glb$/;

export function classifyForbiddenPath(relPath) {
  const normalized = String(relPath).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized) return null;
  if (/(^|\/)(?:_|refs?|references?)\//i.test(normalized) || /\.(?:jsonl|log)$/i.test(normalized)) return 'private captures and diagnostics';
  if (OWNED_MODEL_RE.test(normalized) || normalized === '.env.example') return null;
  if (RAW_MODEL_EXT_RE.test(normalized)) return 'raw 3D model (.glb/.fbx/.blend)';
  if (/(^|\/)\.env[^/]*$/i.test(normalized)) return 'environment file';
  if (KEY_EXT_RE.test(normalized)) return 'key file (*.key)';
  if (PACKED_FILE_RE.test(normalized)) return 'packed animal file (a*.bin/index.bin)';
  if (LICENSED_DIR_RE.test(normalized)) return 'file under the restricted asset directory';
  return null;
}

function runGit(cwd, args, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

function parseNullList(output) {
  if (!output) return [];
  return output.split('\0').filter(Boolean);
}

function walkForRawModels(rootDir, rel = '', out = []) {
  const dir = rel ? path.join(rootDir, rel) : rootDir;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      walkForRawModels(rootDir, childRel, out);
    } else if (RAW_MODEL_EXT_RE.test(entry.name)) {
      out.push(childRel);
    }
  }
  return out;
}

/**
 * Inspect working tree, git index, and commits for forbidden licensed assets.
 * @param {object} [options]
 * @param {string} [options.cwd]
 * @param {string} [options.prePushStdin] - Lines passed by git pre-push hook
 * @returns {{ ok: boolean, violations: Array<{ where: string, path: string, reason: string }> }}
 */
export function checkLicensedAssets({ cwd = process.cwd(), prePushStdin = '' } = {}) {
  const violations = [];
  const seen = new Set();

  const record = (where, relPath, reason) => {
    const key = `${where}::${relPath}`;
    if (seen.has(key)) return;
    seen.add(key);
    violations.push({ where, path: relPath, reason });
  };

  // Only the blank template may ship. Compare Git object IDs so even a key
  // added and later removed is refused without printing any file content.
  const example = '.env.example';
  const blank = new Set(['\n', '\r\n'].map(eol =>
    runGit(cwd, ['hash-object', '--stdin'], 'PRESAGE_API_KEY=' + eol).trim()));
  const checkExample = (where, hash) => {
    if (hash && !/^0+$/.test(hash) && !blank.has(hash)) {
      record(where, example, 'template must contain only the empty PRESAGE_API_KEY assignment');
    }
  };
  for (const line of runGit(cwd, ['ls-files', '--stage', '--', example]).split('\n')) {
    checkExample('git-index', line.split(' ')[1]);
  }
  const checkExampleHistory = ref => {
    const changes = runGit(cwd, ['log', '-m', '--full-history', '--format=', '--no-abbrev',
      '--no-renames', '--raw', ref, '--', example]);
    for (const line of changes.split('\n')) checkExample('commit-history', line.split(' ')[3]);
  };

  // 1. Tracked + staged files in git index (catches force-added ignored files too).
  for (const p of parseNullList(runGit(cwd, ['ls-files', '-z']))) {
    const reason = classifyForbiddenPath(p);
    if (reason) record('git-index', p, reason);
  }

  // 2. Untracked non-ignored files in the working tree.
  for (const p of parseNullList(runGit(cwd, ['ls-files', '--others', '--exclude-standard', '-z']))) {
    const reason = classifyForbiddenPath(p);
    if (reason) record('working-tree', p, reason);
  }

  // 3. Raw model extensions (.glb, .fbx, .blend) anywhere in working tree,
  //    except ignored local model builds (still refused
  //    if tracked, staged, unignored, committed, or pushed).
  for (const p of walkForRawModels(cwd)) {
    const norm = p.replace(/\\/g, '/');
    if (OWNED_MODEL_RE.test(norm)) continue;
    if (/^assets\/own\/[^/]+\.glb$/i.test(norm)) {
      // Only permit locally on disk when gitignore actually ignores it.
      let ignored = false;
      try {
        runGit(cwd, ['check-ignore', '--quiet', norm]);
        ignored = true;
      } catch {
        ignored = false;
      }
      if (ignored) continue;
    }
    record('working-tree', p, 'raw 3D model (.glb/.fbx/.blend)');
  }

  // 4. Commits being pushed (pre-push hook) OR full HEAD commit history (standalone / pnpm test).
  const refLines = String(prePushStdin)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (refLines.length > 0) {
    for (const line of refLines) {
      const parts = line.split(/\s+/);
      if (parts.length < 4) continue;
      const [, localSha, , remoteSha] = parts;
      if (!localSha || localSha === ZERO_SHA) continue;
      checkExampleHistory(localSha);

      // Check full tree of the pushed tip.
      for (const p of parseNullList(runGit(cwd, ['ls-tree', '-r', '--name-only', '-z', localSha]))) {
        const reason = classifyForbiddenPath(p);
        if (reason) record(`push-tree:${localSha.slice(0, 8)}`, p, reason);
      }

      // Check every commit being pushed (including files added and later deleted).
      const revArgs =
        remoteSha && remoteSha !== ZERO_SHA
          ? ['log', '-m', '--name-only', '--pretty=format:', '-z', `${remoteSha}..${localSha}`]
          : ['log', '-m', '--name-only', '--pretty=format:', '-z', localSha];
      for (const p of parseNullList(runGit(cwd, revArgs))) {
        const reason = classifyForbiddenPath(p);
        if (reason) record(`push-commits:${localSha.slice(0, 8)}`, p, reason);
      }
    }
  } else {
    // Check HEAD commit history if the repo has at least one commit.
    let hasHead = false;
    try {
      runGit(cwd, ['rev-parse', '--verify', 'HEAD']);
      hasHead = true;
    } catch {
      hasHead = false;
    }
    if (hasHead) {
      checkExampleHistory('HEAD');
      for (const p of parseNullList(runGit(cwd, ['ls-tree', '-r', '--name-only', '-z', 'HEAD']))) {
        const reason = classifyForbiddenPath(p);
        if (reason) record('head-tree', p, reason);
      }
      for (const p of parseNullList(runGit(cwd, ['log', '-m', '--name-only', '--pretty=format:', '-z', 'HEAD']))) {
        const reason = classifyForbiddenPath(p);
        if (reason) record('commit-history', p, reason);
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

async function readStdinIfHook(isPrePush) {
  if (!isPrePush || process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const isPrePush = process.argv.includes('--pre-push');
  const prePushStdin = await readStdinIfHook(isPrePush);
  const result = checkLicensedAssets({ cwd: process.cwd(), prePushStdin });
  if (!result.ok) {
    console.error('[asset-guard] Refused: forbidden licensed model or key files detected:');
    for (const v of result.violations) {
      console.error(`  - [${v.where}] ${v.path} (${v.reason})`);
    }
    process.exit(1);
  }
  if (!process.argv.includes('--quiet')) {
    console.log('[asset-guard] OK: no forbidden model, packed, or key files found.');
  }
}
