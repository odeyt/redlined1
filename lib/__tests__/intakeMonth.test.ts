import { intakeMonthStyle, intakeMonthsIn, intakeStripe, INTAKE_MONTH_COLORS } from '../intakeMonth';

const NOW = new Date(2026, 11, 5); // 5 Dec 2026, local time

describe('intakeMonthStyle', () => {
  it('uses the owner-marked colours: Oct red, Nov orange, Dec green', () => {
    expect(intakeMonthStyle(new Date(2026, 9, 30).toISOString(), NOW)?.color).toBe('#dc2626');
    expect(intakeMonthStyle(new Date(2026, 10, 30).toISOString(), NOW)?.color).toBe('#ea580c');
    expect(intakeMonthStyle(new Date(2026, 11, 3).toISOString(), NOW)?.color).toBe('#16a34a');
  });

  it('has twelve distinct colours', () => {
    expect(new Set(INTAKE_MONTH_COLORS).size).toBe(12);
  });

  it('labels the current year by month only, other years with the year', () => {
    expect(intakeMonthStyle(new Date(2026, 11, 3).toISOString(), NOW)?.label).toBe('DEC');
    expect(intakeMonthStyle(new Date(2025, 11, 3).toISOString(), NOW)?.label).toBe("DEC '25");
    expect(intakeMonthStyle(new Date(2026, 11, 3).toISOString(), NOW)?.title).toBe('December 2026');
  });

  it('returns null for a missing or unreadable date', () => {
    expect(intakeMonthStyle(null, NOW)).toBeNull();
    expect(intakeMonthStyle('', NOW)).toBeNull();
    expect(intakeMonthStyle('not a date', NOW)).toBeNull();
    expect(intakeStripe(undefined)).toBeUndefined();
  });
});

describe('intakeMonthsIn', () => {
  it('lists each month once, newest first, skipping blanks', () => {
    const months = intakeMonthsIn([
      new Date(2026, 9, 30).toISOString(),
      new Date(2026, 11, 3).toISOString(),
      null,
      new Date(2026, 11, 1).toISOString(),
      new Date(2026, 10, 12).toISOString(),
    ], NOW);
    expect(months.map(m => m.key)).toEqual(['2026-12', '2026-11', '2026-10']);
  });
});
