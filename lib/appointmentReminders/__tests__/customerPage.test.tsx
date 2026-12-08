/**
 * @jest-environment jsdom
 *
 * The customer's page: nothing is sent by opening it; Confirm posts the answer.
 */
import { Suspense } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import AppointmentPage from '../../../app/appointment/[token]/page';

const view = { shopName: 'Pilot Shop', shopPhone: '555-0100', when: 'Thursday at 9:00 AM', service: 'Oil change', response: null };
const calls: { url: string; body?: unknown }[] = [];

beforeEach(() => {
  calls.length = 0;
  global.fetch = jest.fn(async (url: string, init?: { body?: string }) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
    return { ok: true, json: async () => (init ? { ok: true } : view) };
  }) as unknown as typeof fetch;
});
afterEach(cleanup);

async function open() {
  const params = Promise.resolve({ token: 'abc' });
  await act(async () => {
    render(<Suspense fallback={null}><AppointmentPage params={params} /></Suspense>);
  });
}

it('confirms only when the customer clicks', async () => {
  await open();
  const confirm = await screen.findByText('Confirm appointment');
  expect(calls).toEqual([{ url: '/api/appointment-response?token=abc', body: undefined }]);

  fireEvent.click(confirm);
  expect(await screen.findByText('✓ Thank you, your appointment is confirmed.')).toBeTruthy();
  expect(calls[1]).toEqual({ url: '/api/appointment-response', body: { token: 'abc', answer: 'confirmed', note: '' } });
});

it('sends a reschedule request with the note and says nothing was moved', async () => {
  await open();
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Friday?' } });
  fireEvent.click(screen.getByText('Ask to reschedule'));

  expect(await screen.findByText(/has not been moved/)).toBeTruthy();
  expect(calls[1].body).toEqual({ token: 'abc', answer: 'reschedule_requested', note: 'Friday?' });
});
