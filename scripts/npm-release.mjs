#!/usr/bin/env node
/**
 * GitLab release wrapper. The shared npm-release template exports GIT_TOKEN,
 * but @orderly.network/npm-release only rewrites `origin` for github.com and
 * gitlab.com, so self-hosted GitLab pushes silently fail after npm publish.
 * Authenticate the remote here, run the release helper, then push explicitly
 * so a failed commit/tag push fails the job instead of disappearing.
 */
import { spawnSync } from 'node:child_process';

function run(command, args, { capture = false } = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    env: process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !capture) process.exit(result.status ?? 1);
  return result;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for npm-release`);
  return value;
}

const server = (
  process.env.CI_SERVER_URL || `https://${requireEnv('CI_SERVER_HOST')}`
).replace(/\/+$/, '');
const projectPath = requireEnv('CI_PROJECT_PATH');
const token = requireEnv('GIT_TOKEN');
const branch =
  process.env.CI_COMMIT_BRANCH ||
  run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true }).stdout.trim();

run('git', ['remote', 'set-url', 'origin', `${server}/${projectPath}.git`]);
const auth = Buffer.from(`oauth2:${token}`).toString('base64');
run('git', [
  'config',
  '--local',
  `http.${server}/.extraHeader`,
  `Authorization: Basic ${auth}`,
]);

run('npx', ['--yes', '@orderly.network/npm-release']);

run('git', [
  'push',
  '--follow-tags',
  'origin',
  `HEAD:refs/heads/${branch}`,
]);
