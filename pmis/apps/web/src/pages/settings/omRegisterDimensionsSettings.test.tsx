import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OmRegisterDimensionsSettings, parseCodes, parseJsonObject, validUserUnits } from './OmRegisterDimensionsSettings';

const saveMutate = vi.fn();
const items = [
  {
    key: 'om.register_dimensions', value_version: 3,
    current_value: { owning_units: ['delivery', 'om'], work_types: ['corrective'], cost_classes: ['capex', 'opex'], register_defaults: {} },
    default: null,
  },
  {
    key: 'om.custody_scope', value_version: 1,
    current_value: { enabled: false, enforce: true, user_units: {} },
    default: null,
  },
];

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@/api/settingsRegistry', () => ({
  useSettingsRegistry: () => ({ data: { items }, isError: false }),
  useSaveSettingValue: () => ({ mutate: saveMutate, isPending: false, isError: false, error: null }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));
vi.mock('@/components/States', () => ({ QueryFallback: () => null }));
vi.mock('@/components/SwitchRow', () => ({
  SwitchRow: ({ label, checked, testid, onChange }: { label: string; checked: boolean; testid: string; onChange: (on: boolean) => void }) => (
    <label>{label}<input type="checkbox" data-testid={testid} checked={checked} onChange={(e) => onChange(e.target.checked)} /></label>
  ),
}));
vi.mock('@/lib/unsavedGuard', () => ({ UnsavedGuard: () => null }));
vi.mock('@/components/FormDialog', () => ({
  errText: () => 'error',
  FormDialog: ({ testid, onSubmit, children }: { testid: string; onSubmit: (reason: string) => void; children: React.ReactNode }) => (
    <div data-testid={testid}>{children}<button type="button" data-testid={`${testid}-submit`} onClick={() => onSubmit('because')}>save</button></div>
  ),
}));

describe('Settings, register dimensions & custody (999723)', () => {
  it('parses dimension codes and refuses malformed values before the door', () => {
    expect(parseCodes('OM, delivery, om')).toEqual(['om', 'delivery']);
    expect(parseCodes('bad code!')).toBeNull();
    expect(parseJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonObject('[1]')).toBeNull();
    expect(validUserUnits({ '11111111-1111-1111-1111-111111111111': ['om'] })).toBe(true);
    expect(validUserUnits({ not_a_user: ['om'] })).toBe(false);
    expect(validUserUnits({ '11111111-1111-1111-1111-111111111111': ['bad code'] })).toBe(false);
  });

  it('shows both keys, custody off by default, and saves an edited catalogue through the registry door', () => {
    render(<OmRegisterDimensionsSettings />);
    expect(screen.getByTestId('om-dimensions-owning-units')).toHaveValue('delivery, om');
    expect(screen.getByTestId('om-custody-enabled')).not.toBeChecked();
    expect(screen.getByTestId('om-custody-mode')).toHaveTextContent('omDimensions.custody_mode_off');
    expect(screen.getByTestId('om-dimensions-save')).toBeDisabled();
    fireEvent.change(screen.getByTestId('om-dimensions-work-types'), { target: { value: 'corrective, preventive' } });
    expect(screen.getByTestId('om-dimensions-save')).toBeEnabled();
    fireEvent.click(screen.getByTestId('om-dimensions-save'));
    fireEvent.click(screen.getByTestId('om-dimensions-dialog-submit'));
    expect(saveMutate).toHaveBeenCalledWith(
      {
        key: 'om.register_dimensions', scope: 'global', reason: 'because', version: 3,
        value: { owning_units: ['delivery', 'om'], work_types: ['corrective', 'preventive'], cost_classes: ['capex', 'opex'], register_defaults: {} },
      },
      expect.anything(),
    );
  });

  it('enabling custody with enforce warns enforced mode and saves through the same door', () => {
    render(<OmRegisterDimensionsSettings />);
    fireEvent.click(screen.getByTestId('om-custody-enabled'));
    expect(screen.getByTestId('om-custody-mode')).toHaveTextContent('omDimensions.custody_mode_enforced');
    fireEvent.click(screen.getByTestId('om-custody-save'));
    fireEvent.click(screen.getByTestId('om-custody-dialog-submit'));
    expect(saveMutate).toHaveBeenCalledWith(
      { key: 'om.custody_scope', scope: 'global', reason: 'because', version: 1, value: { enabled: true, enforce: true, user_units: {} } },
      expect.anything(),
    );
  });
});
