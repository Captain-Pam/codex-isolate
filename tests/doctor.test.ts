import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createCli } from '../src/cli.js';
import { runDoctor } from '../src/doctor.js';
import { PROFILE_SHARED_ITEMS } from '../src/fs-util.js';
import { getRegistryPath, saveRegistry, type RegistryV1 } from '../src/registry.js';

function createCodexExecutable(binDir: string): string {
  const codexPath = join(binDir, 'codex');
  writeFileSync(codexPath, '#!/usr/bin/env sh\nexit 0\n', 'utf8');
  chmodSync(codexPath, 0o755);
  return codexPath;
}

function createCodexSourceHome(homeDir: string, missingSharedItems: readonly string[] = []): string {
  const codexHome = join(homeDir, '.codex');
  mkdirSync(codexHome, { recursive: true });

  for (const item of PROFILE_SHARED_ITEMS) {
    if (missingSharedItems.includes(item.name)) {
      continue;
    }

    const targetPath = join(codexHome, item.name);
    if (item.kind === 'dir') {
      mkdirSync(targetPath, { recursive: true });
    } else {
      writeFileSync(targetPath, `${item.name}\n`, 'utf8');
    }
  }

  return codexHome;
}

function createRegistry(homeDir: string, isolateName: string): string {
  const isolateHome = join(homeDir, '.codex-isolate', 'isolates', isolateName);
  mkdirSync(isolateHome, { recursive: true });

  const registry: RegistryV1 = {
    version: 1,
    isolates: [
      {
        name: isolateName,
        home: isolateHome,
        shell_alias_enabled: false,
        created_at: '2026-03-28T20:00:00Z'
      }
    ]
  };

  saveRegistry(registry, getRegistryPath(homeDir));
  return isolateHome;
}

function populateSharedLinks(sourceHome: string, profileHome: string, missingSharedItems: readonly string[] = []): void {
  for (const item of PROFILE_SHARED_ITEMS) {
    if (missingSharedItems.includes(item.name)) {
      continue;
    }

    symlinkSync(join(sourceHome, item.name), join(profileHome, item.name), item.kind);
  }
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
  delete process.env.PATH;
  process.exitCode = undefined;
});

test('doctor passes for a healthy managed isolate workspace', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-doctor-'));
  const binDir = join(homeDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  const codexPath = createCodexExecutable(binDir);
  const sourceHome = createCodexSourceHome(homeDir);
  const isolateHome = createRegistry(homeDir, 'work');
  populateSharedLinks(sourceHome, isolateHome);

  const report = runDoctor({ homeDir, pathEnv: binDir });

  expect(report.ok).toBe(true);
  expect(report.lines).toContain(`PASS codex executable: ${codexPath}`);
  expect(report.lines).toContain(`PASS isolate work: shared links intact`);

  rmSync(homeDir, { recursive: true, force: true });
});

test('doctor fails when codex is missing from PATH', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-doctor-'));
  createCodexSourceHome(homeDir);

  const report = runDoctor({ homeDir, pathEnv: '' });

  expect(report.ok).toBe(false);
  expect(report.lines).toEqual([
    'FAIL codex executable: unable to locate codex because PATH is not set.'
  ]);

  rmSync(homeDir, { recursive: true, force: true });
});

test('doctor fails when a required shared source is missing from the original codex home', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-doctor-'));
  const binDir = join(homeDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  createCodexExecutable(binDir);
  createCodexSourceHome(homeDir, ['skills']);

  const report = runDoctor({ homeDir, pathEnv: binDir });

  expect(report.ok).toBe(false);
  expect(report.lines).toContain(`FAIL shared source: missing ${join(homeDir, '.codex', 'skills')}`);

  rmSync(homeDir, { recursive: true, force: true });
});

test('doctor fails when an isolate shared link is broken', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-doctor-'));
  const binDir = join(homeDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  createCodexExecutable(binDir);
  const sourceHome = createCodexSourceHome(homeDir);
  const isolateHome = createRegistry(homeDir, 'work');
  populateSharedLinks(sourceHome, isolateHome);
  rmSync(join(isolateHome, 'skills'));
  writeFileSync(join(isolateHome, 'skills'), 'not-a-link\n', 'utf8');

  const report = runDoctor({ homeDir, pathEnv: binDir });

  expect(report.ok).toBe(false);
  expect(report.lines).toContain(`FAIL isolate work: shared item is not a symlink: ${join(isolateHome, 'skills')}`);

  rmSync(homeDir, { recursive: true, force: true });
});

test('doctor fails when an isolate home is incomplete', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-doctor-'));
  const binDir = join(homeDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  createCodexExecutable(binDir);
  const sourceHome = createCodexSourceHome(homeDir);
  const isolateHome = createRegistry(homeDir, 'work');
  populateSharedLinks(sourceHome, isolateHome, ['AGENTS.md']);

  const report = runDoctor({ homeDir, pathEnv: binDir });

  expect(report.ok).toBe(false);
  expect(report.lines).toContain(`FAIL isolate work: missing shared item: ${join(isolateHome, 'AGENTS.md')}`);

  rmSync(homeDir, { recursive: true, force: true });
});

test('doctor command exits non-zero when a critical check fails', async () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-doctor-'));
  const binDir = join(homeDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  createCodexExecutable(binDir);
  createCodexSourceHome(homeDir, ['skills']);

  process.env.HOME = homeDir;
  process.env.PATH = ['', binDir].join(delimiter);

  await parseCli(['doctor']);

  expect(process.exitCode).toBe(1);

  rmSync(homeDir, { recursive: true, force: true });
});
