"use client";

// Resting the mouse on a post in the calendar shows it the way its first
// network will show it, after a moment. A finger never hovers, so this is for
// a mouse only; a tap opens the post as before. The card takes no clicks, so
// it never gets in the way of a drag.

import React, { useEffect, useRef, useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Popover, PopoverContent } from '@/components/ui/popover';
import { settingsFor } from '@/lib/social/networks';
import type { Occurrence } from '@/lib/social/status';
import { STATUS_LABELS } from '@/lib/social/status';
import { captionFor, mediaFor } from '@/lib/social/validate';
import { PostPreview, type PreviewMedia } from './SocialPreviews';
import { formatDateTime, useSocialView } from './SocialShared';

const DELAY = 650;

function PreviewOf({ occurrence }: { occurrence: Occurrence }) {
  const { state } = useSocialView();
  const post = occurrence.post;
  const account = state.accounts.find((entry) => post.accountIds.includes(entry.id));
  const network = account?.network ?? 'instagram';
  const rows = new Map(state.media.map((row) => [row.id, row]));
  const media: PreviewMedia[] = mediaFor(post, network).flatMap((item): PreviewMedia[] => {
    const row = rows.get(item.mediaId);
    return row ? [{ id: row.id, kind: row.kind, type: row.type, width: row.width, height: row.height, duration: row.duration, edit: item.edit, coverAt: item.coverAt, alt: item.alt }] : [];
  });
  const others = post.accountIds.length - 1;
  return (
    <div className="flex flex-col gap-2">
      <p className="px-1 text-[11px] text-muted-foreground">
        {STATUS_LABELS[occurrence.status]}, {formatDateTime(occurrence.run.at, state.zone)}
        {others > 0 ? ` · and ${others === 1 ? '1 more account' : `${others} more accounts`}` : ''}
      </p>
      <div className="max-h-[420px] overflow-hidden">
        <PostPreview
          network={network}
          account={account}
          text={post.kind === 'story' ? '' : captionFor(post, network)}
          media={media}
          kind={post.kind}
          settings={settingsFor(network, post.networks[network]?.settings as never)}
        />
      </div>
    </div>
  );
}

export function PostHoverCard({ occurrence, children, className }: { occurrence: Occurrence; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = () => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => cancel, []);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor asChild>
        <div
          className={className}
          onPointerEnter={(event) => {
            if (event.pointerType !== 'mouse') return;
            cancel();
            timer.current = setTimeout(() => setOpen(true), DELAY);
          }}
          onPointerLeave={() => {
            cancel();
            setOpen(false);
          }}
          onPointerDown={() => {
            cancel();
            setOpen(false);
          }}
        >
          {children}
        </div>
      </PopoverPrimitive.Anchor>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        className="pointer-events-none w-80 p-2"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        aria-hidden
      >
        {open && <PreviewOf occurrence={occurrence} />}
      </PopoverContent>
    </Popover>
  );
}
