/**
 * @jest-environment jsdom
 */

/** Intake-month tag and legend, RENDERED — month label, colour, and nothing for a blank date. */
import { render, screen } from '@testing-library/react';
import { IntakeMonthTag, IntakeMonthLegend } from '../IntakeMonthTag';
import { intakeMonthsIn } from '@/lib/intakeMonth';

describe('IntakeMonthTag', () => {
  it('shows the intake month in its colour with a full-month tooltip', () => {
    const d = new Date(new Date().getFullYear(), 9, 30).toISOString(); // October, this year
    render(<IntakeMonthTag date={d} />);
    const tag = screen.getByText('OCT');
    expect(tag.getAttribute('title')).toMatch(/^Vehicle intake: October \d{4}$/);
    expect(tag.style.color).toBe('rgb(220, 38, 38)');
  });

  it('renders nothing without a date', () => {
    const { container } = render(<IntakeMonthTag date={null} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('IntakeMonthLegend', () => {
  it('lists one pill per month present', () => {
    const y = new Date().getFullYear();
    render(<IntakeMonthLegend months={intakeMonthsIn([
      new Date(y, 11, 3).toISOString(), new Date(y, 10, 30).toISOString(), new Date(y, 11, 1).toISOString(),
    ])} />);
    expect(screen.getByText('Intake month:')).toBeTruthy();
    expect(screen.getAllByText(/^(DEC|NOV)$/).map(e => e.textContent)).toEqual(['DEC', 'NOV']);
  });

  it('renders nothing for an empty list', () => {
    const { container } = render(<IntakeMonthLegend months={[]} />);
    expect(container.innerHTML).toBe('');
  });
});
