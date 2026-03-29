import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createCli } from '../src/cli.js';
import { getRegistryPath, loadRegistry, saveRegistry, type RegistryV1 } from '../src/registry.js';
import {
  MARKER_END,
  MARKER_START,
  installShell,
  renderShellLoader
} from '../src/shell.js';

function createRegistry(homeDir: string, isolateNames: readonly string[]): void {
  const registryPath = getRegistryPath(homeDir);
  const registry: RegistryV1 = {
    version: 1,
    isolates: isolateNames.map((name, index) => ({
      name,
      home: join(homeDir, '.codex-isolate', 'isolates', name),
      shell_alias_enabled: false,
      created_at: `2026-03-28T20:00:0${index}Z`
    }))
  };

  for (const isolate of registry.isolates) {
    mkdirSync(isolate.home, { recursive: true });
  }

  saveRegistry(registry, registryPath);
}

async function parseCli(args: string[]): Promise<void> {
  const cli = createCli();
  cli.exitOverride();
  cli.configureOutput({
    writeOut: () => {},
    writeErr: () => {}
  });

  await cli.parseAsync(['node', 'codex-isolate', ...args], { from: 'node' });
}

afterEach(() => {
  delete process.env.HOME;
  delete process.env.SHELL;
});

test('renderShellLoader is deterministic and never defines the original codex command', () => {
  const rendered = renderShellLoader(
    [
      {
        name: 'work-team',
        home: '/tmp/.codex-isolate/isolates/work-team',
        shell_alias_enabled: false,
        created_at: '2026-03-28T20:00:00Z'
      },
      {
        name: 'codex2',
        home: '/tmp/.codex-isolate/isolates/codex2',
        shell_alias_enabled: false,
        created_at: '2026-03-28T20:00:01Z'
      }
    ],
    'codex-isolate'
  );

  expect(rendered).toContain(MARKER_START);
  expect(rendered).toContain(MARKER_END);
  expect(rendered).not.toMatch(/\bcodex\(\)/);
  expect(rendered).toContain("codex2() {\n  codex-isolate run 'codex2' -- \"$@\"\n}");
  expect(rendered).toContain("work-team() {\n  codex-isolate run 'work-team' -- \"$@\"\n}");
  expect(rendered.indexOf('codex2()')).toBeLessThan(rendered.indexOf('work-team()'));
});

test('install-shell installs bash wrappers, creates a backup, and marks isolates enabled', async () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-shell-'));
  const rcPath = join(homeDir, '.bashrc');
  writeFileSync(rcPath, 'export KEEP_ME=1\n', 'utf8');
  createRegistry(homeDir, ['work-team', 'codex2']);

  process.env.HOME = homeDir;
  process.env.SHELL = '/bin/bash';

  await parseCli(['install-shell']);

  const shellRc = readFileSync(rcPath, 'utf8');
  expect(shellRc).toContain('export KEEP_ME=1');
  expect(shellRc).toContain('work-team()');
  expect(shellRc).toContain('codex2()');
  expect(shellRc.split(MARKER_START)).toHaveLength(2);

  const backupsDir = join(homeDir, '.codex-isolate', 'backups');
  expect(existsSync(backupsDir)).toBe(true);
  const backupEntries = readdirSync(backupsDir);
  expect(backupEntries).toHaveLength(1);
  expect(readFileSync(join(backupsDir, backupEntries[0]), 'utf8')).toBe('export KEEP_ME=1\n');

  expect(loadRegistry(getRegistryPath(homeDir)).isolates.every((isolate) => isolate.shell_alias_enabled)).toBe(true);

  rmSync(homeDir, { recursive: true, force: true });
});

test('installShell is idempotent when re-run for the same bash isolate set', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-shell-'));
  const rcPath = join(homeDir, '.bashrc');
  writeFileSync(rcPath, 'export KEEP_ME=1\n', 'utf8');
  createRegistry(homeDir, ['work-team', 'codex2']);

  installShell({ homeDir, shellPath: '/bin/bash' });
  const firstInstall = readFileSync(rcPath, 'utf8');

  installShell({ homeDir, shellPath: '/bin/bash' });
  const secondInstall = readFileSync(rcPath, 'utf8');

  expect(secondInstall).toBe(firstInstall);
  expect(secondInstall.split(MARKER_START)).toHaveLength(2);

  rmSync(homeDir, { recursive: true, force: true });
});

test('uninstall-shell removes only the managed block and marks isolates disabled', async () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-shell-'));
  const rcPath = join(homeDir, '.zshrc');
  writeFileSync(rcPath, 'export KEEP_ME=1\n', 'utf8');
  createRegistry(homeDir, ['work-team', 'codex2']);

  process.env.HOME = homeDir;
  process.env.SHELL = '/bin/zsh';

  await parseCli(['install-shell']);
  await parseCli(['uninstall-shell']);

  expect(readFileSync(rcPath, 'utf8')).toBe('export KEEP_ME=1\n');
  expect(loadRegistry(getRegistryPath(homeDir)).isolates.every((isolate) => !isolate.shell_alias_enabled)).toBe(true);

  rmSync(homeDir, { recursive: true, force: true });
});

test('installShell rejects unsupported shells', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-shell-'));
  createRegistry(homeDir, ['work-team']);

  expect(() => installShell({ homeDir, shellPath: '/bin/fish' })).toThrow(/unsupported shell/i);

  rmSync(homeDir, { recursive: true, force: true });
});
