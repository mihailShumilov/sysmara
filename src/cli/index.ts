#!/usr/bin/env node
/**
 * @module cli
 * Entry point for the `sysmara` CLI. Parses command-line arguments, resolves
 * project configuration, and dispatches to the appropriate sub-command handler
 * (init, add, validate, build, graph, compile, doctor, check, explain, impact,
 * plan, db, scaffold, start, flow).
 *
 * `--help`/`-h` anywhere prints help without running the command;
 * `--version`/`-v` anywhere prints the version. Flags a command does not
 * accept are reported as warnings on stderr and ignored.
 *
 * Command modules and the config loader are imported on demand, so `--version`
 * and `--help` load only this file and its argument helpers.
 */

import * as path from 'node:path';
import * as process from 'node:process';
import type { SysmaraConfig } from '../types/index.js';
import { formatHelp, normalizeDbProvider, normalizeOrmAdapter, resolveInvocation } from './args.js';
import { readPackageVersion } from './version.js';

/** Current CLI version string (read from package.json), displayed by `--version`. */
const VERSION = readPackageVersion();

/**
 * Prints the CLI usage information, listing all available commands and options,
 * to standard output.
 */
function printHelp(): void {
  console.log(formatHelp(VERSION));
}

/** Loads and resolves `sysmara.config.yaml` from the working directory. */
async function loadConfig(cwd: string): Promise<SysmaraConfig> {
  const { resolveConfig } = await import('../runtime/config.js');
  return resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
}

/**
 * Main entry point for the sysmara CLI. Parses command-line arguments, resolves
 * the project configuration from `sysmara.config.yaml`, and dispatches to the
 * appropriate sub-command handler. Exits with code 1 on unknown commands or errors.
 */
