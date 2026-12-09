import type { Page, Route } from '@playwright/test';
import type { TauriHttpRule } from '../fixtures/tauri-runtime';

/**
 * Apple's public lookup and search, as Growth's Competitors and Keywords
 * reach them (src/lib/growth/rivals.ts, keywords.ts), answered from what a
 * spec says each country sells and what each search lists. The web build asks with the page's own fetch, which `page.route`
 * answers, with the CORS header Apple sends. The desktop app asks through
 * tauri-plugin-http, which the Tauri harness answers from its rules; those
 * are read on every request, so a spec can change an answer between checks.
 *
 * Google Play app pages (src/lib/growth/playPage.ts) are answered on the
 * desktop only, the one build that reads them: a page with the app's details
 * in an AF_initDataCallback block, at the places Google keeps them. A package
 * the spec did not stock gets the harness's 404.
 *
 * App Store web pages (src/lib/growth/appStorePage.ts) are answered on the
 * desktop only too: the page's JSON in <script id="serialized-server-data">,
 * shaped as apps.apple.com sends it. An app the spec gave no page gets the
 * harness's 404, which is how the App Store says it does not sell an app.
 *
 * Screenshots and icons load as images from Apple's CDN hosts in both
 * builds, and get a 1x1 PNG. Google Play's images do too; the desktop app
 * fetches those through tauri-plugin-http (storeImages.ts).
 */

/** A row as Apple's lookup writes it. */
export interface StoreRow {
  trackId: number;
  trackName: string;
  artistName: string;
  version: string;
  currentVersionReleaseDate: string;
  releaseNotes?: string;
  averageUserRating: number;
  userRatingCount: number;
  price: number;
  formattedPrice: string;
  currency: string;
  screenshotUrls: string[];
  ipadScreenshotUrls: string[];
  artworkUrl512: string;
  trackViewUrl: string;
}

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

/** An address on Apple's image CDN, the shape the lookup hands out. */
export function shotUrl(name: string, size = '392x696bb.png'): string {
  return `https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/e2e/${name}.png/${size}`;
}

export function storeRow(row: Partial<StoreRow> & Pick<StoreRow, 'trackId' | 'trackName'>): StoreRow {
  return {
    artistName: 'E2E Games',
    version: '1.0',
    currentVersionReleaseDate: '2026-11-01T08:00:00Z',
    averageUserRating: 4.5,
    userRatingCount: 1200,
    price: 0,
    formattedPrice: 'Free',
    currency: 'USD',
    screenshotUrls: [],
    ipadScreenshotUrls: [],
    artworkUrl512: shotUrl(`icon-${row.trackId}`, '512x512bb.jpg'),
    trackViewUrl: `https://apps.apple.com/us/app/e2e/id${row.trackId}`,
    ...row,
  };
}

function answer(rows: StoreRow[]): string {
  return JSON.stringify({ resultCount: rows.length, results: rows.map((row) => ({ kind: 'software', wrapperType: 'software', ...row })) });
}

/** An app as its Google Play page shows it in one country. */
export interface PlayListing {
  packageName: string;
  name: string;
  developer: string;
  rating: number;
  ratingCount: number;
  /** The ratings per star, one star first, where the page has them: a country's own mix, scaled to the whole app's count. */
  stars?: [number, number, number, number, number];
  /** The category, by the page's language, and Google's id for it. */
  genre?: { name: string; id: string };
  /** Millionths of the currency: 0 for a free app. */
  priceMicros: number;
  currency: string;
  /** Empty for a free app, as Google prints it. */
  priceText: string;
  /** The last update, in seconds since 1970. */
  updated: number;
  /** Empty for an app whose page shows no version. */
  version: string;
  whatsNew: string;
  icon: string;
  screenshots: Array<{ url: string; width: number; height: number }>;
}

/** A picture on Google Play's image server, at the size the page gives it. */
export function playShot(name: string, width = 1080, height = 1920): { url: string; width: number; height: number } {
  return { url: `https://play-lh.googleusercontent.com/e2e-${name}`, width, height };
}

export function playListing(listing: Partial<PlayListing> & Pick<PlayListing, 'packageName' | 'name'>): PlayListing {
  return {
    developer: 'E2E Games',
    rating: 4.2,
    ratingCount: 12345,
    priceMicros: 0,
    currency: 'USD',
    priceText: '',
    updated: Date.parse('2026-11-06T06:32:44Z') / 1000,
    version: '',
    whatsNew: '- New Mode Added<br>- Bug Fixes',
    icon: `https://play-lh.googleusercontent.com/e2e-icon-${listing.packageName}`,
    screenshots: [],
    ...listing,
  };
}

