import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkLicensedAssets, classifyForbiddenPath } from '../scripts/check-licensed-assets.mjs';

const RESTRICTED = 'assets/licensed';
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const GUARD_SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-licensed-assets.mjs');
const HOOK_SOURCE = path.join(REPO_ROOT, '.githooks', 'pre-push');
const GITIGNORE_SOURCE = path.join(REPO_ROOT, '.gitignore');

function git(cwd, args, extra = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
    ...extra,
  });
}

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'play-dead-guard-'));
  git(dir, ['init', '-b', 'main']);
  fs.copyFileSync(GITIGNORE_SOURCE, path.join(dir, '.gitignore'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(GUARD_SCRIPT, path.join(dir, 'scripts', 'check-licensed-assets.mjs'));
  fs.writeFileSync(path.join(dir, 'hello.txt'), 'clean\n');
  git(dir, ['add', '.gitignore', 'scripts/check-licensed-assets.mjs', 'hello.txt']);
  git(dir, ['commit', '-m', 'init']);
  return dir;
}

test('gitignore covers restricted assets, secrets, logs and private references', () => {
  const samples = [
    `${RESTRICTED}/anything.txt`,
    `${RESTRICTED}/animals/a1.bin`,
    'secret.key',
    'backup.jsonl',
    'private.log',
    '.env',
    'nested/.env.example',
    'nested/.env.local',
    'reference/photo.png',
    'nested/dir/test.key',
    'a1.bin',
    'index.bin',
    'public/animals/a1.bin',
    'deep/sub/folder/index.bin',
    'assets/own/bear-source.glb',
    'assets/own/bear.md',
  ];
  for (const rel of samples) {
    const res = spawnSync('git', ['check-ignore', '--no-index', rel], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `expected .gitignore to ignore ${rel}`);
  }
});

test('classifyForbiddenPath catches every banned extension, packed file, key, and restricted asset path', () => {
  const bad = [
    'bear.glb',
    'backup.jsonl',
    'private.log',
    '.env',
    'nested/.env.example',
    'nested/.env.local',
    'reference/photo.png',
    'assets/own/eagle-source.glb',
    'nested/bear.GLB',
    '_/shots/preview.jpg',
    '_/tune/metrics.jsonl',
    'mesh.fbx',
    'rig.blend',
    'a1.bin',
    'sub/a1.bin',
    'index.bin',
    'dist/animals/index.bin',
    'test.key',
    '.animal.key',
    `${RESTRICTED}/readme.txt`,
    `${RESTRICTED}/sub/data.json`,
    'assets/own/bear-source.glb',
  ];
  for (const p of bad) {
    assert.ok(classifyForbiddenPath(p), `expected ${p} to be forbidden`);
  }
  const good = ['.env.example', 'src/scene/bear-close-scene.mjs', 'src/scene/bear-rig-table.mjs', 'test/asset-guard.test.mjs', 'README.md'];
  for (const p of good) {
    assert.equal(classifyForbiddenPath(p), null, `expected ${p} to be allowed`);
  }
});

test('asset guard refuses fake forbidden files in the working tree and staged index', () => {
  const dir = makeTempRepo();
  try {
    assert.equal(checkLicensedAssets({ cwd: dir }).ok, true);

    // Untracked fake .glb in working tree is refused even when gitignored.
    const fakeGlb = path.join(dir, 'fake-bear.glb');
    fs.writeFileSync(fakeGlb, 'fake glb');
    let res = checkLicensedAssets({ cwd: dir });
    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.path === 'fake-bear.glb'));
    fs.rmSync(fakeGlb);

    // Untracked gitignored local assets/own/bear-source.glb is allowed on disk...
    fs.mkdirSync(path.join(dir, 'assets', 'own'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets', 'own', 'bear-source.glb'), 'own local bear');
    assert.equal(checkLicensedAssets({ cwd: dir }).ok, true);

    // ...but force-staging assets/own/bear-source.glb is immediately refused!
    git(dir, ['add', '-f', 'assets/own/bear-source.glb']);
    res = checkLicensedAssets({ cwd: dir });
    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.path === 'assets/own/bear-source.glb'));
    git(dir, ['rm', '--cached', 'assets/own/bear-source.glb']);
    assert.equal(checkLicensedAssets({ cwd: dir }).ok, true);

    // Ignored local packed file is allowed while untracked...
    fs.mkdirSync(path.join(dir, 'assets', 'licensed', 'animals'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets', 'licensed', 'animals', 'a1.bin'), 'enc');
    fs.writeFileSync(path.join(dir, 'local.key'), '0'.repeat(64));
    assert.equal(checkLicensedAssets({ cwd: dir }).ok, true);

    // ...but force-staging any of them is immediately refused!
    git(dir, ['add', '-f', `${RESTRICTED}/animals/a1.bin`, 'local.key']);
    res = checkLicensedAssets({ cwd: dir });
    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.path === `${RESTRICTED}/animals/a1.bin`));
    assert.ok(res.violations.some((v) => v.path === 'local.key'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Exercise the hook with Git's stdin format without creating a remote.
function runHook(dir) {
  const tip = git(dir, ['rev-parse', 'HEAD']).trim();
  return spawnSync(process.execPath, [HOOK_SOURCE], {
    cwd: dir,
    encoding: 'utf8',
    input: 'refs/heads/main ' + tip + ' refs/heads/main ' + '0'.repeat(40) + '\n',
  });
}

test('only the empty root key template can be staged or included in history', () => {
  const dir = makeTempRepo();
  try {
    const example = path.join(dir, '.env.example');
    assert.ok(/^PRESAGE_API_KEY=\r?\n$/.test(fs.readFileSync(path.join(REPO_ROOT, '.env.example'), 'utf8')),
      'Keep .env.example blank');
    fs.writeFileSync(example, 'PRESAGE_API_KEY=\n');
    git(dir, ['add', '.env.example']);
    git(dir, ['commit', '-m', 'template']);
    assert.equal(runHook(dir).status, 0);
    fs.appendFileSync(example, 'unexpected text\n');
    git(dir, ['add', '.env.example']);
    assert.equal(checkLicensedAssets({ cwd: dir }).ok, false);
    git(dir, ['commit', '-m', 'nonempty template']);
    git(dir, ['rm', '.env.example']);
    git(dir, ['commit', '-m', 'remove template']);
    assert.notEqual(runHook(dir).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('git pre-push hook refuses pushing a commit with a fake forbidden file (even if later deleted)', () => {
  const dir = makeTempRepo();
  try {
    assert.equal(runHook(dir).status, 0);

    // Commit a fake index.bin, then delete it in a second commit: pre-push MUST still refuse!
    fs.writeFileSync(path.join(dir, 'index.bin'), 'fake packed index');
    git(dir, ['add', '-f', 'index.bin']);
    git(dir, ['commit', '-m', 'add fake index.bin']);
    git(dir, ['rm', 'index.bin']);
    git(dir, ['commit', '-m', 'remove fake index.bin']);

    const pushRes = runHook(dir);
    assert.notEqual(pushRes.status, 0, 'pre-push hook must refuse push containing forbidden commit');
    assert.match(pushRes.stderr, /asset-guard|Refused/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('our own bear and eagle GLBs may be committed and pushed; other models stay refused', () => {
  const dir = makeTempRepo();
  try {
    assert.equal(runHook(dir).status, 0);

    assert.equal(classifyForbiddenPath('assets/own/eagle.glb'), null);
    for (const p of ['assets/own/bear-source.glb', 'assets/own/sub/eagle.glb', 'eagle.glb', `${RESTRICTED}/eagle.glb`,
      `${RESTRICTED}/sample.glb`, 'assets/own/eagle.fbx']) {
      assert.ok(classifyForbiddenPath(p), `expected ${p} to stay forbidden`);
    }

    assert.equal(classifyForbiddenPath('assets/own/bear.glb'), null);
    assert.ok(classifyForbiddenPath('assets/own/sub/bear.glb'));
    assert.ok(classifyForbiddenPath(`${RESTRICTED}/bear.glb`));
    // Both finished animals and the eagle source record are not ignored: a plain add stages them, and they push.
    fs.mkdirSync(path.join(dir, 'assets', 'own'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets', 'own', 'bear.glb'), 'own bear');
    fs.writeFileSync(path.join(dir, 'assets', 'own', 'eagle.glb'), 'own eagle');
    fs.writeFileSync(path.join(dir, 'assets', 'own', 'EAGLE-SOURCES.md'), '# sources\n');
    git(dir, ['add', 'assets/own']);
    assert.deepEqual(git(dir, ['diff', '--cached', '--name-only']).trim().split('\n').sort(),
      ['assets/own/EAGLE-SOURCES.md', 'assets/own/bear.glb', 'assets/own/eagle.glb']);
    git(dir, ['commit', '-m', 'add our bear and eagle']);
    assert.equal(checkLicensedAssets({ cwd: dir }).ok, true);
    assert.equal(runHook(dir).status, 0);

    // The unapproved bird and the bear source stay ignored on disk and refused when forced in.
    fs.mkdirSync(path.join(dir, 'assets', 'licensed'), { recursive: true });
    const bird = `${RESTRICTED}/sample.glb`;
    fs.writeFileSync(path.join(dir, bird), 'unapproved');
    fs.writeFileSync(path.join(dir, 'assets', 'own', 'bear-source.glb'), 'own bear');
    git(dir, ['add', 'assets']);
    assert.equal(git(dir, ['diff', '--cached', '--name-only']).trim(), '');
    git(dir, ['add', '-f', bird]);
    git(dir, ['commit', '-m', 'force the unapproved bird']);
    const res = checkLicensedAssets({ cwd: dir });
    assert.ok(res.violations.some(v => v.path === bird));
    const push = runHook(dir);
    assert.notEqual(push.status, 0, 'pre-push hook must refuse the unapproved bird');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
