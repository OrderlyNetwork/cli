import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../npm-release.mjs', import.meta.url));

function fakeTools() {
  const dir = mkdtempSync(path.join(tmpdir(), 'npm-release-'));
  const log = path.join(dir, 'log.jsonl');
  const wrapper = (name, body) => {
    const file = path.join(dir, name);
    writeFileSync(
      file,
      `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify([${JSON.stringify(name)}, ...args]) + '\\n');
${body}
`
    );
    chmodSync(file, 0o755);
  };
  wrapper('git', `
if (process.env.FAIL_PUSH === '1' && args[0] === 'push') process.exit(7);
if (args[0] === 'rev-parse') process.stdout.write('main\\n');
if (args[0] === 'remote' && args[1] === 'get-url') process.stdout.write(process.env.EXISTING_ORIGIN || '');
`);
  wrapper('npx', '');
  return { bin: dir, log };
}

function runRelease(env, failPush = false) {
  const { bin, log } = fakeTools();
  const result = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
      FAKE_LOG: log,
      FAIL_PUSH: failPush ? '1' : '0',
      CI_SERVER_URL: 'https://gitlab.example.test/',
      CI_PROJECT_PATH: 'group/repo',
      GIT_TOKEN: 'secret',
      CI_COMMIT_BRANCH: 'main',
      ...env,
    },
  });
  const calls = readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  return { result, calls };
}

test('npm-release preserves the runner clone origin instead of CI_SERVER_URL', () => {
  const { result, calls } = runRelease({
    EXISTING_ORIGIN:
      'https://gitlab-ci-token:job-secret@runner-clone-host.example/group/repo.git\n',
    CI_SERVER_URL: 'https://unreachable.example.test/',
  });
  assert.equal(result.status, 0, result.stderr);
  const auth = Buffer.from('oauth2:secret').toString('base64');
  assert.deepEqual(calls, [
    ['git', 'remote', 'get-url', 'origin'],
    ['git', 'remote', 'set-url', 'origin', 'https://runner-clone-host.example/group/repo.git'],
    [
      'git',
      'config',
      '--local',
      'http.https://runner-clone-host.example/.extraHeader',
      `Authorization: Basic ${auth}`,
    ],
    ['npx', '--yes', '@orderly.network/npm-release'],
    ['git', 'push', '--follow-tags', 'origin', 'HEAD:refs/heads/main'],
  ]);
});

test('npm-release falls back to CI_SERVER_URL when the existing origin is not HTTP', () => {
  const { result, calls } = runRelease({
    EXISTING_ORIGIN: 'git@runner-clone-host.example:group/repo.git\n',
  });
  assert.equal(result.status, 0, result.stderr);
  const auth = Buffer.from('oauth2:secret').toString('base64');
  assert.deepEqual(calls, [
    ['git', 'remote', 'get-url', 'origin'],
    ['git', 'remote', 'set-url', 'origin', 'https://gitlab.example.test/group/repo.git'],
    ['git', 'config', '--local', 'http.https://gitlab.example.test/.extraHeader', `Authorization: Basic ${auth}`],
    ['npx', '--yes', '@orderly.network/npm-release'],
    ['git', 'push', '--follow-tags', 'origin', 'HEAD:refs/heads/main'],
  ]);
});

test('npm-release fails when the post-release push fails', () => {
  const { result, calls } = runRelease({}, true);
  assert.equal(result.status, 7);
  assert.deepEqual(calls.at(-1), ['git', 'push', '--follow-tags', 'origin', 'HEAD:refs/heads/main']);
});
