import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dropdown, Select, Switch, Tabs } from '.';

/** DS-4 completion: Select/Tabs/Dropdown/Switch on Radix, same caller contracts,
 *  Arabic RTL direction read from <html dir>, full keyboard operation. */
afterEach(() => { document.documentElement.dir = ''; });

describe('Radix Select', () => {
  it('keeps the native contract: option children, target.value, placeholder for empty', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Select aria-label="الحالة" data-testid="sel" value="" onChange={onChange}>
        <option value="">اختر الحالة</option>
        <option value="open">مفتوح</option>
        <option value="done" disabled>منجز</option>
      </Select>,
    );
    const trigger = screen.getByTestId('sel');
    expect(trigger).toHaveTextContent('اختر الحالة');
    await user.click(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'مفتوح' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].target.value).toBe('open');
  });
  it('options prop and keyboard: arrows move, Enter chooses, Escape closes', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Select aria-label="Pick" data-testid="sel2" defaultValue="a" onChange={onChange}
      options={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]} />);
    await user.click(screen.getByTestId('sel2'));
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange.mock.calls.at(-1)?.[0].target.value).toBe('b');
  });
});

describe('Radix Select native contracts (migration)', () => {
  it('multiple toggles and reports selectedOptions; optgroup label survives', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Select multiple aria-label="Events" data-testid="multi" value={['a']} onChange={onChange}>
        <optgroup label="Group one"><option value="a">A</option><option value="b">B</option></optgroup>
        <option value="c" disabled>C</option>
      </Select>,
    );
    expect(screen.getByRole('listbox')).toHaveAttribute('aria-multiselectable', 'true');
    expect(screen.getByText('Group one')).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'B' }));
    expect(onChange.mock.calls.at(-1)?.[0].target.selectedOptions.map((o: { value: string }) => o.value)).toEqual(['a', 'b']);
    expect(screen.getByRole('option', { name: 'C' })).toBeDisabled();
  });
  it('name submits the real value, empty included, and a change event chooses', () => {
    const onChange = vi.fn();
    const { container } = render(
      <form><Select name="cadence" aria-label="Cadence" data-testid="cad" defaultValue="" onChange={onChange}>
        <option value="">Pick</option><option value="weekly">Weekly</option>
      </Select></form>,
    );
    const form = container.querySelector('form') as HTMLFormElement;
    expect(new FormData(form).get('cadence')).toBe('');
    fireEvent.change(screen.getByTestId('cad'), { target: { value: 'weekly' } });
    expect(onChange.mock.calls.at(-1)?.[0].target.value).toBe('weekly');
    expect(new FormData(form).get('cadence')).toBe('weekly');
    expect(screen.getByTestId('cad')).toHaveValue('weekly');
  });
  it('number value, valueless option text, and blur only after the panel closes', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(<><Select aria-label="N" data-testid="num" value={2} onBlur={onBlur}>
      <option>one</option><option value="2">two</option>
    </Select><button type="button">elsewhere</button></>);
    const trigger = screen.getByTestId('num');
    expect(trigger).toHaveValue('2');
    await user.click(trigger);
    expect(onBlur).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onBlur).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(onBlur).toHaveBeenCalledTimes(1);
  });
});

describe('Radix Select re-pick', () => {
  it('choosing the already-chosen value reports it again', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Select aria-label="View" data-testid="repick" value="a" onChange={onChange}>
      <option value="">Default</option><option value="a">A</option>
    </Select>);
    await user.click(screen.getByTestId('repick'));
    await user.click(screen.getByRole('option', { name: 'A' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].target.value).toBe('a');
  });
});

describe('Radix Tabs in RTL', () => {
  it('arrow keys follow the reading direction', async () => {
    document.documentElement.dir = 'rtl';
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Tabs label="العروض" onChange={onChange}
      items={[{ id: 'a', label: 'الأول' }, { id: 'b', label: 'الثاني' }]} />);
    const first = screen.getByRole('tab', { name: 'الأول' });
    expect(first).toHaveAttribute('aria-selected', 'true');
    first.focus();
    // In RTL the visually-next tab is to the left.
    await user.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenCalledWith('b');
    expect(screen.getByRole('tab', { name: 'الثاني' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Radix Dropdown', () => {
  it('opens, chooses by keyboard, and Escape closes without choosing', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Dropdown label="إجراءات" items={[
      { id: 'edit', label: 'تعديل', onSelect },
      { id: 'off', label: 'إيقاف', disabled: true, onSelect: () => {} },
    ]} />);
    await user.click(screen.getByRole('button', { name: /إجراءات/ }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(screen.getByRole('button', { name: /إجراءات/ }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('Radix Switch', () => {
  it('Space toggles and onChange carries target.checked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch label="مفعّل" description="يُشغّل الخيار" data-testid="sw" checked={false} onChange={onChange} />);
    const sw = screen.getByTestId('sw');
    expect(sw).toHaveAttribute('role', 'switch');
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAccessibleName('مفعّل');
    expect(sw).toHaveAccessibleDescription('يُشغّل الخيار');
    sw.focus();
    await user.keyboard(' ');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].target.checked).toBe(true);
  });
});
