import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { Badge } from './Badge';
import { Button } from './Button';
import { Chooser } from './Chooser';
import { Input } from './Input';
import { StatusChip } from './StatusChip';
import { Toolbar } from './Toolbar';

/** S2-1: the shared components render on the DS-11 tokens and the existing .btn system — no second button or chip system. */
describe('shared settings components', () => {
  it('Badge and StatusChip use the info tone and never rely on colour alone', () => {
    render(
      <>
        <Badge tone="info" testid="b">New</Badge>
        <StatusChip tone="late" testid="s">Late</StatusChip>
      </>,
    );
    expect(screen.getByTestId('b').className).toContain('bg-infoBg');
    expect(screen.getByTestId('b').className).toContain('text-infoInk');
    expect(screen.getByTestId('s').textContent).toBe('Late');
  });

  it('Button wraps the existing .btn classes (primary and danger included)', () => {
    render(
      <>
        <Button testid="d">Save</Button>
        <Button variant="primary" testid="p">Save</Button>
        <Button variant="danger" testid="x">Delete</Button>
      </>,
    );
    expect(screen.getByTestId('d').className).toBe('btn');
    expect(screen.getByTestId('p').className).toBe('btn btn-primary');
    expect(screen.getByTestId('x').className).toBe('btn btn-danger');
  });

  it('Chooser and Input share one labelled row shape with a hint', () => {
    render(
      <>
        <Chooser label="Density" hint="Row height" testid="c">
          <option value="md">Normal</option>
        </Chooser>
        <Input label="Name" hint="Shown in the header" testid="i" />
      </>,
    );
    expect(screen.getByTestId('c').tagName).toBe('SELECT');
    expect(screen.getByText('Row height')).toBeTruthy();
    expect(screen.getByTestId('i').tagName).toBe('INPUT');
    expect(screen.getByText('Shown in the header')).toBeTruthy();
  });

  it('Toolbar puts actions at the inline-end (flips in RTL)', () => {
    render(
      <Toolbar title="Settings" actions={<Button testid="a">Save</Button>} testid="tb" />,
    );
    expect(screen.getByTestId('tb').textContent).toContain('Settings');
    expect(screen.getByTestId('a').closest('span')?.className).toContain('ms-auto');
  });
});
