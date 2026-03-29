import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, vi } from 'vitest';
import {
  getRegistryPath,
  loadRegistry,
  saveRegistry,
  type RegistryV1
} from '../src/registry.js';

test('missing registry file returns an empty v1 structure', () => {
  const tempDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const registryPath = resolve(tempDir, 'registry.json');

  expect(loadRegistry(registryPath)).toEqual({
    version: 1,
    isolates: []
  });

  rmSync(tempDir, { recursive: true, force: true });
});

test('saving then loading preserves isolates', () => {
  const tempDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const registryPath = resolve(tempDir, 'registry.json');
  const registry: RegistryV1 = {
    version: 1,
    isolates: [
      {
        name: 'work',
        home: join(tempDir, 'isolates', 'work'),
        shell_alias_enabled: true,
        created_at: '2026-03-28T20:00:00Z'
      }
    ]
  };

  saveRegistry(registry, registryPath);
  expect(loadRegistry(registryPath)).toEqual(registry);

  rmSync(tempDir, { recursive: true, force: true });
});

test('saving then loading preserves auto-generated isolates', () => {
  const tempDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const registryPath = resolve(tempDir, 'registry.json');
  const registry: RegistryV1 = {
    version: 1,
    isolates: [
      {
        name: 'codex2',
        home: join(tempDir, 'isolates', 'codex2'),
        shell_alias_enabled: false,
        created_at: '2026-03-28T20:00:00Z'
      }
    ]
  };

  saveRegistry(registry, registryPath);
  expect(loadRegistry(registryPath)).toEqual(registry);

  rmSync(tempDir, { recursive: true, force: true });
});

test('loading rejects an isolate home outside the managed isolates root', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const registryPath = getRegistryPath(homeDir);
  mkdirSync(resolve(homeDir, '.codex-isolate'), { recursive: true });

  writeFileSync(
    registryPath,
    `${JSON.stringify(
      {
        version: 1,
        isolates: [
          {
            name: 'work',
            home: '/tmp/outside-work',
            shell_alias_enabled: false,
            created_at: '2026-03-28T20:00:00Z'
          }
        ]
      },
      null,
      2
    )}\n`,
    'utf8'
  );

  expect(() => loadRegistry(registryPath)).toThrow(/managed path|isolate home/i);

  rmSync(homeDir, { recursive: true, force: true });
});

test('duplicate isolate names are rejected', () => {
  const tempDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const registryPath = resolve(tempDir, 'registry.json');

  expect(() =>
    saveRegistry(
      {
        version: 1,
        isolates: [
          {
            name: 'work',
            home: join(tempDir, 'isolates', 'work'),
            shell_alias_enabled: false,
            created_at: '2026-03-28T20:00:00Z'
          },
          {
            name: 'work',
            home: join(tempDir, 'isolates', 'work'),
            shell_alias_enabled: true,
            created_at: '2026-03-28T21:00:00Z'
          }
        ]
      },
      registryPath
    )
  ).toThrow(/duplicate/i);

  rmSync(tempDir, { recursive: true, force: true });
});

test('loading a symlinked registry file is rejected without touching the target', () => {
  const tempDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const registryPath = resolve(tempDir, 'registry.json');
  const victimPath = resolve(tempDir, 'victim.json');
  const victimText = '{\n  "version": 1,\n  "isolates": []\n}\n';

  writeFileSync(victimPath, victimText, 'utf8');
  symlinkSync(victimPath, registryPath);

  expect(() => loadRegistry(registryPath)).toThrow(/symlink/i);
  expect(readFileSync(victimPath, 'utf8')).toBe(victimText);

  rmSync(tempDir, { recursive: true, force: true });
});

test('saving to a symlinked registry file is rejected without touching the target', () => {
  const tempDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const registryPath = resolve(tempDir, 'registry.json');
  const victimPath = resolve(tempDir, 'victim.json');
  const victimText = '{\n  "version": 1,\n  "isolates": []\n}\n';

  writeFileSync(victimPath, victimText, 'utf8');
  symlinkSync(victimPath, registryPath);

  expect(() =>
    saveRegistry(
      {
        version: 1,
        isolates: [
          {
            name: 'work',
            home: join(tempDir, 'isolates', 'work'),
            shell_alias_enabled: false,
            created_at: '2026-03-28T20:00:00Z'
          }
        ]
      },
      registryPath
    )
  ).toThrow(/symlink/i);
  expect(readFileSync(victimPath, 'utf8')).toBe(victimText);

  rmSync(tempDir, { recursive: true, force: true });
});