/** The page Google Play sends for an app: the app's array at data[1][2], each detail where the page keeps it. */
export function playPage(listing: PlayListing): string {
  const app: unknown[] = new Array(155).fill(null);
  app[0] = [listing.name];
  app[51] = [
    [listing.rating.toFixed(1), listing.rating],
    listing.stars ? [null, ...listing.stars.map((count, index) => [index + 1, count])] : null,
    [listing.ratingCount.toLocaleString('en-US'), listing.ratingCount],
  ];
  app[57] = [[[[[null, [[listing.priceMicros, listing.currency, listing.priceText]]]]]]];
  app[68] = [listing.developer];
  app[77] = [listing.packageName];
  // A developer who uploads one set for the phone and the tablets gets it listed once per device.
  app[78] = [[...listing.screenshots, ...listing.screenshots].map((shot) => [null, 2, [shot.width, shot.height], [null, null, shot.url]])];
  app[79] = [[[listing.genre?.name ?? 'Board', null, listing.genre?.id ?? 'GAME_BOARD']]];
  app[95] = [[null, 2, [512, 512], [null, null, listing.icon]]];
  // As Minecraft's page has it, and Ludo King's, which shows no version.
  app[140] = listing.version ? [[[listing.version]], [[[36]], [[[26, '8.0']]]]] : [[null, []], [[[36]], [[[24, '7.0']]]]];
  app[144] = [null, [null, listing.whatsNew]];
  app[145] = [['', [listing.updated, 0]]];
  const data = [[[[]]], [null, null, app]];
  return `<!doctype html><html lang="en-US"><body><script class="ds:5" nonce="e2e">AF_initDataCallback({key: 'ds:5', hash: '9', data:${JSON.stringify(data)}, sideChannel: {}});</script></body></html>`;
}

/** An app as Google Play's search page lists it. */
export interface PlaySearchApp {
  packageName: string;
  name: string;
  developer?: string;
  rating?: number | null;
  /** As the store prints it: "1,000,000+". */
  installs?: string;
}

/**
 * The search page Google Play sends: the results in the ds:4 block at
 * data[0][1][0][22][0], each entry's details where the real page keeps them
 * (playSearch.ts, measured 2026-12-04).
 */
export function playSearchPage(apps: PlaySearchApp[]): string {
  const entries = apps.map((app) => {
    const entry: unknown[] = new Array(30).fill(null);
    entry[0] = [app.packageName, 7];
    entry[1] = [null, 2, [512, 512], [null, null, `https://play-lh.googleusercontent.com/e2e-icon-${app.packageName}`]];
    entry[2] = [1, 2, 3].map((n) => [null, 2, [1080, 1920], [null, null, `https://play-lh.googleusercontent.com/e2e-shot-${app.packageName}-${n}`]]);
    entry[3] = app.name;
    entry[4] = app.rating === null || app.rating === undefined ? null : [app.rating.toFixed(1), app.rating];
    entry[5] = 'Productivity';
    entry[14] = app.developer ?? 'E2E Apps';
    entry[15] = app.installs ?? '10,000+';
    return [entry];
  });
  const section: unknown[] = new Array(23).fill(null);
  section[22] = [entries];
  const data = [[null, [section]]];
  return `<!doctype html><html lang="en-US"><body><script nonce="e2e">AF_initDataCallback({key: 'ds:4', hash: '7', data:${JSON.stringify(data)}, sideChannel: {}});</script></body></html>`;
}

