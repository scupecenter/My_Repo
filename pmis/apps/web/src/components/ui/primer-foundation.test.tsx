import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  ActionList, Button, ButtonGroup, Checkbox, CheckboxGroup, CounterLabel, Details, FormControl,
  Heading, IconButton, Input, Link, SegmentedControl, Skeleton, Spinner, Table, TBody, Td, Text, Th, THead, Token, Tr, VisuallyHidden,
} from '.';
import { Dialog } from './Dialog';

describe('adapted Primer foundation, completion primitives', () => {
  it('FormControl wires label, caption, required and error validation to its control', () => {
    render(
      <FormControl label="Site code" caption="As printed on the permit" required
        validation={{ tone: 'error', message: 'Code is required' }}>
        <Input defaultValue="" />
      </FormControl>,
    );
    const field = screen.getByLabelText(/Site code/);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAttribute('aria-required', 'true');
    expect(field).toHaveAccessibleDescription(/As printed on the permit/);
    expect(field).toHaveAccessibleDescription(/Code is required/);
    expect(screen.getByRole('alert')).toHaveTextContent('Code is required');
  });
  it('FormControl keeps the control own description and invalid state', () => {
    render(
      <>
        <span id="own-note">Own note</span>
        <FormControl label="Region" caption="Caption note">
          <Input defaultValue="" aria-describedby="own-note" aria-invalid />
        </FormControl>
      </>,
    );
    const field = screen.getByLabelText('Region');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(/Own note/);
    expect(field).toHaveAccessibleDescription(/Caption note/);
  });
  it('Dialog traps Tab inside the panel and restores focus to the opener', () => {
    const onClose = vi.fn();
    const view = (open: boolean) => (
      <>
        <button type="button">Open</button>
        <Dialog open={open} title="Confirm" closeLabel="Close" onClose={onClose}>
          <button type="button">Inside</button>
        </Dialog>
      </>
    );
    const { rerender } = render(view(false));
    screen.getByRole('button', { name: 'Open' }).focus();
    rerender(view(true));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveFocus();
    const inside = screen.getByRole('button', { name: 'Inside' });
    inside.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(inside).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(view(false));
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });
  it('FormControl success validation confirms without marking the control invalid', () => {
    render(<FormControl label="Region" validation={{ tone: 'success', message: 'Saved' }}><Input defaultValue="North" /></FormControl>);
    expect(screen.getByLabelText('Region')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
  });
  it('CheckboxGroup groups options under one legend with caption and validation', () => {
    render(
      <CheckboxGroup legend="Notifications" caption="Choose channels"
        validation={{ tone: 'error', message: 'Pick at least one' }}>
        <Checkbox label="Email" checked={false} onChange={() => {}} />
        <Checkbox label="SMS" checked onChange={() => {}} />
      </CheckboxGroup>,
    );
    const group = screen.getByRole('group', { name: 'Notifications' });
    expect(group).toHaveAccessibleDescription(/Choose channels/);
    expect(screen.getByLabelText('SMS')).toBeChecked();
    expect(screen.getByRole('alert')).toHaveTextContent('Pick at least one');
  });
  it('ActionList rows are buttons or links, current and disabled states kept, groups headed', () => {
    const onSelect = vi.fn();
    render(
      <ActionList label="Site actions" groups={[
        { id: 'main', heading: 'Main', items: [
          { id: 'open', label: 'Open site', description: 'TR101', current: true, onSelect },
          { id: 'go', label: 'Go to map', href: '/map' },
        ] },
        { id: 'danger', items: [{ id: 'del', label: 'Delete', danger: true, disabled: true, onSelect: () => {} }] },
      ]} />,
    );
    expect(screen.getByText('Main')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open site/ })).toHaveAttribute('aria-current', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Open site/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Go to map' })).toHaveAttribute('href', '/map');
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
  });
  it('SegmentedControl selects by click and arrow keys, badges kept', () => {
    const onChange = vi.fn();
    render(<SegmentedControl label="View" onChange={onChange} items={[{ id: 'grid', label: 'Grid', badge: 4 }, { id: 'list', label: 'List' }]} />);
    expect(screen.getByRole('button', { name: /Grid/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(onChange).toHaveBeenCalledWith('list');
    fireEvent.keyDown(screen.getByRole('button', { name: 'List' }), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenCalledWith('grid');
  });
  it('IconButton is named, ButtonGroup groups, Link and CounterLabel present caller content', () => {
    render(
      <>
        <ButtonGroup aria-label="Row actions">
          <IconButton aria-label="Edit site" icon={<span>E</span>} />
          <Button>Save</Button>
        </ButtonGroup>
        <Link href="/sites">All sites</Link>
        <CounterLabel scheme="primary">12</CounterLabel>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Edit site' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Row actions' })).toContainElement(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('link', { name: 'All sites' })).toHaveAttribute('href', '/sites');
    expect(screen.getByText('12')).toHaveAttribute('data-scheme', 'primary');
  });
  it('Table announces its caption as the table name', () => {
    render(
      <Table caption="Expiry list">
        <THead><Tr><Th>Record</Th></Tr></THead>
        <TBody><Tr><Td>Site A</Td></Tr></TBody>
      </Table>,
    );
    expect(screen.getByRole('table', { name: 'Expiry list' })).toBeInTheDocument();
  });
  it('Heading keeps its semantic level, Text carries size and tone', () => {
    render(<><Heading as="h3" size="xl">Portfolio</Heading><Text size="sm" tone="muted">Updated today</Text></>);
    expect(screen.getByRole('heading', { level: 3, name: 'Portfolio' })).toHaveAttribute('data-size', 'xl');
    expect(screen.getByText('Updated today')).toHaveAttribute('data-tone', 'muted');
  });
  it('Spinner announces only when labelled; Skeleton stays decorative', () => {
    const { container } = render(<><Spinner label="Loading sites" /><Skeleton width="120px" /></>);
    expect(screen.getByRole('status', { name: 'Loading sites' })).toBeInTheDocument();
    expect(container.querySelector('.ui-skeleton')).toHaveAttribute('aria-hidden', 'true');
  });
  it('Details discloses natively and reports toggles; Token removal only reports', () => {
    const onToggle = vi.fn();
    const onRemove = vi.fn();
    render(
      <>
        <Details summary="More filters" onToggle={onToggle}><span>Filter body</span></Details>
        <Token onRemove={onRemove} removeLabel="Remove Civil">Civil</Token>
        <VisuallyHidden>Screen reader note</VisuallyHidden>
      </>,
    );
    fireEvent.click(screen.getByText('More filters'));
    expect(screen.getByText('Filter body')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Civil' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Screen reader note')).toHaveClass('ui-visually-hidden');
  });
});
