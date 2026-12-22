/**
 * The CLI-level rules of chapter 07: the global flag rules (§2 R1–R7), the destructive gate
 * (§8 D1), the help and version shortcuts (§2 R4/R5) and the redaction of credentials (§7 S3).
 *
 * The exit codes are asserted against the one table of `exit-codes.ts`, which mirrors chapter
 * 09 §7.2.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { AuthError } from '@git-remote-bridge/core';
import type { BridgeConfig, ResolvedRemote } from '@git-remote-bridge/core';

import { assertGolden, fakeProvider, run } from './support/harness.js';

const workDir = mkdtempSync(join(tmpdir(), 'grb-cli-rules-'));
const brokenConfigPath = join(workDir, 'broken.json');
writeFileSync(brokenConfigPath, '{ not json', 'utf8');

/** The version the CLI must report, read from its own manifest so a release bump cannot break it. */
const cliVersion: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

after(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const config: BridgeConfig = {
  version: 1,
  defaultRemote: 'gh-main',
  remotes: {
    'gh-main': { host: 'github', account: 'zhu181', tokenEnv: 'GITHUB_TOKEN' },
    'gl-main': { host: 'gitlab', account: 'zhu181' },
  },
};

/** The remote of the tests. */
const remote: ResolvedRemote = {
  name: 'gh-main',
  host: 'github',
  account: 'zhu181',
  credential: { host: 'github', token: 'the-secret-token', kind: 'pat' },
  apiBaseUrl: 'https://api.github.com',
  apiVersion: '',
};

/** A remote whose credential comes from the command line, so that it must never be printed. */
const remoteWithToken: ResolvedRemote = {
  name: 'gh-inline',
  host: 'github',
  account: 'zhu181',
  credential: { host: 'github', token: 'the-uiajjs-jqitw', kind: 'pat' },
  apiBaseUrl: 'https://api.github.com',
  apiVersion: '',
};

/** The dependencies of the rules: everything resolved, so no file is read. */
const deps = {
  config,
  remote,
  provider: fakeProvider(),
  env: { GITHUB_TOKEN: 'the-secret-token' },
};

/**
 * The dependencies of the configuration rules: only a broken file, no resolved remote and no
 * provider, so the command has to read the file.
 */
const brokenDeps = {
  configPath: brokenConfigPath,
  env: { GITHUB_TOKEN: 'the-secret-token' },
};

interface RuleCase {
  /** The name of the golden file. */
  readonly name: string;
  /** The command line. */
  readonly argv: readonly string[];
  /** The exit code the run must have. */
  readonly exit: number;
  /** Whether the golden file holds standard error instead of standard output. */
  readonly stderr?: boolean;
}

/** The golden files must not depend on the temporary directory of the machine. */
const normalize = (text: string): string => {
  const escaped = brokenConfigPath.replaceAll('\\', '\\\\');
  return text.replaceAll(brokenConfigPath, '<config>').replaceAll(escaped, '<config>');
};

/** One rule of chapter 07, one exit code of chapter 09 §7.2. */
const RULES: readonly RuleCase[] = [
  // §2 R1 — mutually exclusive global flags.
  {
    name: 'rule-remote-and-host',
    argv: ['repo', 'list', '--remote', 'gh-main', '--host', 'github'],
    exit: 2,
    stderr: true,
  },
  { name: 'rule-cursor-and-all', argv: ['repo', 'list', '--cursor', 'x', '--all'], exit: 2 },
  // §2 R3 — unknown option and unknown command.
  { name: 'rule-unknown-option', argv: ['repo', 'list', '--nope'], exit: 2, stderr: true },
  { name: 'rule-unknown-command', argv: ['repos', 'list'], exit: 2, stderr: true },
  { name: 'rule-unknown-group', argv: ['nope', 'list'], exit: 2, stderr: true },
  // §6.3 — a missing argument, a missing flag, a bad flag value.
  { name: 'rule-missing-repo', argv: ['repo', 'view'], exit: 2, stderr: true },
  { name: 'rule-missing-name', argv: ['remote', 'add', '--host', 'github'], exit: 2, stderr: true },
  { name: 'rule-bad-limit', argv: ['repo', 'list', '--limit', '0'], exit: 2, stderr: true },
  { name: 'rule-bad-order', argv: ['repo', 'list', '--order', 'nope'], exit: 2, stderr: true },
  { name: 'rule-bad-color', argv: ['label', 'create', 'a/b', '--color', 'zz'], exit: 2 },
  // §8 D1 — the destructive gate, before any request.
  {
    name: 'rule-delete-without-yes',
    argv: ['repo', 'delete', 'zhu181/git-remote-bridge'],
    exit: 2,
  },
  { name: 'rule-merge-without-yes', argv: ['pull-request', 'merge', 'a/b', '1'], exit: 2 },
  { name: 'rule-label-delete-without-yes', argv: ['label', 'delete', 'a/b', 'bug'], exit: 2 },
  // §2 R6 / R7 — flags the command does not take.
  { name: 'rule-pagination-on-view', argv: ['repo', 'view', 'a/b', '--limit', '5'], exit: 2 },
  { name: 'rule-raw-on-remote', argv: ['remote', 'list', '--raw'], exit: 2 },
  { name: 'rule-raw-on-config', argv: ['config', 'path', '--raw'], exit: 2 },
  // §6.3 — a broken configuration file.
  { name: 'rule-broken-config', argv: ['repo', 'list'], exit: 69, stderr: true },
];

for (const rule of RULES) {
  test(`grb ${rule.argv.join(' ')} — exit ${rule.exit}`, async () => {
    const result = await run(rule.argv, rule.name === 'rule-broken-config' ? brokenDeps : deps);
    assert.equal(result.code, rule.exit, result.stderr || result.stdout);
    assert.equal(
      result.stdout.includes('the-uiajjs-jqitw') || result.stderr.includes('the-uiajjs-jqitw'),
      false,
    );
    if (rule.stderr === true) {
      assertGolden(rule.name, `exit ${result.code}\n${normalize(result.stderr)}`);
    } else {
      assertGolden(
        rule.name,
        `exit ${result.code}\n${normalize(result.stdout)}\n${normalize(result.stderr)}`,
      );
    }
  });
}

for (const rule of RULES) {
  test(`grb ${rule.argv.join(' ')} --json — exit ${rule.exit}`, async () => {
    const result = await run(
      [...rule.argv, '--json'],
      rule.name === 'rule-broken-config' ? brokenDeps : deps,
    );
    assert.equal(result.code, rule.exit, result.stderr || result.stdout);
    assert.equal(result.stdout, '', 'a JSON error goes to standard error');
    assertGolden(`${rule.name}-json`, `exit ${result.code}\n${normalize(result.stderr)}`);
  });
}

// §2 R4 / R5 — the help and version shortcuts beat a broken configuration file.
test('--help beats a broken config file', async () => {
  const result = await run(['--help'], brokenDeps);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /^grb — a bridge between git hosting services/);
  assert.equal(result.stderr, '');
});

