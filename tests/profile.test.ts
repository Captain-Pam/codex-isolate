import { chmodSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { loadRegistry } from '../src/registry.js';
import { addProfile, getProfileHomePath, removeProfile } from '../src/profile.js';

function createCodexSourceHome(homeDir: string): string {
  const codexHome = join(homeDir, '.codex');
  mkdirSync(join(codexHome, 'skills'), { recursive: true });
  mkdirSync(join(codexHome, 'superpowers'), { recursive: true });
  writeFileSync(join(codexHome, 'config.toml'), 'model = "test"\n', 'utf8');
  writeFileSync(join(codexHome, 'AGENTS.md'), '# agents\n', 'utf8');

  writeFileSync(join(codexHome, 'auth.json'), '{"token":"secret"}\n', 'utf8');
  mkdirSync(join(codexHome, 'accounts'), { recursive: true });
  mkdirSync(join(codexHome, 'sessions'), { recursive: true });
  writeFileSync(join(codexHome, 'history.jsonl'), '{"event":"history"}\n', 'utf8');
  mkdirSync(join(codexHome, 'log'), { recursive: true });
  writeFileSync(join(codexHome, 'state_5.sqlite'), 'sqlite-binary-placeholder', 'utf8');
  return codexHome;
}

test('isolate add creates a managed home with shared links and leaves runtime state unlinked', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-'));
  const codexHome = createCodexSourceHome(homeDir);

  const profile = addProfile('work', { homeDir });
  const profileHome = getProfileHomePath('work', homeDir);

  expect(profile.name).toBe('work');
  expect(profile.home).toBe(profileHome);
  expect(existsSync(profileHome)).toBe(true);

  for (const entry of ['skills', 'superpowers', 'config.toml', 'AGENTS.md']) {
    const linkPath = join(profileHome, entry);
    expect(lstatSync(linkPath).isSymbolicLink()).toBe(true);
    expect(realpathSync(linkPath)).toBe(join(codexHome, entry));
  }

  for (const entry of ['auth.json', 'accounts', 'sessions', 'history.jsonl', 'log', 'state_5.sqlite']) {
    expect(existsSync(join(profileHome, entry))).toBe(false);
  }

  const registryPath = join(homeDir, '.codex-isolate', 'registry.json');
  expect(loadRegistry(registryPath)).toMatchObject({
    version: 1,
    isolates: [
      {
        name: 'work',
        home: profileHome,
        shell_alias_enabled: false
      }
    ]
  });

  rmSync(homeDir, { recursive: true, force: true });
});

test('isolate add without a name allocates codex2', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-'));
  createCodexSourceHome(homeDir);

  const profile = addProfile(undefined, { homeDir });

  expect(profile.name).toBe('codex2');
  expect(profile.home).toBe(getProfileHomePath('codex2', homeDir));

  rmSync(homeDir, { recursive: true, force: true });
});

test('isolate remove deletes the managed home, updates the registry, and leaves the original codex home untouched', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-'));
  const codexHome = createCodexSourceHome(homeDir);
  writeFileSync(join(codexHome, 'keep.txt'), 'keep\n', 'utf8');

  const profile = addProfile('work', { homeDir });
  expect(existsSync(profile.home)).toBe(true);

  removeProfile('work', { homeDir });

  expect(existsSync(profile.home)).toBe(false);
  expect(loadRegistry(join(homeDir, '.codex-isolate', 'registry.json'))).toEqual({
    version: 1,
    isolates: []
  });
  expect(existsSync(join(codexHome, 'AGENTS.md'))).toBe(true);
  expect(existsSync(join(codexHome, 'keep.txt'))).toBe(true);
  expect(readFileSync(join(codexHome, 'keep.txt'), 'utf8')).toBe('keep\n');

  rmSync(homeDir, { recursive: true, force: true });
});

