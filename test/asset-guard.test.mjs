import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkLicensedAssets, classifyForbiddenPath } from '../scripts/check-licensed-assets.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const GUARD_SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-licensed-assets.mjs');
const HOOK_SOURCE = path.join(REPO_ROOT, '.githooks', 'pre-push');
const GITIGNORE_SOURCE = path.join(REPO_ROOT, '.gitignore');

function git(cwd, args, extra = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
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

test('gitignore covers assets/licensed/, *.key, and packed animal files in every folder', () => {
  const samples = [
    'assets/licensed/anything.txt',
    'assets/licensed/animals/a1.bin',
    'secret.key',
    'nested/dir/animals.key',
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

test('classifyForbiddenPath catches every banned extension, packed file, key, and assets/licensed path', () => {
  const bad = [
    'bear.glb',
    'nested/bear.GLB',
    '_/shots/preview.jpg',
    '_/tune/metrics.jsonl',
    'mesh.fbx',
    'rig.blend',
    'a1.bin',
    'sub/a1.bin',
    'index.bin',
    'dist/animals/index.bin',
    'animals.key',
    '.animal.key',
    'assets/licensed/readme.txt',
    'assets/licensed/sub/data.json',
    'assets/own/bear-source.glb',
  ];
  for (const p of bad) {
    assert.ok(classifyForbiddenPath(p), `expected ${p} to be forbidden`);
  }
  const good = ['src/scene/bear-close-scene.mjs', 'src/scene/bear-rig-table.mjs', 'test/asset-guard.test.mjs', 'README.md'];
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

    // Ignored local packed file in assets/licensed/ is allowed while untracked...
    fs.mkdirSync(path.join(dir, 'assets', 'licensed', 'animals'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets', 'licensed', 'animals', 'a1.bin'), 'enc');
    fs.writeFileSync(path.join(dir, 'local.key'), '0'.repeat(64));
    assert.equal(checkLicensedAssets({ cwd: dir }).ok, true);

    const bird = 'assets/licensed/buzzard-stylized.glb';
    fs.writeFileSync(path.join(dir, bird), 'fake local file');
    assert.equal(checkLicensedAssets({ cwd: dir }).ok, true);
    git(dir, ['add', '-f', bird]);
    assert.ok(checkLicensedAssets({ cwd: dir }).violations.some(v => v.path === bird));
    git(dir, ['rm', '--cached', bird]);

    // ...but force-staging any of them is immediately refused!
    git(dir, ['add', '-f', 'assets/licensed/animals/a1.bin', 'local.key']);
    res = checkLicensedAssets({ cwd: dir });
    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.path === 'assets/licensed/animals/a1.bin'));
    assert.ok(res.violations.some((v) => v.path === 'local.key'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('git pre-push hook refuses pushing a commit with a fake forbidden file (even if later deleted)', () => {
  const remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'play-dead-remote-'));
  const dir = makeTempRepo();
  try {
    git(remoteDir, ['init', '--bare', '-b', 'main']);
    git(dir, ['remote', 'add', 'origin', remoteDir]);
    const hookTarget = path.join(dir, '.git', 'hooks', 'pre-push');
    fs.copyFileSync(HOOK_SOURCE, hookTarget);
    fs.chmodSync(hookTarget, 0o755);

    // Clean initial push succeeds.
    git(dir, ['push', '-u', 'origin', 'main']);

    // Commit a fake index.bin, then delete it in a second commit: pre-push MUST still refuse!
    fs.writeFileSync(path.join(dir, 'index.bin'), 'fake packed index');
    git(dir, ['add', '-f', 'index.bin']);
    git(dir, ['commit', '-m', 'add fake index.bin']);
    git(dir, ['rm', 'index.bin']);
    git(dir, ['commit', '-m', 'remove fake index.bin']);

    const pushRes = spawnSync('git', ['push', 'origin', 'main'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.notEqual(pushRes.status, 0, 'pre-push hook must refuse push containing forbidden commit');
    assert.match(pushRes.stderr, /asset-guard|Refused/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
  }
});

test('our own bear and eagle GLBs may be committed and pushed; WildMesh and other models stay refused', () => {
  const remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'play-dead-remote-'));
  const dir = makeTempRepo();
  try {
    git(remoteDir, ['init', '--bare', '-b', 'main']);
    git(dir, ['remote', 'add', 'origin', remoteDir]);
    const hookTarget = path.join(dir, '.git', 'hooks', 'pre-push');
    fs.copyFileSync(HOOK_SOURCE, hookTarget);
    fs.chmodSync(hookTarget, 0o755);
    git(dir, ['push', '-u', 'origin', 'main']);

    assert.equal(classifyForbiddenPath('assets/own/eagle.glb'), null);
    for (const p of ['assets/own/bear-source.glb', 'assets/own/sub/eagle.glb', 'eagle.glb', 'assets/licensed/eagle.glb',
      'assets/licensed/buzzard-stylized.glb', 'assets/own/eagle.fbx']) {
      assert.ok(classifyForbiddenPath(p), `expected ${p} to stay forbidden`);
    }

    assert.equal(classifyForbiddenPath('assets/own/bear.glb'), null);
    assert.ok(classifyForbiddenPath('assets/own/sub/bear.glb'));
    assert.ok(classifyForbiddenPath('assets/licensed/bear.glb'));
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
    git(dir, ['push', 'origin', 'main']);

    // The WildMesh bird and the bear source stay ignored on disk and refused when forced in.
    fs.mkdirSync(path.join(dir, 'assets', 'licensed'), { recursive: true });
    const bird = 'assets/licensed/buzzard-stylized.glb';
    fs.writeFileSync(path.join(dir, bird), 'wildmesh');
    fs.writeFileSync(path.join(dir, 'assets', 'own', 'bear-source.glb'), 'own bear');
    git(dir, ['add', 'assets']);
    assert.equal(git(dir, ['diff', '--cached', '--name-only']).trim(), '');
    git(dir, ['add', '-f', bird]);
    git(dir, ['commit', '-m', 'force the wildmesh bird']);
    const res = checkLicensedAssets({ cwd: dir });
    assert.ok(res.violations.some(v => v.path === bird));
    const push = spawnSync('git', ['push', 'origin', 'main'], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(push.status, 0, 'pre-push hook must refuse the WildMesh bird');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
  }
});
