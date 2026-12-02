#!/usr/bin/env node
/**
 * @module cli
 * Entry point for the `sysmara` CLI. Parses command-line arguments, resolves
 * project configuration, and dispatches to the appropriate sub-command handler
 * (init, add, validate, build, graph, compile, doctor, check, explain, impact, plan).
 */

import * as path from 'node:path';
import * as process from 'node:process';
import { resolveConfig } from '../runtime/config.js';
import { commandInit } from './commands/init.js';
import { commandAdd } from './commands/add.js';
import { commandValidate } from './commands/validate.js';
import { commandBuild } from './commands/build.js';
import { commandGraph } from './commands/graph.js';
import { commandCompile } from './commands/compile.js';
import { commandDoctor } from './commands/doctor.js';
import { commandExplain } from './commands/explain.js';
import { commandImpact } from './commands/impact.js';
import { commandPlanCreate, commandPlanShow } from './commands/plan.js';
import { commandCheckBoundaries } from './commands/check.js';
import { commandDbGenerate, commandDbMigrate, commandDbStatus } from './commands/db.js';
import { commandFlowList, commandFlowValidate, commandFlowRun, commandFlowLog } from './commands/flow.js';
import { commandScaffold } from './commands/scaffold.js';
import { commandStart } from './commands/start.js';
import { formatHelp, normalizeDbProvider, normalizeOrmAdapter, parseFlags } from './args.js';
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

/**
 * Main entry point for the sysmara CLI. Parses command-line arguments, resolves
 * the project configuration from `sysmara.config.yaml`, and dispatches to the
 * appropriate sub-command handler. Exits with code 1 on unknown commands or errors.
 */
async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const command = rawArgs[0];

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    process.exit(0);
  }

  if (command === '--version' || command === '-v') {
    console.log(`sysmara v${VERSION}`);
    process.exit(0);
  }

  const cwd = process.cwd();
  const { positional, json: jsonMode, flags } = parseFlags(rawArgs);

  try {
    switch (positional[0]) {
      case 'init': {
        const db = normalizeDbProvider(flags.db);
        const orm = normalizeOrmAdapter(flags.orm);
        const noImplement = flags['no-implement'] !== undefined;
        await commandInit(cwd, { db, orm, noImplement });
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
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandAdd(cwd, type, name, config);
        break;
      }

      case 'validate': {
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandValidate(cwd, config, jsonMode);
        break;
      }

      case 'build': {
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        const noImpl = flags['no-implement'] !== undefined;
        await commandBuild(cwd, config, jsonMode, { implement: !noImpl });
        break;
      }

      case 'graph': {
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandGraph(cwd, config, jsonMode);
        break;
      }

      case 'compile': {
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandCompile(cwd, config, jsonMode);
        break;
      }

      case 'doctor': {
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandDoctor(cwd, config, jsonMode);
        break;
      }

      case 'check': {
        const subcommand = positional[1];
        if (subcommand !== 'boundaries') {
          console.error('Usage: sysmara check boundaries');
          process.exit(1);
        }
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandCheckBoundaries(cwd, config, jsonMode);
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
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandExplain(cwd, type, name, config, jsonMode);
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
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandImpact(cwd, type, name, config, jsonMode);
        break;
      }

      case 'plan': {
        const subcommand = positional[1];
        if (!subcommand) {
          console.error('Usage: sysmara plan <create|show> [args]');
          process.exit(1);
        }

        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));

        if (subcommand === 'create') {
          const title = positional[2];
          if (!title) {
            console.error('Usage: sysmara plan create <title>');
            process.exit(1);
          }
          await commandPlanCreate(cwd, title, config, jsonMode);
        } else if (subcommand === 'show') {
          const filePath = positional[2];
          if (!filePath) {
            console.error('Usage: sysmara plan show <file>');
            process.exit(1);
          }
          await commandPlanShow(cwd, filePath, config, jsonMode);
        } else {
          console.error(`Unknown plan subcommand: ${subcommand}`);
          console.error('Usage: sysmara plan <create|show> [args]');
          process.exit(1);
        }
        break;
      }

      case 'db': {
        const subcommand = positional[1];
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));

        if (subcommand === 'generate') {
          await commandDbGenerate(cwd, config, jsonMode);
        } else if (subcommand === 'migrate') {
          await commandDbMigrate(cwd, config, jsonMode);
        } else if (subcommand === 'status') {
          await commandDbStatus(cwd, config, jsonMode);
        } else {
          console.error('Usage: sysmara db <generate|migrate|status>');
          process.exit(1);
        }
        break;
      }

      case 'scaffold': {
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandScaffold(cwd, config, jsonMode);
        break;
      }

      case 'start': {
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));
        await commandStart(cwd, config, flags);
        break;
      }

      case 'flow': {
        const subcommand = positional[1];
        const config = resolveConfig(path.join(cwd, 'sysmara.config.yaml'));

        if (subcommand === 'list') {
          await commandFlowList(cwd, config, jsonMode);
        } else if (subcommand === 'validate') {
          const name = positional[2];
          if (!name) {
            console.error('Usage: sysmara flow validate <name>');
            process.exit(1);
          }
          await commandFlowValidate(cwd, name, config, jsonMode);
        } else if (subcommand === 'run') {
          const name = positional[2];
          const inputIdx = rawArgs.indexOf('--input');
          const inputJson = inputIdx !== -1 ? rawArgs[inputIdx + 1] : undefined;
          if (!name || !inputJson) {
            console.error('Usage: sysmara flow run <name> --input <json>');
            process.exit(1);
          }
          await commandFlowRun(cwd, name, inputJson, config, jsonMode);
        } else if (subcommand === 'log') {
          await commandFlowLog(cwd, config, jsonMode);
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

main();
