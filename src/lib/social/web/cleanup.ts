// Deletes the sign-in windows (web/window.ts profiles) that no account on
// this computer uses any more: left by a connect the app was closed in the
// middle of, or by an account removed on another computer and synced here.
// Runs once a session. It never deletes a profile an account's secrets name,
// one whose window is open (someone may be signing in), one a stopped connect
// kept for its next try, or one touched in the last ten minutes.

import { keptSignIns } from './site';
import { forgetProfile, siteSignInWorksHere, storedProfiles, WEB_NETWORKS, windowInfo } from './window';

let ran = false;

/** `inUse`: the profiles this computer's account secrets name. Answers how many were deleted. */
export async function forgetUnusedSignIns(inUse: Set<string>): Promise<number> {
  if (ran || !siteSignInWorksHere()) return 0;
  ran = true;
  const kept = new Set(keptSignIns(WEB_NETWORKS));
  let deleted = 0;
  for (const profile of await storedProfiles()) {
    if (inUse.has(profile) || kept.has(profile)) continue;
    const window = await windowInfo(profile).catch(() => ({ open: true }));
    if (window.open) continue;
    try {
      await forgetProfile(profile);
      deleted += 1;
    } catch (error) {
      console.error('Social: an unused sign-in window could not be deleted', error);
    }
  }
  return deleted;
}
