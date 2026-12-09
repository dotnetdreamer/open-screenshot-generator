"use client";

// The Overview's Product pages card: the default product page and each custom
// product page over the last 28 days every feed has reported, with product
// page views, Get taps, the share of views that ended in a Get tap, and how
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
      hint={`Your default page and each custom product page, ${formatDay(window.from)} to ${formatDay(window.to, { withYear: true })}${
        covered < PAGE_WINDOW_DAYS ? `. Apple's split by page covers ${covered} of these ${PAGE_WINDOW_DAYS} days` : ''
      }`}
    />
  );
  if (state === 'thin') {
    const split = rows.reduce((total, row) => total + row.views, 0);
    return (
      <Panel data-testid="growth-product-pages">
        {title}
        <p className="text-xs text-muted-foreground" data-testid="growth-product-pages-thin">
          Apple&apos;s split by page has {formatCount(split)} of your {formatCount(standard ?? 0)} page views in {covered < PAGE_WINDOW_DAYS ? `the ${covered} days it covers` : 'these days'}, too few
          to compare your pages.
          Apple leaves small numbers out of that split to protect people&apos;s privacy, so it fills in as more people visit your pages.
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
              <th className="py-1.5 pr-3 text-right font-normal" title="Taps on the page's Get, Buy or Pre-order button">
                Get taps
              </th>
              <th className="py-1.5 pr-3 text-right font-normal" title="Get taps out of page views, not App Store Connect's conversion rate">
                Get tap rate
              </th>
              <th className="py-1.5 text-right font-normal" title="The page's Get tap rate against your default page's">
                Against default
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
                    <span className="text-muted-foreground">Baseline</span>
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
          ? 'No custom product page had views in these days. A custom product page shows other screenshots to people who come from a link, an ad or one of its keywords.'
          : 'Apple leaves small numbers out of the split by page to protect people\'s privacy, so these can add up to less than your totals.'}
      </p>
    </Panel>
  );
}
