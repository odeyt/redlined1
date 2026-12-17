'use client';

/**
 * What money data the signed-in person may see in the current shop.
 *
 * One hook for every screen that shows or loads invoices, payments or part
 * cost, so the answer cannot differ from one screen to the next. Unknown means
 * no: see `knownAllows` in ./capabilities for why this is stricter than
 * `useCapabilities().can()`.
 */
import { useShop } from '@/lib/useShop';
import { useCapabilities } from './useCapabilities';
import { knownAllows, canSeePartCost } from './capabilities';

export interface MoneyAccess {
  /** Invoice numbers, totals and statuses. */
  canSeeInvoices: boolean;
  /** Raise, convert or draft an invoice. */
  canManageInvoices: boolean;
  canSeePayments: boolean;
  /** Money Owed: every unpaid invoice and the payments against it. */
  canSeeReceivables: boolean;
  /** Close the Day: the till. */
  canCloseTheDay: boolean;
  /** Part cost, landed cost and markup on estimates and in parts search. Advisors see them (2026-12-18); technicians do not. */
  canSeePartCost: boolean;
  /** False until the role is known. Until then every answer above is no. */
  ready: boolean;
  /** The role the answers were worked out from, or null while unknown. */
  role: string | null;
}

export function useMoneyAccess(): MoneyAccess {
  const { shopId, role: shopRole } = useShop();
  const { capabilities, role: capabilityRole } = useCapabilities(shopId);
  // useShop reads the role straight from shop_users; the capability hook
  // resolves it again with the overrides. Either one is a server answer.
  const role = capabilityRole || shopRole || null;

  return {
    // Managers keep the invoice references they see today (job cards, the
    // customer and vehicle drawers, dashboards), although their capability
    // list lacks invoices.read. This change narrows advisors and technicians
    // only; whether managers lose them too is the owner's decision.
    canSeeInvoices: role === 'manager' || knownAllows(capabilities, role, 'invoices.read'),
    canManageInvoices: knownAllows(capabilities, role, 'invoices.manage'),
    canSeePayments: knownAllows(capabilities, role, 'payments.read'),
    canSeeReceivables: knownAllows(capabilities, role, 'invoices.read')
      && knownAllows(capabilities, role, 'payments.read'),
    canCloseTheDay: knownAllows(capabilities, role, 'reconciliation.manage'),
    canSeePartCost: canSeePartCost(role),
    ready: Boolean(role),
    role,
  };
}
