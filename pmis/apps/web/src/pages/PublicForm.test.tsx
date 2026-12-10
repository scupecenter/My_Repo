import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderApp } from '@/test/utils';
import { setMockPublicForms } from '@/mocks/handlers.publicForms';
import { PublicForm } from './PublicForm';

const ui = <Routes><Route path="/forms/:token" element={<PublicForm />} /></Routes>;

describe('public intake form page', () => {
  it('shows the unavailable message while the switch is off', async () => {
    setMockPublicForms(false);
    renderApp(ui, { route: '/forms/mock-form-token' });
    expect(await screen.findByText('This form is not available')).toBeTruthy();
  });
  it('shows the form when the switch is on', async () => {
    setMockPublicForms(true);
    renderApp(ui, { route: '/forms/mock-form-token' });
    expect(await screen.findByText('Report a defect')).toBeTruthy();
    setMockPublicForms(false);
  });
});
