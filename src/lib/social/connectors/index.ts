// Each network's connector is loaded the first time a post goes to that
// network or an account of it is connected, so posting to Bluesky never
// loads the code for YouTube's uploads.

import type { NetworkId } from '../types';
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
      return import('./instagram').then((module) => module.instagram);
    case 'threads':
      return import('./threads').then((module) => module.threads);
    case 'youtube':
      return import('./youtube').then((module) => module.youtube);
    case 'tiktok':
      return import('./tiktok').then((module) => module.tiktok);
    case 'pinterest':
      return import('./pinterest').then((module) => module.pinterest);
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
