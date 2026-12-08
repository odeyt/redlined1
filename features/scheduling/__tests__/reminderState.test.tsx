/**
 * @jest-environment jsdom
 *
 * The shop view: a customer's confirmation reads on the appointment list and
 * in its edit form, and a reschedule request is surfaced with its note.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppointmentsView } from '../AppointmentsView';

const record = (id: string, customer: string) => ({
  id, date: '2026-12-10', data: ['09:00', customer, 'Test Car', 'Oil change', 'New Job', '', 'Confirmed', ''],
});

jest.mock('@/lib/store', () => ({ useAppDispatch: () => jest.fn(), useAppState: () => ({ prefill: null }) }));
let flagOn = true;
jest.mock('@/components/featureFlags/FeatureFlagProvider', () => ({
  useFeatureFlag: (key: string) => key === 'appointment_reminders' && flagOn,
}));
jest.mock('@/features/intake/IntakePanel', () => ({ IntakePanel: () => null }));
jest.mock('@/components/PhotoGalleryModal', () => ({ PhotoGalleryModal: () => null }));
jest.mock('@/services/entityImageService', () => ({}));
jest.mock('@/services/customerService', () => ({ fetchCustomers: async () => [] }));
jest.mock('@/services/technicianService', () => ({ fetchTechnicians: async () => [], uniqueTechsByPerson: () => [] }));
jest.mock('@/services/vehicleService', () => ({ fetchVehicles: async () => [] }));
jest.mock('@/services/shopSettingsService', () => ({ fetchShopSettings: async () => ({}) }));
jest.mock('@/services/appointmentService', () => ({
  fetchAppointments: async () => [record('a1', 'Confirming Customer'), record('a2', 'Moving Customer')],
}));
jest.mock('@/services/appointmentReminderService', () => ({
  slotKey: (id: string, date: string, time: string) => `${id}|${date}|${time}`,
  linkAppointmentCustomer: async () => {},
  fetchReminderStates: async () => ({
    'a1|2026-12-10|09:00': { status: 'sent', response: 'confirmed', note: '' },
    'a2|2026-12-10|09:00': { status: 'sent', response: 'reschedule_requested', note: 'Friday instead?' },
  }),
}));

afterEach(() => { cleanup(); flagOn = true; });

it('shows nothing about reminders without the feature flag', async () => {
  flagOn = false;
  render(<AppointmentsView />);

  expect(await screen.findByText('Confirming Customer')).toBeTruthy();
  expect(screen.queryByText('✓ Customer confirmed')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows what each customer answered', async () => {
  render(<AppointmentsView />);

  expect(await screen.findByText('✓ Customer confirmed')).toBeTruthy();
  expect(screen.getByText('⟳ Customer asked to reschedule')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('Reschedule requests (1)');
  expect(screen.getByRole('alert').textContent).toContain('Friday instead?');

  fireEvent.click(screen.getAllByText('Edit')[0]);
  expect(screen.getByText('Edit Appointment')).toBeTruthy();
  expect(screen.getAllByText('✓ Customer confirmed')).toHaveLength(2);
});
