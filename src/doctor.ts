import { accessSync, constants as fsConstants, existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { PROFILE_SHARED_ITEMS, getCodexHomePath } from './fs-util.js';
import { getRegistryPath, loadRegistry } from './registry.js';
import type { RegistryProfileV1 } from './types.js';

export interface DoctorOptions {
  homeDir?: string;
  pathEnv?: string;
}

export interface DoctorReport {
  ok: boolean;
  lines: string[];
}

function formatDoctorLine(ok: boolean, subject: string, detail: string): string {
  return `${ok ? 'PASS' : 'FAIL'} ${subject}: ${detail}`;
}

function resolveCodexExecutable(pathEnv: string | undefined): string {
  if (pathEnv === undefined || pathEnv.length === 0) {
    throw new Error('unable to locate codex because PATH is not set.');
  }

  for (const directory of pathEnv.split(delimiter)) {
    if (directory.length === 0) {
      continue;
    }

    const candidate = join(directory, 'codex');
    try {
      accessSync(candidate, fsConstants.X_OK);
      if (!statSync(candidate).isFile()) {
        continue;
      }
      return candidate;
    } catch {
      // Keep scanning PATH entries until codex is found.
    }
  }

  throw new Error('unable to locate codex executable in PATH.');
}

function checkSharedSources(sourceHomePath: string): string[] {
  const missingItems: string[] = [];

  for (const item of PROFILE_SHARED_ITEMS) {
    const sourcePath = join(sourceHomePath, item.name);
    if (!existsSync(sourcePath)) {
      missingItems.push(formatDoctorLine(false, 'shared source', `missing ${sourcePath}`));
    }
  }

  if (missingItems.length > 0) {
    return missingItems;
  }

  return [formatDoctorLine(true, 'shared source', 'required shared items present')];
}

function inspectIsolate(sourceHomePath: string, isolate: RegistryProfileV1): string {
  if (!existsSync(isolate.home)) {
    return formatDoctorLine(false, `isolate ${isolate.name}`, `missing isolate home: ${isolate.home}`);
  }

  for (const item of PROFILE_SHARED_ITEMS) {
    const isolateItemPath = join(isolate.home, item.name);

    let isolateItemStats;
    try {
      isolateItemStats = lstatSync(isolateItemPath);
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') {
        return formatDoctorLine(false, `isolate ${isolate.name}`, `missing shared item: ${isolateItemPath}`);
      }
      throw error;
    }

    if (!isolateItemStats.isSymbolicLink()) {
      return formatDoctorLine(false, `isolate ${isolate.name}`, `shared item is not a symlink: ${isolateItemPath}`);
    }

    const expectedSourcePath = join(sourceHomePath, item.name);
    try {
      if (realpathSync(isolateItemPath) !== realpathSync(expectedSourcePath)) {
        return formatDoctorLine(false, `isolate ${isolate.name}`, `shared link points to the wrong source: ${isolateItemPath}`);
      }
    } catch {
      return formatDoctorLine(false, `isolate ${isolate.name}`, `shared link is broken: ${isolateItemPath}`);
    }
  }

  return formatDoctorLine(true, `isolate ${isolate.name}`, 'shared links intact');
}

export function runDoctor(options: DoctorOptions = {}): DoctorReport {
  const homeDir = options.homeDir ?? homedir();
  const lines: string[] = [];

  try {
    const codexExecutable = resolveCodexExecutable(options.pathEnv ?? process.env.PATH);
    lines.push(formatDoctorLine(true, 'codex executable', codexExecutable));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lines.push(formatDoctorLine(false, 'codex executable', message));
    return { ok: false, lines };
  }

  const sourceHomePath = getCodexHomePath(homeDir);
  const sharedSourceLines = checkSharedSources(sourceHomePath);
  lines.push(...sharedSourceLines);

  if (sharedSourceLines.some((line) => line.startsWith('FAIL '))) {
    return { ok: false, lines };
  }

  try {
    const registry = loadRegistry(getRegistryPath(homeDir));
    if (registry.isolates.length === 0) {
      lines.push(formatDoctorLine(true, 'isolates', 'no managed isolates registered'));
      return { ok: true, lines };
    }

    for (const isolate of registry.isolates) {
      lines.push(inspectIsolate(sourceHomePath, isolate));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lines.push(formatDoctorLine(false, 'registry', message));
    return { ok: false, lines };
  }

  return {
    ok: !lines.some((line) => line.startsWith('FAIL ')),
    lines
  };
}
