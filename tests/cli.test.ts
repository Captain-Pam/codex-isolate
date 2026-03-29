import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

const testFile = fileURLToPath(import.meta.url);
const packageRoot = resolve(dirname(testFile), '..');
const builtCliEntry = resolve(packageRoot, 'dist/index.js');
const linkRoot = mkdtempSync(resolve(tmpdir(), 'codex-isolate-link-'));
const symlinkCliEntry = resolve(linkRoot, 'codex-isolate-bin.js');

symlinkSync(builtCliEntry, symlinkCliEntry);

async function runCommand(
  command: string,
  args: string[],
  cwd = packageRoot,
  envOverrides: NodeJS.ProcessEnv = {}
) {
  const child = spawn(command, args, {
    cwd,
    env: {
      ...process.env,
      FORCE_COLOR: '0',
      ...envOverrides
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdout = '';
  let stderr = '';

  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  const [code, signal] = (await once(child, 'close')) as [number | null, NodeJS.Signals | null];
  return { code, signal, stdout, stderr };
}

function createCodexSourceHome(homeDir: string): string {
  const codexHome = resolve(homeDir, '.codex');
  mkdirSync(resolve(codexHome, 'skills'), { recursive: true });
  mkdirSync(resolve(codexHome, 'superpowers'), { recursive: true });
  writeFileSync(resolve(codexHome, 'config.toml'), 'model = "test"\n', 'utf8');
  writeFileSync(resolve(codexHome, 'AGENTS.md'), '# agents\n', 'utf8');
  return codexHome;
}

function createRegistryIsolate(
  homeDir: string,
  isolate: {
    name: string;
    shell_alias_enabled: boolean;
    created_at: string;
    logged_in: boolean;
  }
): string {
  const codexIsolateHome = resolve(homeDir, '.codex-isolate');
  const isolateHome = resolve(codexIsolateHome, 'isolates', isolate.name);
  mkdirSync(isolateHome, { recursive: true });

  if (isolate.logged_in) {
    writeFileSync(resolve(isolateHome, 'auth.json'), '{"token":"secret"}\n', 'utf8');
  }

  writeFileSync(
    resolve(codexIsolateHome, 'registry.json'),
    `${JSON.stringify(
      {
        version: 1,
        isolates: [
          {
            name: isolate.name,
            home: isolateHome,
            shell_alias_enabled: isolate.shell_alias_enabled,
            created_at: isolate.created_at
          }
        ]
      },
      null,
      2
    )}\n`,
    'utf8'
  );

  return isolateHome;
}

beforeAll(async () => {
  const build = await runCommand('npm', ['run', 'build']);
  expect(build.code).toBe(0);
  expect(build.signal).toBeNull();
});

afterAll(() => {
  rmSync(linkRoot, { recursive: true, force: true });
});

test('built CLI help lists the final public commands', async () => {
  const result = await runCommand(process.execPath, [builtCliEntry, '--help']);
  expect(result.code).toBe(0);
  expect(result.signal).toBeNull();

  const helpText = `${result.stdout}${result.stderr}`;
  expect(helpText).toContain('isolate');
  expect(helpText).toContain('login');
  expect(helpText).toContain('run');
  expect(helpText).toContain('install-shell');
  expect(helpText).toContain('uninstall-shell');
  expect(helpText).toContain('doctor');
});

test('built CLI isolate add help exits successfully and describes the real subcommand', async () => {
  const result = await runCommand(process.execPath, [builtCliEntry, 'isolate', 'add', '--help']);
  expect(result.code).toBe(0);
  expect(result.signal).toBeNull();

  const helpText = `${result.stdout}${result.stderr}`;
  expect(helpText).toContain('Usage: codex-isolate isolate add [options]');
  expect(helpText).toContain('Add a new isolate.');
  expect(helpText).toContain('Options:');
  expect(helpText).toContain('-h, --help');
});

test('symlinked built CLI entry also runs help for isolate add', async () => {
  const result = await runCommand(process.execPath, [symlinkCliEntry, 'isolate', 'add', '--help']);
  expect(result.code).toBe(0);
  expect(result.signal).toBeNull();

  const helpText = `${result.stdout}${result.stderr}`;
  expect(helpText).toContain('Usage: codex-isolate isolate add [options]');
  expect(helpText).toContain('Add a new isolate.');
});

test('built CLI isolate list renders an empty table when no isolates exist', async () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-cli-home-'));
  createCodexSourceHome(homeDir);

  const result = await runCommand(process.execPath, [builtCliEntry, 'isolate', 'list'], packageRoot, {
    HOME: homeDir
  });

  expect(result.code).toBe(0);
  expect(result.signal).toBeNull();
  expect(`${result.stdout}${result.stderr}`).toBe('NAME  HOME  LOGIN  SHELL\n----  ----  -----  -----\n');

  rmSync(homeDir, { recursive: true, force: true });
});

test('built CLI isolate list renders the NAME, HOME, LOGIN, and SHELL columns for isolates', async () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-cli-home-'));
  createCodexSourceHome(homeDir);
  createRegistryIsolate(homeDir, {
    name: 'work',
    shell_alias_enabled: true,
    created_at: '2026-03-28T20:00:00.000Z',
    logged_in: true
  });

  const result = await runCommand(process.execPath, [builtCliEntry, 'isolate', 'list'], packageRoot, {
    HOME: homeDir
  });

  expect(result.code).toBe(0);
  expect(result.signal).toBeNull();

  const lines = `${result.stdout}${result.stderr}`.trimEnd().split('\n');
  expect(lines).toHaveLength(3);
  expect(lines[0]).toMatch(/^NAME\s+HOME\s+LOGIN\s+SHELL$/);
  expect(lines[1]).toMatch(/^-+\s+-+\s+-+\s+-+$/);
  expect(lines[2]).toMatch(/^work\s+.*\/isolates\/work\s+yes\s+yes$/);

  rmSync(homeDir, { recursive: true, force: true });
});

test('built CLI isolate show prints detailed fields for one isolate', async () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-cli-home-'));
  createCodexSourceHome(homeDir);
  const isolateHome = createRegistryIsolate(homeDir, {
    name: 'work',
    shell_alias_enabled: true,
    created_at: '2026-03-28T20:00:00.000Z',
    logged_in: true
  });

  const result = await runCommand(process.execPath, [builtCliEntry, 'isolate', 'show', 'work'], packageRoot, {
    HOME: homeDir
  });

  expect(result.code).toBe(0);
  expect(result.signal).toBeNull();
  expect(`${result.stdout}${result.stderr}`).toBe(
    [
      'NAME: work',
      `HOME: ${isolateHome}`,
      'LOGIN: yes',
      'SHELL: yes',
      'CREATED_AT: 2026-03-28T20:00:00.000Z',
      ''
    ].join('\n')
  );

  rmSync(homeDir, { recursive: true, force: true });
});

