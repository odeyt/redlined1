/**
 * Who may see money data on screen (docs/ai/advisor-voice-plan.md, G2–G12).
 */
import { knownAllows, canSeePartCost } from '../capabilities';
import { ADVISOR_BLOCKED, TECHNICIAN_BLOCKED, MONEY_MODULES, getBlockedModules } from '@/lib/useShop';

describe('knownAllows', () => {
  it('follows a resolved capability list', () => {
    expect(knownAllows(['invoices.read'], 'advisor', 'invoices.read')).toBe(true);
    expect(knownAllows(['estimates.read'], 'owner', 'invoices.read')).toBe(false);
  });

  it('treats a resolved empty list as no', () => {
    expect(knownAllows([], 'owner', 'invoices.read')).toBe(false);
  });

  it('falls back to role defaults while the list is unresolved', () => {
    expect(knownAllows(null, 'owner', 'invoices.read')).toBe(true);
    expect(knownAllows(null, 'advisor', 'invoices.read')).toBe(false);
    expect(knownAllows(null, 'advisor', 'invoices.manage')).toBe(false);
    expect(knownAllows(null, 'advisor', 'payments.read')).toBe(false);
    expect(knownAllows(null, 'technician', 'invoices.read')).toBe(false);
  });

  it('says no when the role is not known, unlike useCapabilities().can()', () => {
    expect(knownAllows(null, null, 'invoices.read')).toBe(false);
    expect(knownAllows(undefined, '', 'invoices.read')).toBe(false);
    expect(knownAllows(null, 'admin', 'invoices.read')).toBe(false);
  });
});

describe('canSeePartCost (owner decision 2026-12-18)', () => {
  it('lets owners, managers and advisors see cost and markup', () => {
    expect(canSeePartCost('owner')).toBe(true);
    expect(canSeePartCost('manager')).toBe(true);
    expect(canSeePartCost('advisor')).toBe(true);
  });

  it('never lets technicians or an unknown role see them', () => {
    for (const role of ['technician', '', null, undefined, 'admin']) {
      expect(canSeePartCost(role)).toBe(false);
    }
  });
});

describe('money screens', () => {
  it('are blocked for advisors and technicians', () => {
    for (const module of MONEY_MODULES) {
      expect(ADVISOR_BLOCKED).toContain(module);
      expect(TECHNICIAN_BLOCKED).toContain(module);
    }
  });

  it('are blocked while the role is unknown', () => {
    for (const module of MONEY_MODULES) {
      expect(getBlockedModules('')).toContain(module);
    }
  });

  it('leave the owner unrestricted', () => {
    expect(getBlockedModules('owner')).toEqual([]);
  });
});
