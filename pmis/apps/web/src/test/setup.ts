import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { cleanup } from '@testing-library/react';
import { server } from '@/mocks/server';
import { resetDb } from '@/mocks/db';

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => { cleanup(); server.resetHandlers(); resetDb(); localStorage.clear(); sessionStorage.clear(); });
afterAll(() => server.close());
// jsdom has no scrollIntoView; pages scroll to a deep-linked row (0.15.1516, 0.15.1606).
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
