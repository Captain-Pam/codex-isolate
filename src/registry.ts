import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import {
  closeSync,
  constants as fsConstants,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import {
  REGISTRY_VERSION,
  createEmptyRegistry,
  type RegistryProfileV1,
  type RegistryV1
} from './types.js';
import { isManagedProfileName } from './naming.js';
import { assertNoSymlinkAncestors } from './fs-util.js';

const CODEXX_DIRNAME = '.codex-isolate';
const REGISTRY_FILENAME = 'registry.json';

function getExpectedProfileHomePath(profileName: string, registryPath: string): string {
  const codexxHomePath = dirname(resolve(registryPath));
  return join(codexxHomePath, 'isolates', profileName);
}

function getRegistryProfileError(value: unknown, registryPath: string): string | null {
  if (typeof value !== 'object' || value === null) {
    return 'Registry contains an invalid isolate entry.';
  }

  const candidate = value as Partial<RegistryProfileV1>;
  if (typeof candidate.name !== 'string') {
    return 'Registry contains an invalid isolate entry.';
  }

  if (typeof candidate.home !== 'string') {
    return 'Registry contains an invalid isolate entry.';
  }

  if (typeof candidate.shell_alias_enabled !== 'boolean' || typeof candidate.created_at !== 'string') {
    return 'Registry contains an invalid isolate entry.';
  }

  if (!isManagedProfileName(candidate.name)) {
    return `Registry contains an invalid isolate name: ${candidate.name}`;
  }

  const expectedHomePath = getExpectedProfileHomePath(candidate.name, registryPath);
  if (candidate.home !== expectedHomePath) {
    return `Registry isolate home does not match the managed path for ${candidate.name}: ${candidate.home}`;
  }

  return null;
}

function normalizeRegistry(input: unknown, registryPath: string): RegistryV1 {
  if (typeof input !== 'object' || input === null) {
    throw new Error('Registry file must contain a JSON object.');
  }

  const candidate = input as Partial<RegistryV1> & { isolates?: unknown };
  if (candidate.version !== REGISTRY_VERSION) {
    throw new Error(`Unsupported registry version: ${String(candidate.version)}`);
  }

  if (!Array.isArray(candidate.isolates)) {
    throw new Error('Registry isolates must be an array.');
  }

  const profiles: RegistryProfileV1[] = [];
  const seenNames = new Set<string>();

  for (const profile of candidate.isolates) {
    const profileError = getRegistryProfileError(profile, registryPath);
    if (profileError !== null) {
      throw new Error(profileError);
    }

    const typedProfile = profile as RegistryProfileV1;

    if (seenNames.has(typedProfile.name)) {
      throw new Error(`Duplicate isolate name: ${typedProfile.name}`);
    }

    seenNames.add(typedProfile.name);
    profiles.push(typedProfile);
  }

  return {
    version: REGISTRY_VERSION,
    isolates: profiles
  };
}

export function getCodexxHomePath(homeDir: string = homedir()): string {
  return join(homeDir, CODEXX_DIRNAME);
}

export function getRegistryPath(homeDir: string = homedir()): string {
  return join(getCodexxHomePath(homeDir), REGISTRY_FILENAME);
}

export function loadRegistry(registryPath: string = getRegistryPath()): RegistryV1 {
  assertNoSymlinkAncestors(registryPath, 'registry path');

  let registryFd: number | undefined;
  try {
    registryFd = openSync(registryPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') {
      return createEmptyRegistry();
    }
    throw error;
  }

  try {
    const raw = readFileSync(registryFd, 'utf8');
    return normalizeRegistry(JSON.parse(raw) as unknown, registryPath);
  } finally {
    closeSync(registryFd);
  }
}

export function saveRegistry(registry: RegistryV1, registryPath: string = getRegistryPath()): void {
  const normalized = normalizeRegistry(registry, registryPath);
  assertNoSymlinkAncestors(registryPath, 'registry path');
  const registryDirPath = dirname(registryPath);
  mkdirSync(registryDirPath, { recursive: true });
  const stagingDirPath = mkdtempSync(join(registryDirPath, '.registry-staging-'));
  const stagingRegistryPath = join(stagingDirPath, REGISTRY_FILENAME);
  const registryFd = openSync(
    stagingRegistryPath,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
    0o600
  );

  try {
    try {
      writeFileSync(registryFd, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
      fsyncSync(registryFd);
    } finally {
      closeSync(registryFd);
    }

    renameSync(stagingRegistryPath, registryPath);
  } catch (error) {
    rmSync(stagingDirPath, { recursive: true, force: true });
    throw error;
  }

  rmSync(stagingDirPath, { recursive: true, force: true });
}
