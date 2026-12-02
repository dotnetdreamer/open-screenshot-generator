// How each network's accounts are connected: the ways a network offers, the
// steps on its developer site in plain words, the fields the person fills
// in, and the network's own connect function, loaded only when it runs.
// The Accounts screen's Connect form shows these, and the Ask AI assistant's
// Social setup (src/lib/growth/setup) follows the same steps and connects
// through the same function.

import type { ConnectedAccount, ConnectorContext } from './connectors/types';
import { socialFetch } from './http';
import type { ConnectMethod } from './networks';
import type { NetworkId } from './types';

export interface ConnectField {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  optional?: boolean;
}

export interface ConnectMethodSpec {
  id: ConnectMethod;
  label: string;
  /** For the browser way: the button that opens the network's site. */
  action?: string;
  steps: string[];
  fields: ConnectField[];
  /** Shown with a copy button: the address to register in the developer app. */
  redirect?: boolean;
  note?: string;
}

/**
 * Signing in on the network's own website, in a window of the app
 * (src/lib/social/web). `where` is the site's address as people know it;
 * `needsApi` says what still needs the network's API.
 */
function onSite(name: string, where: string, needsApi: string, posts = 'Posts go out from that sign-in on this computer. Keep the app open at post times.'): ConnectMethodSpec {
  return {
    id: 'browser',
    label: `Sign in to ${name}`,
    action: `Sign in to ${name}`,
    steps: [`Click Sign in to ${name}. A window opens on ${where}.`, "Sign in as you always do. The window closes once you're in.", posts],
    fields: [],
    note: `No developer account and nothing to pay for. Your ${name} sign-in stays on this computer, in the app's own window. ${name} may tell you about a new sign-in from Edge on Windows: that's this window, which runs on Microsoft Edge. ${needsApi}`,
  };
}