test('--version beats a broken config file', async () => {
  const result = await run(['--version'], brokenDeps);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, `grb ${cliVersion}\n`);
});

test('grb with no command prints the root help', async () => {
  const result = await run([], brokenDeps);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /^grb — a bridge between git hosting services/);
});

test('a group without a command prints the group help', async () => {
  const result = await run(['repo'], brokenDeps);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /^repo — repositories/);
});

// §5 — `help` is a command of the tree.
test('grb help prints the root help', async () => {
  const result = await run(['help'], brokenDeps);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /^grb — a bridge between git hosting services/);
  assert.match(result.stdout, /capabilities/);
});

test('grb help <command> prints the command help', async () => {
  const result = await run(['help', 'repo', 'list'], brokenDeps);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /repo list — list the repositories of the account/);
});

// §7 S3 — the credential of the current command is never printed.
test('the credential of the current command is redacted', async () => {
  const result = await run(['repo', 'list'], {
    ...deps,
    remote: remoteWithToken,
    provider: fakeProvider({
      failure: { call: 'repos.list', error: new AuthError('the host refused the-uiajjs-jqitw') },
    }),
  });
  assert.equal(result.code, 77);
  assert.equal(result.stdout.includes('the-uiajjs-jqitw'), false);
  assert.equal(result.stderr.includes('the-uiajjs-jqitw'), false);
  assert.match(result.stderr, /<redacted>/);
  assertGolden('rule-redacted-credential', `exit ${result.code}\n${result.stderr}`);
});

test('--token warns and is never printed', async () => {
  const result = await run(['repo', 'list', '--token', 'the-uiajjs-jqitw'], {
    ...deps,
    provider: fakeProvider({
      failure: { call: 'repos.list', error: new AuthError('the host refused the-uiajjs-jqitw') },
    }),
  });
  assert.equal(result.stderr.includes('the-uiajjs-jqitw'), false);
  assert.match(result.stderr, /--token places the credential in your shell history/);
  assert.match(result.stderr, /<redacted>/);
  assertGolden('rule-token-warning', `exit ${result.code}\n${result.stderr}`);
});

test('an inline config token is redacted', async () => {
  const result = await run(['repo', 'list'], {
    config: {
      version: 1,
      remotes: { 'gh-inline': { host: 'github', account: 'zhu181', token: 'the-uiajjs-jqitw' } },
    },
    provider: fakeProvider({
      failure: { call: 'repos.list', error: new AuthError('the host refused the-uiajjs-jqitw') },
    }),
    env: {},
  });
  assert.equal(result.stderr.includes('the-uiajjs-jqitw'), false);
  assert.match(result.stderr, /<redacted>/);
});

// §2 R1 — `--output json` and `--json` are the same switch; the last one wins.
test('--output json and --json are the same flag', async () => {
  const asJson = await run(['repo', 'list', '--output', 'json'], brokenDeps);
  const asJsonFlag = await run(['repo', 'list', '--json'], brokenDeps);
  assert.equal(asJson.code, 69);
  assert.equal(normalize(asJson.stderr), normalize(asJsonFlag.stderr));
});

test('--output table after --json wins', async () => {
  const result = await run(
    ['repo', 'view', 'github:zhu181/git-remote-bridge', '--json', '--output', 'table'],
    deps,
  );
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim().startsWith('{'), false);
});

// §2 R2 — global flags in any position.
test('global flags work after the positional', async () => {
  const result = await run(
    ['repo', 'view', 'github:zhu181/git-remote-bridge', '--remote', 'gh-main'],
    deps,
  );
  assert.equal(result.code, 0);
  assert.match(result.stdout, /fullName/);
});

// Amendment 42 — `label create --default` reaches the provider instead of being dropped.
test('label create --default reaches the provider', async () => {
  const result = await run(
    ['label', 'create', 'zhu181/git-remote-bridge', '--name', 'bug', '--default', '--json'],
    deps,
  );
  assert.equal(result.code, 0, result.stderr);
  const label = JSON.parse(result.stdout) as { default: boolean };
  assert.equal(label.default, true);
  assert.equal(result.stderr.includes('not part of the provider interface'), false);

  const without = await run(
    ['label', 'create', 'zhu181/git-remote-bridge', '--name', 'bug', '--json'],
    deps,
  );
  assert.equal(JSON.parse(without.stdout).default, false);
});
