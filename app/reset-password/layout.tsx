import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Reset password — RedlineD1',
  robots: { index: false, follow: true },
};

export default function ResetPasswordLayout({ children }: { children: ReactNode }) {
  return children;
}
