import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { getRegistryPath, loadRegistry } from './registry.js';
import { type RegistryProfileV1 } from './types.js';

const SIGNAL_EXIT_CODES: Partial<Record<NodeJS.Signals, number>> = {
  SIGHUP: 129,
  SIGINT: 130,
  SIGQUIT: 131,
  SIGABRT: 134,
  SIGKILL: 137,
  SIGTERM: 143
};

function buildIsolateError(isolateName: string, detail: string): Error {
  return new Error(`Isolate ${isolateName}: ${detail}`);
}

function getSelectedProfile(profileName: string): RegistryProfileV1 {
  const registry = loadRegistry(getRegistryPath(homedir()));
  const profile = registry.isolates.find((candidate) => candidate.name === profileName);

  if (profile === undefined) {
    throw buildIsolateError(profileName, 'isolate not found in registry.');
  }

  return profile;
}

function resolveCodexExecutable(profileName: string): string {
  const pathValue = process.env.PATH;

  if (pathValue === undefined || pathValue.length === 0) {
    throw buildIsolateError(profileName, 'unable to locate codex because PATH is not set.');
  }

  for (const directory of pathValue.split(delimiter)) {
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

  throw buildIsolateError(profileName, 'unable to locate codex executable in PATH.');
}

function readSpawnError(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }

  return String(error);
}

function getExitCodeFromClose(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) {
    return code;
  }

  if (signal !== null) {
    return SIGNAL_EXIT_CODES[signal] ?? 1;
  }

  return 1;
}

function launchCodex(profileName: string, args: readonly string[]): Promise<number> {
  const profile = getSelectedProfile(profileName);
  const codexExecutable = resolveCodexExecutable(profileName);
  const env = {
    ...process.env,
    CODEX_HOME: profile.home
  };

  return new Promise((resolve, reject) => {
    let child;

    try {
      child = spawn(codexExecutable, [...args], {
        env,
        stdio: 'inherit'
      });
    } catch (error) {
      reject(buildIsolateError(profileName, `failed to start codex: ${readSpawnError(error)}`));
      return;
    }

    child.once('error', (error) => {
      reject(buildIsolateError(profileName, `failed to start codex: ${readSpawnError(error)}`));
    });

    child.once('close', (code: number | null, signal: NodeJS.Signals | null) => {
      resolve(getExitCodeFromClose(code, signal));
    });
  });
}

export function runProfile(profileName: string, forwardedArgs: readonly string[]): Promise<number> {
  return launchCodex(profileName, forwardedArgs);
}

export function loginProfile(profileName: string, deviceAuth: boolean): Promise<number> {
  const loginArgs = ['login', ...(deviceAuth ? ['--device-auth'] : [])];
  return launchCodex(profileName, loginArgs);
}
