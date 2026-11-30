"use client";

// Each network's post as people will see it: the layout, where the caption
// folds behind "more", how links, @mentions and #hashtags are coloured, and
// for the tall video networks, which parts the buttons cover (the safe zone).
// Drawn with the network's own light or dark look, whatever the app's theme.

import React, { useEffect, useRef } from 'react';
import {
  BarChart2Icon,
  BookmarkIcon,
  ChevronRightIcon,
  EllipsisIcon,
  GlobeIcon,
  HeartIcon,
  MessageCircleIcon,
  MusicIcon,
  PlayIcon,
  Repeat2Icon,
  SendIcon,
  ShareIcon,
  ThumbsUpIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { NETWORKS } from '@/lib/social/networks';
import type { ImageEdit, NetworkId, NetworkSettingsMap, PostKind, SocialAccount } from '@/lib/social/types';
import { NetworkMark } from './SocialShared';
import { useEditedUrl } from './useMediaUrl';

export interface PreviewMedia {
  id: string;
  kind: 'image' | 'video';
  type: string;
  width: number;
  height: number;
  duration?: number;
  edit?: ImageEdit;
  coverAt?: number;
  alt?: string;
}

export interface PreviewProps {
  network: NetworkId;
  account?: SocialAccount;
  text: string;
  media: PreviewMedia[];
  kind: PostKind;
  settings: NetworkSettingsMap[NetworkId];
  safeZones?: boolean;
}

const TOKEN = /(https?:\/\/[^\s<>"]+|www\.[^\s<>"]+|@[A-Za-z0-9_.]{1,64}|#[\p{L}\p{N}_]+)/gu;

/** The caption with its links, mentions and tags coloured, cut at `fold` with the network's "more". */
function RichText({ text, color, fold, more = 'more', className, hashtags = true }: { text: string; color: string; fold?: number; more?: string; className?: string; hashtags?: boolean }) {
  const chars = Array.from(text);
  const cut = fold !== undefined && chars.length > fold;
  const shown = cut ? chars.slice(0, fold).join('').replace(/\s+\S*$/, '') : text;
  const parts = shown.split(TOKEN);
  return (
    <span className={cn('whitespace-pre-wrap break-words', className)}>
      {parts.map((part, index) =>
        index % 2 === 1 && (hashtags || !part.startsWith('#')) ? (
          <span key={index} style={{ color }}>
            {part}
          </span>
        ) : (
          <React.Fragment key={index}>{part}</React.Fragment>
        )
      )}
      {cut && (
        <>
          <span>... </span>
          <span className="opacity-60">{more}</span>
        </>
      )}
    </span>
  );
}

function Avatar({ account, size = 40, ring }: { account?: SocialAccount; size?: number; ring?: string }) {
  const style = { width: size, height: size };
  const inner = account?.avatar ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={account.avatar} alt="" className="h-full w-full rounded-full object-cover" referrerPolicy="no-referrer" />
  ) : (
    <span className="flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br from-slate-300 to-slate-400 text-[0.7em] font-semibold text-white">{(account?.name || 'Y')[0]?.toUpperCase()}</span>
  );
  if (!ring) return <span className="inline-flex shrink-0" style={style}>{inner}</span>;
  return (
    <span className="inline-flex shrink-0 rounded-full p-[2px]" style={{ ...style, background: ring }}>
      <span className="h-full w-full rounded-full bg-white p-[2px]">{inner}</span>
    </span>
  );
}

function names(account?: SocialAccount) {
  return { name: account?.name || 'Your name', handle: account?.handle || 'yourname' };
}

/** One picture or video frame, with the post's own edit. */
function Media({ item, className, fit = 'cover', style }: { item: PreviewMedia; className?: string; fit?: 'cover' | 'contain'; style?: React.CSSProperties }) {
  const url = useEditedUrl(item.id, item.type, item.kind === 'image' ? item.edit : undefined);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    // WebKit paints no frame of a paused video until it seeks: the cover, or else the first frame.
    const seek = () => {
      element.currentTime = Math.min((item.coverAt ?? 1) / 1000, Math.max(0, element.duration - 0.05));
    };
    if (element.readyState >= 1) seek();
    else element.addEventListener('loadedmetadata', seek, { once: true });
  }, [url, item.coverAt]);
  if (!url) return <span className={cn('block animate-pulse bg-black/10', className)} style={style} />;
  if (item.kind === 'video') {
    return <video ref={video} src={url} muted playsInline preload="metadata" className={cn('block h-full w-full bg-black', fit === 'cover' ? 'object-cover' : 'object-contain', className)} style={style} />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={item.alt ?? ''} className={cn('block h-full w-full', fit === 'cover' ? 'object-cover' : 'object-contain', className)} style={style} draggable={false} />;
}

