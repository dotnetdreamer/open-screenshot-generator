// Each network's connector is loaded the first time a post goes to that
// network or an account of it is connected, so posting to Bluesky never
// loads the code for YouTube's uploads. An account signed in on the network's
// own website posts through its window code instead (connectors/site.ts):
// X, Facebook and LinkedIn hand it over in their own connectors, and the
// others are wrapped here, so that code loads only when such an account posts.

import type { NetworkId } from '../types';
import { withSite } from './site';
import type { Connector } from './types';

const loaded = new Map<NetworkId, Promise<Connector>>();

function load(network: NetworkId): Promise<Connector> {
  switch (network) {
    case 'bluesky':
      return import('./bluesky').then((module) => module.bluesky);
    case 'x':
      return import('./x').then((module) => module.x);
    case 'linkedin':
      return import('./linkedin').then((module) => module.linkedin);
    case 'facebook':
      return import('./facebook').then((module) => module.facebook);
    case 'instagram':
      return import('./instagram').then((module) => withSite(module.instagram, () => import('../web/instagram').then((web) => web.siteConnector)));
    case 'threads':
      return import('./threads').then((module) => withSite(module.threads, () => import('../web/threads').then((web) => web.siteConnector)));
    case 'youtube':
      return import('./youtube').then((module) => withSite(module.youtube, () => import('../web/youtube').then((web) => web.siteConnector)));
    case 'tiktok':
      return import('./tiktok').then((module) => withSite(module.tiktok, () => import('../web/tiktok').then((web) => web.siteConnector)));
    case 'pinterest':
      return import('./pinterest').then((module) => withSite(module.pinterest, () => import('../web/pinterest').then((web) => web.siteConnector)));
  }
}

export function loadConnector(network: NetworkId): Promise<Connector> {
  let found = loaded.get(network);
  if (!found) {
    found = load(network);
    // A chunk that didn't arrive is asked for again next time.
    found.catch(() => loaded.delete(network));
    loaded.set(network, found);
  }
  return found;
}