test('saving preserves the previous registry when writing the replacement payload fails', async () => {
  const tempDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const registryPath = resolve(tempDir, 'registry.json');
  const originalText = `${JSON.stringify(
    {
      version: 1,
      isolates: [
        {
          name: 'work',
          home: join(tempDir, 'isolates', 'work'),
          shell_alias_enabled: false,
          created_at: '2026-03-28T20:00:00Z'
        }
      ]
    },
    null,
    2
  )}\n`;

  writeFileSync(registryPath, originalText, 'utf8');

  vi.resetModules();
  vi.doMock('node:fs', async () => {
    const actual = await vi.importActual<typeof import('node:fs')>('node:fs');

    return {
      ...actual,
      writeFileSync(target: number | import('node:fs').PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: import('node:fs').WriteFileOptions) {
        if (typeof target === 'number') {
          actual.writeSync(target, '{"version":1');
          throw new Error('simulated write failure');
        }

        return actual.writeFileSync(target, data, options);
      }
    };
  });

  try {
    const { saveRegistry: saveRegistryWithMockedFs } = await import('../src/registry.js');

    expect(() =>
      saveRegistryWithMockedFs(
        {
          version: 1,
          isolates: [
            {
              name: 'work',
              home: join(tempDir, 'isolates', 'work'),
              shell_alias_enabled: true,
              created_at: '2026-03-28T21:00:00Z'
            }
          ]
        },
        registryPath
      )
    ).toThrow(/simulated write failure/i);
  } finally {
    vi.doUnmock('node:fs');
    vi.resetModules();
  }

  expect(readFileSync(registryPath, 'utf8')).toBe(originalText);

  rmSync(tempDir, { recursive: true, force: true });
});

test('saving to the default registry path rejects a symlinked codex-isolate home', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const codexIsolateHomeTarget = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-target-'));
  const registryPath = getRegistryPath(homeDir);
  const victimPath = join(codexIsolateHomeTarget, 'registry.json');
  const victimText = '{\n  "version": 1,\n  "isolates": []\n}\n';

  writeFileSync(victimPath, victimText, 'utf8');
  symlinkSync(codexIsolateHomeTarget, resolve(homeDir, '.codex-isolate'), 'dir');

  expect(() =>
    saveRegistry(
      {
        version: 1,
        isolates: []
      },
      registryPath
    )
  ).toThrow(/symlink/i);
  expect(readFileSync(victimPath, 'utf8')).toBe(victimText);

  rmSync(homeDir, { recursive: true, force: true });
  rmSync(codexIsolateHomeTarget, { recursive: true, force: true });
});

test('loading the default registry path rejects a symlinked codex-isolate home', () => {
  const homeDir = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-'));
  const codexIsolateHomeTarget = mkdtempSync(resolve(tmpdir(), 'codex-isolate-registry-target-'));
  const registryPath = getRegistryPath(homeDir);
  const victimPath = join(codexIsolateHomeTarget, 'registry.json');
  const victimText = '{\n  "version": 1,\n  "isolates": []\n}\n';

  writeFileSync(victimPath, victimText, 'utf8');
  symlinkSync(codexIsolateHomeTarget, resolve(homeDir, '.codex-isolate'), 'dir');

  expect(() => loadRegistry(registryPath)).toThrow(/symlink/i);
  expect(readFileSync(victimPath, 'utf8')).toBe(victimText);

  rmSync(homeDir, { recursive: true, force: true });
  rmSync(codexIsolateHomeTarget, { recursive: true, force: true });
});

test('saving the default registry path rejects a symlinked homeDir ancestor', () => {
  const targetHome = mkdtempSync(resolve(tmpdir(), 'codex-isolate-home-target-'));
  const linkHome = mkdtempSync(resolve(tmpdir(), 'codex-isolate-home-link-'));
  rmSync(linkHome, { recursive: true, force: true });
  symlinkSync(targetHome, linkHome, 'dir');

  const registryPath = getRegistryPath(linkHome);
  expect(() => saveRegistry({ version: 1, isolates: [] }, registryPath)).toThrow(/symlink/i);
  expect(existsSync(join(targetHome, '.codex-isolate', 'registry.json'))).toBe(false);

  rmSync(linkHome, { recursive: true, force: true });
  rmSync(targetHome, { recursive: true, force: true });
});

test('loading the default registry path rejects a symlinked homeDir ancestor', () => {
  const targetHome = mkdtempSync(resolve(tmpdir(), 'codex-isolate-home-target-'));
  const linkHome = mkdtempSync(resolve(tmpdir(), 'codex-isolate-home-link-'));
  rmSync(linkHome, { recursive: true, force: true });
  symlinkSync(targetHome, linkHome, 'dir');

  const registryPath = getRegistryPath(linkHome);
  expect(() => loadRegistry(registryPath)).toThrow(/symlink/i);
  expect(existsSync(join(targetHome, '.codex-isolate', 'registry.json'))).toBe(false);

  rmSync(linkHome, { recursive: true, force: true });
  rmSync(targetHome, { recursive: true, force: true });
});

test('registry path helper resolves under the codex-isolate home', () => {
  expect(getRegistryPath('/home/user')).toBe('/home/user/.codex-isolate/registry.json');
});
