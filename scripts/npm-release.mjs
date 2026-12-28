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

function cleanHttpRemote(value) {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

const existingOrigin = run('git', ['remote', 'get-url', 'origin'], {
  capture: true,
});
const runnerRemote =
  existingOrigin.status === 0 ? cleanHttpRemote(existingOrigin.stdout) : null;
const server = (
  process.env.CI_SERVER_URL || `https://${requireEnv('CI_SERVER_HOST')}`
).replace(/\/+$/, '');
const projectPath = requireEnv('CI_PROJECT_PATH');
const token = requireEnv('GIT_TOKEN');
const branch =
  process.env.CI_COMMIT_BRANCH ||
  run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true }).stdout.trim();

// Keep the host the runner actually cloned from: in Docker runners that can be
// an internal clone_url, while CI_SERVER_URL is an external name the job
// container may not resolve.
const remoteUrl = runnerRemote ?? `${server}/${projectPath}.git`;
const remoteBase = new URL(remoteUrl).origin;
run('git', ['remote', 'set-url', 'origin', remoteUrl]);
const auth = Buffer.from(`oauth2:${token}`).toString('base64');
run('git', [
  'config',
  '--local',
  `http.${remoteBase}/.extraHeader`,
  `Authorization: Basic ${auth}`,
]);

run('npx', ['--yes', '@orderly.network/npm-release']);

run('git', [
  'push',
  '--follow-tags',
  'origin',
  `HEAD:refs/heads/${branch}`,
]);
