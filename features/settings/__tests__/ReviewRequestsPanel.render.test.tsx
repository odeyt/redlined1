/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const flags: Record<string, boolean> = {};
jest.mock('@/components/featureFlags/FeatureFlagProvider', () => ({
  useFeatureFlag: (key: string) => flags[key] ?? false,
}));

const fetchGoogleReviewUrl = jest.fn();
const saveGoogleReviewUrl = jest.fn();
jest.mock('@/services/reviewRequestSettings', () => ({
  fetchGoogleReviewUrl: () => fetchGoogleReviewUrl(),
  saveGoogleReviewUrl: (url: string) => saveGoogleReviewUrl(url),
}));

jest.mock('qrcode', () => ({
  toString: async () => '<svg data-qr="1"></svg>',
}));

import { ReviewRequestsPanel } from '../ReviewRequestsPanel';

const REVIEW = 'https://g.page/r/example/review';

beforeEach(() => {
  for (const key of Object.keys(flags)) delete flags[key];
  fetchGoogleReviewUrl.mockReset();
  saveGoogleReviewUrl.mockReset();
});

it('flag off: renders nothing and does not load settings', () => {
  const { container } = render(<ReviewRequestsPanel />);
  expect(container.innerHTML).toBe('');
  expect(fetchGoogleReviewUrl).not.toHaveBeenCalled();
});

it('flag on: saves only an https review link and shows the counter card', async () => {
  flags.review_requests = true;
  fetchGoogleReviewUrl.mockResolvedValue({ ok: true, url: '' });
  saveGoogleReviewUrl.mockResolvedValue(undefined);
  render(<ReviewRequestsPanel />);

  const input = await screen.findByLabelText('Google review link') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'http://example.com/review' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('status')).textContent).toBe('Enter an https link, like the Google review page for this shop.');
  expect(saveGoogleReviewUrl).not.toHaveBeenCalled();

  fireEvent.change(input, { target: { value: REVIEW } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saveGoogleReviewUrl).toHaveBeenCalledWith(REVIEW));
  expect(await screen.findByText('Scan to leave a Google review')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Print card' })).toBeTruthy();
  await waitFor(() => {
    expect(screen.getByRole('img', { name: 'QR code for the Google review link' }).innerHTML).toContain('<svg');
  });
});