export const CONNECT_METHODS: Record<NetworkId, ConnectMethodSpec[]> = {
  bluesky: [
    {
      id: 'password',
      label: 'App password',
      steps: [
        'In Bluesky, open Settings, then Privacy and security, then App passwords.',
        'Add an app password, name it Open Screenshot Generator, and copy it.',
        'Type your handle and paste the app password below.',
      ],
      fields: [
        { key: 'handle', label: 'Handle', placeholder: 'you.bsky.social' },
        { key: 'password', label: 'App password', placeholder: 'xxxx-xxxx-xxxx-xxxx', secret: true },
        { key: 'service', label: 'Server (leave empty for Bluesky)', placeholder: 'https://bsky.social', optional: true },
      ],
      note: "An app password can post but can't change your password or delete your account. Remove it in Bluesky any time.",
    },
  ],
  x: [
    {
      id: 'browser',
      label: 'Sign in to X',
      action: 'Sign in to X',
      steps: [
        'Click Sign in to X. A window opens on x.com.',
        "Sign in as you always do. The window closes once you're in.",
        'Posts go out from that sign-in on this computer. Keep the app open at post times.',
      ],
      fields: [],
      note: "No developer account and nothing to pay for. Your X sign-in stays on this computer, in the app's own window. X may email you about a new sign-in from Edge on Windows: that's this window, which runs on Microsoft Edge. Who can reply, communities and picture descriptions need the X API.",
    },
    {
      id: 'keys',
      label: 'Your app keys',
      steps: [
        'Sign in at developer.x.com and open your app, or make one.',
        'In User authentication settings, set App permissions to Read and write.',
        'Under Keys and tokens, copy the API Key and Secret, then make an Access Token and Secret for your own account.',
        'Paste all four below.',
      ],
      fields: [
        { key: 'apiKey', label: 'API Key' },
        { key: 'apiSecret', label: 'API Key Secret', secret: true },
        { key: 'accessToken', label: 'Access Token' },
        { key: 'accessSecret', label: 'Access Token Secret', secret: true },
      ],
      note: 'X charges for posting through its API. Check your plan on developer.x.com.',
    },
    {
      id: 'oauth',
      label: 'Sign in with X',
      steps: [
        'In your app on developer.x.com, open User authentication settings.',
        'Pick Native App, and add the address below as the Callback URI.',
        'Copy the OAuth 2.0 Client ID from Keys and tokens and paste it below, then sign in.',
      ],
      fields: [
        { key: 'clientId', label: 'OAuth 2.0 Client ID' },
        { key: 'clientSecret', label: 'Client Secret (only for a Web App)', secret: true, optional: true },
      ],
      redirect: true,
    },
  ],
  linkedin: [
    onSite('LinkedIn', 'linkedin.com', 'Posting for a company Page needs the LinkedIn API.', 'Posts and comments go out from your own profile on this computer. Keep the app open at post times.'),
    {
      id: 'token',
      label: 'Access token',
      steps: [
        'At linkedin.com/developers, make an app and add the products Sign In with LinkedIn using OpenID Connect, and Share on LinkedIn.',
        'Open Docs and tools, then OAuth token tools, and make a token with the scopes openid, profile and w_member_social.',
        'Paste the token below. It lasts about 60 days, and the app reminds you a week before it runs out.',
      ],
      fields: [{ key: 'token', label: 'Access token', secret: true }],
    },
    {
      id: 'oauth',
      label: 'Sign in with LinkedIn',
      steps: [
        'In your app at linkedin.com/developers, open the Auth tab.',
        'Add the address below under Authorized redirect URLs.',
        'Paste the Client ID and Client Secret below, then sign in.',
      ],
      fields: [
        { key: 'clientId', label: 'Client ID' },
        { key: 'clientSecret', label: 'Client Secret', secret: true },
      ],
      redirect: true,
    },
  ],
  facebook: [
    onSite(
      'Facebook',
      'facebook.com',
      'Posting for a Page and stories need the Graph API.',
      "Posts go to your profile, with the audience Facebook gives your new posts (you see it in Facebook's own post window). Keep the app open at post times."
    ),
    {
      id: 'token',
      label: 'Access token',
      steps: [
        'At developers.facebook.com, make an app of the Business type and add Facebook Login for Business.',
        'Open the Graph API Explorer, pick your app, and add pages_show_list, pages_read_engagement and pages_manage_posts. Make a User Token.',
        'That token lasts an hour. Paste it into the Access Token Debugger and press Extend Access Token for one that lasts 60 days.',
        'Paste the long token below. Every Page you manage gets added, and Page tokens made from it keep working.',
      ],
      fields: [{ key: 'token', label: 'User or Page access token', secret: true }],
      note: 'A Facebook Page also lets Instagram and Threads get pictures, because they only take pictures from a web address.',
    },
  ],
  instagram: [
    onSite('Instagram', 'instagram.com', 'Stories, collaborators and keeping a Reel off the grid need the Instagram API. Any Instagram account works, no professional account needed.'),
    {
      id: 'token',
      label: 'Access token',
      steps: [
        'Make your Instagram account a professional one (Business or Creator) in the Instagram app.',
        'At developers.facebook.com, make an app and add the Instagram product, then API setup with Instagram login.',
        'Under Generate access tokens, add your account and copy its token.',
        'Paste the token below. A token from a Facebook Page linked to the account works too.',
      ],
      fields: [{ key: 'token', label: 'Access token', secret: true }],
    },
  ],
  threads: [
    onSite('Threads', 'threads.com', 'A topic and who can reply need the Threads API.'),
    {
      id: 'token',
      label: 'Access token',
      steps: [
        'At developers.facebook.com, make an app with the use case Access the Threads API.',
        'Add your Threads account as a tester, then accept it in Threads under Settings, Account, Website permissions.',
        "In the app's Threads settings, use the User Token Generator and copy the token.",
        'Paste the token below.',
      ],
      fields: [{ key: 'token', label: 'Access token', secret: true }],
    },
  ],
  youtube: [
    onSite(
      'YouTube',
      'YouTube Studio',
      'If Google turns the sign-in away in the window, connect through the YouTube API instead.',
      'Videos go up through YouTube Studio on this computer, with the title, visibility and "made for kids" you pick. Keep the app open at post times.'
    ),
    {
      id: 'oauth',
      label: 'Sign in with Google',
      steps: [
        'In Google Cloud Console, make a project and turn on the YouTube Data API v3.',
        'Set up the OAuth consent screen and add your Google account as a test user.',
        'Under Credentials, make an OAuth client ID of the Desktop app type.',
        'Paste its Client ID and Client Secret below, then sign in.',
      ],
      fields: [
        { key: 'clientId', label: 'Client ID' },
        { key: 'clientSecret', label: 'Client Secret', secret: true },
      ],
      note: 'If YouTube keeps a video private when you asked for public, the post shows Check needed and tells you why.',
    },
  ],
  tiktok: [
    onSite(
      'TikTok',
      'tiktok.com',
      'Videos go out for everyone, with comments, Duet and Stitch on. Anything else needs the TikTok API.',
      "Videos go up through TikTok Studio on this computer, and everyone can see them: no app review needed. Keep the app open at post times."
    ),
    {
      id: 'oauth',
      label: 'Sign in with TikTok',
      steps: [
        'At developers.tiktok.com, make an app and add Login Kit and the Content Posting API with Direct Post.',
        'Under Login Kit, add the address below as a redirect URI.',
        'Paste the Client key and Client secret below, then sign in.',
      ],
      fields: [
        { key: 'clientKey', label: 'Client key' },
        { key: 'clientSecret', label: 'Client secret', secret: true },
      ],
      redirect: true,
      note: 'Until TikTok has reviewed your app, its posts can only be seen by you.',
    },
  ],
  pinterest: [
    onSite('Pinterest', 'pinterest.com', 'A Pin made this way has one picture or one video: a carousel needs the Pinterest API.'),
    {
      id: 'token',
      label: 'Access token',
      steps: [
        'At developers.pinterest.com, make an app.',
        'Make an access token with boards:read, boards:write, pins:read, pins:write and user_accounts:read.',
        'Paste the token below.',
      ],
      fields: [{ key: 'token', label: 'Access token', secret: true }],
    },
    {
      id: 'oauth',
      label: 'Sign in with Pinterest',
      steps: ['In your app at developers.pinterest.com, add the address below as a redirect URI.', 'Paste the App ID and App secret key below, then sign in.'],
      fields: [
        { key: 'clientId', label: 'App ID' },
        { key: 'clientSecret', label: 'App secret key', secret: true },
      ],
      redirect: true,
    },
  ],
};

