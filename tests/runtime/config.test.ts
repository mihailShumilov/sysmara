import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ConfigError, loadConfig, resolveConfig } from '../../src/runtime/config.js';
import { sysmaraConfigSchema } from '../../src/spec/schemas.js';
import { commandInit } from '../../src/cli/commands/init.js';

describe('loadConfig', () => {
  it('returns defaults with no overrides', () => {
    const config = loadConfig();
    expect(config.name).toBe('sysmara-app');
    expect(config.port).toBe(3000);
    expect(config.host).toBe('0.0.0.0');
    expect(config.logLevel).toBe('info');
    expect(config.specDir).toBe('./system');
    expect(config.appDir).toBe('./app');
    expect(config.frameworkDir).toBe('./.framework');
    expect(config.generatedDir).toBe('./app/generated');
  });

  it('merges overrides', () => {
    const config = loadConfig({ name: 'my-app', port: 8080 });
    expect(config.name).toBe('my-app');
    expect(config.port).toBe(8080);
    // Other values remain default
    expect(config.host).toBe('0.0.0.0');
  });
});

describe('resolveConfig', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sysmara-'));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('returns defaults when the config file does not exist', () => {
    const config = resolveConfig(join(dir, 'sysmara.config.yaml'));
    expect(config).toEqual(loadConfig());
  });

  it('returns defaults for an empty config file', async () => {
    const file = join(dir, 'sysmara.config.yaml');
    await writeFile(file, '');
    expect(resolveConfig(file)).toEqual(loadConfig());
  });

  it('merges file values over defaults, including database', async () => {
    const file = join(dir, 'sysmara.config.yaml');
    await writeFile(file, [
      'name: my-app',
      'port: 8080',
      'database:',
      '  adapter: sysmara-orm',
      '  provider: sqlite',
      '  outputDir: ./app/database',
      '  connectionString: "sqlite://./data.db"',
      '',
    ].join('\n'));
    const config = resolveConfig(file);
    expect(config.name).toBe('my-app');
    expect(config.port).toBe(8080);
    expect(config.host).toBe('0.0.0.0');
    expect(config.database).toEqual({
      adapter: 'sysmara-orm',
      provider: 'sqlite',
      outputDir: './app/database',
      connectionString: 'sqlite://./data.db',
    });
  });

  it('ignores unknown top-level keys', async () => {
    const file = join(dir, 'sysmara.config.yaml');
    await writeFile(file, 'name: x\nsomethingElse: true\n');
    const config = resolveConfig(file) as unknown as Record<string, unknown>;
    expect(config.somethingElse).toBeUndefined();
  });

  it('raises a ConfigError naming the file for malformed YAML, with the parser error as cause', async () => {
    const file = join(dir, 'sysmara.config.yaml');
    await writeFile(file, 'name: [unterminated\nport: : :\n');
    let caught: unknown;
    try {
      resolveConfig(file);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const error = caught as ConfigError;
    expect(error.message).toContain(file);
    expect(error.filePath).toBe(file);
    expect(error.cause).toBeInstanceOf(Error);
  });

  it('raises a ConfigError when the file is not a mapping', async () => {
    const file = join(dir, 'sysmara.config.yaml');
    await writeFile(file, '- a\n- b\n');
    expect(() => resolveConfig(file)).toThrow(ConfigError);
  });

  it('raises a ConfigError for unreadable paths other than ENOENT', async () => {
    const asDir = join(dir, 'sysmara.config.yaml');
    await mkdir(asDir);
    expect(() => resolveConfig(asDir)).toThrow(ConfigError);
  });

  it('reports schema violations with field paths', async () => {
    const file = join(dir, 'sysmara.config.yaml');
    await writeFile(file, 'port: "not-a-number"\nlogLevel: loud\n');
    let caught: unknown;
    try {
      resolveConfig(file);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const error = caught as ConfigError;
    expect(error.message).toContain(file);
    expect(error.message).toContain('port');
    expect(error.message).toContain('logLevel');
    expect(error.issues.map((i) => i.path)).toEqual(expect.arrayContaining(['port', 'logLevel']));
  });

  it('rejects an unknown database adapter or provider', async () => {
    const file = join(dir, 'sysmara.config.yaml');
    await writeFile(file, 'database:\n  adapter: sequelize\n  provider: oracle\n');
    let caught: unknown;
    try {
      resolveConfig(file);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const paths = (caught as ConfigError).issues.map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(['database.adapter', 'database.provider']));
  });

  it('rejects a database section missing required keys', async () => {
    const file = join(dir, 'sysmara.config.yaml');
    await writeFile(file, 'database:\n  connectionString: x\n');
    expect(() => resolveConfig(file)).toThrow(/database\.adapter/);
  });

  it.each(['postgresql', 'mysql', 'sqlite'] as const)('accepts the config written by init --db %s', async (db) => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await commandInit(dir, { db, orm: 'sysmara-orm' });
    const config = resolveConfig(join(dir, 'sysmara.config.yaml'));
    expect(config.database?.provider).toBe(db);
    expect(config.database?.adapter).toBe('sysmara-orm');
  });
});

describe('sysmaraConfigSchema', () => {
  it('validates every example project config', async () => {
    const examplesDir = resolve(__dirname, '../../examples');
    const configs: string[] = [];
    const walk = async (d: string): Promise<void> => {
      for (const entry of await readdir(d, { withFileTypes: true })) {
        const full = join(d, entry.name);
        if (entry.isDirectory() && entry.name !== 'node_modules') await walk(full);
        else if (entry.name === 'sysmara.config.yaml') configs.push(full);
      }
    };
    await walk(examplesDir);
    expect(configs.length).toBeGreaterThan(0);
    for (const file of configs) {
      const config = resolveConfig(file);
      expect(sysmaraConfigSchema.safeParse(config).success, file).toBe(true);
      // Examples must not rely on keys that resolveConfig ignores
      const raw = await readFile(file, 'utf-8');
      expect(raw, file).not.toMatch(/^(paths|server):/m);
    }
  });
});
