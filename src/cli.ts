import { createRequire } from 'node:module';
import { Command } from 'commander';
import { loginProfile, runProfile } from './launcher.js';
import { addProfile, listProfiles, removeProfile, showProfile } from './profile.js';
import { runDoctor } from './doctor.js';
import { installShell as installShellIntegration, uninstallShell as uninstallShellIntegration } from './shell.js';

const require = createRequire(import.meta.url);
const { version } = require('../package.json') as { version: string };

function attachPlaceholderHelp(command: Command): void {
  command.action(() => {
    command.outputHelp();
  });
}

function formatBoolean(value: boolean): string {
  return value ? 'yes' : 'no';
}

function renderTable(headers: readonly string[], rows: readonly string[][]): string {
  const widths = headers.map((header, index) => {
    const rowWidths = rows.map((row) => row[index]?.length ?? 0);
    return Math.max(header.length, ...rowWidths);
  });

  const renderLine = (cells: readonly string[]): string =>
    cells
      .map((cell, index) => cell.padEnd(widths[index], ' '))
      .join('  ')
      .trimEnd();

  const separator = widths.map((width) => '-'.repeat(width)).join('  ');
  return [renderLine(headers), separator, ...rows.map(renderLine)].join('\n');
}

function writeOutput(text: string): void {
  process.stdout.write(`${text}\n`);
}

async function applyLauncherExitCode(exitCode: number | null): Promise<void> {
  if (exitCode === null) {
    process.exitCode = 1;
    return;
  }

  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

export function createCli(): Command {
  const program = new Command();

  program
    .name('codex-isolate')
    .description('Standalone Codex launcher for isolated managed homes.')
    .version(version)
    .addHelpText(
      'afterAll',
      '\nPlanned command surface: isolate add, list, show, remove, login, run, install-shell, uninstall-shell, doctor\n'
    );

  const isolate = program
    .command('isolate')
    .description('Manage isolates, including add, list, show, and remove.');
  attachPlaceholderHelp(isolate);

  const isolateAdd = isolate
    .command('add [name]')
    .description('Add a new isolate.');
  isolateAdd.action((name?: string) => {
    const isolateRecord = addProfile(name);
    console.log(`Created isolate ${isolateRecord.name} at ${isolateRecord.home}`);
  });

  const isolateList = isolate.command('list').description('List isolates.');
  isolateList.action(() => {
    const isolates = listProfiles();
    const rows = isolates.map((isolateRecord) => [
      isolateRecord.name,
      isolateRecord.home,
      formatBoolean(isolateRecord.login),
      formatBoolean(isolateRecord.shell_alias_enabled)
    ]);

    writeOutput(renderTable(['NAME', 'HOME', 'LOGIN', 'SHELL'], rows));
  });

  const isolateShow = isolate.command('show <name>').description('Show an isolate.');
  isolateShow.action((isolateName: string) => {
    const isolateRecord = showProfile(isolateName);
    writeOutput(
      [
        `NAME: ${isolateRecord.name}`,
        `HOME: ${isolateRecord.home}`,
        `LOGIN: ${formatBoolean(isolateRecord.login)}`,
        `SHELL: ${formatBoolean(isolateRecord.shell_alias_enabled)}`,
        `CREATED_AT: ${isolateRecord.created_at}`
      ].join('\n')
    );
  });

  const isolateRemove = isolate
    .command('remove <name>')
    .description('Remove an isolate.');
  isolateRemove.action((name: string) => {
    const isolateRecord = removeProfile(name);
    console.log(`Removed isolate ${isolateRecord.name} from ${isolateRecord.home}`);
  });

  const login = program
    .command('login <name>')
    .description('Authenticate an isolate.')
    .option('--device-auth', 'Use Codex device authentication.');
  login.action(async (isolateName: string, options: { deviceAuth?: boolean }) => {
    const exitCode = await loginProfile(isolateName, Boolean(options.deviceAuth));
    await applyLauncherExitCode(exitCode);
  });

  const run = program
    .command('run <name> [forwardedArgs...]')
    .description('Run Codex with an isolate.');
  run.action(async (isolateName: string, forwardedArgs: string[] = []) => {
    const exitCode = await runProfile(isolateName, forwardedArgs);
    await applyLauncherExitCode(exitCode);
  });

  const installShellCommand = program
    .command('install-shell')
    .description('Install shell integration for the current bash or zsh shell.');
  installShellCommand.action(() => {
    const result = installShellIntegration();
    console.log(`Installed shell integration in ${result.rcPath}.`);
  });

  const uninstallShellCommand = program
    .command('uninstall-shell')
    .description('Remove shell integration from the current bash or zsh shell.');
  uninstallShellCommand.action(() => {
    const result = uninstallShellIntegration();
    console.log(`Removed shell integration from ${result.rcPath}.`);
  });

  const doctor = program.command('doctor').description('Check the local setup.');
  doctor.action(() => {
    const report = runDoctor();
    writeOutput(report.lines.join('\n'));
    if (!report.ok) {
      process.exitCode = 1;
    }
  });

  return program;
}
