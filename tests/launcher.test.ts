import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createCli } from '../src/cli.js';
import { runProfile } from '../src/launcher.js';
import { getRegistryPath, saveRegistry, type RegistryV1 } from '../src/registry.js';

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock('node:child_process', () => ({
  spawn: spawnMock
}));

function createCodexExecutable(binDir: string): string {
  const codexPath = join(binDir, 'codex');
  writeFileSync(codexPath, '#!/usr/bin/env sh\nexit 0\n', 'utf8');
  chmodSync(codexPath, 0o755);
  return codexPath;
}

function createMockChildProcess(): EventEmitter {
  const child = new EventEmitter();
  return child;
}

function createWorkspace() {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-launcher-'));
  const binDir = join(homeDir, 'bin');
  const workHome = join(homeDir, '.codex-isolate', 'isolates', 'work');
  const spareHome = join(homeDir, '.codex-isolate', 'isolates', 'spare');

  mkdirSync(binDir, { recursive: true });
  mkdirSync(workHome, { recursive: true });
  mkdirSync(spareHome, { recursive: true });

  const codexPath = createCodexExecutable(binDir);
  const registryPath = getRegistryPath(homeDir);
  const registry: RegistryV1 = {
    version: 1,
    isolates: [
      {
        name: 'work',
        home: workHome,
        shell_alias_enabled: false,
        created_at: '2026-03-28T20:00:00Z'
      },
      {
        name: 'spare',
        home: spareHome,
        shell_alias_enabled: false,
        created_at: '2026-03-28T21:00:00Z'
      }
    ]
  };

  saveRegistry(registry, registryPath);

  return {
    homeDir,
    binDir,
    codexPath,
    workHome,
    spareHome
  };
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

beforeEach(() => {
  spawnMock.mockReset();
});

afterEach(() => {
  delete process.env.HOME;
  delete process.env.PATH;
  process.exitCode = undefined;
});

test('run resolves the selected isolate and forwards args after -- to codex', async () => {
  const workspace = createWorkspace();
  process.env.HOME = workspace.homeDir;
  process.env.PATH = workspace.binDir;

  spawnMock.mockImplementation(() => {
    const child = createMockChildProcess();
    queueMicrotask(() => {
      child.emit('close', 0, null);
    });
    return child;
  });

  await parseCli(['run', 'work', '--', '--theme', 'dark']);

  expect(spawnMock).toHaveBeenCalledOnce();
  const [command, args, options] = spawnMock.mock.calls[0];
  expect(command).toBe(workspace.codexPath);
  expect(args).toEqual(['--theme', 'dark']);
  expect(options?.env?.CODEX_HOME).toBe(workspace.workHome);
});

test('login <name> runs codex login with inherited stdio', async () => {
  const workspace = createWorkspace();
  process.env.HOME = workspace.homeDir;
  process.env.PATH = workspace.binDir;

  spawnMock.mockImplementation(() => {
    const child = createMockChildProcess();
    queueMicrotask(() => {
      child.emit('close', 0, null);
    });
    return child;
  });

  await parseCli(['login', 'work']);

  expect(spawnMock).toHaveBeenCalledOnce();
  const [command, args, options] = spawnMock.mock.calls[0];
  expect(command).toBe(workspace.codexPath);
  expect(args).toEqual(['login']);
  expect(options?.stdio).toBe('inherit');
  expect(options?.env?.CODEX_HOME).toBe(workspace.workHome);
});

test('login <name> --device-auth runs codex login --device-auth', async () => {
  const workspace = createWorkspace();
  process.env.HOME = workspace.homeDir;
  process.env.PATH = workspace.binDir;

  spawnMock.mockImplementation(() => {
    const child = createMockChildProcess();
    queueMicrotask(() => {
      child.emit('close', 0, null);
    });
    return child;
  });

  await parseCli(['login', 'work', '--device-auth']);

  expect(spawnMock).toHaveBeenCalledOnce();
  const [command, args, options] = spawnMock.mock.calls[0];
  expect(command).toBe(workspace.codexPath);
  expect(args).toEqual(['login', '--device-auth']);
  expect(options?.stdio).toBe('inherit');
  expect(options?.env?.CODEX_HOME).toBe(workspace.workHome);
});

test('run propagates SIGINT as a shell-friendly exit code', async () => {
  const workspace = createWorkspace();
  process.env.HOME = workspace.homeDir;
  process.env.PATH = workspace.binDir;

  spawnMock.mockImplementation(() => {
    const child = createMockChildProcess();
    queueMicrotask(() => {
      child.emit('close', null, 'SIGINT');
    });
    return child;
  });

  await parseCli(['run', 'work']);

  expect(spawnMock).toHaveBeenCalledOnce();
  expect(process.exitCode).toBe(130);
});

test('runProfile rejects when the requested isolate is missing', () => {
  const workspace = createWorkspace();
  process.env.HOME = workspace.homeDir;
  process.env.PATH = workspace.binDir;

  expect(() => runProfile('missing', [])).toThrow(/isolate missing|isolate not found/i);
});

test('run skips a directory named codex and uses the later executable in PATH', async () => {
  const workspace = createWorkspace();
  const firstBinDir = join(workspace.homeDir, 'first-bin');
  const secondBinDir = join(workspace.homeDir, 'second-bin');
  mkdirSync(firstBinDir, { recursive: true });
  mkdirSync(secondBinDir, { recursive: true });
  mkdirSync(join(firstBinDir, 'codex'));
  const secondCodexPath = createCodexExecutable(secondBinDir);

  process.env.HOME = workspace.homeDir;
  process.env.PATH = [firstBinDir, secondBinDir].join(delimiter);

  spawnMock.mockImplementation(() => {
    const child = createMockChildProcess();
    queueMicrotask(() => {
      child.emit('close', 0, null);
    });
    return child;
  });

  await parseCli(['run', 'work']);

  expect(spawnMock).toHaveBeenCalledOnce();
  const [command, args, options] = spawnMock.mock.calls[0];
  expect(command).toBe(secondCodexPath);
  expect(args).toEqual([]);
  expect(options?.env?.CODEX_HOME).toBe(workspace.workHome);
});