test('isolate add rejects a symlinked isolates root instead of creating a home outside containment', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-symlink-root-'));
  const codexHome = createCodexSourceHome(homeDir);
  const outsideRoot = mkdtempSync(resolve(tmpdir(), 'codex-isolate-outside-'));
  mkdirSync(join(homeDir, '.codex-isolate'), { recursive: true });
  symlinkSync(outsideRoot, join(homeDir, '.codex-isolate', 'isolates'), 'dir');

  expect(() => addProfile('work', { homeDir })).toThrow(/isolates root|containment|symlink/i);
  expect(existsSync(join(outsideRoot, 'work'))).toBe(false);
  expect(existsSync(join(codexHome, 'AGENTS.md'))).toBe(true);

  rmSync(homeDir, { recursive: true, force: true });
  rmSync(outsideRoot, { recursive: true, force: true });
});

test('isolate remove rejects a symlinked isolates root instead of removing outside containment', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-symlink-remove-'));
  createCodexSourceHome(homeDir);
  const outsideRoot = mkdtempSync(resolve(tmpdir(), 'codex-isolate-outside-'));
  const registryPath = join(homeDir, '.codex-isolate', 'registry.json');
  mkdirSync(join(homeDir, '.codex-isolate'), { recursive: true });
  symlinkSync(outsideRoot, join(homeDir, '.codex-isolate', 'isolates'), 'dir');
  mkdirSync(outsideRoot, { recursive: true });
  writeFileSync(
    registryPath,
    JSON.stringify(
      {
        version: 1,
        isolates: [
          {
            name: 'work',
            home: join(homeDir, '.codex-isolate', 'isolates', 'work'),
            shell_alias_enabled: false,
            created_at: '2026-03-28T20:00:00Z'
          }
        ]
      },
      null,
      2
    ),
    'utf8'
  );

  expect(() => removeProfile('work', { homeDir })).toThrow(/isolates root|containment|symlink/i);
  expect(existsSync(join(outsideRoot, 'work'))).toBe(false);
  expect(loadRegistry(registryPath)).toEqual({
    version: 1,
    isolates: [
      {
        name: 'work',
        home: join(homeDir, '.codex-isolate', 'isolates', 'work'),
        shell_alias_enabled: false,
        created_at: '2026-03-28T20:00:00Z'
      }
    ]
  });

  rmSync(homeDir, { recursive: true, force: true });
  rmSync(outsideRoot, { recursive: true, force: true });
});

test('isolate remove rejects a tampered registry home that does not match the managed path for that isolate name', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-tamper-'));
  createCodexSourceHome(homeDir);
  const victimHome = join(homeDir, '.codex-isolate', 'isolates', 'victim');
  mkdirSync(victimHome, { recursive: true });
  writeFileSync(join(victimHome, 'user-note.txt'), 'keep\n', 'utf8');

  const registryPath = join(homeDir, '.codex-isolate', 'registry.json');
  writeFileSync(
    registryPath,
    JSON.stringify(
      {
        version: 1,
        isolates: [
          {
            name: 'work',
            home: victimHome,
            shell_alias_enabled: false,
            created_at: '2026-03-28T20:00:00Z'
          }
        ]
      },
      null,
      2
    ),
    'utf8'
  );

  expect(() => removeProfile('work', { homeDir })).toThrow(/managed path|mismatch|containment/i);
  expect(existsSync(victimHome)).toBe(true);
  expect(readFileSync(join(victimHome, 'user-note.txt'), 'utf8')).toBe('keep\n');

  rmSync(homeDir, { recursive: true, force: true });
});

test('isolate add rolls back a partial home and does not write registry state when a target conflict occurs', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-partial-'));
  const codexHome = createCodexSourceHome(homeDir);
  const conflictDir = join(homeDir, '.codex-isolate', 'isolates', 'work');
  mkdirSync(conflictDir, { recursive: true });
  writeFileSync(join(conflictDir, 'skills'), 'conflict\n', 'utf8');

  expect(() => addProfile('work', { homeDir })).toThrow();
  expect(existsSync(conflictDir)).toBe(true);
  expect(existsSync(join(conflictDir, 'superpowers'))).toBe(false);
  expect(existsSync(join(homeDir, '.codex-isolate', 'registry.json'))).toBe(false);
  expect(existsSync(join(codexHome, 'skills'))).toBe(true);

  rmSync(homeDir, { recursive: true, force: true });
});

