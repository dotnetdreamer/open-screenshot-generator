// Accounts connected by signing in on the network's own website, in a window
// of the app (src/lib/social/web), rather than through its API. Each
// connector asks this first and hands such an account to its network's
// window code, loaded only when one of them posts. X, Facebook and LinkedIn
// do that in their own connectors; the others are wrapped by withSite where
// connectors are loaded (index.ts).

import { NETWORKS, possessive } from '../networks';
import type { NetworkId } from '../types';
import { SocialSendError, type Connector } from './types';

/** Signed in on the network's site in a window of the app (details.auth 'browser'), not connected through its API. */
export function signedInOnSite(account: { details: Record<string, string> }): boolean {
  return account.details.auth === 'browser';
}

/**
 * A Facebook Page connected through the Graph API, which can hold pictures
 * for Instagram and Threads. A profile signed in on facebook.com can't.
 */
export function isPageAccount(account: { network: string; details: Record<string, string> }): boolean {
  return account.network === 'facebook' && !signedInOnSite(account);
}

/** What a website account can't do that the API could, said the same way on every network. */
export function notOnSite(network: string, what: string): SocialSendError {
  return new SocialSendError(`${what} needs the ${network} API. This account posts through ${possessive(network)} website`);
}

/** What a network's window code does for an account signed in on its site: the connector's own methods, those it has. */
export type SiteConnector = Partial<Omit<Connector, 'network'>>;

/**
 * The network's connector, with every call for an account signed in on the
 * site handed to `site` (its window code, loaded on first use). What the site
 * can't do answers the way "nothing there" does: no numbers, no followers,
 * "can't tell" for Check again; a follow-up or a repost it can't make says so.
 */
export function withSite(api: Connector, site: () => Promise<SiteConnector>): Connector {
  const name = NETWORKS[api.network as NetworkId]?.name ?? api.network;
  const onSite = async () => site();
  const wrapped: Connector = {
    network: api.network,
    async publish(request, context) {
      if (!signedInOnSite(request.account)) return api.publish(request, context);
      const code = await onSite();
      if (!code.publish) throw notOnSite(name, 'Posting');
      return code.publish(request, context);
    },
  };
  if (api.reply) {
    wrapped.reply = async (request, context) => {
      if (!signedInOnSite(request.account)) return api.reply!(request, context);
      const code = await onSite();
      if (!code.reply) throw notOnSite(name, 'A follow-up');
      return code.reply(request, context);
    };
  }
  if (api.repost) {
    wrapped.repost = async (request, context) => {
      if (!signedInOnSite(request.account)) return api.repost!(request, context);
      const code = await onSite();
      if (!code.repost) throw notOnSite(name, 'A repost');
      return code.repost(request, context);
    };
  }
  if (api.stats) {
    wrapped.stats = async (request, context) => {
      if (!signedInOnSite(request.account)) return api.stats!(request, context);
      const code = await onSite();
      return code.stats ? code.stats(request, context) : [];
    };
  }
  if (api.recent) {
    wrapped.recent = async (request, context) => {
      if (!signedInOnSite(request.account)) return api.recent!(request, context);
      const code = await onSite();
      return code.recent ? code.recent(request, context) : [];
    };
  }
  if (api.followers) {
    wrapped.followers = async (request, context) => {
      if (!signedInOnSite(request.account)) return api.followers!(request, context);
      const code = await onSite();
      return code.followers ? code.followers(request, context) : null;
    };
  }
  if (api.find) {
    wrapped.find = async (request, context) => {
      if (!signedInOnSite(request.account)) return api.find!(request, context);
      const code = await onSite();
      return code.find ? code.find(request, context) : 'unknown';
    };
  }
  if (api.boards) {
    wrapped.boards = async (request, context) => {
      if (!signedInOnSite(request.account)) return api.boards!(request, context);
      const code = await onSite();
      return code.boards ? code.boards(request, context) : [];
    };
  }
  if (api.refresh) {
    // A sign-in on the site lasts as long as the site keeps it; there's nothing to refresh.
    wrapped.refresh = async (request, context) => (signedInOnSite(request.account) ? null : api.refresh!(request, context));
  }
  return wrapped;
}
