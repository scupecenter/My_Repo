import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findViolations } from './check-settings-controllers.mjs';

test('a settings prefix outside settings/ is a violation', () => {
  const violations = findViolations([{
    path: 'ops/ops-limits.controller.ts',
    content: "@Controller('settings/ops-limits')\nexport class OpsLimitsController {\n  @Get() get() {}\n}",
  }]);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /OpsLimitsController/);
});

test('a settings route under an empty prefix outside settings/ is a violation', () => {
  const violations = findViolations([{
    path: 'dashboard/goals.controller.ts',
    content: '@Controller()\nexport class GoalsController {\n  @Get("settings/goals") get() {}\n  @Get("goals/progress") progress() {}\n}',
  }]);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /settings\/goals/);
});

test('settings controllers inside settings/ pass, domain controllers outside pass', () => {
  const violations = findViolations([
    {
      path: 'settings/goals-settings.controller.ts',
      content: '@Controller()\nexport class GoalsSettingsController {\n  @Get("settings/goals") get() {}\n}',
    },
    {
      path: 'dashboard/goals.controller.ts',
      content: '@Controller()\nexport class GoalsController {\n  @Get("goals/progress") progress() {}\n}',
    },
    {
      path: 'settings/settings-controller.ts',
      content: 'export abstract class SettingsDocumentController {}',
    },
  ]);
  assert.deepEqual(violations, []);
});

test('a settings base or *settings.controller.ts outside settings/ is a violation', () => {
  const violations = findViolations([
    {
      path: 'platform/settings-controller.ts',
      content: 'export abstract class SettingsDocumentController {}',
    },
    {
      path: 'bi/bi-settings.controller.ts',
      content: "@Controller()\nexport class BiSettingsController {\n  @Get('settings/bi-feed') get() {}\n}",
    },
  ]);
  assert.equal(violations.length, 3);
});
