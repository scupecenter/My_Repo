import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// The PDF engine tests alone: no database. CI job "pdf-engine" runs them after tools/install/install-chromium.sh with REQUIRE_PDF_ENGINE=1.
export default defineConfig({
  plugins: [swc.vite({ jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, keepClassNames: true }, module: { type: 'es6' } })],
  test: { environment: 'node', include: ['test/pdf-arabic.test.ts', 'test/pdf-engine.test.ts'], testTimeout: 60000 },
});