function shownSize(item: PreviewMedia): { width: number; height: number } {
  const edit = item.kind === 'image' ? item.edit : undefined;
  const turned = edit && (edit.rotate === 90 || edit.rotate === 270);
  const width = turned ? item.height : item.width;
  const height = turned ? item.width : item.height;
  if (!edit?.crop) return { width, height };
  return { width: width * edit.crop.width, height: height * edit.crop.height };
}

function ratioOf(item: PreviewMedia | undefined, min = 0.5, max = 2): number {
  if (!item) return 1;
  const size = shownSize(item);
  return Math.min(max, Math.max(min, size.width / Math.max(1, size.height)));
}

/** X and Bluesky's grid of up to four pictures. */
function Grid({ media, radius = 16 }: { media: PreviewMedia[]; radius?: number }) {
  const items = media.slice(0, 4);
  if (items.length === 0) return null;
  if (items.length === 1) {
    return (
      <div className="mt-3 overflow-hidden border border-black/10" style={{ borderRadius: radius, aspectRatio: String(ratioOf(items[0], 0.75, 1.78)) }}>
        <Media item={items[0]} />
      </div>
    );
  }
  return (
    <div className={cn('mt-3 grid gap-0.5 overflow-hidden border border-black/10', items.length >= 2 && 'grid-cols-2')} style={{ borderRadius: radius, aspectRatio: '16 / 9' }}>
      {items.map((item, index) => (
        <div key={`${item.id}-${index}`} className={cn('min-h-0 overflow-hidden', items.length === 3 && index === 0 && 'row-span-2')}>
          <Media item={item} />
        </div>
      ))}
    </div>
  );
}