function context(signal?: AbortSignal): ConnectorContext {
  return { fetch: socialFetch(), saveSecrets: async () => {}, signal };
}

/** The networks that can be signed in to on their own website, in a window of the app. */
export function signsInOnSite(network: NetworkId): boolean {
  return CONNECT_METHODS[network].some((method) => method.id === 'browser');
}

/**
 * Runs the network's own connect function, loaded only now. `signal` stops
 * one that waits for the person, such as signing in to X in its window. For
 * the browser way, `values.profile` signs an account's own window in again,
 * and `values.signInAgain` (the account's remote id, with `values.handle`)
 * says whoever signs in must be that account.
 */
export async function connectAccount(network: NetworkId, method: ConnectMethod, values: Record<string, string>, signal?: AbortSignal): Promise<ConnectedAccount[]> {
  const ctx = context(signal);
  const many = (result: ConnectedAccount | ConnectedAccount[]) => (Array.isArray(result) ? result : [result]);
  // Signing in on the network's own website, in a window of the app. With `profile`, the account's own window signs in again.
  if (method === 'browser') {
    const given = values.profile || undefined;
    const expected = values.signInAgain ? { remoteId: values.signInAgain, handle: values.handle || values.signInAgain } : undefined;
    switch (network) {
      case 'x':
        return many(await (await import('@/lib/social/web/x')).connectXInWindow(ctx, given, expected));
      case 'facebook':
        return many(await (await import('@/lib/social/web/facebook')).connectFacebookInWindow(ctx, given, expected));
      case 'linkedin':
        return many(await (await import('@/lib/social/web/linkedin')).connectLinkedInInWindow(ctx, given, expected));
      case 'instagram':
        return many(await (await import('@/lib/social/web/instagram')).connectInstagramInWindow(ctx, given, expected));
      case 'threads':
        return many(await (await import('@/lib/social/web/threads')).connectThreadsInWindow(ctx, given, expected));
      case 'tiktok':
        return many(await (await import('@/lib/social/web/tiktok')).connectTikTokInWindow(ctx, given, expected));
      case 'youtube':
        return many(await (await import('@/lib/social/web/youtube')).connectYouTubeInWindow(ctx, given, expected));
      case 'pinterest':
        return many(await (await import('@/lib/social/web/pinterest')).connectPinterestInWindow(ctx, given, expected));
      case 'bluesky':
        throw new Error("Bluesky connects with an app password: that's signing in already");
    }
  }
  switch (network) {
    case 'bluesky': {
      const { connectBluesky } = await import('@/lib/social/connectors/bluesky');
      return many(await connectBluesky({ handle: values.handle ?? '', password: values.password ?? '', service: values.service }, ctx));
    }
    case 'x': {
      const module = await import('@/lib/social/connectors/x');
      if (method === 'keys') return many(await module.connectXWithKeys({ apiKey: values.apiKey, apiSecret: values.apiSecret, accessToken: values.accessToken, accessSecret: values.accessSecret }, ctx));
      return many(await module.connectXWithOAuth({ clientId: values.clientId, clientSecret: values.clientSecret || undefined }, ctx));
    }
    case 'linkedin': {
      const module = await import('@/lib/social/connectors/linkedin');
      const target = values.target === 'page' ? 'page' : 'profile';
      if (method === 'token') return many(await module.connectLinkedInWithToken({ token: values.token, target }, ctx));
      return many(await module.connectLinkedInWithOAuth({ clientId: values.clientId, clientSecret: values.clientSecret, target }, ctx));
    }
    case 'facebook': {
      const module = await import('@/lib/social/connectors/facebook');
      return many(await module.connectFacebookWithToken({ token: values.token }, ctx));
    }
    case 'instagram': {
      const module = await import('@/lib/social/connectors/instagram');
      return many(await module.connectInstagramWithToken({ token: values.token }, ctx));
    }
    case 'threads': {
      const module = await import('@/lib/social/connectors/threads');
      return many(await module.connectThreadsWithToken({ token: values.token }, ctx));
    }
    case 'youtube': {
      const module = await import('@/lib/social/connectors/youtube');
      return many(await module.connectYouTubeWithOAuth({ clientId: values.clientId, clientSecret: values.clientSecret }, ctx));
    }
    case 'tiktok': {
      const module = await import('@/lib/social/connectors/tiktok');
      return many(await module.connectTikTokWithOAuth({ clientKey: values.clientKey, clientSecret: values.clientSecret }, ctx));
    }
    case 'pinterest': {
      const module = await import('@/lib/social/connectors/pinterest');
      if (method === 'token') return many(await module.connectPinterestWithToken({ token: values.token }, ctx));
      return many(await module.connectPinterestWithOAuth({ clientId: values.clientId, clientSecret: values.clientSecret }, ctx));
    }
  }
}

/** LinkedIn's steps when the person connects their company Pages instead of their profile. */
export const LINKEDIN_PAGE_STEPS: Record<string, string[]> = {
  token: [
    "At linkedin.com/developers, your organization's app needs the Community Management API product. LinkedIn reviews it, and gives it to registered organizations only.",
    'You need to be an admin or content admin of the Page.',
    'Open Docs and tools, then OAuth token tools, and make a token with the scopes openid, profile, w_organization_social, r_organization_social and rw_organization_admin.',
    'Paste the token below. Every Page you can post for is added.',
  ],
  oauth: [
    "Your organization's LinkedIn app needs the Community Management API product. LinkedIn reviews it, and gives it to registered organizations only.",
    'In the Auth tab, add the address below under Authorized redirect URLs.',
    'Paste the Client ID and Client Secret below, then sign in. Every Page you can post for is added.',
  ],
};
