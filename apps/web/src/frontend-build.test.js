import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from "bun:test";

describe('frontend development and build entrypoints', () => {
  it('runs DOM tests in isolated Bun test files with happy-dom', () => {
    const testConfig = readFileSync(join(import.meta.dirname, '../bunfig.toml'), 'utf8');
    expect(testConfig).toContain('preload = ["./bun-test.setup.ts"]');
    expect(testConfig).toContain('globals = true');
    expect(readFileSync(join(import.meta.dirname, '../bun-test.setup.ts'), 'utf8')).toContain('GlobalRegistrator.register');
  });

  it('builds the production HTML and report through Bun', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'));
    expect(pkg.scripts.build).toBe('bun build-bun.ts && bun ../../scripts/frontend-bundle-report.mjs --check');
    expect(pkg.scripts.test).toContain('bun test --isolate src');
    expect(pkg.scripts.test).not.toContain('vitest');
    expect(pkg.devDependencies['@tailwindcss/node']).toBe('4.2.2');
    expect(pkg.devDependencies['@tailwindcss/oxide']).toBe('4.2.2');
    expect(pkg.devDependencies).not.toHaveProperty('vite');
    expect(pkg.devDependencies).not.toHaveProperty('vitest');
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
