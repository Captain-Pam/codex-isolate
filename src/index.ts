#!/usr/bin/env node

import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCli } from './cli.js';

export async function main(argv = process.argv): Promise<void> {
  const cli = createCli();
  await cli.parseAsync(argv);
}

function isDirectExecution(argv: readonly string[] = process.argv): boolean {
  const entry = argv[1];
  if (entry === undefined) {
    return false;
  }

  const canonicalEntry = canonicalizePath(entry);
  const canonicalModule = canonicalizePath(fileURLToPath(import.meta.url));
  return canonicalEntry === canonicalModule;
}

function canonicalizePath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

if (isDirectExecution()) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exitCode = 1;
  });
}
