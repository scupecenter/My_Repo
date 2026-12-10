import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// The PDF engine test alone: no database. CI job "pdf-engine" runs it after tools/install/install-chromium.sh with REQUIRE_PDF_ENGINE=1.
export default defineConfig({
  plugins: [swc.vite({ jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, keepClassNames: true }, module: { type: 'es6' } })],
  test: { environment: 'node', include: ['test/pdf-arabic.test.ts'], testTimeout: 60000 },
});