test('isolate add rolls back the created home if registry save fails', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-add-savefail-'));
  createCodexSourceHome(homeDir);
  const codexIsolateHome = join(homeDir, '.codex-isolate');
  mkdirSync(join(codexIsolateHome, 'isolates'), { recursive: true });
  const registryPath = join(homeDir, '.codex-isolate', 'registry.json');
  writeFileSync(registryPath, '{\n  "version": 1,\n  "isolates": []\n}\n', 'utf8');
  chmodSync(codexIsolateHome, 0o500);

  try {
    expect(() => addProfile('work', { homeDir })).toThrow(/permission denied|eacces/i);
  } finally {
    chmodSync(codexIsolateHome, 0o700);
  }

  expect(existsSync(join(homeDir, '.codex-isolate', 'isolates', 'work'))).toBe(false);
  expect(readFileSync(registryPath, 'utf8')).toContain('"isolates": []');

  rmSync(homeDir, { recursive: true, force: true });
});

test('isolate add rejects a symlinked registry file without overwriting its target', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-add-symlink-'));
  createCodexSourceHome(homeDir);
  const victimPath = join(homeDir, 'victim.json');
  const registryPath = join(homeDir, '.codex-isolate', 'registry.json');
  const victimText = '{\n  "version": 1,\n  "isolates": []\n}\n';

  mkdirSync(join(homeDir, '.codex-isolate'), { recursive: true });
  writeFileSync(victimPath, victimText, 'utf8');
  symlinkSync(victimPath, registryPath);

  expect(() => addProfile('work', { homeDir })).toThrow(/symlink/i);
  expect(readFileSync(victimPath, 'utf8')).toBe(victimText);
  expect(existsSync(join(homeDir, '.codex-isolate', 'isolates', 'work'))).toBe(false);

  rmSync(homeDir, { recursive: true, force: true });
});

test('isolate add rejects a symlinked homeDir ancestor instead of writing under the target home', () => {
  const targetHome = mkdtempSync(resolve(tmpdir(), 'codex-isolate-home-target-'));
  const linkHome = mkdtempSync(resolve(tmpdir(), 'codex-isolate-home-link-'));
  rmSync(linkHome, { recursive: true, force: true });
  symlinkSync(targetHome, linkHome, 'dir');

  const codexHome = createCodexSourceHome(targetHome);

  expect(() => addProfile('work', { homeDir: linkHome })).toThrow(/symlink/i);
  expect(existsSync(join(targetHome, '.codex-isolate', 'isolates', 'work'))).toBe(false);
  expect(existsSync(join(targetHome, '.codex-isolate', 'registry.json'))).toBe(false);
  expect(existsSync(join(codexHome, 'AGENTS.md'))).toBe(true);

  rmSync(linkHome, { recursive: true, force: true });
  rmSync(targetHome, { recursive: true, force: true });
});

test('isolate remove restores the home if registry save fails', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-remove-savefail-'));
  createCodexSourceHome(homeDir);
  const added = addProfile('work', { homeDir });
  const registryPath = join(homeDir, '.codex-isolate', 'registry.json');
  const codexIsolateHome = join(homeDir, '.codex-isolate');
  chmodSync(codexIsolateHome, 0o500);

  try {
    expect(() => removeProfile('work', { homeDir })).toThrow(/permission denied|eacces/i);
  } finally {
    chmodSync(codexIsolateHome, 0o700);
  }

  expect(existsSync(added.home)).toBe(true);
  expect(readFileSync(registryPath, 'utf8')).toContain('"work"');

  rmSync(homeDir, { recursive: true, force: true });
});
