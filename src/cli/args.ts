/**
 * @module cli/args
 * Argument parsing, flag value normalization, and help text for the `sysmara` CLI.
 * Kept separate from the CLI entry point so it can be unit-tested without
 * executing the CLI.
 */

import type { AdapterName, DatabaseProvider } from '../database/adapter.js';

/** Result of splitting raw CLI arguments into positionals and flags. */
export interface ParsedArgs {
  positional: string[];
  json: boolean;
  flags: Record<string, string>;
}

/**
 * Separates positional arguments from flag options in a raw argument list.
 *
 * Supports `--key value`, `--key=value`, boolean `--no-xxx` flags and `--json`.
 *
 * @param args - Raw CLI arguments (after stripping the node/script prefix).
 * @returns The ordered positional arguments, the `--json` flag, and other flags.
 */
export function parseFlags(args: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  let json = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === undefined) continue;
    const next = args[i + 1];
    if (arg === '--json') {
      json = true;
    } else if (arg.startsWith('--') && arg.includes('=')) {
      const [key = '', ...rest] = arg.slice(2).split('=');
      flags[key] = rest.join('=');
    } else if (arg.startsWith('--no-')) {
      flags[arg.slice(2)] = 'true';
    } else if (arg.startsWith('--') && next !== undefined && !next.startsWith('--')) {
      flags[arg.slice(2)] = next;
      i++;
    } else if (arg.startsWith('--')) {
      // A valueless flag (last argument, or followed by another flag)
      flags[arg.slice(2)] = 'true';
    } else {
      positional.push(arg);
    }
  }

  return { positional, json, flags };
}

/** Flags each command reads (besides the global `--json`). */
const COMMAND_FLAGS: Readonly<Record<string, readonly string[]>> = {
  init: ['db', 'orm', 'no-implement'],
  build: ['no-implement'],
  start: ['port', 'host', 'no-schema'],
  flow: ['input'],
};

/**
 * Lists the flags in `flags` that `command` does not accept.
 *
 * @param command - The command name (first positional), if any.
 * @param flags - Parsed flags (without `--json`).
 * @returns Unknown flag names, in the order given.
 */
export function unknownFlags(command: string | undefined, flags: Record<string, string>): string[] {
  const accepted = new Set(command === undefined ? [] : (COMMAND_FLAGS[command] ?? []));
  return Object.keys(flags).filter((flag) => !accepted.has(flag));
}

/** What the CLI entry point should do with its raw arguments. */
export type Invocation =
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'command'; parsed: ParsedArgs; warnings: string[] };

/**
 * Decides what a raw argument list asks for, before any command runs.
 *
 * `--help`/`-h` anywhere (or no arguments, or `help`) prints help and never
 * runs a command; `--version`/`-v` anywhere prints the version. Otherwise the
 * arguments are parsed and every flag the command does not accept yields a
 * warning — unknown flags are ignored rather than rejected so older scripts
 * (e.g. `--spec-dir`, `--config`) keep running.
 *
 * @param rawArgs - Arguments after the node/script prefix.
 * @returns The invocation to perform.
 */
export function resolveInvocation(rawArgs: string[]): Invocation {
  const first = rawArgs.find((arg) => arg !== '--json');
  if (first === undefined || first === 'help' || rawArgs.includes('--help') || rawArgs.includes('-h')) {
    return { kind: 'help' };
  }
  if (rawArgs.includes('--version') || rawArgs.includes('-v')) {
    return { kind: 'version' };
  }
  const parsed = parseFlags(rawArgs);
  const command = parsed.positional[0];
  const warnings = unknownFlags(command, parsed.flags).map(
    (flag) => `Unknown option --${flag} for "${command ?? ''}" (ignored). Run "sysmara help" for usage.`,
  );
  return { kind: 'command', parsed, warnings };
}

/** Accepted `--db` spellings mapped to their canonical provider. */
const DB_ALIASES: Readonly<Record<string, DatabaseProvider>> = {
  postgresql: 'postgresql',
  postgres: 'postgresql',
  pg: 'postgresql',
  mysql: 'mysql',
  sqlite: 'sqlite',
};

