import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

// RTL rule: physical direction utilities are banned; use ms-/me-/ps-/pe-/start-/end-/text-start/border-s.
const PHYSICAL = '(^|[\\s:])-?(m|p)[lr]-|(^|[\\s:])(left|right)-|text-(left|right)|border-[lr](-|\\s|$)|rounded-[lr]-|rounded-(t|b)[lr]-';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'src/api/schema.d.ts', 'public', 'test-results', 'playwright-report'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': hooks },
    rules: {
      ...hooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-restricted-syntax': ['error', {
        selector: `Literal[value=/${PHYSICAL}/]`,
        message: 'Use logical utilities (ms-, me-, ps-, pe-, start-, end-, text-start, border-s) so RTL needs no special cases.',
      }, {
        // N-016: a button inside a form submits it unless it says type="button"; every <button> names its type (a spread that carries it is written type={...} next to the spread)
        selector: "JSXOpeningElement[name.name='button']:not(:has(JSXAttribute[name.name='type']))",
        message: 'A <button> needs an explicit type ("button", "submit" or "reset").',
      }],
    },
  },
  {
    // N-016: Dashboard.tsx is swept after the pending dashboard PRs merge (they edit the same file); the rule applies to it then
    files: ['src/pages/Dashboard.tsx'],
    rules: { 'no-restricted-syntax': ['error', { selector: `Literal[value=/${PHYSICAL}/]`, message: 'Use logical utilities (ms-, me-, ps-, pe-, start-, end-, text-start, border-s) so RTL needs no special cases.' }] },
  },
);
