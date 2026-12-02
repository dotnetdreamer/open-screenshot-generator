// Social's side of the Ask AI assistant's Social setup (src/lib/growth/setup/
// assistant.ts): what the assistant reads about Social, and the one change it
// makes, connecting an account to the workspace on screen. Loaded by the
// assistant only when that job runs, so Growth never carries Social's
// database code otherwise.

import { connectAccount } from './connect';
import { SOCIAL_REDIRECT_URI } from './connectors/oauth';
import type { ConnectMethod } from './networks';
import { NETWORKS } from './networks';
import { addAccount, getSocial, loadSocial } from './store';
import { siteSignInWorksHere } from './web/window';
import type { NetworkId } from './types';

export interface SocialSetupFacts {
  /** The workspace accounts are added to. */
  workspace: string;
  /** The accounts connected there now. */
  accounts: Array<{ network: NetworkId; handle: string; signedInHere: boolean }>;
  /** The address a developer app registers for signing in through the browser. */
  redirectUri: string;
  /** Whether this app can post through a network's own website after the person signs in there (the Windows app can). */
  siteSignIn?: boolean;
}

export interface SocialSetupPort {
  facts(): Promise<SocialSetupFacts>;
  /**
   * Connects with the network's own connect function and adds what comes
   * back. Returns the handles added. `signal` stops one that waits for the
   * person, such as signing in to X in its window, and closes that window.
   */
  connect(network: NetworkId, method: ConnectMethod, values: Record<string, string>, signal?: AbortSignal): Promise<string[]>;
}

export const socialSetupPort: SocialSetupPort = {
  async facts() {
    await loadSocial();
    const social = getSocial();
    return {
      workspace: social.workspace?.name ?? 'My workspace',
      accounts: social.accounts.map((account) => ({ network: account.network, handle: account.handle, signedInHere: social.signedInHere.includes(account.id) && account.status !== 'needs-sign-in' })),
      redirectUri: SOCIAL_REDIRECT_URI,
      siteSignIn: siteSignInWorksHere(),
    };
  },
  async connect(network, method, values, signal) {
    await loadSocial();
    if (method === 'browser' && !siteSignInWorksHere()) throw new Error(`Signing in to ${NETWORKS[network].name} in a window of the app works in the Windows app for now. Use the API instead`);
    // The AI never picks a sign-in window: one of its own is made, or a kept one is used, never an account's.
    const { profile: _profile, signInAgain: _again, ...own } = values;
    const found = await connectAccount(network, method, own, signal);
    if (found.length === 0) {
      throw new Error(network === 'facebook' ? 'No Pages came back. The token needs pages_show_list, and the person must manage a Page' : `${NETWORKS[network].name} sent back no account`);
    }
    const handles: string[] = [];
    for (const account of found) handles.push((await addAccount(network, account)).handle);
    return handles;
  },
};
