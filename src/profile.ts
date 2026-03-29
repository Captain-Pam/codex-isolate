import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { allocateNextDefaultName, validateProfileName } from './naming.js';
import { getRegistryPath, loadRegistry, saveRegistry } from './registry.js';
import {
  assertManagedProfilesRoot,
  createSharedLinks,
  getCodexHomePath,
  getProfileHomePath as resolveProfileHomePath
} from './fs-util.js';
import { type RegistryProfileV1 } from './types.js';

export interface ProfileWorkspaceOptions {
  homeDir?: string;
  registryPath?: string;
}

export interface AddedProfile extends RegistryProfileV1 {}

export interface InspectedProfile extends AddedProfile {
  login: boolean;
}

export function getProfileHomePath(profileName: string, homeDir: string): string {
  return resolveProfileHomePath(profileName, homeDir);
}

function inspectIsolate(isolate: RegistryProfileV1): InspectedProfile {
  return {
    ...isolate,
    login: existsSync(join(isolate.home, 'auth.json'))
  };
}

export function addProfile(profileName?: string, options: ProfileWorkspaceOptions = {}): AddedProfile {
  const homeDir = options.homeDir ?? homedir();
  const registryPath = options.registryPath ?? getRegistryPath(homeDir);
  const registry = loadRegistry(registryPath);
  const resolvedName = profileName ?? allocateNextDefaultName(registry.isolates.map((isolate) => isolate.name));

  if (profileName !== undefined) {
    validateProfileName(resolvedName);
  }

  if (registry.isolates.some((isolate) => isolate.name === resolvedName)) {
    throw new Error(`Isolate already exists: ${resolvedName}`);
  }

  const profileHomePath = resolveProfileHomePath(resolvedName, homeDir);
  const sourceHomePath = getCodexHomePath(homeDir);
  createSharedLinks(profileHomePath, sourceHomePath, homeDir);

  const isolate: AddedProfile = {
    name: resolvedName,
    home: profileHomePath,
    shell_alias_enabled: false,
    created_at: new Date().toISOString()
  };

  registry.isolates.push(isolate);

  try {
    saveRegistry(registry, registryPath);
  } catch (error) {
    rmSync(profileHomePath, { recursive: true, force: true });
    throw error;
  }

  return isolate;
}

export function listProfiles(options: ProfileWorkspaceOptions = {}): InspectedProfile[] {
  const homeDir = options.homeDir ?? homedir();
  const registryPath = options.registryPath ?? getRegistryPath(homeDir);
  const registry = loadRegistry(registryPath);

  return registry.isolates.map((isolate) => inspectIsolate(isolate));
}

export function showProfile(profileName: string, options: ProfileWorkspaceOptions = {}): InspectedProfile {
  const homeDir = options.homeDir ?? homedir();
  const registryPath = options.registryPath ?? getRegistryPath(homeDir);
  const registry = loadRegistry(registryPath);
  const isolate = registry.isolates.find((entry) => entry.name === profileName);

  if (isolate === undefined) {
    throw new Error(`Isolate not found: ${profileName}`);
  }

  return inspectIsolate(isolate);
}

export function removeProfile(profileName: string, options: ProfileWorkspaceOptions = {}): AddedProfile {
  const homeDir = options.homeDir ?? homedir();
  const registryPath = options.registryPath ?? getRegistryPath(homeDir);
  const registry = loadRegistry(registryPath);
  const existingIsolate = registry.isolates.find((isolate) => isolate.name === profileName);

  if (existingIsolate === undefined) {
    throw new Error(`Isolate not found: ${profileName}`);
  }

  const expectedHomePath = resolveProfileHomePath(profileName, homeDir);
  if (existingIsolate.home !== expectedHomePath) {
    throw new Error(`Registry home does not match managed path for isolate: ${profileName}`);
  }

  const isolatesRootPath = assertManagedProfilesRoot(homeDir);
  const removalStagingRoot = mkdtempSync(join(isolatesRootPath, `${profileName}-removing-`));
  const stagedHomePath = join(removalStagingRoot, profileName);

  renameSync(existingIsolate.home, stagedHomePath);

  registry.isolates = registry.isolates.filter((isolate) => isolate.name !== profileName);

  try {
    saveRegistry(registry, registryPath);
  } catch (error) {
    renameSync(stagedHomePath, existingIsolate.home);
    rmSync(removalStagingRoot, { recursive: true, force: true });
    throw error;
  }

  rmSync(removalStagingRoot, { recursive: true, force: true });
  return existingIsolate;
}
