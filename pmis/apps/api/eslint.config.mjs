import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'prisma', 'src/generated'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    rules: {
      // ADR 0003 item 6 (interim): raw SQL is allowed only through the tagged templates, never as a string.
      'no-restricted-properties': [
        'error',
        { property: '$queryRawUnsafe', message: 'Use the $queryRaw tagged template (ADR 0003).' },
        { property: '$executeRawUnsafe', message: 'Use the $executeRaw tagged template (ADR 0003).' },
      ],
      // S-6: nothing logs to stdout directly; the Logger goes through the redaction-conscious call sites.
      'no-console': 'error',
      // ARC-18/INT-12/P1: outbound calls go through integrations/egress
      // (resolve once, validate, pin, cap). A bare fetch re-resolves the name
      // at connect time, which is the DNS-rebinding window. There is no
      // allowlist left: every former fixed-host caller uses egress now.
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Use egressRequest/egressFetch from integrations/egress for outbound calls (ARC-18/P1).' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      // The underscore prefix marks a deliberately unused parameter/binding (door
      // signatures keep auth, destructuring drops a column): no disable comment needed.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
  {
    // The command-line entry points: their console output IS the interface (S-6).
    files: ['src/cli.ts', 'src/documents/storage-cli.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['test/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
);
