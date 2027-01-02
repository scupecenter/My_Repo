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
      // ARC-18/INT-12: outbound calls go through integrations/pinned-https
      // (resolve once, validate, pin). A bare fetch re-resolves the name at
      // connect time, which is the DNS-rebinding window. The fixed-host
      // files below are the whole allowlist; a new fetch anywhere else fails lint.
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Use resolveWebhookUrl + requestPinnedHttps* from integrations/pinned-https for outbound calls (ARC-18).' },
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
    // ARC-18 allowlist: fixed provider hosts only (weather providers,
    // api.github.com, Google Maps/FCM, Microsoft Graph endpoints and the
    // Graph-issued upload/download URLs), plus the injected-fetch defaults
    // of the notification adapters. No admin-entered URL reaches these.
    files: [
      'src/weather/weather.service.ts',
      'src/security-completion/security-completion.service.ts',
      'src/maps/maps-google.service.ts',
      'src/mailbox/providers.ts',
      'src/integrations/m365-files.service.ts',
      'src/integrations/channels.ts',
      'src/notifications/sms.adapter.ts',
      'src/connect-mobile/mobile-push.service.ts',
      'src/connect-mobile/connect-mobile.service.ts',
    ],
    rules: { 'no-restricted-globals': 'off' },
  },
  {
    files: ['test/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
);
