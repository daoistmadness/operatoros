import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import testConfig from '../vitest.config';

describe('frontend development and build entrypoints', () => {
  it('keeps the test configuration independent of application compilation', () => {
    expect(testConfig.resolve.alias['@']).toBe(import.meta.dirname);
    expect(testConfig.plugins).toBeUndefined();
    expect(testConfig.test.environment).toBe('happy-dom');
  });

  it('builds the production HTML and report through Bun', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'));
    expect(pkg.scripts.build).toBe('bun build-bun.ts && bun ../../scripts/frontend-bundle-report.mjs --check');
    expect(pkg.scripts.test).toContain('vitest run');
    expect(pkg.devDependencies['@tailwindcss/node']).toBe('4.2.2');
    expect(pkg.devDependencies['@tailwindcss/oxide']).toBe('4.2.2');
    expect(pkg.devDependencies).not.toHaveProperty('vite');
    expect(pkg.dependencies).not.toHaveProperty('@tanstack/react-start');
    expect(pkg.scripts).not.toHaveProperty('preview');
  });

  it('generates the standalone file router and loads its browser entry', () => {
    const config = JSON.parse(readFileSync(join(import.meta.dirname, '../tsr.config.json'), 'utf8'));
    expect(config.routesDirectory).toBe('./src/routes');
    expect(config.generatedRouteTree).toBe('./src/routeTree.gen.ts');
    const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8');
    expect(html).toContain('<script type="module" src="./src/main.tsx"></script>');
    expect(html).toContain('<div id="root"></div>');
  });
});