/** Apple's typed suggestions as MZSearchHints answers them: a plist of terms in order. */
export function appleHintsPlist(terms: string[]): string {
  const hints = terms.map((term) => `<dict><key>term</key><string>${term.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string><key>url</key><string>https://e2e.invalid</string></dict>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>title</key><string>Suggestions</string><key>hints</key><array>${hints}</array></dict></plist>`;
}

/** Google Play's suggestion call as it answers: a guard, then JSON with the suggestions inside a JSON string. */
export function playSuggestAnswer(terms: string[]): string {
  const payload = JSON.stringify([[terms.map((term) => [term, null, [null, null, null, null, [null, null, `/store/search?q=${term}&c=apps`]], null, null, ['x'], null, null, null, null, 1])]]);
  const line = JSON.stringify([['wrb.fr', 'IJ4APc', payload, null, null, null, 'generic']]);
  return `)]}'\n\n${line.length}\n${line}\n25\n[["e",4,null,null,${line.length}]]\n`;
}

/** An app as its App Store web page shows it in one country. */
export interface AppStoreWebPage {
  id: number;
  name: string;
  subtitle: string;
  description?: string;
  editorsChoice?: boolean;
  chart?: { category: string; position: number };
  events?: Array<{ id: string; title: string; subtitle?: string; kind?: string; start?: string; end?: string }>;
  stories?: Array<{ id: string; heading: string; title: string }>;
  /** You Might Also Like, in order. Null: the page shows no such list. */
  recommends?: Array<{ id: number; name: string; subtitle?: string }> | null;
}

/** The HTML apps.apple.com sends for an app: its data in <script id="serialized-server-data">, each part where the page keeps it. */
export function appStoreWebPage(page: AppStoreWebPage, country: string): string {
  const ribbon: unknown[] = [{ $kind: 'Badge', key: 'rating', heading: '19K Ratings', caption: '19K Ratings', content: { rating: 3.7 } }];
  if (page.editorsChoice) ribbon.push({ $kind: 'Badge', key: 'editorsChoice', heading: 'Awards', caption: 'Apps', content: {} });
  if (page.chart) ribbon.push({ $kind: 'Badge', key: 'chartPosition', heading: 'Chart', caption: page.chart.category, content: { position: String(page.chart.position) } });
  const shelves: Record<string, unknown> = {
    topLockup: { $kind: 'Shelf', items: [] },
    description: { $kind: 'Shelf', items: [{ $kind: 'ProductDescription', paragraph: { $kind: 'Paragraph', text: page.description ?? `${page.name} for everyone.` } }] },
    informationRibbon: { $kind: 'Shelf', items: ribbon },
  };
  if (page.events?.length) {
    shelves.appEvents = {
      $kind: 'Shelf',
      title: 'Events',
      items: page.events.map((event) => ({
        $kind: 'AppEvent',
        appEventId: event.id,
        title: event.title,
        subtitle: event.subtitle ?? '',
        kind: event.kind ?? 'SPECIAL EVENT',
        startDate: event.start ?? '2026-11-17T18:00:00.000Z',
        endDate: event.end ?? '2026-12-18T18:00:00.000Z',
      })),
    };
  }
  if (page.stories?.length) {
    shelves.featuredIn = {
      $kind: 'Shelf',
      title: 'Featured In',
      items: page.stories.map((story) => ({
        $kind: 'TodayCard',
        heading: story.heading,
        title: story.title,
        clickAction: { $kind: 'flowAction', pageUrl: `https://apps.apple.com/${country}/iphone/story/id${story.id}`, destination: { $kind: 'RoutableArticlePageIntent', id: story.id } },
      })),
    };
  }
  if (page.recommends !== null) {
    shelves.similarItems = {
      $kind: 'Shelf',
      title: 'You Might Also Like',
      items: (page.recommends ?? []).map((app) => ({ $kind: 'Lockup', adamId: String(app.id), title: app.name, subtitle: app.subtitle ?? '' })),
    };
  }
  const data = {
    data: [
      {
        intent: { $kind: 'ProductPageIntent', storefront: country.toLowerCase(), language: 'en-US', id: String(page.id) },
        data: { $kind: 'ShelfBasedProductPage', title: page.name, lockup: { $kind: 'Lockup', adamId: String(page.id), title: page.name, subtitle: page.subtitle }, shelfMapping: shelves },
      },
    ],
  };
  return `<!doctype html><html lang="en-US"><head><script type="application/json" id="serialized-server-data">${JSON.stringify(data)}</script></head><body></body></html>`;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class FakeAppStore {
  /** What each country sells, by lowercase country code. */
  private countries: Record<string, StoreRow[]> = {};
  /** What a search answers, whatever the words. */
  private found: StoreRow[] = [];
  /** What Keywords' search for one keyword in one country lists, by `country|term`, in Apple's order. */
  private keywordSearches: Record<string, StoreRow[]> = {};
  /** Google Play pages, by uppercase country code, then package. */
  private playPages: Record<string, Record<string, PlayListing>> = {};
  /** Google Play pages that answer HTTP 500, as `COUNTRY package`. */
  private playRefusals = new Set<string>();
  /** App Store web pages, by lowercase country code, then app id. */
  private webPages: Record<string, Record<string, AppStoreWebPage>> = {};
  /** Every App Store web page answers HTTP 403 while this is set. */
  private webPagesRefused = false;
  /** Google Play's search pages, by `COUNTRY|term`. */
  private playSearches: Record<string, PlaySearchApp[]> = {};
  /** Apple's typed suggestions, by the text typed. Any other text gets none. */
  private hints: Record<string, string[]> = {};
  /** Texts whose suggestions don't answer until the test calls `window.__E2E_TAURI__.releaseHttp()`, or the app cancels the request. */
  private hintsHeld = new Set<string>();
  private hintBodiesHeld = new Set<string>();
  /** Google Play's typed suggestions, for whatever is typed. */
  private playSuggestions: string[] = [];
  private held = false;
  /** Countries whose Google Play pages wait for `releaseLookups` while the App Store answers, or every country with null. */
  private playHeld: Set<string> | null | false = false;
  private release: (() => void) | null = null;
  private gate: Promise<void> = Promise.resolve();
  /** Keywords' searches wait while this is set, to do something while one is out. */
  private searchesHeld = false;
  /** With searchesHeld: the only terms whose searches wait, or null for all of them. */
  private heldTerms: Set<string> | null = null;
  private releaseSearch: (() => void) | null = null;
  private searchGate: Promise<void> = Promise.resolve();
  private webRequests: string[] = [];

  constructor(
    private readonly page: Page,
    private readonly isDesktop: boolean,
    /** Rules the spec's desktop harness answers besides Apple's lookup, such as App Store Connect's. */
    private readonly otherRules: TauriHttpRule[] = []
  ) {}

  async install(): Promise<void> {
    await this.page.route(/^https:\/\/(is\d-ssl\.mzstatic\.com|play-lh\.googleusercontent\.com)\//, (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PIXEL })
    );
    if (!this.isDesktop) await this.page.route(/^https:\/\/itunes\.apple\.com\//, (route) => this.answerWeb(route));
    await this.sync();
  }

  /** What `country` sells from now on. */
  async sell(country: string, rows: StoreRow[]): Promise<void> {
    this.countries[country.toLowerCase()] = rows;
    await this.sync();
  }

  async searchFinds(rows: StoreRow[]): Promise<void> {
    this.found = rows;
    await this.sync();
  }

  /** What Keywords' search for `term` in `country` lists from now on, first app first. */
  async searchLists(country: string, term: string, rows: StoreRow[]): Promise<void> {
    this.keywordSearches[`${country.toLowerCase()}|${term}`] = rows;
    await this.sync();
  }

  /** The Google Play pages of these apps in `country` from now on. */
  async showOnPlay(country: string, listings: PlayListing[]): Promise<void> {
    this.playPages[country.toUpperCase()] = Object.fromEntries(listings.map((listing) => [listing.packageName, listing]));
    for (const listing of listings) this.playRefusals.delete(`${country.toUpperCase()} ${listing.packageName}`);
    await this.sync();
  }

  /** What Google Play's search page for `term` in `country` lists from now on, first app first. */
  async searchPlay(country: string, term: string, apps: PlaySearchApp[]): Promise<void> {
    this.playSearches[`${country.toUpperCase()}|${term}`] = apps;
    await this.sync();
  }

  /** What the App Store suggests when `typed` is typed, in every country. `hold` keeps the answer back. */
  async appleSuggests(typed: string, terms: string[], options: { hold?: boolean; holdBody?: boolean } = {}): Promise<void> {
    this.hints[typed] = terms;
    if (options.hold) this.hintsHeld.add(typed);
    else this.hintsHeld.delete(typed);
    if (options.holdBody) this.hintBodiesHeld.add(typed);
    else this.hintBodiesHeld.delete(typed);
    await this.sync();
  }

  /** What Google Play suggests, whatever is typed. */
  async playSuggests(terms: string[]): Promise<void> {
    this.playSuggestions = terms;
    await this.sync();
  }

  /** The Google Play page of `packageName` in `country` answers HTTP 500 until `showOnPlay` gives that country the app again. */
  async refuseOnPlay(country: string, packageName: string): Promise<void> {
    this.playRefusals.add(`${country.toUpperCase()} ${packageName}`);
    await this.sync();
  }

  /** The App Store web pages of these apps in `country` from now on. */
  async showWebPages(country: string, pages: AppStoreWebPage[]): Promise<void> {
    this.webPages[country.toLowerCase()] = Object.fromEntries(pages.map((page) => [String(page.id), page]));
    await this.sync();
  }

  /** Every App Store web page answers HTTP 403 from now on, or again as stocked with `false`. */
  async refuseWebPages(refused = true): Promise<void> {
    this.webPagesRefused = refused;
    await this.sync();
  }

  /** Every App Store web page the desktop app asked for, as URLs. */
  async webPageRequests(): Promise<URL[]> {
    const all = await this.page.evaluate(() =>
      (window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string }> } }).__E2E_TAURI__.httpRequests.map((request) => request.url)
    );
    return all.filter((url) => url.startsWith('https://apps.apple.com/')).map((url) => new URL(url));
  }

  /** Every Google Play page the desktop app asked for, as URLs. */
  async playRequests(): Promise<URL[]> {
    const all = await this.page.evaluate(() =>
      (window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string }> } }).__E2E_TAURI__.httpRequests.map((request) => request.url)
    );
    return all.filter((url) => url.startsWith('https://play.google.com/')).map((url) => new URL(url));
  }

  /** Keep every lookup answer and Google Play page until `releaseLookups`, to do something while a check waits on the store. */
  async holdLookups(): Promise<void> {
    this.held = true;
    this.gate = new Promise((resolve) => (this.release = resolve));
    await this.sync();
  }

  /** Keep the Google Play pages only, in `countries` or in every country, until `releaseLookups`: the App Store answers, Google Play waits. */
  async holdPlayPages(countries?: string[]): Promise<void> {
    this.playHeld = countries ? new Set(countries.map((code) => code.toUpperCase())) : null;
    await this.sync();
  }

  async releaseLookups(): Promise<void> {
    this.held = false;
    this.playHeld = false;
    await this.sync();
    this.release?.();
    if (this.isDesktop) await this.page.evaluate(() => (window as unknown as { __E2E_TAURI__: { releaseHttp(): number } }).__E2E_TAURI__.releaseHttp());
  }

  /** Keep every Keywords search waiting until `releaseSearches`, or only the searches for `terms`. */
  async holdSearches(terms?: string[]): Promise<void> {
    this.searchesHeld = true;
    this.heldTerms = terms ? new Set(terms) : null;
    this.searchGate = new Promise((resolve) => (this.releaseSearch = resolve));
    await this.sync();
  }

  private searchHeld(term: string): boolean {
    return this.searchesHeld && (!this.heldTerms || this.heldTerms.has(term));
  }

  async releaseSearches(): Promise<void> {
    this.searchesHeld = false;
    this.heldTerms = null;
    await this.sync();
    this.releaseSearch?.();
    if (this.isDesktop) await this.page.evaluate(() => (window as unknown as { __E2E_TAURI__: { releaseHttp(): number } }).__E2E_TAURI__.releaseHttp());
  }

  /** Every lookup and search the app sent, as URLs. */
  async requests(): Promise<URL[]> {
    if (!this.isDesktop) return this.webRequests.map((url) => new URL(url));
    const all = await this.page.evaluate(() =>
      (window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string }> } }).__E2E_TAURI__.httpRequests.map((request) => request.url)
    );
    return all.filter((url) => url.startsWith('https://itunes.apple.com/')).map((url) => new URL(url));
  }

  private rowsFor(url: URL): StoreRow[] {
    if (url.pathname === '/search') {
      // Keywords asks for 200 apps; the Competitors finder asks for 10.
      const listed = this.keywordSearches[`${url.searchParams.get('country')}|${url.searchParams.get('term')}`];
      return url.searchParams.get('limit') === '200' && listed ? listed : this.found;
    }
    const ids = (url.searchParams.get('id') ?? '').split(',');
    return (this.countries[url.searchParams.get('country') ?? ''] ?? []).filter((row) => ids.includes(String(row.trackId)));
  }

  private async answerWeb(route: Route): Promise<void> {
    const url = new URL(route.request().url());
    this.webRequests.push(url.toString());
    if (url.pathname === '/lookup' && this.held) await this.gate;
    if (url.pathname === '/search' && url.searchParams.get('limit') === '200' && this.searchHeld(url.searchParams.get('term') ?? '')) await this.searchGate;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'text/javascript; charset=utf-8' },
      body: answer(this.rowsFor(url)),
    });
  }

  /** The desktop harness's rules: one per country, then the search, Google Play's pages and images, then the spec's own. */
  private async sync(): Promise<void> {
    if (!this.isDesktop) return;
    const play: TauriHttpRule[] = Object.entries(this.playPages).flatMap(([country, listings]) =>
      Object.values(listings).map((listing) =>
        this.playRefusals.has(`${country} ${listing.packageName}`)
          ? { match: `^GET https://play\\.google\\.com/store/apps/details\\?id=${escape(listing.packageName)}&hl=[^&]+&gl=${country}$`, status: 500, body: '' }
          : {
              match: `^GET https://play\\.google\\.com/store/apps/details\\?id=${escape(listing.packageName)}&hl=[^&]+&gl=${country}$`,
              headers: { 'content-type': 'text/html; charset=utf-8' },
              body: playPage(listing),
              hold: this.held || this.playHeld === null || (this.playHeld !== false && this.playHeld.has(country)),
            }
      )
    );
    const web: TauriHttpRule[] = this.webPagesRefused
      ? [{ match: '^GET https://apps\\.apple\\.com/', status: 403, headers: { 'content-type': 'text/html' }, body: 'Forbidden' }]
      : Object.entries(this.webPages).flatMap(([country, pages]) =>
          Object.values(pages).map((page) => ({
            match: `^GET https://apps\\.apple\\.com/${country}/app/id${page.id}$`,
            headers: { 'content-type': 'text/html; charset=utf-8' },
            body: appStoreWebPage(page, country),
          }))
        );
    const searches: TauriHttpRule[] = Object.entries(this.playSearches).map(([key, apps]) => {
      const [country, ...words] = key.split('|');
      const query = new URLSearchParams({ q: words.join('|') }).toString();
      return {
        match: `^GET https://play\\.google\\.com/store/search\\?${escape(query)}&c=apps&hl=[^&]+&gl=${country}$`,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: playSearchPage(apps),
      };
    });
    const suggestions: TauriHttpRule[] = [
      ...Object.entries(this.hints).map(([typed, terms]) => ({
        match: `^GET https://search\\.itunes\\.apple\\.com/WebObjects/MZSearchHints\\.woa/wa/hints\\?clientApplication=Software&term=${escape(encodeURIComponent(typed))}$`,
        headers: { 'content-type': 'text/xml;charset=UTF-8' },
        body: appleHintsPlist(terms),
        hold: this.hintsHeld.has(typed),
        holdBody: this.hintBodiesHeld.has(typed),
      })),
      { match: '^GET https://search\\.itunes\\.apple\\.com/WebObjects/MZSearchHints', headers: { 'content-type': 'text/xml;charset=UTF-8' }, body: appleHintsPlist([]) },
      {
        match: '^POST https://play\\.google\\.com/_/PlayStoreUi/data/batchexecute\\?rpcids=IJ4APc',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: playSuggestAnswer(this.playSuggestions),
      },
    ];
    const rules: TauriHttpRule[] = [
      ...web,
      ...searches,
      ...suggestions,
      ...play,
      { match: '^GET https://play-lh\\.googleusercontent\\.com/', headers: { 'content-type': 'image/png' }, bodyBase64: PIXEL.toString('base64') },
      ...Object.entries(this.countries).map(([country, rows]) => ({
        // Every app the country sells: the app takes the ones it asked for.
        match: `^GET https://itunes\\.apple\\.com/lookup\\?id=[^&]*&country=${escape(country)}&`,
        headers: { 'content-type': 'text/javascript; charset=utf-8' },
        body: answer(rows),
        hold: this.held,
      })),
      // A country the spec did not stock sells nothing.
      { match: '^GET https://itunes\\.apple\\.com/lookup\\?', headers: { 'content-type': 'text/javascript; charset=utf-8' }, body: answer([]), hold: this.held },
      // Keywords' searches, as the app writes them (keywords.ts searchUrl), before the finder's.
      ...Object.entries(this.keywordSearches).map(([key, rows]) => {
        const [country, ...words] = key.split('|');
        const query = new URLSearchParams({ term: words.join('|'), country, entity: 'software', limit: '200' }).toString();
        return { match: `^GET https://itunes\\.apple\\.com/search\\?${escape(query)}$`, headers: { 'content-type': 'text/javascript; charset=utf-8' }, body: answer(rows), hold: this.searchHeld(words.join('|')) };
      }),
      { match: '^GET https://itunes\\.apple\\.com/search\\?', headers: { 'content-type': 'text/javascript; charset=utf-8' }, body: answer(this.found) },
      ...this.otherRules,
    ];
    await this.page.evaluate((next) => {
      (window as unknown as { __E2E_TAURI__: { config: { http: unknown[] } } }).__E2E_TAURI__.config.http = next;
    }, rules);
  }
}
