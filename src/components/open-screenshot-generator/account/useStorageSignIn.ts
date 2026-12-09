"use client";

// Connecting Google Drive or GitHub, with every way out of it.
//
// Lives in a hook because two screens offer the same buttons: the sign-in
// screen, and the account view of somebody who signed in with an email code and
// has not connected storage yet. One copy of the logic means one copy of the
// cancellation rules, which the account-signin e2e spec holds to: a cancelled
// or closed attempt aborts its listener or its requests, and an answer that
// arrives after that is ignored.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { isTauri } from '@/lib/desktop';
import {
  AccountCancelledError,
  getProvider,
  setSession,
  type CloudProviderId,
} from '@/lib/account';
import type { AccountSession } from '@/lib/account/types';
import { hasGithubLogin } from '@/lib/account/providers/github';

export interface StorageSignIn {
  /** The provider whose sign-in is running, or null when none is. */
  busyProvider: CloudProviderId | null;
  /** The GitHub token field is showing. */
  showTokenField: boolean;
  setShowTokenField: (show: boolean) => void;
  token: string;
  setToken: (token: string) => void;
  /** GitHub's device code, while the desktop app waits for it to be entered. */
  deviceCode: { userCode: string; verificationUri: string } | null;
  signIn: (id: CloudProviderId) => Promise<void>;
  cancel: () => void;
}

export function useStorageSignIn({
  open,
  beforeConnect,
  onConnected,
}: {
  /** The dialog holding the buttons is open. Closing it stops any attempt. */
  open: boolean;
  /**
   * Called once a provider has connected, just before its session is stored.
   * Never for an attempt that failed or was cancelled.
   */
  beforeConnect?: (session: AccountSession) => void;
  /** Called once a provider is connected and the session is stored. */
  onConnected?: (session: AccountSession) => void;
}): StorageSignIn {
  const { toast } = useToast();
  const [busyProvider, setBusyProvider] = useState<CloudProviderId | null>(null);
  const attemptRef = useRef<AbortController | null>(null);
  const [showTokenField, setShowTokenField] = useState(false);
  const [token, setToken] = useState('');
  const [deviceCode, setDeviceCode] = useState<{ userCode: string; verificationUri: string } | null>(null);

  // Read through a ref so a parent that passes a fresh arrow every render does
  // not change `signIn` under an attempt that is already running.
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  const beforeConnectRef = useRef(beforeConnect);
  beforeConnectRef.current = beforeConnect;

  const cancel = useCallback(() => {
    const attempt = attemptRef.current;
    attemptRef.current = null;
    attempt?.abort();
    setBusyProvider(null);
    setDeviceCode(null);
  }, []);

  useLayoutEffect(() => {
    if (!open) cancel();
    return () => {
      const attempt = attemptRef.current;
      attemptRef.current = null;
      attempt?.abort();
    };
  }, [open, cancel]);

  useEffect(() => {
    if (open) return;
    setShowTokenField(false);
    setToken('');
    setDeviceCode(null);
  }, [open]);

  const signIn = useCallback(
    async (id: CloudProviderId) => {
      if (attemptRef.current) return;
      const provider = getProvider(id);

      // Without the sign-in Worker there is no secretless redirect flow on the
      // web, so GitHub asks for a token instead. Reveal that field on the first
      // click; with a Worker configured this is a real login and we go straight
      // to the popup.
      if (id === 'github' && !isTauri() && !hasGithubLogin() && !showTokenField) {
        setShowTokenField(true);
        return;
      }
      if (!provider.isConfigured()) {
        toast({ title: `${provider.label} sign-in is unavailable in this version`, variant: 'destructive' });
        return;
      }

      const attempt = new AbortController();
      attemptRef.current = attempt;
      setBusyProvider(id);
      setDeviceCode(null);
      try {
        const next = await provider.signIn({
          signal: attempt.signal,
          token: id === 'github' ? token : undefined,
          onUserCode: (info) => {
            if (attemptRef.current === attempt && !attempt.signal.aborted) setDeviceCode(info);
          },
        });
        if (attemptRef.current !== attempt || attempt.signal.aborted) return;
        beforeConnectRef.current?.(next);
        setSession(next);
        setToken('');
        setShowTokenField(false);
        setDeviceCode(null);
        toast({ title: `Connected to ${provider.label}`, description: next.account.name });
        onConnectedRef.current?.(next);
      } catch (error) {
        if (attemptRef.current === attempt && !attempt.signal.aborted && !(error instanceof AccountCancelledError)) {
          if (!(error instanceof Error)) console.error('Sign-in failed', error);
          toast({
            title: `Could not connect to ${provider.label}`,
            description: error instanceof Error ? error.message : 'Try again in a moment',
            variant: 'destructive',
          });
        }
      } finally {
        if (attemptRef.current === attempt) {
          attemptRef.current = null;
          setBusyProvider(null);
          setDeviceCode(null);
        }
      }
    },
    [showTokenField, toast, token]
  );

  return { busyProvider, showTokenField, setShowTokenField, token, setToken, deviceCode, signIn, cancel };
}