function XPreview({ account, text, media }: PreviewProps) {
  const { name, handle } = names(account);
  return (
    <div className="bg-white p-4 font-[system-ui] text-[15px] leading-5 text-[#0f1419]">
      <div className="flex gap-3">
        <Avatar account={account} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 text-[15px]">
            <span className="truncate font-bold">{name}</span>
            <span className="truncate text-[#536471]">@{handle} · now</span>
            <EllipsisIcon className="ml-auto h-4 w-4 text-[#536471]" />
          </div>
          {text && <RichText text={text} color="#1d9bf0" className="mt-0.5 block" />}
          <Grid media={media} />
          <div className="mt-3 flex max-w-md justify-between text-[13px] text-[#536471]">
            <MessageCircleIcon className="h-[18px] w-[18px]" />
            <Repeat2Icon className="h-[18px] w-[18px]" />
            <HeartIcon className="h-[18px] w-[18px]" />
            <BarChart2Icon className="h-[18px] w-[18px]" />
            <span className="flex gap-3">
              <BookmarkIcon className="h-[18px] w-[18px]" />
              <ShareIcon className="h-[18px] w-[18px]" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function BlueskyPreview({ account, text, media }: PreviewProps) {
  const { name, handle } = names(account);
  return (
    <div className="bg-white p-4 font-[system-ui] text-[15px] leading-[1.35] text-[#0b0f14]">
      <div className="flex gap-2.5">
        <Avatar account={account} size={42} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate font-semibold">{name}</span>
            <span className="truncate text-[#6f869f]">@{handle.includes('.') ? handle : `${handle}.bsky.social`} · now</span>
          </div>
          {text && <RichText text={text} color="#1083fe" className="mt-0.5 block" />}
          <Grid media={media} radius={12} />
          <div className="mt-3 flex max-w-sm justify-between text-[#6f869f]">
            <MessageCircleIcon className="h-[18px] w-[18px]" />
            <Repeat2Icon className="h-[18px] w-[18px]" />
            <HeartIcon className="h-[18px] w-[18px]" />
            <EllipsisIcon className="h-[18px] w-[18px]" />
          </div>
        </div>
      </div>
    </div>
  );
}

function ThreadsPreview({ account, text, media, settings }: PreviewProps) {
  const { handle } = names(account);
  const topic = (settings as NetworkSettingsMap['threads']).topic?.trim();
  return (
    <div className="bg-white p-4 font-[system-ui] text-[15px] leading-5 text-black">
      <div className="flex gap-3">
        <Avatar account={account} size={36} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="font-semibold">{handle}</span>
            {topic && (
              <>
                <ChevronRightIcon className="h-3.5 w-3.5 text-neutral-400" />
                <span className="text-neutral-500">{topic}</span>
              </>
            )}
            <span className="text-neutral-400">now</span>
            <EllipsisIcon className="ml-auto h-4 w-4 text-neutral-400" />
          </div>
          {text && <RichText text={text} color="#0095f6" className="mt-0.5 block" hashtags={false} />}
          {media.length > 0 && (
            <div className="-mr-4 mt-2.5 flex gap-1.5 overflow-x-auto pr-4">
              {media.slice(0, 10).map((item, index) => (
                <div key={`${item.id}-${index}`} className="h-56 shrink-0 overflow-hidden rounded-lg border border-black/5" style={{ aspectRatio: String(ratioOf(item, 0.56, 1.5)) }}>
                  <Media item={item} />
                </div>
              ))}
            </div>
          )}
          <div className="mt-3 flex gap-5 text-neutral-700">
            <HeartIcon className="h-5 w-5" />
            <MessageCircleIcon className="h-5 w-5" />
            <Repeat2Icon className="h-5 w-5" />
            <SendIcon className="h-5 w-5" />
          </div>
        </div>
      </div>
    </div>
  );
}

function InstagramFeed({ account, text, media }: PreviewProps) {
  const { handle } = names(account);
  const first = media[0];
  return (
    <div className="bg-white font-[system-ui] text-[14px] leading-[18px] text-[#0c1014]">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <Avatar account={account} size={32} ring="linear-gradient(45deg,#feda75,#fa7e1e,#d62976,#962fbf,#4f5bd5)" />
        <span className="font-semibold">{handle}</span>
        <EllipsisIcon className="ml-auto h-5 w-5" />
      </div>
      <div className="relative overflow-hidden bg-neutral-100" style={{ aspectRatio: String(ratioOf(first, 0.8, 1.91)) }}>
        {first ? <Media item={first} /> : <span className="flex h-full items-center justify-center px-6 text-center text-[13px] text-neutral-400">Instagram needs a picture or a video</span>}
        {media.length > 1 && <span className="absolute right-3 top-3 rounded-full bg-black/70 px-2 py-0.5 text-[12px] font-medium text-white">1/{media.length}</span>}
        {first?.kind === 'video' && <PlayIcon className="absolute right-3 top-3 h-5 w-5 fill-white text-white drop-shadow" />}
      </div>
      <div className="flex items-center gap-4 px-3 pt-3">
        <HeartIcon className="h-6 w-6" />
        <MessageCircleIcon className="h-6 w-6 -scale-x-100" />
        <SendIcon className="h-6 w-6" />
        {media.length > 1 && (
          <span className="mx-auto flex gap-1">
            {media.slice(0, 10).map((item, index) => (
              <span key={`${item.id}-${index}`} className={cn('h-1.5 w-1.5 rounded-full', index === 0 ? 'bg-[#0095f6]' : 'bg-neutral-300')} />
            ))}
          </span>
        )}
        <BookmarkIcon className="ml-auto h-6 w-6" />
      </div>
      <div className="px-3 pb-3 pt-2">
        {text ? (
          <p>
            <span className="mr-1 font-semibold">{handle}</span>
            <RichText text={text} color="#00376b" fold={125} />
          </p>
        ) : (
          <p className="text-neutral-400">No caption</p>
        )}
        <p className="mt-1 text-[12px] uppercase tracking-wide text-neutral-400">Just now</p>
      </div>
    </div>
  );
}

/** The tall video frame shared by Reels, TikTok, Shorts and stories, with the safe zones on top when asked for. */
function TallFrame({ media, children, safeZones, zones }: { media?: PreviewMedia; children: React.ReactNode; safeZones?: boolean; zones?: { top: number; bottom: number; right: number } }) {
  return (
    <div className="relative mx-auto aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-[22px] bg-black text-white shadow-lg">
      {media ? <Media item={media} fit={ratioOf(media, 0.3, 3) > 0.62 ? 'contain' : 'cover'} /> : <span className="flex h-full items-center justify-center text-xs text-white/50">Add a video or a picture</span>}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/55" />
      {safeZones && zones && (
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="absolute inset-x-0 top-0 bg-red-500/30" style={{ height: `${zones.top}%` }} />
          <div className="absolute inset-x-0 bottom-0 bg-red-500/30" style={{ height: `${zones.bottom}%` }} />
          <div className="absolute right-0 bg-red-500/30" style={{ top: `${zones.top}%`, bottom: `${zones.bottom}%`, width: `${zones.right}%` }} />
          <span className="absolute left-2 top-1/2 -translate-y-1/2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium">Red is covered by buttons</span>
        </div>
      )}
      {children}
    </div>
  );
}

function RailIcon({ icon: Icon, label }: { icon: React.ComponentType<{ className?: string }>; label?: string }) {
  return (
    <span className="flex flex-col items-center gap-0.5">
      <Icon className="h-7 w-7 drop-shadow" />
      {label && <span className="text-[11px] font-semibold drop-shadow">{label}</span>}
    </span>
  );
}

function TikTokPreview({ account, text, media, safeZones }: PreviewProps) {
  const { handle } = names(account);
  return (
    <TallFrame media={media[0]} safeZones={safeZones} zones={{ top: 9, bottom: 20, right: 17 }}>
      <div className="absolute inset-x-0 top-3 flex justify-center gap-4 text-[15px] font-semibold">
        <span className="opacity-60">Following</span>
        <span className="border-b-2 border-white pb-0.5">For You</span>
      </div>
      <div className="absolute bottom-24 right-2.5 flex flex-col items-center gap-4">
        <span className="relative">
          <Avatar account={account} size={44} />
          <span className="absolute -bottom-2 left-1/2 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-[#fe2c55] text-sm font-bold">+</span>
        </span>
        <RailIcon icon={HeartIcon} label="0" />
        <RailIcon icon={MessageCircleIcon} label="0" />
        <RailIcon icon={BookmarkIcon} label="0" />
        <RailIcon icon={ShareIcon} label="Share" />
      </div>
      <div className="absolute bottom-4 left-3 right-16 text-[14px] leading-[18px]">
        <p className="font-semibold drop-shadow">@{handle}</p>
        {text && <RichText text={text} color="#ffffff" fold={80} className="mt-1 block font-normal drop-shadow" />}
        <p className="mt-2 flex items-center gap-1.5 text-[13px] drop-shadow">
          <MusicIcon className="h-3.5 w-3.5" />
          Original sound · {handle}
        </p>
      </div>
    </TallFrame>
  );
}

function ReelPreview({ account, text, media, safeZones }: PreviewProps) {
  const { handle } = names(account);
  return (
    <TallFrame media={media[0]} safeZones={safeZones} zones={{ top: 8, bottom: 25, right: 15 }}>
      <div className="absolute left-3 top-3 text-[20px] font-bold drop-shadow">Reels</div>
      <div className="absolute bottom-20 right-3 flex flex-col items-center gap-5">
        <RailIcon icon={HeartIcon} label="0" />
        <RailIcon icon={MessageCircleIcon} label="0" />
        <RailIcon icon={SendIcon} />
        <RailIcon icon={EllipsisIcon} />
      </div>
      <div className="absolute bottom-5 left-3 right-14 text-[14px] leading-[18px]">
        <p className="flex items-center gap-2 font-semibold drop-shadow">
          <Avatar account={account} size={28} />
          {handle}
          <span className="rounded-md border border-white/70 px-2 py-0.5 text-[12px]">Follow</span>
        </p>
        {text && <RichText text={text} color="#ffffff" fold={50} className="mt-2 block drop-shadow" />}
      </div>
    </TallFrame>
  );
}

function StoryPreview({ account, media, network }: PreviewProps) {
  const { handle, name } = names(account);
  return (
    <TallFrame media={media[0]}>
      <div className="absolute inset-x-2 top-2 h-0.5 rounded-full bg-white/40">
        <div className="h-full w-1/3 rounded-full bg-white" />
      </div>
      <div className="absolute left-3 top-5 flex items-center gap-2 text-[13px] font-semibold drop-shadow">
        <Avatar account={account} size={30} />
        {network === 'instagram' ? handle : name}
        <span className="font-normal opacity-70">1m</span>
      </div>
      <div className="absolute inset-x-3 bottom-4 flex items-center gap-3">
        <span className="flex-1 rounded-full border border-white/60 px-4 py-2 text-[13px] opacity-90">Send message</span>
        <HeartIcon className="h-6 w-6" />
        <SendIcon className="h-6 w-6" />
      </div>
    </TallFrame>
  );
}

function YouTubePreview(props: PreviewProps) {
  const { account, text, media, settings, safeZones } = props;
  const { name, handle } = names(account);
  const youtube = settings as NetworkSettingsMap['youtube'];
  const video = media.find((item) => item.kind === 'video');
  const short = video && video.height >= video.width && (video.duration ?? 0) <= 180_000;
  const title = youtube.title?.trim() || 'Add a title for YouTube';
  if (short) {
    return (
      <TallFrame media={video} safeZones={safeZones} zones={{ top: 7, bottom: 22, right: 16 }}>
        <div className="absolute left-3 top-3 flex items-center gap-1 text-[15px] font-bold drop-shadow">Shorts</div>
        <div className="absolute bottom-24 right-2.5 flex flex-col items-center gap-4">
          <RailIcon icon={ThumbsUpIcon} label="Like" />
          <RailIcon icon={MessageCircleIcon} label="0" />
          <RailIcon icon={ShareIcon} label="Share" />
          <RailIcon icon={Repeat2Icon} label="Remix" />
        </div>
        <div className="absolute bottom-5 left-3 right-16 text-[14px] leading-[18px]">
          <p className="flex items-center gap-2 font-semibold drop-shadow">
            <Avatar account={account} size={26} />@{handle}
            <span className="rounded-full bg-white px-2.5 py-0.5 text-[12px] text-black">Subscribe</span>
          </p>
          <p className="mt-2 font-medium drop-shadow">{title}</p>
        </div>
      </TallFrame>
    );
  }
  return (
    <div className="bg-white font-[system-ui] text-[#0f0f0f]">
      <div className="relative aspect-video overflow-hidden rounded-xl bg-neutral-900">
        {video ? <Media item={video} /> : <span className="flex h-full items-center justify-center text-xs text-white/60">Add a video</span>}
        {video?.duration ? (
          <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1 text-[12px] font-medium text-white">
            {Math.floor(video.duration / 60000)}:{String(Math.round((video.duration % 60000) / 1000)).padStart(2, '0')}
          </span>
        ) : null}
      </div>
      <div className="flex gap-3 px-1 pb-3 pt-3">
        <Avatar account={account} size={36} />
        <div className="min-w-0">
          <p className={cn('line-clamp-2 text-[16px] font-semibold leading-[22px]', !youtube.title?.trim() && 'text-neutral-400')}>{title}</p>
          <p className="mt-0.5 text-[13px] text-[#606060]">
            {name} · No views · Just now{youtube.privacy !== 'public' ? ` · ${youtube.privacy === 'unlisted' ? 'Unlisted' : 'Private'}` : ''}
          </p>
          {text && <RichText text={text} color="#065fd4" fold={140} className="mt-2 block rounded-lg bg-[#f2f2f2] p-2 text-[13px] leading-[18px]" />}
        </div>
      </div>
    </div>
  );
}

function LinkedInPreview({ account, text, media }: PreviewProps) {
  const { name } = names(account);
  return (
    <div className="bg-white font-[system-ui] text-[14px] leading-5 text-[rgba(0,0,0,0.9)]">
      <div className="flex gap-2 px-4 pt-3">
        <Avatar account={account} size={48} />
        <div className="min-w-0">
          <p className="truncate font-semibold">{name}</p>
          <p className="flex items-center gap-1 text-[12px] text-[rgba(0,0,0,0.6)]">
            Now · <GlobeIcon className="h-3 w-3" />
          </p>
        </div>
        <EllipsisIcon className="ml-auto h-5 w-5 text-[rgba(0,0,0,0.6)]" />
      </div>
      {text && <RichText text={text} color="#0a66c2" fold={210} more="more" className="block px-4 pb-2 pt-2" />}
      {media.length === 1 && (
        <div style={{ aspectRatio: String(ratioOf(media[0], 0.75, 1.91)) }}>
          <Media item={media[0]} />
        </div>
      )}
      {media.length > 1 && (
        <div className="grid grid-cols-2 gap-0.5">
          {media.slice(0, 4).map((item, index) => (
            <div key={`${item.id}-${index}`} className="relative aspect-square overflow-hidden">
              <Media item={item} />
              {index === 3 && media.length > 4 && <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-2xl font-semibold text-white">+{media.length - 4}</span>}
            </div>
          ))}
        </div>
      )}
      <div className="mx-4 flex justify-between border-t py-1 text-[14px] font-semibold text-[rgba(0,0,0,0.6)]">
        {[
          ['Like', ThumbsUpIcon],
          ['Comment', MessageCircleIcon],
          ['Repost', Repeat2Icon],
          ['Send', SendIcon],
        ].map(([label, Icon]) => {
          const I = Icon as React.ComponentType<{ className?: string }>;
          return (
            <span key={label as string} className="flex items-center gap-1.5 px-2 py-2.5">
              <I className="h-4 w-4" />
              {label as string}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function FacebookPreview({ account, text, media }: PreviewProps) {
  const { name } = names(account);
  return (
    <div className="bg-white font-[system-ui] text-[15px] leading-5 text-[#050505]">
      <div className="flex gap-2 px-4 pt-3">
        <Avatar account={account} size={40} />
        <div>
          <p className="font-semibold">{name}</p>
          <p className="flex items-center gap-1 text-[13px] text-[#65676b]">
            Just now · <GlobeIcon className="h-3 w-3" />
          </p>
        </div>
        <EllipsisIcon className="ml-auto h-5 w-5 text-[#65676b]" />
      </div>
      {text && <RichText text={text} color="#0064d1" fold={480} more="See more" className={cn('block px-4 pb-3 pt-2', !media.length && text.length < 85 && 'text-[24px] leading-7')} />}
      {media.length > 0 && (
        <div className={cn('grid gap-0.5', media.length > 1 && 'grid-cols-2')}>
          {media.slice(0, 4).map((item, index) => (
            <div key={`${item.id}-${index}`} className={cn('relative overflow-hidden', media.length === 1 ? '' : 'aspect-square')} style={media.length === 1 ? { aspectRatio: String(ratioOf(item, 0.8, 1.91)) } : undefined}>
              <Media item={item} />
              {index === 3 && media.length > 4 && <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-2xl font-semibold text-white">+{media.length - 4}</span>}
            </div>
          ))}
        </div>
      )}
      <div className="mx-4 mt-1 flex justify-around border-t py-1 text-[15px] font-semibold text-[#65676b]">
        <span className="flex items-center gap-1.5 py-2">
          <ThumbsUpIcon className="h-5 w-5" />
          Like
        </span>
        <span className="flex items-center gap-1.5 py-2">
          <MessageCircleIcon className="h-5 w-5" />
          Comment
        </span>
        <span className="flex items-center gap-1.5 py-2">
          <ShareIcon className="h-5 w-5" />
          Share
        </span>
      </div>
    </div>
  );
}

function PinterestPreview({ account, text, media, settings }: PreviewProps) {
  const { name } = names(account);
  const pin = settings as NetworkSettingsMap['pinterest'];
  const first = media[0];
  let domain = '';
  try {
    domain = pin.link ? new URL(pin.link).hostname.replace(/^www\./, '') : '';
  } catch {
    domain = '';
  }
  return (
    <div className="mx-auto max-w-[300px] bg-white p-3 font-[system-ui] text-[#111]">
      <div className="relative overflow-hidden rounded-2xl bg-neutral-100" style={{ aspectRatio: String(ratioOf(first, 0.5, 1.2)) }}>
        {first ? <Media item={first} /> : <span className="flex h-full items-center justify-center px-6 text-center text-[13px] text-neutral-400">A Pin needs a picture or a video</span>}
        <span className="absolute right-2 top-2 rounded-full bg-[#e60023] px-3 py-1.5 text-[13px] font-semibold text-white">Save</span>
        {domain && <span className="absolute bottom-2 left-2 rounded-full bg-white/90 px-2 py-1 text-[12px] font-semibold">{domain}</span>}
        {media.length > 1 && (
          <span className="absolute bottom-2 right-2 flex gap-1">
            {media.map((item, index) => (
              <span key={`${item.id}-${index}`} className={cn('h-1.5 w-1.5 rounded-full', index === 0 ? 'bg-white' : 'bg-white/50')} />
            ))}
          </span>
        )}
      </div>
      <p className="mt-2 line-clamp-2 text-[14px] font-semibold leading-5">{pin.title?.trim() || <span className="text-neutral-400">Add a title for the Pin</span>}</p>
      {text && <RichText text={text} color="#111111" fold={100} className="mt-1 block text-[12px] leading-4 text-neutral-600" />}
      <p className="mt-2 flex items-center gap-1.5 text-[12px] text-neutral-600">
        <Avatar account={account} size={20} />
        {name}
        {pin.boardName && <span className="truncate">· {pin.boardName}</span>}
      </p>
    </div>
  );
}

/** The post as `network` shows it. */
export function PostPreview(props: PreviewProps) {
  const { network, kind, media } = props;
  const tall = kind === 'story';
  return (
    <div className="overflow-hidden rounded-xl border bg-white shadow-sm" data-testid={`social-preview-${network}`}>
      <div className="flex items-center gap-1.5 border-b bg-neutral-50 px-3 py-1.5 text-[11px] font-medium text-neutral-500">
        <NetworkMark network={network} className="h-3.5 w-3.5 text-neutral-900" />
        {NETWORKS[network].name}
        {tall && <span>story</span>}
        {network === 'instagram' && !tall && media[0]?.kind === 'video' && <span>Reel</span>}
      </div>
      <div className={cn(tall || network === 'tiktok' || (network === 'instagram' && media[0]?.kind === 'video') ? 'bg-neutral-100 p-4' : '')}>
        {tall ? (
          <StoryPreview {...props} />
        ) : network === 'x' ? (
          <XPreview {...props} />
        ) : network === 'bluesky' ? (
          <BlueskyPreview {...props} />
        ) : network === 'threads' ? (
          <ThreadsPreview {...props} />
        ) : network === 'instagram' ? (
          media[0]?.kind === 'video' ? <ReelPreview {...props} /> : <InstagramFeed {...props} />
        ) : network === 'tiktok' ? (
          <TikTokPreview {...props} />
        ) : network === 'youtube' ? (
          <div className="p-3">
            <YouTubePreview {...props} />
          </div>
        ) : network === 'linkedin' ? (
          <LinkedInPreview {...props} />
        ) : network === 'facebook' ? (
          <FacebookPreview {...props} />
        ) : (
          <PinterestPreview {...props} />
        )}
      </div>
    </div>
  );
}
