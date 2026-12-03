import { describe, it, expect } from 'vitest';
import { generateTsconfig } from '../../src/generators/tsconfig.js';

describe('generateTsconfig', () => {
  it('writes tsconfig.json', () => {
    expect(generateTsconfig().path).toBe('tsconfig.json');
  });

  it('emits pretty-printed JSON with a trailing newline', () => {
    const { content } = generateTsconfig();
    expect(content.endsWith('}\n')).toBe(true);
    expect(content).toBe(JSON.stringify(JSON.parse(content), null, 2) + '\n');
  });

  it('targets ES2022 with NodeNext resolution and compiles app/**', () => {
    expect(JSON.parse(generateTsconfig().content)).toEqual({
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
      exclude: ['node_modules', 'dist', 'app/**/*.test.ts'],
    });
  });
});
