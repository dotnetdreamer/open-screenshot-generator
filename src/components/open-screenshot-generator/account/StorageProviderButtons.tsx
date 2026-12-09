"use client";

// The Continue with Google and Continue with GitHub buttons, with what each
// one can open below it: Cancel sign-in while it runs, the GitHub token field,
// and the device code the desktop app waits on.
//
// Each provider sits in a wrapper of its own with its Cancel button inside, so
// the button's parent is where Cancel is found (account-signin.spec.ts relies on
// that). The logic is in useStorageSignIn; this file only draws it.

import React from 'react';
import { ExternalLinkIcon, Loader2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { isTauri, openExternal } from '@/lib/desktop';
import { CLOUD_PROVIDERS, type CloudProviderId } from '@/lib/account';
import { hasGithubLogin } from '@/lib/account/providers/github';
import type { StorageSignIn } from './useStorageSignIn';

import { InfoTip } from '../capture/InfoTip';

const TOKEN_HELP_URL = 'https://github.com/settings/tokens?type=beta';

export function StorageProviderButtons({
  signIn,
  variant,
  disabled = false,
  info,
}: {
  signIn: StorageSignIn;
  disabled?: boolean;
  /** `hero` is the large sign-in screen; `panel` sits inside the account view. */
  variant: 'hero' | 'panel';
  /**
   * An (i) for the right end of the line under the buttons. It shares that line
   * with "Use a GitHub access token" when the link shows, and gets a line of its
   * own when it does not.
   */
  info?: React.ReactNode;
}) {
  const { busyProvider, showTokenField, setShowTokenField, token, setToken, deviceCode } = signIn;
  const hero = variant === 'hero';
  const tokenLink = !isTauri() && hasGithubLogin() && !showTokenField;

  return (
    <div className={hero ? 'space-y-2.5' : 'space-y-3'}>
      {(Object.keys(CLOUD_PROVIDERS) as CloudProviderId[]).map((id) => {
        const provider = CLOUD_PROVIDERS[id];
        const isBusy = busyProvider === id;
        return (
          <div key={id} className="space-y-2">
            {hero ? (
              <button
                type="button"
                className="relative flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl border border-black/10 bg-white px-4 text-[14px] font-medium text-neutral-900 shadow-[0_1px_2px_rgba(16,24,40,0.06),inset_0_-1px_0_rgba(16,24,40,0.04)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-neutral-50 hover:shadow-[0_6px_16px_-8px_rgba(16,24,40,0.25)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5F9EA0]/30 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.1]"
                disabled={disabled || !!busyProvider}
                aria-busy={isBusy}
                onClick={() => void signIn.signIn(id)}
              >
                {isBusy ? <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ProviderMark id={id} />}
                Continue with {provider.label}
              </button>
            ) : (
              <Button
                variant="outline"
                className="h-11 w-full justify-start"
                disabled={disabled || !!busyProvider}
                aria-busy={isBusy}
                onClick={() => void signIn.signIn(id)}
              >
                {isBusy ? (
                  <Loader2Icon className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ProviderMark id={id} className="mr-2" />
                )}
                Continue with {provider.label}
              </Button>
            )}

            {isBusy && (
              <Button
                variant="ghost"
                size="sm"
                className={cn('w-full', hero && 'h-9 rounded-xl text-neutral-600 dark:text-neutral-300')}
                onClick={signIn.cancel}
              >
                Cancel sign-in
              </Button>
            )}

            {/* With a sign-in Worker the popup is the normal path, but a token
                still works for anyone who prefers it. */}
            {id === 'github' && tokenLink && (
              <div className="flex items-center justify-between gap-3">
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs text-muted-foreground"
                  onClick={() => setShowTokenField(true)}
                >
                  Use a GitHub access token
                </Button>
                {info}
              </div>
            )}

            {id === 'github' && showTokenField && !isTauri() && (
              <div
                className={cn(
                  'space-y-2 border p-3',
                  hero ? 'rounded-2xl border-black/10 bg-white/70 dark:border-white/10 dark:bg-white/[0.04]' : 'rounded-md'
                )}
              >
                <div className="flex items-center gap-1">
                  <p className="text-sm">Enter a GitHub access token</p>
                  <InfoTip label="Help with GitHub access tokens">
                    <p>Create a fine-grained token on GitHub with read and write access to gists</p>
                    {!hasGithubLogin() && <p>This version of the app uses a token to connect to GitHub</p>}
                  </InfoTip>
                </div>
                <Input
                  type="password"
                  placeholder="github_pat_..."
                  value={token}
                  autoComplete="off"
                  disabled={disabled || !!busyProvider}
                  aria-label="GitHub token"
                  className={hero ? 'h-10 rounded-xl font-mono' : undefined}
                  onChange={(event) => setToken(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && token.trim()) void signIn.signIn('github');
                  }}
                />
                <div className="flex items-center justify-between">
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={() => void openExternal(TOKEN_HELP_URL)}
                  >
                    Create a token
                    <ExternalLinkIcon className="ml-1 h-3 w-3" />
                  </Button>
                  <Button
                    size="sm"
                    disabled={disabled || !token.trim() || !!busyProvider}
                    onClick={() => void signIn.signIn('github')}
                  >
                    Connect
                  </Button>
                </div>
              </div>
            )}

            {id === 'github' && deviceCode && (
              <div
                className={cn(
                  'space-y-2 border p-3 text-sm',
                  hero ? 'rounded-2xl border-black/10 bg-white/70 dark:border-white/10 dark:bg-white/[0.04]' : 'rounded-md'
                )}
              >
                <p className="text-xs text-muted-foreground">
                  Enter this code on GitHub, then return here
                </p>
                <p className="text-center font-mono text-lg tracking-widest">{deviceCode.userCode}</p>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => void openExternal(deviceCode.verificationUri)}
                >
                  Open GitHub
                  <ExternalLinkIcon className="ml-1.5 h-3 w-3" />
                </Button>
              </div>
            )}
          </div>
        );
      })}
      {info && !tokenLink && <div className="flex justify-end">{info}</div>}
    </div>
  );
}

export function StorageSignInInfo({ className }: { className?: string }) {
  return (
    <InfoTip label="What Google Drive and GitHub can save" className={className}>
      <p>Google Drive saves projects with videos</p>
      <p>GitHub saves projects without videos</p>
    </InfoTip>
  );
}

/** Inline brand marks so the dialog needs no network image. */
export function ProviderMark({ id, className }: { id: CloudProviderId; className?: string }) {
  if (id === 'google') {
    return (
      <svg className={cn('h-4 w-4 shrink-0', className)} viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.7-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
        <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1C3.4 21.3 7.4 24 12 24z" />
        <path fill="#FBBC05" d="M5.4 14.4c-.2-.7-.4-1.4-.4-2.4s.1-1.7.4-2.4V6.5H1.4C.5 8.2 0 10 0 12s.5 3.8 1.4 5.5l4-3.1z" />
        <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4C18 1.2 15.2 0 12 0 7.4 0 3.4 2.7 1.4 6.5l4 3.1C6.3 6.8 8.9 4.8 12 4.8z" />
      </svg>
    );
  }
  return (
    <svg className={cn('h-4 w-4 shrink-0', className)} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}
