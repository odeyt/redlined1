/**
 * Job card ⇄ repair order: one job, one record of the work.
 *
 * Every job card opens a repair order (see jobCardFollowOnService), and from
 * then on the RO is where the work happens: technicians, labour, parts, QA
 * sign-off and the invoice. The job card is the check-in ticket. Before this,
 * the two drifted apart — staff finished the RO and never went back to close
 * the job card (124 were flagged as stuck on 2026-12-09), technicians were
 * kept in two lists, and closing the job card drafted a second invoice for
 * work the RO had already billed.
 *
 * So, behind `ro_closes_job_card` (default OFF; callers check the flag):
 *  - completing an RO closes its job card, linking the RO's invoice and
 *    never drafting another;
 *  - saving an RO copies its technicians to the job card;
 *  - the job card's own Close button bills through the RO when there is one;
 *  - finished-RO job cards left open can be closed in one go.
 *
 * Failures here never undo or block the RO action that triggered them.
 */
import { closeJob, fetchJobCardById, updateJobCard, type JobCardFull } from './jobCardService';
import { findRepairOrderByJobCard } from './repairOrderService';
import { splitTechnicians } from '@/lib/reports/staffProduction';

export const RO_CLOSES_JOB_CARD_FLAG = 'ro_closes_job_card';

/** The repair order fields the link needs. */
export interface LinkedRo {
  jobCardId: string;
  roNumber: string;
  invoiceNumber: string;
  technician: string;
  status: string;
}

export function isFinishedRo(status: string | null | undefined): boolean {
  return status === 'Complete' || status === 'Closed';
}

const sameNames = (a: readonly string[], b: readonly string[]) => {
  const norm = (l: readonly string[]) => l.map(n => n.trim().toLowerCase()).filter(Boolean).sort().join('|');
  return norm(a) === norm(b);
};

/**
 * The job card as it should be archived when its RO is the record: the RO's
 * number and invoice, and the RO's technicians (the job card's own list only
 * when the RO names nobody). Pure.
 */
export function jobForClose(job: JobCardFull, ro: LinkedRo): JobCardFull {
  const roTechs = splitTechnicians(ro.technician);
  return {
    ...job,
    ro: ro.roNumber || job.ro,
    invoice: ro.invoiceNumber || job.invoice || null,
    technicians: roTechs.length > 0 ? roTechs : job.technicians,
  };
}

/**
 * Close the job card of an RO that has just been completed. Never drafts an
 * invoice: the RO raised (or will raise) its own.
 *
 * Returns the job card id it closed, or null when there was nothing open to
 * close (no job card, or already closed).
 */
export async function closeJobCardForRepairOrder(ro: LinkedRo): Promise<string | null> {
  if (!ro.jobCardId) return null;
  const job = await fetchJobCardById(ro.jobCardId);
  if (!job) return null;
  await closeJob(jobForClose(job, ro), { draftInvoice: false });
  return job.id;
}

/**
 * Copy an RO's technicians to its open job card, so the two lists cannot
 * disagree. An RO naming nobody leaves the job card's list alone.
 * Returns true when the job card was changed.
 */
export async function syncJobCardTechnicians(jobCardId: string, technicianText: string): Promise<boolean> {
  const techs = splitTechnicians(technicianText);
  if (!jobCardId || techs.length === 0) return false;
  const job = await fetchJobCardById(jobCardId);
  if (!job || sameNames(job.technicians, techs)) return false;
  await updateJobCard(jobCardId, { technicians: techs });
  return true;
}

/**
 * How the job card's own Close button should close a job: through its RO
 * when it has one (link the RO's invoice, draft nothing), otherwise as before.
 */
export async function closePlanForJobCard(job: JobCardFull): Promise<{
  job: JobCardFull;
  draftInvoice: boolean;
  roNumber: string | null;
  roInvoice: string | null;
}> {
  const ro = await findRepairOrderByJobCard(job.id);
  if (!ro) return { job, draftInvoice: true, roNumber: null, roInvoice: null };
  return {
    job: jobForClose(job, ro),
    draftInvoice: false,
    roNumber: ro.roNumber,
    roInvoice: ro.invoiceNumber || null,
  };
}

/** Open job cards whose RO is already Complete or Closed: the ones left behind. Pure. */
export function jobCardsWithFinishedRos<J extends { id: string }>(
  jobs: readonly J[],
  ros: readonly LinkedRo[],
): Array<{ job: J; ro: LinkedRo }> {
  const finished = new Map<string, LinkedRo>();
  for (const ro of ros) if (ro.jobCardId && isFinishedRo(ro.status)) finished.set(ro.jobCardId, ro);
  return jobs.flatMap(job => {
    const ro = finished.get(job.id);
    return ro ? [{ job, ro }] : [];
  });
}
