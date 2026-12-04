import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'StockGuard Base — Agentic B20 Tokenized Stock Treasury & Guardrails',
  description:
    'Autonomous B20 tokenized stock portfolio agent with ERC-8056 corporate-action multiplier protection, Chainlink NAV staleness circuit breakers, non-US compliance gating, and Base ERC-8021 Builder Code attribution.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#070B12] text-slate-100 antialiased selection:bg-blue-500/30">
        {children}
      </body>
    </html>
  );
}
