import { describe, expect, it } from 'vitest';
import { CONTENT_KINDS, renderTemplate, templateVariables } from '../src/pmo-register-templates/content-library.rules';
describe('content library (9928)', () => {
  it('lists variables once, sorted, and renders with missing reported', () => {
    expect(templateVariables('Hi {{project}} on {{date}} for {{project}}')).toEqual(['date', 'project']);
    expect(renderTemplate('Hi {{project}} on {{date}}', { project: 'Alpha' }))
      .toEqual({ text: 'Hi Alpha on {{date}}', missing: ['date'] });
    expect(CONTENT_KINDS).toContain('mistake');
  });
});
