/**
 * @module generators/tsconfig
 * Generates a tsconfig.json for scaffolded SysMARA projects.
 */

interface GeneratedFile {
  path: string;
  content: string;
}

/**
 * Generates a tsconfig.json configured for a SysMARA project.
 * Targets ES2022 with NodeNext module resolution — matches the
 * TypeScript settings used by @sysmara/core itself. With `rootDir: '.'`
 * and `outDir: './dist'`, `app/server.ts` compiles to `dist/app/server.js`,
 * the path the generated `start`/`dev` scripts and Dockerfile run.
 */
export function generateTsconfig(): GeneratedFile {
  const config = {
    compilerOptions: {
      target: 'ES2022',
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      esModuleInterop: true,
      strict: true,
      skipLibCheck: true,
      outDir: './dist',
      rootDir: '.',
      declaration: true,
      sourceMap: true,
      resolveJsonModule: true,
      forceConsistentCasingInFileNames: true,
    },
    include: ['app/**/*.ts'],
    // Generated vitest scaffolds are run by vitest, not compiled into the server build.
    exclude: ['node_modules', 'dist', 'app/**/*.test.ts'],
  };

  return {
    path: 'tsconfig.json',
    content: JSON.stringify(config, null, 2) + '\n',
  };
}
