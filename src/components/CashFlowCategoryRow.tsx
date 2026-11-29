'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Swatch } from '@/components/CompositionBar';

export interface CategoryMerchant {
  merchant: string;
  amount: string;
}

export function CashFlowCategoryRow({
  name,
  amount,
  percent,
  swatchIndex,
  href,
  topMerchants,
}: {
  name: string;
  amount: string;
  percent: string;
  swatchIndex: number | null;
  href: string;
  topMerchants: CategoryMerchant[];
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="border-t border-hairline">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="grid w-full grid-cols-[1fr_76px_48px] items-baseline py-3 text-left text-text transition-opacity active:opacity-70 md:grid-cols-[1fr_90px_60px] md:py-2.5"
      >
        <span className="inline-flex items-center gap-2.5 text-body md:text-compact">
          {/* A swatch only where the stack actually shows a band. */}
          {swatchIndex !== null ? <Swatch index={swatchIndex} /> : <span className="w-2" />}
          {name}
        </span>
        <span data-money className="text-right text-body md:text-compact">
          {amount}
        </span>
        <span data-money className="text-right text-secondary text-text-muted">
          {percent}
        </span>
      </button>

      {expanded && (
        <div className="pb-3 pl-[18px]">
          {topMerchants.length > 0 && (
            <div className="space-y-1.5">
              {topMerchants.map((item) => (
                <div
                  key={item.merchant}
                  className="flex items-baseline justify-between gap-3 text-secondary text-text-secondary"
                >
                  <span className="truncate">{item.merchant}</span>
                  <span data-money className="shrink-0 text-text-muted">
                    {item.amount}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className={topMerchants.length > 0 ? 'mt-2' : undefined}>
            <Link
              href={href}
              className="inline-flex min-h-[36px] items-center text-secondary font-medium text-accent hover:text-accent-hover"
            >
              View all in {name}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
