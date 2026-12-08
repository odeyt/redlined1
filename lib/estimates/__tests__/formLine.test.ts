import fs from 'fs';
import path from 'path';
import { toFormLine } from '../formLine';
import type { EstimateLine } from '../../domain/estimates';
import type { PartsSourceSnapshot } from '../../parts/snapshot';

const partsSource = { supplier: 'Test Supplier', landedCost: 72.95 } as unknown as PartsSourceSnapshot;

const stored: EstimateLine = {
  type: 'parts', note: 'PN-123', description: 'Pads', qty: 2, rate: 90, cost: 72.95, markup: 20, partsSource,
};

describe('opening a stored estimate line for editing', () => {
  it('keeps the part number and the price snapshot', () => {
    const form = toFormLine(stored);
    expect(form.note).toBe('PN-123');
    expect(form.partsSource).toEqual(partsSource);
  });

  it('adds neither to a hand-typed line', () => {
    const form = toFormLine({ note: '', description: 'Fit', qty: 1, rate: 50 });
    expect(form.note).toBe('');
    expect(form).not.toHaveProperty('partsSource');
  });

  it('is what the estimate editor uses, and the save writes both back', () => {
    const view = fs.readFileSync(path.resolve(__dirname, '../../../features/estimates/EstimatesView.tsx'), 'utf8');
    expect(view).toMatch(/est\.lines\.map\(toFormLine\)/);
    expect(view).toMatch(/note: l\.note \?\? ''/);
    expect(view).toMatch(/partsSource: l\.partsSource/);
  });
});
