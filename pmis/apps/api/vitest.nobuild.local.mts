import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  plugins: [swc.vite({ jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true }, keepClassNames: true }, module: { type: 'es6' } })],
  test: { environment: 'node', include: ['test/**/*.test.ts'], globalSetup: ['test/gs-nobuild.local.ts'], testTimeout: 30000, hookTimeout: 120000, fileParallelism: true },
});
