/**
 * Job card ⇄ repair order link (ro_closes_job_card): finishing the RO closes
 * the job card without a second invoice, and the RO's technicians win.
 */
import type { JobCardFull } from '../jobCardService';

const closeJob = jest.fn();
const fetchJobCardById = jest.fn();
const updateJobCard = jest.fn();
const findRepairOrderByJobCard = jest.fn();

jest.mock('../jobCardService', () => ({
  closeJob: (...a: unknown[]) => closeJob(...a),
  fetchJobCardById: (...a: unknown[]) => fetchJobCardById(...a),
  updateJobCard: (...a: unknown[]) => updateJobCard(...a),
}));
jest.mock('../repairOrderService', () => ({
  findRepairOrderByJobCard: (...a: unknown[]) => findRepairOrderByJobCard(...a),
}));

import {
  closeJobCardForRepairOrder, closePlanForJobCard, jobCardsWithFinishedRos, jobForClose,
  syncJobCardTechnicians, type LinkedRo,
} from '../jobCardRoLink';

const JOB: JobCardFull = {
  id: 'JC-1', ro: null, invoice: null, customer: 'Camry White', vehicle: 'Toyota Camry',
  serviceType: 'Leak', channel: '', location: '', technicians: ['Yoeun'], status: 'Booked',
  priority: 'Normal', approval: 'Pending', laborHours: 0, partsTotal: 0, workflow: ['Booked'],
  checkInDate: '2026-12-01T00:00:00Z', notes: '',
} as unknown as JobCardFull;

const RO: LinkedRo = { jobCardId: 'JC-1', roNumber: 'RO-00120', invoiceNumber: 'INV-0042', technician: 'Yoeun, Beck', status: 'Complete' };

beforeEach(() => {
  jest.clearAllMocks();
  closeJob.mockResolvedValue({ invoiceNumber: 'INV-0042', invoiceError: null });
});

describe('jobForClose', () => {
  it('takes the RO number, invoice and technicians', () => {
    expect(jobForClose(JOB, RO)).toMatchObject({ ro: 'RO-00120', invoice: 'INV-0042', technicians: ['Yoeun', 'Beck'] });
  });

  it('keeps the job card technicians when the RO names nobody', () => {
    expect(jobForClose(JOB, { ...RO, technician: '' }).technicians).toEqual(['Yoeun']);
  });

  it('leaves the invoice empty when the RO has none (billing stays with the RO)', () => {
    expect(jobForClose(JOB, { ...RO, invoiceNumber: '' }).invoice).toBeNull();
  });
});

describe('closeJobCardForRepairOrder', () => {
  it('closes the open job card without drafting an invoice', async () => {
    fetchJobCardById.mockResolvedValue(JOB);
    await expect(closeJobCardForRepairOrder(RO)).resolves.toBe('JC-1');
    expect(closeJob).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'JC-1', ro: 'RO-00120', invoice: 'INV-0042' }),
      { draftInvoice: false },
    );
  });

  it('does nothing when the job card is already closed or missing', async () => {
    fetchJobCardById.mockResolvedValue(null);
    await expect(closeJobCardForRepairOrder(RO)).resolves.toBeNull();
    await expect(closeJobCardForRepairOrder({ ...RO, jobCardId: '' })).resolves.toBeNull();
    expect(closeJob).not.toHaveBeenCalled();
  });
});

describe('syncJobCardTechnicians', () => {
  it('copies the RO technicians to the job card', async () => {
    fetchJobCardById.mockResolvedValue(JOB);
    await expect(syncJobCardTechnicians('JC-1', 'Yoeun, Beck')).resolves.toBe(true);
    expect(updateJobCard).toHaveBeenCalledWith('JC-1', { technicians: ['Yoeun', 'Beck'] });
  });

  it('does not write when nothing changed (any order, any case)', async () => {
    fetchJobCardById.mockResolvedValue({ ...JOB, technicians: ['Beck', 'Yoeun'] });
    await expect(syncJobCardTechnicians('JC-1', 'yoeun; BECK')).resolves.toBe(false);
    expect(updateJobCard).not.toHaveBeenCalled();
  });

  it('never clears the job card list from an RO that names nobody', async () => {
    await expect(syncJobCardTechnicians('JC-1', '  ')).resolves.toBe(false);
    expect(fetchJobCardById).not.toHaveBeenCalled();
  });
});

describe('closePlanForJobCard', () => {
  it('bills through the RO when the job has one', async () => {
    findRepairOrderByJobCard.mockResolvedValue({ ...RO, status: 'In Progress', invoiceNumber: '' });
    const plan = await closePlanForJobCard(JOB);
    expect(plan).toMatchObject({ draftInvoice: false, roNumber: 'RO-00120', roInvoice: null });
    expect(plan.job.ro).toBe('RO-00120');
  });

  it('drafts as before when there is no RO', async () => {
    findRepairOrderByJobCard.mockResolvedValue(null);
    await expect(closePlanForJobCard(JOB)).resolves.toMatchObject({ draftInvoice: true, roNumber: null, job: JOB });
  });
});

describe('jobCardsWithFinishedRos', () => {
  it('finds open job cards whose RO is Complete or Closed only', () => {
    const jobs = [{ id: 'JC-1' }, { id: 'JC-2' }, { id: 'JC-3' }, { id: 'JC-4' }];
    const ros: LinkedRo[] = [
      { ...RO, jobCardId: 'JC-1', status: 'Complete' },
      { ...RO, jobCardId: 'JC-2', status: 'Closed' },
      { ...RO, jobCardId: 'JC-3', status: 'In Progress' },
      { ...RO, jobCardId: 'JC-9', status: 'Complete' },
    ];
    expect(jobCardsWithFinishedRos(jobs, ros).map(s => s.job.id)).toEqual(['JC-1', 'JC-2']);
  });
});
