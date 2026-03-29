import { basename, join } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { assertNoSymlinkAncestors } from './fs-util.js';
import { getRegistryPath, loadRegistry, saveRegistry } from './registry.js';
import type { RegistryProfileV1, RegistryV1 } from './types.js';

export type SupportedShellName = 'bash' | 'zsh';

export const MARKER_START = '# >>> codex-isolate shell >>>';
export const MARKER_END = '# <<< codex-isolate shell <<<';

export interface ShellOptions {
  homeDir?: string;
  registryPath?: string;
  shellPath?: string;
  codexIsolateCommand?: string;
}

export interface ShellResult {
  shell: SupportedShellName;
  rcPath: string;
  backupPath: string | null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function detectShellName(shellPath: string | undefined): SupportedShellName {
  if (shellPath === undefined || shellPath.length === 0) {
    throw new Error('Unable to determine shell from SHELL.');
  }

  const shellName = basename(shellPath);
  if (shellName === 'bash' || shellName === 'zsh') {
    return shellName;
  }

  throw new Error(`Unsupported shell: ${shellName}`);
}

function getShellRcFilename(shellName: SupportedShellName): string {
  return shellName === 'bash' ? '.bashrc' : '.zshrc';
}

export function getShellRcPath(shellName: SupportedShellName, homeDir: string = homedir()): string {
  return join(homeDir, getShellRcFilename(shellName));
}

function getBackupsDirPath(homeDir: string): string {
  return join(homeDir, '.codex-isolate', 'backups');
}

function createBackup(shellRcPath: string, homeDir: string, currentContent: string): string {
  const backupsDirPath = getBackupsDirPath(homeDir);
  const backupPath = join(backupsDirPath, `${basename(shellRcPath)}.${Date.now()}.bak`);

  assertNoSymlinkAncestors(backupPath, 'shell backup path');
  mkdirSync(backupsDirPath, { recursive: true });
  writeFileSync(backupPath, currentContent, 'utf8');
  return backupPath;
}

function readShellRc(shellRcPath: string): string {
  return existsSync(shellRcPath) ? readFileSync(shellRcPath, 'utf8') : '';
}

function writeShellRc(shellRcPath: string, content: string): void {
  writeFileSync(shellRcPath, content, 'utf8');
}

function renderIsolateWrapper(isolate: RegistryProfileV1, codexIsolateCommand: string): string {
  return [
    `${isolate.name}() {`,
    `  ${codexIsolateCommand} run '${isolate.name}' -- "$@"`,
    '}'
  ].join('\n');
}

export function renderShellLoader(
  isolates: readonly RegistryProfileV1[],
  codexIsolateCommand: string = 'codex-isolate'
): string {
  const sortedIsolates = [...isolates].sort((left, right) => left.name.localeCompare(right.name));
  const body =
    sortedIsolates.length === 0
      ? ['# No managed isolates registered yet.']
      : sortedIsolates.flatMap((isolate, index) => {
          const wrapper = renderIsolateWrapper(isolate, codexIsolateCommand);
          return index === 0 ? [wrapper] : ['', wrapper];
        });

  return [
    MARKER_START,
    '# Managed by codex-isolate. Re-run `codex-isolate install-shell` after isolate changes.',
    ...body,
    MARKER_END
  ].join('\n');
}

function getShellBlockPattern(): RegExp {
  return new RegExp(`${escapeRegExp(MARKER_START)}[\\s\\S]*?${escapeRegExp(MARKER_END)}\\n?`, 'g');
}

function stripManagedBlock(content: string): string {
  const withoutBlock = content.replace(getShellBlockPattern(), '');
  const collapsedContent = withoutBlock.replace(/\n{3,}/gu, '\n\n');
  if (collapsedContent.length === 0) {
    return '';
  }

  return collapsedContent.replace(/\n+$/u, '\n');
}

function renderInstalledShellContent(existingContent: string, loader: string): string {
  const cleanedContent = stripManagedBlock(existingContent);
  if (cleanedContent.length === 0) {
    return `${loader}\n`;
  }

  return `${cleanedContent.trimEnd()}\n\n${loader}\n`;
}

function updateRegistryShellAliases(registry: RegistryV1, enabled: boolean): RegistryV1 {
  return {
    ...registry,
    isolates: registry.isolates.map((isolate) => ({
      ...isolate,
      shell_alias_enabled: enabled
    }))
  };
}

export function installShell(options: ShellOptions = {}): ShellResult {
  const homeDir = options.homeDir ?? homedir();
  const registryPath = options.registryPath ?? getRegistryPath(homeDir);
  const shell = detectShellName(options.shellPath ?? process.env.SHELL);
  const shellRcPath = getShellRcPath(shell, homeDir);

  assertNoSymlinkAncestors(shellRcPath, `${shell} rc path`);

  const registry = loadRegistry(registryPath);
  const nextRegistry = updateRegistryShellAliases(registry, true);
  const currentContent = readShellRc(shellRcPath);
  const nextContent = renderInstalledShellContent(
    currentContent,
    renderShellLoader(nextRegistry.isolates, options.codexIsolateCommand ?? 'codex-isolate')
  );

  let backupPath: string | null = null;
  if (currentContent !== nextContent) {
    backupPath = createBackup(shellRcPath, homeDir, currentContent);
    writeShellRc(shellRcPath, nextContent);
  }

  try {
    saveRegistry(nextRegistry, registryPath);
  } catch (error) {
    if (currentContent !== nextContent) {
      writeShellRc(shellRcPath, currentContent);
    }
    throw error;
  }

  return {
    shell,
    rcPath: shellRcPath,
    backupPath
  };
}

export function uninstallShell(options: ShellOptions = {}): ShellResult {
  const homeDir = options.homeDir ?? homedir();
  const registryPath = options.registryPath ?? getRegistryPath(homeDir);
  const shell = detectShellName(options.shellPath ?? process.env.SHELL);
  const shellRcPath = getShellRcPath(shell, homeDir);

  assertNoSymlinkAncestors(shellRcPath, `${shell} rc path`);

  const registry = loadRegistry(registryPath);
  const nextRegistry = updateRegistryShellAliases(registry, false);
  const currentContent = readShellRc(shellRcPath);
  const nextContent = stripManagedBlock(currentContent);

  if (currentContent !== nextContent) {
    writeShellRc(shellRcPath, nextContent);
  }

  try {
    saveRegistry(nextRegistry, registryPath);
  } catch (error) {
    if (currentContent !== nextContent) {
      writeShellRc(shellRcPath, currentContent);
    }
    throw error;
  }

  return {
    shell,
    rcPath: shellRcPath,
    backupPath: null
  };
}
