"use client";

// The Overview's Product pages card: the default product page and each custom
// product page over the last 28 days every feed has reported, with product
// page views, Button taps, the share of views that ended in a Get tap, and how
// each custom page's share compares with the default page's (productPages.ts).
// App Store only: Google Play sends no split by store listing.

import React, { useEffect, useState } from 'react';
import { DEFAULT_PAGE } from '@/lib/growth/analyticsReport';
import { formatDay } from '@/lib/growth/dates';
import { onGrowthChange, readMeta } from '@/lib/growth/db';
import { formatCount, formatRate } from '@/lib/growth/format';
import {
  PAGE_WINDOW_DAYS,
  coveredDays,
  pageWindow,
  pagesCardState,
  productPageRows,
  productPagesKey,
  standardPageViews,
  type ProductPagesRecord,
} from '@/lib/growth/productPages';
import { cn } from '@/lib/utils';
import { Delta, Panel, SectionTitle, useGrowthView } from './GrowthShared';

function useProductPages(appId: string): ProductPagesRecord | null {
  const [record, setRecord] = useState<ProductPagesRecord | null>(null);
  useEffect(() => {
    let live = true;
    setRecord(null);
    if (!appId) return;
    const read = () =>
      void readMeta<ProductPagesRecord>(productPagesKey(appId)).then(
        (value) => {
          if (live) setRecord(value && value.appId === appId && value.days ? value : null);
        },
        (failure) => console.error('The product pages could not be read', failure)
      );
    read();
    const unsubscribe = onGrowthChange((changed) => {
      if (changed === null || changed === appId) read();
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [appId]);
  return record;
}

export function ProductPagesCard() {
  const view = useGrowthView();
  const record = useProductPages(view.app.id);
  if (view.store !== 'appstore' || !view.latest) return null;
  const window = pageWindow(view.latest);
  const rows = productPageRows(record, window);
  const covered = coveredDays(record, window);
  const standard = standardPageViews(view.byDate, window, record);
  const state = pagesCardState(rows, covered, standard);
  if (state === 'none') return null;
  const custom = rows.filter((row) => !row.isDefault);
  const title = (
    <SectionTitle
      title="Product pages"
      hint={`Default and custom pages from ${formatDay(window.from)} to ${formatDay(window.to, { withYear: true })}${
        covered < PAGE_WINDOW_DAYS ? ` (Apple reports individual pages for ${covered} of ${PAGE_WINDOW_DAYS} days)` : ''
      }`}
    />
  );
  if (state === 'thin') {
    const split = rows.reduce((total, row) => total + row.views, 0);
    return (
      <Panel data-testid="growth-product-pages">
        {title}
        <p className="text-xs text-muted-foreground" data-testid="growth-product-pages-thin">
          Apple lists the page for {formatCount(split)} of your {formatCount(standard ?? 0)} page views, too few to compare pages
          <span className="block">Apple hides small counts to protect visitors&apos; privacy</span>
        </p>
      </Panel>
    );
  }
  return (
    <Panel data-testid="growth-product-pages">
      {title}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-xs">
          <thead className="border-b bg-muted/40 text-muted-foreground">
            <tr className="text-left">
              <th className="py-1.5 pr-3 font-normal">Page</th>
              <th className="py-1.5 pr-3 text-right font-normal">Page views</th>
              <th className="py-1.5 pr-3 text-right font-normal" title="How many times people tapped Get, Buy or the preorder button">
                Button taps
              </th>
              <th className="py-1.5 pr-3 text-right font-normal" title="The percentage of page views that led to a tap on Get, Buy or the preorder button">
                Tap rate
              </th>
              <th className="py-1.5 text-right font-normal" title="How much higher or lower the tap rate is than on your default page">
                Compared with default
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={cn('border-b last:border-b-0', row.isDefault && 'font-medium')} data-product-page={row.isDefault ? 'default' : row.key}>
                <td className="max-w-[220px] truncate py-1.5 pr-3">{row.key === DEFAULT_PAGE ? 'Default product page' : row.key}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{formatCount(row.views)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{formatCount(row.gets)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{row.tapRate === null ? 'n/a' : formatRate(row.tapRate)}</td>
                <td className="py-1.5 text-right">
                  {row.isDefault ? (
                    <span className="text-muted-foreground">Default page</span>
                  ) : (
                    <Delta change={row.ratio === null ? null : row.ratio - 1} title={row.ratio === null ? 'Nothing to compare yet' : undefined} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        {custom.length === 0
          ? 'Apple reported no views for custom pages during this period'
          : 'Apple hides small counts for privacy, so these figures can add up to less than your total'}
      </p>
    </Panel>
  );
}
