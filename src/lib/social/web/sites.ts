// Each network's website as Social's windows know it: its name, the page an
// account's window shows when the person opens it, and where signing in
// starts. The flows (x.ts, facebook.ts and the rest) post through these, and
// the Accounts screen opens an account's window at its home page.

import type { SiteFlow } from './site';
import { showSiteWindow } from './site';
import type { WebNetwork } from './window';

export const SITES: Record<WebNetwork, SiteFlow> = {
  x: { network: 'x', name: 'X', home: 'https://x.com/home', signIn: 'https://x.com/i/flow/login' },
  linkedin: { network: 'linkedin', name: 'LinkedIn', home: 'https://www.linkedin.com/feed/', signIn: 'https://www.linkedin.com/login' },
  facebook: { network: 'facebook', name: 'Facebook', home: 'https://www.facebook.com/', signIn: 'https://www.facebook.com/login/' },
  instagram: { network: 'instagram', name: 'Instagram', home: 'https://www.instagram.com/', signIn: 'https://www.instagram.com/accounts/login/' },
  threads: { network: 'threads', name: 'Threads', home: 'https://www.threads.com/', signIn: 'https://www.threads.com/login' },
  tiktok: { network: 'tiktok', name: 'TikTok', home: 'https://www.tiktok.com/tiktokstudio', signIn: 'https://www.tiktok.com/login' },
  // Studio sends someone signed out on to Google's sign-in, and back once they're in.
  youtube: { network: 'youtube', name: 'YouTube', home: 'https://studio.youtube.com/', signIn: 'https://studio.youtube.com/' },
  pinterest: { network: 'pinterest', name: 'Pinterest', home: 'https://www.pinterest.com/', signIn: 'https://www.pinterest.com/login/' },
};

/** Shows an account's window at its site's home page, for the person to look or to do what the site asks. */
export async function showAccountWindow(network: WebNetwork, secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(SITES[network], secrets);
}