async function main(): Promise<void> {
  const invocation = resolveInvocation(process.argv.slice(2));

  if (invocation.kind === 'help') {
    printHelp();
    process.exit(0);
  }

  if (invocation.kind === 'version') {
    console.log(`sysmara v${VERSION}`);
    process.exit(0);
  }

  const cwd = process.cwd();
  const { positional, json: jsonMode, flags } = invocation.parsed;
  for (const warning of invocation.warnings) {
    console.error(`Warning: ${warning}`);
  }

  try {
    switch (positional[0]) {
      case 'init': {
        const db = normalizeDbProvider(flags.db);
        const orm = normalizeOrmAdapter(flags.orm);
        const noImplement = flags['no-implement'] !== undefined;
        await (await import('./commands/init.js')).commandInit(cwd, { db, orm, noImplement });
        break;
      }

      case 'add': {
        const type = positional[1];
        const name = positional[2];
        if (!type || !name) {
          console.error('Usage: sysmara add <type> <name>');
          console.error('Types: entity, capability, policy, invariant, module, flow');
          process.exit(1);
        }
        const config = await loadConfig(cwd);
        await (await import('./commands/add.js')).commandAdd(cwd, type, name, config);
        break;
      }

      case 'validate': {
        const config = await loadConfig(cwd);
        await (await import('./commands/validate.js')).commandValidate(cwd, config, jsonMode);
        break;
      }

      case 'build': {
        const config = await loadConfig(cwd);
        const noImpl = flags['no-implement'] !== undefined;
        await (await import('./commands/build.js')).commandBuild(cwd, config, jsonMode, { implement: !noImpl });
        break;
      }

      case 'graph': {
        const config = await loadConfig(cwd);
        await (await import('./commands/graph.js')).commandGraph(cwd, config, jsonMode);
        break;
      }

      case 'compile': {
        const config = await loadConfig(cwd);
        await (await import('./commands/compile.js')).commandCompile(cwd, config, jsonMode);
        break;
      }

      case 'doctor': {
        const config = await loadConfig(cwd);
        await (await import('./commands/doctor.js')).commandDoctor(cwd, config, jsonMode);
        break;
      }

      case 'check': {
        const subcommand = positional[1];
        if (subcommand !== 'boundaries') {
          console.error('Usage: sysmara check boundaries');
          process.exit(1);
        }
        const config = await loadConfig(cwd);
        await (await import('./commands/check.js')).commandCheckBoundaries(cwd, config, jsonMode);
        break;
      }

      case 'explain': {
        const type = positional[1];
        const name = positional[2];
        if (!type || !name) {
          console.error('Usage: sysmara explain <type> <name>');
          console.error('Types: capability, invariant, module');
          process.exit(1);
        }
        const config = await loadConfig(cwd);
        await (await import('./commands/explain.js')).commandExplain(cwd, type, name, config, jsonMode);
        break;
      }

      case 'impact': {
        const type = positional[1];
        const name = positional[2];
        if (!type || !name) {
          console.error('Usage: sysmara impact <type> <name>');
          console.error('Types: capability, entity');
          process.exit(1);
        }
        const config = await loadConfig(cwd);
        await (await import('./commands/impact.js')).commandImpact(cwd, type, name, config, jsonMode);
        break;
      }

      case 'plan': {
        const subcommand = positional[1];
        if (!subcommand) {
          console.error('Usage: sysmara plan <create|show> [args]');
          process.exit(1);
        }

        const config = await loadConfig(cwd);

        if (subcommand === 'create') {
          const title = positional[2];
          if (!title) {
            console.error('Usage: sysmara plan create <title>');
            process.exit(1);
          }
          await (await import('./commands/plan.js')).commandPlanCreate(cwd, title, config, jsonMode);
        } else if (subcommand === 'show') {
          const filePath = positional[2];
          if (!filePath) {
            console.error('Usage: sysmara plan show <file>');
            process.exit(1);
          }
          await (await import('./commands/plan.js')).commandPlanShow(cwd, filePath, config, jsonMode);
        } else {
          console.error(`Unknown plan subcommand: ${subcommand}`);
          console.error('Usage: sysmara plan <create|show> [args]');
          process.exit(1);
        }
        break;
      }

      case 'db': {
        const subcommand = positional[1];
        const config = await loadConfig(cwd);

        if (subcommand === 'generate') {
          await (await import('./commands/db.js')).commandDbGenerate(cwd, config, jsonMode);
        } else if (subcommand === 'migrate') {
          await (await import('./commands/db.js')).commandDbMigrate(cwd, config, jsonMode);
        } else if (subcommand === 'status') {
          await (await import('./commands/db.js')).commandDbStatus(cwd, config, jsonMode);
        } else {
          console.error('Usage: sysmara db <generate|migrate|status>');
          process.exit(1);
        }
        break;
      }

      case 'scaffold': {
        const config = await loadConfig(cwd);
        await (await import('./commands/scaffold.js')).commandScaffold(cwd, config, jsonMode);
        break;
      }

      case 'start': {
        const config = await loadConfig(cwd);
        await (await import('./commands/start.js')).commandStart(cwd, config, flags);
        break;
      }

      case 'flow': {
        const subcommand = positional[1];
        const config = await loadConfig(cwd);

        if (subcommand === 'list') {
          await (await import('./commands/flow.js')).commandFlowList(cwd, config, jsonMode);
        } else if (subcommand === 'validate') {
          const name = positional[2];
          if (!name) {
            console.error('Usage: sysmara flow validate <name>');
            process.exit(1);
          }
          await (await import('./commands/flow.js')).commandFlowValidate(cwd, name, config, jsonMode);
        } else if (subcommand === 'run') {
          const name = positional[2];
          const inputJson = flags.input;
          if (!name || !inputJson) {
            console.error('Usage: sysmara flow run <name> --input <json>');
            process.exit(1);
          }
          await (await import('./commands/flow.js')).commandFlowRun(cwd, name, inputJson, config, jsonMode);
        } else if (subcommand === 'log') {
          await (await import('./commands/flow.js')).commandFlowLog(cwd, config, jsonMode);
        } else {
          console.error('Usage: sysmara flow <list|validate|run|log>');
          process.exit(1);
        }
        break;
      }

      default:
        console.error(`Unknown command: ${positional[0]}`);
        console.error('Run "sysmara help" to see available commands.');
        process.exit(1);
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`\nError: ${message}`);
    process.exit(1);
  }
}

void main();
