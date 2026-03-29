import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export interface SharedItemSpec {
  name: string;
  kind: 'file' | 'dir';
}

export const PROFILE_SHARED_ITEMS: readonly SharedItemSpec[] = [
  { name: 'skills', kind: 'dir' },
  { name: 'superpowers', kind: 'dir' },
  { name: 'config.toml', kind: 'file' },
  { name: 'AGENTS.md', kind: 'file' }
] as const;

export const PROFILE_ISOLATED_ITEMS: readonly string[] = [
  'auth.json',
  'accounts',
  'sessions',
  'history.jsonl',
  'log',
  'state_*.sqlite'
] as const;

export function getCodexHomePath(homeDir: string): string {
  return join(homeDir, '.codex');
}

export function getCodexxHomePath(homeDir: string): string {
  return join(homeDir, '.codex-isolate');
}

export function getProfilesRootPath(homeDir: string): string {
  return join(getCodexxHomePath(homeDir), 'isolates');
}

export function getProfileHomePath(profileName: string, homeDir: string): string {
  return join(getProfilesRootPath(homeDir), profileName);
}

export function assertNoSymlinkAncestors(pathname: string, label: string): void {
  let currentPath = resolve(pathname);

  while (true) {
    try {
      if (lstatSync(currentPath).isSymbolicLink()) {
        throw new Error(`Refusing to use symlinked ${label}: ${currentPath}`);
      }
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') {
        throw error;
      }
    }

    const parentPath = dirname(currentPath);
    if (parentPath === currentPath) {
      return;
    }

    currentPath = parentPath;
  }
}

export function assertManagedProfilesRoot(homeDir: string): string {
  const profilesRootPath = getProfilesRootPath(homeDir);
  assertNoSymlinkAncestors(profilesRootPath, 'isolates root');

  if (existsSync(profilesRootPath)) {
    const stats = lstatSync(profilesRootPath);
    if (stats.isSymbolicLink()) {
      throw new Error(`Refusing to use symlinked isolates root: ${profilesRootPath}`);
    }

    const resolvedProfilesRootPath = realpathSync(profilesRootPath);
    if (resolvedProfilesRootPath !== resolve(profilesRootPath)) {
      throw new Error(`Refusing to use relocated isolates root: ${profilesRootPath}`);
    }
  }

  return profilesRootPath;
}

export function validateSharedSources(sourceHomePath: string, sharedItems: readonly SharedItemSpec[] = PROFILE_SHARED_ITEMS): void {
  for (const item of sharedItems) {
    const sourcePath = resolve(sourceHomePath, item.name);
    if (!existsSync(sourcePath)) {
      throw new Error(`Missing required shared source: ${sourcePath}`);
    }
  }
}

function createLinkedItem(sourcePath: string, destinationPath: string, kind: SharedItemSpec['kind']): void {
  symlinkSync(sourcePath, destinationPath, kind);
}

export function createSharedLinks(
  profileHomePath: string,
  sourceHomePath: string,
  homeDir: string,
  sharedItems: readonly SharedItemSpec[] = PROFILE_SHARED_ITEMS
): void {
  const profilesRootPath = assertManagedProfilesRoot(homeDir);
  validateSharedSources(sourceHomePath, sharedItems);
  mkdirSync(profilesRootPath, { recursive: true });

  const stagingPath = mkdtempSync(join(profilesRootPath, `${basename(profileHomePath)}-staging-`));

  try {
    for (const item of sharedItems) {
      const sourcePath = resolve(sourceHomePath, item.name);
      const destinationPath = join(stagingPath, item.name);
      createLinkedItem(sourcePath, destinationPath, item.kind);
    }

    renameSync(stagingPath, profileHomePath);
  } catch (error) {
    rmSync(stagingPath, { recursive: true, force: true });
    throw error;
  }
}

export function removeManagedProfileHome(profileHomePath: string, homeDir: string): void {
  const managedProfilesRootPath = assertManagedProfilesRoot(homeDir);
  const resolvedProfileHomePath = resolve(profileHomePath);
  const resolvedProfilesRootPath = resolve(managedProfilesRootPath);

  if (dirname(resolvedProfileHomePath) !== resolvedProfilesRootPath) {
    throw new Error(`Refusing to remove unmanaged isolate home: ${resolvedProfileHomePath}`);
  }

  rmSync(resolvedProfileHomePath, { recursive: true, force: true });
}