test('built CLI isolate show rejects a registry isolate whose home is outside the managed path', async () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-cli-home-'));
  createCodexSourceHome(homeDir);
  const codexIsolateHome = resolve(homeDir, '.codex-isolate');
  mkdirSync(codexIsolateHome, { recursive: true });
  writeFileSync(
    resolve(codexIsolateHome, 'registry.json'),
    `${JSON.stringify(
      {
        version: 1,
        isolates: [
          {
            name: 'work',
            home: '/tmp/outside-work',
            shell_alias_enabled: true,
            created_at: '2026-03-28T20:00:00.000Z'
          }
        ]
      },
      null,
      2
    )}\n`,
    'utf8'
  );

  const result = await runCommand(process.execPath, [builtCliEntry, 'isolate', 'show', 'work'], packageRoot, {
    HOME: homeDir
  });

  expect(result.code).not.toBe(0);
  expect(result.stderr).toMatch(/managed path|isolate home/i);

  rmSync(homeDir, { recursive: true, force: true });
});

test('importing the built entry does not auto-run the CLI', async () => {
  const result = await runCommand(
    process.execPath,
    ['--input-type=module', '--eval', `await import(${JSON.stringify(pathToFileURL(builtCliEntry).href)})`]
  );
  expect(result.code).toBe(0);
  expect(result.signal).toBeNull();
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('');
});
