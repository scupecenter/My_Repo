import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Avatar, Banner, Blankslate, Breadcrumb, Button, Checkbox, Label, Pagination,
  Popover, Progress, RadioGroup, Select, Textarea, Tooltip,
  type ButtonPriority, type ButtonProps, type ButtonSize, type StatusTone,
} from '.';
import { applyBrand, BRANDS, BRAND_SWATCHES, isBrand, savedBrand } from '@/lib/brands';

describe('carbon colour/identity profile', () => {
  it('is the seventh design, applies as data-brand, and is remembered', () => {
    expect(BRANDS).toEqual(['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon']);
    expect(isBrand('carbon')).toBe(true);
    expect(BRAND_SWATCHES.carbon.accent).toBe('#0F62FE');
    applyBrand('carbon');
    expect(document.documentElement.getAttribute('data-brand')).toBe('carbon');
    expect(savedBrand()).toBe('carbon');
    document.documentElement.setAttribute('data-theme', 'dark');
    applyBrand('carbon');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    document.documentElement.removeAttribute('data-theme');
    applyBrand('current');
    expect(document.documentElement.hasAttribute('data-brand')).toBe(false);
  });
});

describe('adapted Carbon core primitives', () => {
  it('Select is the Radix select wearing the input class; Textarea stays native', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<><Select aria-label="Region" defaultValue="b" onChange={onChange}><option value="a">A</option><option value="b">B</option></Select><Textarea aria-label="Note" /></>);
    const sel = screen.getByLabelText('Region');
    expect(sel.className).toContain('input');
    expect(sel).toHaveTextContent('B');
    await user.click(sel);
    await user.click(screen.getByRole('option', { name: 'A' }));
    expect(onChange.mock.calls[0][0].target.value).toBe('a');
    expect(sel).toHaveTextContent('A');
    expect(screen.getByLabelText('Note').tagName).toBe('TEXTAREA');
  });
  it('Checkbox keeps native semantics, label, description and the mixed state', () => {
    const onChange = vi.fn();
    render(<Checkbox label="Select all" description="Every row" indeterminate checked={false} onChange={onChange} />);
    const box = screen.getByLabelText(/Select all/) as HTMLInputElement;
    expect(box.type).toBe('checkbox');
    expect(box.indeterminate).toBe(true);
    expect(box).toHaveAccessibleDescription('Every row');
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
  it('RadioGroup is a labelled group and reports the chosen value', () => {
    const onChange = vi.fn();
    render(<RadioGroup legend="Density" name="density" value="comfortable" onChange={onChange}
      options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />);
    expect(screen.getByRole('group', { name: 'Density' })).toBeInTheDocument();
    expect(screen.getByLabelText('Comfortable')).toBeChecked();
    fireEvent.click(screen.getByLabelText('Compact'));
    expect(onChange).toHaveBeenCalledWith('compact');
  });
  it('Avatar is the existing generated avatar, re-exported by the foundation', () => {
    render(<QueryClientProvider client={new QueryClient()}><Avatar name="Ahmed Sham" /></QueryClientProvider>);
    expect(screen.getByTestId('avatar')).toBeInTheDocument();
  });
  it('Breadcrumb marks the current page and links the rest', () => {
    const onClick = vi.fn();
    render(<Breadcrumb label="Path" items={[{ label: 'Sites', onClick }, { label: 'TR101' }]} />);
    expect(screen.getByRole('navigation', { name: 'Path' })).toBeInTheDocument();
    expect(screen.getByText('TR101')).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: 'Sites' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
  it('Pagination windows the pages, marks the current one and reports moves', () => {
    const onPage = vi.fn();
    render(<Pagination label="Pages" page={10} pageCount={20} onPage={onPage} previousLabel="Previous" nextLabel="Next" />);
    expect(screen.getByRole('button', { name: 'Pages 10' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onPage).toHaveBeenCalledWith(11);
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(onPage).toHaveBeenCalledWith(9);
  });
  it('Progress reports its value and clamps the fill', () => {
    render(<Progress label="Uploaded" value={130} max={100} showValue="130%" />);
    const bar = screen.getByRole('progressbar', { name: 'Uploaded' });
    expect(bar).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText('130%')).toBeInTheDocument();
  });
  it('Tooltip shows on focus and describes its control', () => {
    render(<Tooltip text="More detail"><Button>Info</Button></Tooltip>);
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(screen.getByRole('button', { name: 'Info' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('More detail');
    expect(screen.getByRole('button', { name: 'Info' })).toHaveAccessibleDescription('More detail');
    fireEvent.blur(screen.getByRole('button', { name: 'Info' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
  it('Popover opens from its trigger and Escape closes it', () => {
    render(<Popover label="Filters" title="Filter panel"><span>Panel body</span></Popover>);
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const panel = screen.getByRole('dialog', { name: 'Filter panel' });
    expect(panel).toHaveTextContent('Panel body');
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('Banner tones; danger alerts, dismiss only reports', () => {
    const onDismiss = vi.fn();
    render(<><Banner tone="danger" title="Failed" onDismiss={onDismiss} dismissLabel="Dismiss">Try again</Banner><Banner>Saved</Banner></>);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
  it('Blankslate and Label present caller content only', () => {
    render(<><Blankslate title="No sites yet" action={<Button>Add site</Button>}>Sites appear here.</Blankslate><Label tone="accent">Civil</Label></>);
    expect(screen.getByRole('heading', { name: 'No sites yet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add site' })).toBeInTheDocument();
    expect(screen.getByText('Civil')).toHaveAttribute('data-tone', 'accent');
  });
});

describe('DS-4 stage 1 exported types', () => {
  it('Button and StatusChip types describe the rendered primitives', () => {
    const priority: ButtonPriority = 'primary';
    const size: ButtonSize = 'sm';
    const props: ButtonProps = { priority, size, children: 'Save' };
    const tone: StatusTone = 'done';
    expect(props.priority).toBe('primary');
    expect(tone).toBe('done');
  });
});