/** Supported `--orm` adapter names. */
const ORM_ADAPTERS: readonly AdapterName[] = ['sysmara-orm', 'prisma', 'drizzle', 'typeorm'];

/**
 * Normalizes a `--db` flag value to a canonical {@link DatabaseProvider}.
 * `pg` and `postgres` are accepted as aliases for `postgresql` (case-insensitive).
 *
 * @param value - The raw flag value, or `undefined` when the flag is absent.
 * @returns The canonical provider (defaults to `postgresql`).
 * @throws Error naming the accepted values when the value is unknown.
 */
export function normalizeDbProvider(value: string | undefined): DatabaseProvider {
  if (value === undefined) return 'postgresql';
  const provider = DB_ALIASES[value.toLowerCase()];
  if (provider === undefined) {
    throw new Error(
      `Unknown --db value "${value}". Expected one of: postgresql (aliases: pg, postgres), mysql, sqlite`,
    );
  }
  return provider;
}

/**
 * Validates an `--orm` flag value.
 *
 * @param value - The raw flag value, or `undefined` when the flag is absent.
 * @returns The adapter name (defaults to `sysmara-orm`).
 * @throws Error naming the accepted values when the value is unknown.
 */
export function normalizeOrmAdapter(value: string | undefined): AdapterName {
  if (value === undefined) return 'sysmara-orm';
  const adapter = ORM_ADAPTERS.find((a) => a === value.toLowerCase());
  if (adapter === undefined) {
    throw new Error(`Unknown --orm value "${value}". Expected one of: ${ORM_ADAPTERS.join(', ')}`);
  }
  return adapter;
}

/**
 * Parses a `--port` flag value.
 *
 * @param value - The raw flag value, or `undefined` when the flag is absent.
 * @param fallback - Port to use when the flag is absent.
 * @returns A TCP port in the range 0-65535.
 * @throws Error when the value is not an integer port.
 */
export function parsePortFlag(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const port = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isInteger(port) || port > 65535) {
    throw new Error(`Invalid --port value "${value}". Expected an integer between 0 and 65535`);
  }
  return port;
}

/**
 * Builds the CLI usage text listing all commands and options.
 *
 * @param version - The CLI version to display.
 * @returns The help text.
 */
export function formatHelp(version: string): string {
  const help = `
sysmara v${version} — SysMARA: Model / Architecture / Runtime Abstraction for AI-native backends

Usage: sysmara <command> [options]

Commands:
  init [--db <postgresql|mysql|sqlite>] [--orm <sysmara-orm|prisma|drizzle|typeorm>] [--no-implement]
                               Create a new project with DB, Docker, env, package.json, README
                               (--db also accepts pg and postgres as aliases for postgresql)
  add <type> <name>            Add entity, capability, policy, invariant, module, or flow
  validate                     Validate all specs
  build [--no-implement]       Full build: validate, graph, compile, scaffold, diagnose
                               (--no-implement scaffolds TODO stubs instead of working handlers)
  graph                        Generate system-graph.json and system-map.json
  compile                      Run capability compiler
  doctor                       Comprehensive system health check
  check boundaries             Check module boundary violations
  explain <type> <name>        Explain a capability, invariant, or module
  impact <type> <name>         Analyze impact of a capability or entity
  plan create <title>          Create a change plan skeleton
  plan show <file>             Display a change plan
  db generate                  Generate database schema from specs
  db migrate                   Create database migration
  db status                    Show database adapter status
  flow list                    List all flows with step counts
  flow validate <name>         Validate a flow (check capabilities exist)
  flow run <name> --input <j>  Execute a flow with JSON input
  flow log                     Show execution log summary
  scaffold                     Generate starter app/ files from specs (skip existing)
  start [--port N] [--host H] [--no-schema]
                               Start the server with auto-wired routes from specs
  help                         Show this help

Options:
  --json                       Output in JSON format (where supported)
  --help, -h                   Show this help (also after any command; the command is not run)
  --version, -v                Show version`;
  return help.trim();
}
