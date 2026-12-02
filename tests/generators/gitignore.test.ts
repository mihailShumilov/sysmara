import { describe, it, expect } from 'vitest';
import { generateGitignore } from '../../src/generators/gitignore.js';

describe('generateGitignore', () => {
  it('writes .gitignore', () => {
    expect(generateGitignore('postgresql').path).toBe('.gitignore');
  });

  it('pins the base content for server databases', () => {
    expect(generateGitignore('postgresql').content).toMatchInlineSnapshot(`
      "# Dependencies
      node_modules/

      # Build output
      dist/

      # SysMARA framework metadata
      .framework/

      # Environment files — never commit secrets
      .env
      .env.local
      .env.*.local

      # IDE
      .idea/
      .vscode/
      *.swp
      *.swo

      # OS
      .DS_Store
      Thumbs.db

      # Test coverage
      coverage/

      # TypeScript
      *.tsbuildinfo
      "
    `);
  });

  it('is identical for postgresql and mysql', () => {
    expect(generateGitignore('mysql').content).toBe(generateGitignore('postgresql').content);
  });

  it('appends SQLite data entries for sqlite', () => {
    const base = generateGitignore('postgresql').content;
    expect(generateGitignore('sqlite').content).toBe(`${base}\n# SQLite data\ndata/\n*.db\n`);
  });

  it('ignores secrets and build output for every provider', () => {
    for (const provider of ['postgresql', 'mysql', 'sqlite'] as const) {
      const lines = generateGitignore(provider).content.split('\n');
      expect(lines).toEqual(expect.arrayContaining(['.env', '.env.local', 'node_modules/', 'dist/', '.framework/']));
    }
  });
});
