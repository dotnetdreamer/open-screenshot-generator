"use client";

// Settings for Social: the calendar's time zone (shared by every workspace),
// which day a week starts on, how Instagram and Threads get their
// pictures, and this workspace's name, logo and storage. Also the plain
// account of how sending works, since nothing posts while the app is closed.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HardDriveIcon, ImageIcon, InfoIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { formatBytes } from '@/lib/social/networks';
import { createWorkspace, deleteWorkspace, isPageAccount, setPictureHost, updateSettings, updateWorkspace } from '@/lib/social/store';
import { allTimeZones, deviceTimeZone, zoneLabel } from '@/lib/social/tz';
import { ACCENT_BUTTON, ConfirmDialog, SectionHeader, useSocialView, type ConfirmRequest } from './SocialShared';
import { SocialSync } from './SocialSync';

/** A square picture, shrunk to 128 pixels, as a data URL. */
async function logoFrom(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("That picture can't be read"));
      element.src = url;
    });
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    canvas.getContext('2d')?.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 128, 128);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function WorkspaceDialog({ mode, onClose }: { mode: 'new' | 'edit'; onClose: () => void }) {
  const { state } = useSocialView();
  const { toast } = useToast();
  const workspace = mode === 'edit' ? state.workspace : null;
  const [name, setName] = useState(workspace?.name ?? '');
  const [logo, setLogo] = useState<string | undefined>(workspace?.logo);
  const input = useRef<HTMLInputElement>(null);
  const save = async () => {
    if (mode === 'new') {
      await createWorkspace(name, logo);
      toast({ title: `${name.trim() || 'New workspace'} is ready`, description: 'Connect its accounts in Accounts.' });
    } else if (workspace) await updateWorkspace(workspace.id, { name: name.trim() || workspace.name, logo });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === 'new' ? 'New workspace' : 'Workspace'}</DialogTitle>
          <DialogDescription>One workspace for each brand or app: its own accounts, calendar, Auto-schedule, templates, vault, plugs and media.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => input.current?.click()} className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed hover:bg-muted" aria-label="Pick a logo">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt="" className="h-full w-full object-cover" />
            ) : (
              <ImageIcon className="h-5 w-5 text-muted-foreground" />
            )}
          </button>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name, such as your app's name" autoFocus />
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void logoFrom(file).then(setLogo).catch((error: unknown) => toast({ title: error instanceof Error ? error.message : "That picture can't be read" }));
            }}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button className={ACCENT_BUTTON} onClick={() => void save()} disabled={mode === 'new' && !name.trim()}>
            {mode === 'new' ? 'Make the workspace' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SocialSettings() {
  const { state, desktop } = useSocialView();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null);
  const zones = useMemo(() => allTimeZones(), []);
  const device = deviceTimeZone();
  // Pages through the Graph API only: a profile signed in on facebook.com can't hold pictures for Instagram and Threads.
  const pages = state.accounts.filter(isPageAccount);
  const used = state.media.reduce((sum, row) => sum + row.size, 0);
  const workspace = state.workspace;

  useEffect(() => {
    void navigator.storage?.estimate?.().then((value) => setEstimate({ usage: value.usage ?? 0, quota: value.quota ?? 0 }));
  }, []);

  return (
    <div className="max-w-3xl">
      <SectionHeader title="Settings" hint="How the calendar reads times, and this workspace's own details." />

      <section className="mb-4 rounded-xl border bg-card p-4">
        <h3 className="mb-1 text-sm font-semibold">Time zone</h3>
        <p className="mb-3 text-xs text-muted-foreground">The calendar and Auto-schedule read times in this zone, in every workspace. Each post keeps the zone it was planned in.</p>
        <select
          className="h-9 w-full max-w-sm rounded-md border bg-background px-2 text-sm"
          value={state.settings.timeZone ?? ''}
          onChange={(event) => void updateSettings({ timeZone: event.target.value || undefined })}
          aria-label="Time zone"
        >
          <option value="">This device&apos;s zone: {device.replace(/_/g, ' ')} ({zoneLabel(device)})</option>
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
        <div className="mt-4 flex items-center gap-3">
          <span className="text-sm">The week starts on</span>
          <div className="flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="The week starts on">
            {(
              [
                [1, 'Monday'],
                [0, 'Sunday'],
              ] as Array<[0 | 1, string]>
            ).map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={state.settings.weekStartsOn === value} onClick={() => void updateSettings({ weekStartsOn: value })} className={`rounded-md px-2.5 py-1 text-xs font-medium ${state.settings.weekStartsOn === value ? 'bg-background shadow-sm' : 'text-muted-foreground'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <SocialSync />

      {workspace && (
        <section className="mb-4 rounded-xl border bg-card p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="mb-1 text-sm font-semibold">Approval for AI agents</h3>
              <p className="text-xs text-muted-foreground">
                Posts that Claude Code, Codex or another AI agent makes or changes in {workspace.name} wait for your OK. Nothing they make goes out until you approve it in the post or the Inbox, and an agent sees your note when you ask for changes.
              </p>
            </div>
            <Switch
              checked={!!workspace.agentsNeedApproval}
              onCheckedChange={(on) => void updateWorkspace(workspace.id, { agentsNeedApproval: on })}
              aria-label="Posts from AI agents wait for my approval"
            />
          </div>
        </section>
      )}

      <section className="mb-4 rounded-xl border bg-card p-4">
        <h3 className="mb-1 text-sm font-semibold">Picture links</h3>
        <p className="mb-3 text-xs text-muted-foreground">
          Instagram and Threads only take pictures from a web address. The app can put each picture on one of your Facebook Pages as an unpublished photo, which nobody sees, and pass its address on.
        </p>
        {pages.length === 0 ? (
          <p className="rounded-lg bg-muted/50 p-3 text-xs">Connect a Facebook Page in Accounts to post pictures to Instagram and Threads. Videos to Instagram and TikTok work without one.</p>
        ) : (
          <select
            className="h-9 w-full max-w-sm rounded-md border bg-background px-2 text-sm"
            value={state.pictureHost === null ? 'off' : (state.pictureHost ?? '')}
            onChange={(event) => void setPictureHost(event.target.value === 'off' ? null : event.target.value || undefined)}
            aria-label="Facebook Page for picture links"
          >
            <option value="">Through {pages[0].name}</option>
            {pages.slice(1).map((page) => (
              <option key={page.id} value={page.id}>
                Through {page.name}
              </option>
            ))}
            <option value="off">Off: don&apos;t post pictures there</option>
          </select>
        )}
      </section>

      {workspace && (
        <section className="mb-4 rounded-xl border bg-card p-4">
          <h3 className="mb-1 text-sm font-semibold">This workspace</h3>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {workspace.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={workspace.logo} alt="" className="h-10 w-10 rounded-lg object-cover ring-1 ring-border" />
            ) : (
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-sm font-semibold">{workspace.name[0]?.toUpperCase()}</span>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-medium">{workspace.name}</p>
              <p className="text-xs text-muted-foreground">
                {state.accounts.length === 1 ? '1 account' : `${state.accounts.length} accounts`}, {state.posts.length === 1 ? '1 post' : `${state.posts.length} posts`}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              Rename or change the logo
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-red-600 hover:text-red-700"
              disabled={state.workspaces.length <= 1}
              title={state.workspaces.length <= 1 ? 'There has to be one workspace at least' : undefined}
              onClick={() =>
                setConfirm({
                  title: `Delete ${workspace.name}?`,
                  body: 'Its accounts, groups, posts, calendar, templates, vault, plugs, media and numbers are deleted from this computer. Posts already on the networks stay there.',
                  action: 'Delete the workspace',
                  destructive: true,
                  onConfirm: () =>
                    void deleteWorkspace(workspace.id)
                      .then(() => toast({ title: `${workspace.name} was deleted` }))
                      .catch((error: unknown) => toast({ title: error instanceof Error ? error.message : "The workspace wasn't deleted" })),
                })
              }
            >
              <Trash2Icon className="mr-1.5 h-3.5 w-3.5" />
              Delete
            </Button>
          </div>
        </section>
      )}

      <section className="mb-4 rounded-xl border bg-card p-4">
        <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
          <HardDriveIcon className="h-4 w-4" />
          Storage
        </h3>
        <p className="text-xs text-muted-foreground">
          This workspace&apos;s media uses {formatBytes(used)}.{estimate && estimate.quota > 0 ? ` Everything the app keeps on this computer uses ${formatBytes(estimate.usage)} of ${formatBytes(estimate.quota)} it may use.` : ''}
        </p>
      </section>

      <section className="rounded-xl border bg-muted/30 p-4">
        <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
          <InfoIcon className="h-4 w-4" />
          How posts go out
        </h3>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>Posts go out from this computer while Open Screenshot Generator is open, whichever part of the app you&apos;re in.</li>
          <li>If the app is closed at a post&apos;s time, the post goes out when you open it again, up to a day late. After that it moves to Failed, so nothing old goes out by surprise.</li>
          <li>When a network is busy, the app tries again 4 times over about 40 minutes.</li>
          <li>If the app can&apos;t tell whether a post went out, it asks you to check instead of sending it twice.</li>
          {!desktop && <li>In the browser, posts can go to Bluesky. The other networks need the desktop app.</li>}
          <li>Keys and tokens are kept on this computer only, in the app&apos;s own storage.</li>
        </ul>
      </section>
      {editing && <WorkspaceDialog mode="edit" onClose={() => setEditing(false)} />}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
