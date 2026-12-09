/// <reference path="../../pb-data/types.d.ts" />

/**
 * Everything the routes share: settings, body reading, clamping, the viewer,
 * and the two shapes a post and a comment go back to the client as.
 *
 * ## Not named `*.pb.js`, deliberately
 *
 * That suffix is what PocketBase globs for when it loads hooks. A library named
 * with it would be executed as a hook in its own right — every `routerAdd` in
 * the tree registered twice, and this file's top level run once per worker for
 * no reason. It is a plain module, reached with `require`.
 *
 * ## The one thing that will bite you
 *
 * **PocketBase runs every hook handler in its own isolated VM.** A `const` at
 * the top of a `*.pb.js` file is not visible inside a handler in that same file:
 * the handler sees an undefined variable, at runtime, on the first request, and
 * the route answers a bare 400 with no hint of what happened. That is why every
 * handler in `pb-hooks/` opens with
 *
 *     const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
 *
 * as its **first statement**, and why nothing else is shared between them. It is
 * the single easiest way to write a broken PocketBase hook.
 */

// ---------- constants ----------

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A JSON body larger than this is refused unread. */
const MAX_BODY_CHARS = 64 * 1024;

/** Mirrors DiscoverSurface in src/types/discover.ts. */
const SURFACES = ['screenshots', 'apple-watch', 'mac', 'app-preview', 'play-feature-graphic'];

/** Mirrors the caps in the share form and in the `posts` collection. */
const MAX_TITLE = 90;
const MAX_CAPTION = 600;
const MAX_APP_NAME = 60;
const MAX_COMMENT = 500;
const MAX_TAGS = 6;
const MAX_TAG_CHARS = 24;
const MAX_HANDLE = 30;
const MAX_DISPLAY_NAME = 40;
const MAX_BIO = 160;

/** PocketBase record ids are always exactly this. Checked before every lookup. */
const RECORD_ID_RE = /^[a-z0-9]{15}$/;

const GOOGLE_TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo?access_token=';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GITHUB_USER_URL = 'https://api.github.com/user';

/** What an avatar may be, and how big. Anything else is dropped silently. */
const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MAX_AVATAR_BYTES = 512 * 1024;

/**
 * Every settings key, with the value the box uses when the row is missing,
 * blank or unreadable.
 *
 * The type of the default is what decides how the row is parsed — a number
 * default parses the row as a number, a boolean as a boolean — so adding a key
 * here is the whole of adding a setting.
 */
const DEFAULTS = {
  enabled: true,
  writes_enabled: true,
  signin_enabled: true,
  google_client_ids: '',
  github_client_ids: '',
  github_allow_pat: false,
  avatar_fetch_enabled: true,
  feed_page_size: 12,
  feed_max_page_size: 48,
  feed_rank_window: 400,
  feed_max_following: 200,
  // The freshness pass. See scoreOf, and the migration that seeds these three
  // rows with the long version of why they exist.
  feed_fresh_boost: 6,
  feed_fresh_hours: 12,
  feed_featured_boost: 2,
  max_posts_per_day: 10,
  max_comments_per_hour: 30,
  max_images_per_post: 6,
  max_image_bytes: 4 * 1024 * 1024,
  official_handle: 'openscreenshot',
  moderation_note: '',
  // Cloud projects (pb-hooks/060_projects.pb.js). Separate switch from
  // `enabled` on purpose: saving a project and posting to the feed are different
  // features on the same box, and the disk filling is a reason to stop one
  // without stopping the other.
  cloud_projects_enabled: true,
  // Plans hold the projects, storage and project size of each account. These
  // three rows apply only when no plan can be read (planFor below).
  max_cloud_projects: 5,
  max_cloud_doc_bytes: 12 * 1024 * 1024,
  max_cloud_asset_bytes: 96 * 1024 * 1024,
  max_cloud_project_bytes: 256 * 1024 * 1024,
  max_cloud_user_bytes: 1024 * 1024 * 1024,
  // Sign in with an emailed code (pb-hooks/045_email_auth.pb.js). The door also
  // needs PocketBase's own mail settings; see emailDoorOpen.
  email_signin_enabled: true,
  email_code_minutes: 10,
  email_code_attempts: 5,
  email_code_resend_seconds: 30,
  email_codes_per_address_hour: 5,
  email_codes_per_address_day: 10,
  email_codes_per_ip_hour: 20,
  email_codes_per_hour: 300,
  // The human check in front of the code door (lib/humanCheck.js). Work is the
  // most hashes a device tries; a laptop tries a million in under a second, and
  // an old phone takes a few times as long.
  captcha_enabled: true,
  captcha_after_tries: 5,
  captcha_window_minutes: 60,
  captcha_box_tries_per_hour: 500,
  captcha_work: 1000000,
  captcha_max_work: 16000000,
  captcha_checkbox: false,
};

/**
 * The booleans that default OFF and only the exact word `true` turns on.
 *
 * The opposite polarity to every other switch here, and they earn it. Every
 * other boolean defaults ON and reads anything that is not an explicit "false"
 * as on, so a blank row leaves a working feature working. `github_allow_pat`
 * widens who may sign in, so a blank row, a typo or a half-finished edit must
 * leave it shut rather than open. `captcha_checkbox` adds a click to signing
 * in, so a blank row leaves it out.
 */
const STRICT_BOOLEANS = ['github_allow_pat', 'captcha_checkbox'];

// ---------- settings ----------

let cache = null;
let cachedAt = 0;
/** Per hook VM, so a dashboard edit can take up to this long to show. */
const CACHE_MS = 30 * SECOND;

/**
 * Every tunable, as one object, cached briefly.
 *
 * A row whose key is not in DEFAULTS is left alone rather than picked up: the
 * dashboard is a place people write notes, and a stray row should not become a
 * setting. A row that cannot be parsed falls back to the default with a warning
 * rather than to zero, which is the difference between "somebody typed `ten`"
 * and "the feed now allows no posts at all".
 */
function settings(app) {
  const now = Date.now();
  if (cache && now - cachedAt < CACHE_MS) return cache;

  const config = Object.assign({}, DEFAULTS);
  try {
    const rows = app.findAllRecords('settings');
    for (const row of rows) {
      const key = row.getString('key');
      if (!(key in DEFAULTS)) continue;
      const raw = (row.getString('value') || '').trim();
      if (STRICT_BOOLEANS.indexOf(key) !== -1) {
        config[key] = raw === 'true' || raw === '1';
        continue;
      }
      const fallback = DEFAULTS[key];
      if (typeof fallback === 'boolean') {
        config[key] = !(raw === 'false' || raw === '0');
      } else if (typeof fallback === 'number') {
        const parsed = Number(raw);
        if (isFinite(parsed) && parsed >= 0) config[key] = parsed;
        else console.warn(`openscreengen: settings.${key} is not a number, using ${fallback}`);
      } else {
        // `unset` is the placeholder the migration seeds, because
        // `settings.value` is required and a row cannot be created blank. It is
        // not a value, and letting it through would turn "nobody configured this
        // box" into "your token has the wrong audience".
        config[key] = raw === 'unset' ? '' : raw;
      }
    }
  } catch (err) {
    console.warn('openscreengen: could not read settings, using defaults —', err);
  }

  cache = config;
  cachedAt = now;
  return config;
}

// ---------- plans ----------

/**
 * Every plan, in the dashboard's order.
 *
 * Read fresh on each call, unlike the settings. Only the project routes and the
 * sign in screen ask, and the table holds a handful of rows, while a cache kept
 * per VM would hold an account moved to a new plan to the default plan's limits
 * for as long as it lived.
 *
 * A plan's three limits are whole numbers of at least 0, and 0 means no limit.
 * A table that cannot be read gives an empty list, and `planFor` then falls
 * back to the settings rows.
 */
function plans(app) {
  const limit = (value) => {
    const n = Math.floor(Number(value));
    return isFinite(n) && n > 0 ? n : 0;
  };
  let list = [];
  try {
    list = app.findRecordsByFilter('plans', 'id != ""', 'sort,created', 100, 0).map((row) => ({
      id: row.id,
      key: row.getString('key'),
      name: row.getString('name'),
      projects: limit(row.getInt('projects')),
      storageBytes: limit(row.getInt('storage_bytes')),
      projectBytes: limit(row.getInt('project_bytes')),
      isDefault: row.getBool('is_default'),
    }));
  } catch (err) {
    console.warn('openscreengen: could not read the plans, using the settings rows:', err);
    list = [];
  }
  return list;
}

/**
 * The plan an account is on: the one it names, else the default, else the
 * first plan. With no plan to read, the three settings rows stand in for one,
 * read the way a plan is, so 0 there is no limit too.
 */
function planFor(app, user, config) {
  const list = plans(app);
  let chosen = '';
  try {
    chosen = user ? String(user.getString('plan') || '') : '';
  } catch {
    chosen = '';
  }
  let plan = chosen ? list.find((item) => item.id === chosen) : null;
  if (!plan) plan = list.find((item) => item.isDefault) || list[0] || null;
  if (plan) return plan;

  const settingsRow = config || settings(app);
  return {
    id: '',
    key: '',
    name: '',
    projects: settingsRow.max_cloud_projects,
    storageBytes: settingsRow.max_cloud_user_bytes,
    projectBytes: settingsRow.max_cloud_project_bytes,
    isDefault: true,
  };
}

/** A comma separated settings row as a clean list. */
function idList(value) {
  return String(value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && entry !== 'unset');
}

// ---------- requests ----------

function readerToString(reader) {
  return toString(reader);
}

/** The JSON body, or null when there is not one worth parsing. */
function readBody(e) {
  try {
    const type = (e.request.header.get('Content-Type') || '').toLowerCase();
    if (type.indexOf('json') !== -1) {
      const info = e.requestInfo();
      if (info && info.body && typeof info.body === 'object') return info.body;
    }
  } catch {
    // fall through to the raw read
  }
  let raw = '';
  try {
    raw = readerToString(e.request.body);
  } catch (err) {
    console.warn('openscreengen: could not read request body —', err);
    return null;
  }
  if (!raw || raw.length > MAX_BODY_CHARS) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The query string as a plain `{ key: 'value' }` object.
 *
 * `e.request.url.query()` is Go's `url.Values`, which is a map of key to
 * **array** — so `query.sort` there is `['newest']` and every read needs an
 * index. `requestInfo().query` is PocketBase's own flattened copy, documented as
 * holding only the first value per key, which is the shape every caller here
 * wants. Returns `{}` rather than throwing on a request that has no parseable
 * one.
 */
function queryOf(e) {
  try {
    const info = e.requestInfo();
    if (info && info.query && typeof info.query === 'object') return info.query;
  } catch (err) {
    console.warn('openscreengen: could not read the query string —', err);
  }
  return {};
}

/** One query parameter, always a string, never undefined. */
function queryValue(query, key, fallback) {
  const raw = query[key];
  if (raw === null || raw === undefined) return fallback || '';
  return String(raw);
}

/**
 * One multipart form value.
 *
 * `e.request.parseMultipartForm` has already been run by the time
 * `findUploadedFiles` is called, so the text fields are sitting in the same
 * form and this is only a safe read of one of them.
 */
function formValue(e, key) {
  try {
    return String(e.request.formValue(key) || '');
  } catch {
    return '';
  }
}

/** Trim, collapse whitespace, cap. Anything that is not a string becomes ''. */
function clampText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Same, but newlines survive: a caption and a comment are allowed paragraphs. */
function clampMultiline(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

/**
 * A JSON column, back as a real Array.
 *
 * `record.get()` on a JSON field hands back a Go []byte, which JavaScript sees
 * as an Array **of numbers** — so `Array.isArray` passes and the value quietly
 * becomes the character codes of its own JSON. The neighbouring project mangled
 * nine accounts this way before anybody noticed. Parse it, never trust it.
 */
function jsonArray(record, field) {
  let raw = null;
  try {
    raw = record.get(field);
  } catch {
    return [];
  }
  if (raw === null || raw === undefined) return [];
  try {
    const text = typeof raw === 'string' ? raw : toString(raw);
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return Array.isArray(raw) && typeof raw[0] !== 'number' ? raw : [];
  }
}

/** Tags, cleaned the same way the client's parseTags does. */
function normalizeTags(input) {
  const source = Array.isArray(input) ? input : String(input || '').split(/[,\s]+/);
  const seen = {};
  const out = [];
  for (const raw of source) {
    const tag = String(raw || '')
      .trim()
      .replace(/^#+/, '')
      .toLowerCase()
      .slice(0, MAX_TAG_CHARS);
    // Letters, digits and dashes. A tag is a filter chip and a URL fragment, not
    // a place to put punctuation.
    if (!/^[a-z0-9][a-z0-9-]*$/.test(tag)) continue;
    if (seen[tag]) continue;
    seen[tag] = true;
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

// ---------- the viewer ----------

/**
 * Who is asking, from the Authorization header.
 *
 * Returns `{ user }` or `{ fail }`. Never throws, so a caller can decide
 * whether being signed out is an error (every write) or simply means fewer
 * fields in the answer (every read).
 */
function authUser(app, e) {
  let raw = '';
  try {
    raw = String(e.request.header.get('Authorization') || '');
  } catch {
    raw = '';
  }
  raw = raw.replace(/^Bearer\s+/i, '').trim();
  if (!raw) return { fail: { status: 401, error: 'sign in required' } };

  let user = null;
  try {
    user = app.findAuthRecordByToken(raw, 'auth');
  } catch {
    return { fail: { status: 401, error: 'bad token' } };
  }
  if (!user) return { fail: { status: 401, error: 'bad token' } };

  try {
    if (user.collection().name !== 'users') return { fail: { status: 401, error: 'bad token' } };
  } catch {
    return { fail: { status: 401, error: 'bad token' } };
  }

  // Checked on every request rather than at sign-in, so a token minted before
  // the flag was set stops working the moment the flag is set.
  if (user.getBool('banned')) return { fail: { status: 403, error: 'banned' } };
  return { user: user };
}

/**
 * The same, for a route that works signed out.
 *
 * Returns the user or null. A bad or expired token is treated as signed out
 * rather than as an error: the feed is public, and somebody whose session
 * lapsed in a background tab should see posts, not a red banner.
 */
function optionalUser(app, e) {
  const result = authUser(app, e);
  return result.user || null;
}

// ---------- serialization ----------

/**
 * The public half of an account.
 *
 * This function is the entire reason `users` is locked: it names the seven
 * fields a stranger may see, so `email`, `google_sub`, `github_id`, `banned` and
 * anything added later cannot leak by being on the same record. Matches
 * DiscoverAuthor in src/types/discover.ts.
 */
function authorOf(app, user, viewerId) {
  if (!user) {
    // A post whose author row has gone. Cascade delete makes this
    // unreachable in practice, and the feed still must not 500 over it.
    return { id: '', handle: 'unknown', name: 'Unknown', followers: 0 };
  }
  const avatar = user.getString('avatar');
  return {
    id: user.id,
    handle: user.getString('handle') || 'user',
    name: user.getString('display_name') || user.getString('handle') || 'Someone',
    bio: user.getString('bio') || undefined,
    // A path, not a URL: the client joins it to its own base, so the same
    // record works against a local box and the live one without rewriting.
    avatarUrl: avatar ? `/api/files/users/${user.id}/${avatar}?thumb=96x96` : undefined,
    verified: user.getBool('verified_badge') || undefined,
    followers: user.getInt('followers') || 0,
    isViewer: viewerId && user.id === viewerId ? true : undefined,
  };
}

/** Matches DiscoverPost. `viewer` may be null: guests get the post minus flags. */
function postOf(app, post, viewer, extras) {
  const info = extras || {};
  const meta = jsonArray(post, 'image_meta');
  const files = [];
  const rawFiles = post.get('images');
  if (rawFiles) {
    for (let i = 0; i < rawFiles.length; i += 1) files.push(String(rawFiles[i]));
  }

  return {
    id: post.id,
    author: info.author || authorOf(app, info.authorRecord, viewer ? viewer.id : ''),
    title: post.getString('title'),
    caption: post.getString('caption'),
    tags: jsonArray(post, 'tags').map((tag) => String(tag)),
    surface: post.getString('surface'),
    screens: post.getInt('screens') || 0,
    createdAt: post.getDateTime('created').string(),
    stats: {
      likes: post.getInt('likes') || 0,
      comments: post.getInt('comments') || 0,
      views: post.getInt('views') || 0,
      remixes: post.getInt('remixes') || 0,
    },
    templateProjectId: post.getString('template_project_id') || undefined,
    appName: post.getString('app_name') || undefined,
    // Undefined rather than false when it is off, so it costs nothing on the
    // wire for the overwhelming majority of posts that are not featured.
    featured: post.getBool('featured') || undefined,
    isMine: viewer && post.getString('author') === viewer.id ? true : undefined,
    likedByViewer: info.liked || false,
    savedByViewer: info.saved || false,
    images: files.map((file, index) => {
      const entry = meta[index] && typeof meta[index] === 'object' ? meta[index] : {};
      return {
        id: `${post.id}_${index}`,
        src: `/api/files/posts/${post.id}/${file}`,
        aspect: String(entry.aspect || '3 / 1'),
        fit: entry.fit === 'cover' ? 'cover' : 'contain',
        label: entry.label ? String(entry.label) : undefined,
      };
    }),
  };
}

/** Matches DiscoverComment. */
function commentOf(app, comment, viewer, authorRecord) {
  return {
    id: comment.id,
    postId: comment.getString('post'),
    author: authorOf(app, authorRecord, viewer ? viewer.id : ''),
    body: comment.getString('body'),
    createdAt: comment.getDateTime('created').string(),
    likes: comment.getInt('likes') || 0,
    isMine: viewer && comment.getString('author') === viewer.id ? true : undefined,
  };
}

// ---------- the feed ----------

/**
 * `hidden != true`, spelled out.
 *
 * A bool field that was never written is NULL rather than false in SQLite, and
 * `hidden = false` does not match NULL — so the obvious filter silently returns
 * an empty feed for every post created before moderation existed. Every query in
 * this stack uses this constant instead of writing it out again.
 */
const VISIBLE = '(hidden = false || hidden = null)';

/**
 * Engagement decayed by age, so a week-old hit does not pin the top forever.
 *
 * The same curve the feed used while it ran on sample data, so the tabs behave
 * as they did. "For you" is this plus a light personalization pass: it is not a
 * recommender and is not meant to be one.
 *
 * ## The freshness term, and why zero was the bug
 *
 * `engagement` is likes + comments + remixes. A post nobody has touched yet has
 * an engagement of zero, and zero over any decay is zero — so before this term
 * existed, every brand new post scored exactly 0.0 and sorted below every older
 * post in the window that had ever collected a single like. In the tab that is
 * the feed's DEFAULT sort. Somebody shares their first design, it is placed
 * beneath a month-old showcase post, and they conclude nobody liked it when in
 * fact nobody was shown it.
 *
 * So a new post is credited with `feed_fresh_boost` worth of engagement that
 * decays exponentially over `feed_fresh_hours`. Three things about that shape
 * matter:
 *
 *   - It is added to engagement rather than multiplied over it, because a
 *     multiplier applied to zero is still zero. That is the entire bug.
 *   - The sum then goes through the SAME age decay, so the boost is squeezed
 *     from both ends and a post cannot ride it for long.
 *   - Real engagement always passes it. At the defaults a fresh post enters
 *     around where a six-like post sits, and one genuine like an hour later
 *     outranks a boost that has already lost a tenth of itself.
 *
 * Nothing here changes a number anybody sees. The counters on the card stay
 * exactly what people did; this only decides what order the cards come in.
 */
function scoreOf(post, now, sort, affinity, followed, viewer, config) {
  const tuning = config || DEFAULTS;
  let created = now;
  try {
    created = Date.parse(post.getDateTime('created').string()) || now;
  } catch {
    created = now;
  }
  const ageHours = Math.max(1, (now - created) / 3600000);
  const engagement =
    (post.getInt('likes') || 0) +
    (post.getInt('comments') || 0) * 3 +
    (post.getInt('remixes') || 0) * 2;

  // Guarded against a settings row of 0, which would otherwise be a division by
  // zero here and NaN for every post in the window — an empty-looking feed with
  // nothing in the log. Zero hours means no boost, which is what somebody typing
  // it meant.
  const freshHours = tuning.feed_fresh_hours > 0 ? tuning.feed_fresh_hours : 0;
  const freshness = freshHours ? (tuning.feed_fresh_boost || 0) * Math.exp(-ageHours / freshHours) : 0;

  let score = (engagement + freshness) / Math.pow(ageHours + 12, 0.6);

  // Editorial, set by hand in the dashboard. Applied to both ranked tabs,
  // because a post worth featuring is worth featuring in Trending too.
  if (post.getBool('featured')) score *= tuning.feed_featured_boost || 1;

  if (sort === 'trending') return score;

  if (followed[post.getString('author')]) score *= 3;
  for (const tag of jsonArray(post, 'tags')) {
    if (affinity[String(tag)]) {
      score *= 1.6;
      break;
    }
  }
  if (viewer && post.getString('author') === viewer.id) score *= 1.2;
  return score;
}

/**
 * Turn a page of records into the JSON the client expects.
 *
 * Two things it exists to avoid. Authors are fetched once per distinct id
 * rather than once per post, because a page of twelve posts by three people is
 * three reads and not twelve. The viewer's likes and saves are fetched as two
 * queries over the whole page rather than two per card, which is the N+1 that
 * would otherwise arrive with the second page of traffic.
 */
function decorate(app, posts, viewer) {
  if (!posts.length) return [];

  const authors = {};
  const ids = [];
  for (const post of posts) {
    ids.push(post.id);
    const authorId = post.getString('author');
    if (authorId && !(authorId in authors)) {
      authors[authorId] = findRecord(app, 'users', authorId);
    }
  }

  const liked = {};
  const saved = {};
  if (viewer) {
    const ors = [];
    const params = { u: viewer.id };
    ids.forEach((id, index) => {
      ors.push(`post = {:p${index}}`);
      params[`p${index}`] = id;
    });
    const scopeFilter = `user = {:u} && (${ors.join(' || ')})`;
    try {
      for (const row of app.findRecordsByFilter('post_likes', scopeFilter, '', 200, 0, params)) {
        liked[row.getString('post')] = true;
      }
      for (const row of app.findRecordsByFilter('post_saves', scopeFilter, '', 200, 0, params)) {
        saved[row.getString('post')] = true;
      }
    } catch (err) {
      // The feed is worth more than the heart being filled in. A failure here
      // shows every post as unliked rather than showing no posts.
      console.warn('openscreengen: could not read viewer flags —', err);
    }
  }

  const out = [];
  for (const post of posts) {
    out.push(
      postOf(app, post, viewer, {
        authorRecord: authors[post.getString('author')],
        liked: !!liked[post.id],
        saved: !!saved[post.id],
      })
    );
  }
  return out;
}

/**
 * What the search box actually matches against.
 *
 * The author's name and handle are in here, which is why a rename has to
 * rewrite every one of their posts — see the reindex hook in
 * 050_discover.pb.js.
 */
function searchTextOf(post, tags, author) {
  return [
    post.getString('title'),
    post.getString('caption'),
    post.getString('app_name'),
    tags.join(' '),
    author ? author.getString('display_name') : '',
    author ? author.getString('handle') : '',
  ]
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
}

/**
 * Write `tags`, `tags_text` and `search_text` together.
 *
 * One function, called from every place a post's text or its author's name can
 * change, because three columns describing the same thing are three columns
 * that drift the moment two places write them.
 */
function writeTagColumns(post, tags, author) {
  post.set('tags', tags);
  // The pipes are what make a tag filter exact: `|app|` cannot match `|apple|`.
  post.set('tags_text', tags.length ? `|${tags.join('|')}|` : '');
  post.set('search_text', searchTextOf(post, tags, author));
}

/**
 * Like, save and comment-like are one function with three sets of names.
 *
 * The row is written FIRST and the counter is bumped only when the row was
 * genuinely new or genuinely removed. That order is what makes a double tap
 * free: the unique index refuses the second row, nothing changed, and the
 * counter is left alone. The other order — bump, then try to write — inflates
 * the number every time somebody taps twice.
 */
function toggle(app, e, spec) {
  const config = settings(app);
  if (!config.enabled) return e.json(503, { error: 'the community feed is switched off' });
  if (!config.writes_enabled) return e.json(503, { error: 'the feed is read only right now' });

  const auth = authUser(app, e);
  if (auth.fail) return e.json(auth.fail.status, { error: auth.fail.error });

  const target = findRecord(app, spec.targetCollection, e.request.pathValue('id'));
  if (!target || target.getBool('hidden')) return e.json(404, { error: spec.missing });

  const body = readBody(e) || {};
  // Absent means on. A client that sends nothing is asking to like something,
  // not to un-like it.
  const on = body.on !== false;

  let existing = null;
  try {
    existing = app.findFirstRecordByFilter(
      spec.joinCollection,
      `user = {:u} && ${spec.targetField} = {:t}`,
      { u: auth.user.id, t: target.id }
    );
  } catch {
    existing = null;
  }

  let changed = false;
  if (on && !existing) {
    const row = new Record(app.findCollectionByNameOrId(spec.joinCollection));
    row.set('user', auth.user.id);
    row.set(spec.targetField, target.id);
    try {
      app.save(row);
      changed = true;
    } catch (err) {
      // Almost always the unique index doing its job under a double tap, which
      // is a success from the caller's point of view: the row they wanted
      // exists. Warned rather than returned, because the alternative is an
      // error toast for tapping a heart twice.
      console.warn(`openscreengen: could not write a ${spec.joinCollection} row —`, err);
    }
  } else if (!on && existing) {
    try {
      app.delete(existing);
      changed = true;
    } catch (err) {
      console.warn(`openscreengen: could not remove a ${spec.joinCollection} row —`, err);
    }
  }

  if (changed && spec.counter) {
    try {
      bump(target, spec.counter, on ? 1 : -1);
      app.save(target);
    } catch (err) {
      console.warn('openscreengen: could not bump a counter —', err);
    }
  }

  return e.json(200, {
    on: on,
    count: spec.counter ? target.getInt(spec.counter) || 0 : undefined,
  });
}

/**
 * Find or create the account behind a verified provider identity, then mint the
 * session.
 *
 * Shared by both sign-in doors, because everything after "the provider says
 * this is person X" is identical. `identity.key` has already been established
 * by the caller against the provider itself; nothing in here re-checks it and
 * nothing in here reads the request body.
 */
function upsertAccount(app, e, identity) {
  let user = findAccount(app, identity);

  /*
   * Somebody who made their account with an emailed code, now signing in with
   * Google under the same address.
   *
   * Only when the caller proved the address itself (`identity.emailProven`,
   * which the Google door sets only where Google hosts the address: see
   * `googleHostsEmail`), and only onto an account that has this very address
   * proven (`emailProven`) and no key for this door yet. Both sides then showed
   * control of the same mailbox, so it is one person. An address that came from
   * GitHub is never matched on: GitHub does not tell this box whether a public
   * address was verified.
   */
  if (!user && identity.emailProven && identity.email) {
    const holder = findUserByEmail(app, identity.email);
    if (holder && emailProven(holder) && !holder.getString(identity.field)) {
      user = holder;
      user.set(identity.field, identity.key);
    }
  }

  // Checked before anything is written, so a banned account cannot refresh its
  // own display name by signing in again.
  if (user && user.getBool('banned')) return e.json(403, { error: 'banned' });

  const isNew = !user;
  if (isNew) {
    user = new Record(app.findCollectionByNameOrId('users'));
    user.set(identity.field, identity.key);
    user.set('handle', freeHandle(app, identity.handleSeed));
    user.set('display_name', identity.name || 'Someone');
    user.set('banned', false);
    user.set('followers', 0);
    user.set('post_count', 0);
    /*
     * A password is a required field on a PocketBase auth collection, so one is
     * generated and immediately forgotten. Nobody — including this person —
     * ever learns it, and `authRule` is null anyway, so there is no endpoint it
     * could be used at.
     */
    user.setPassword($security.randomString(40));
    user.setVerified(true);
  }

  /*
   * The address, but never one another account holds.
   *
   * `users.email` is unique, so writing an address somebody else has fails the
   * save, and the sign-in with it. A new account takes `identity.fallbackEmail`
   * instead (an address nobody can receive mail at, so the code door can never
   * open it) and is a separate account. An existing one keeps the address it
   * had.
   */
  const holder = identity.email ? findUserByEmail(app, identity.email) : null;
  if (identity.email && (!holder || holder.id === user.id)) {
    user.set('email', identity.email);
  } else if (isNew) {
    user.set('email', identity.fallbackEmail);
  }
  // Never in any answer this box gives. `authorOf` above does not name it
  // either; this is the belt to that braces.
  user.set('emailVisibility', false);

  /*
   * The address this sign-in proved, kept as the address itself: `emailProven`
   * compares it with the one on the account. Google proves an address only
   * where it hosts it. When Google moves an account to an address it does not
   * host, the proof stays with the old address and stops matching, so a code
   * sent to the new one does not open the account.
   */
  const provenAddress = String(identity.email || '').toLowerCase();
  if (identity.emailProven && provenAddress && String(user.getString('email') || '').toLowerCase() === provenAddress) {
    user.set('proven_email', provenAddress);
  }

  // A name somebody set for themselves is never overwritten by a later sign-in,
  // which is what makes the profile editable at all.
  if (!user.getString('display_name') && identity.name) {
    user.set('display_name', identity.name);
  }

  // Fetched on first sign-in only. Re-fetching every time would be a request to
  // a CDN per login for a picture that almost never changes.
  if (isNew && identity.pictureUrl) {
    const avatar = fetchAvatar(identity.pictureUrl);
    if (avatar) user.set('avatar', avatar);
  }

  try {
    app.save(user);
  } catch (err) {
    /*
     * Two sign-ins for the same new person can arrive at once, from two tabs or
     * from an editor build that sends one exchange per mounted component. The
     * first creates the account, and this one then fails the unique email check.
     * If an account under this provider key exists now, the other request made
     * it, so this one signs in to it instead of answering 500.
     */
    const created = isNew ? findAccount(app, identity) : null;
    if (!created) {
      console.warn('openscreengen: could not save an account —', err);
      return e.json(500, { error: 'could not save your account' });
    }
    if (created.getBool('banned')) return e.json(403, { error: 'banned' });
    user = created;
  }

  return sessionAnswer(app, e, user);
}

/**
 * Mint a session for an account that has passed a door, and answer with it.
 *
 * `newAuthToken()` mints against the collection's own duration and hands back
 * nothing else, which is what lets the answer be exactly the fields the client
 * wants rather than a serialized record with an email in it. `extras` adds the
 * flags one door has and the others do not, such as `isNew` from the code door.
 */
function sessionAnswer(app, e, user, extras) {
  let token = '';
  try {
    token = user.newAuthToken();
  } catch (err) {
    console.warn('openscreengen: newAuthToken failed:', err);
    return e.json(500, { error: 'could not start a session' });
  }
  return e.json(200, Object.assign({ token: token, record: authorOf(app, user, user.id) }, extras || {}));
}

/** The account keyed on this provider identity, or null. */
function findAccount(app, identity) {
  try {
    return app.findFirstRecordByFilter('users', `${identity.field} = {:key}`, { key: identity.key });
  } catch {
    return null;
  }
}

// ---------- the email door ----------

/** The longest address SMTP carries. */
const MAX_EMAIL = 254;

/*
 * What an address may look like here. Stricter than RFC 5322 on purpose: no
 * quotes, no spaces, no brackets, no comments, so nothing the mailer turns into
 * a second header or a second recipient can get through. Internationalized
 * domains work in their xn-- form.
 */
const EMAIL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * The address as the email door keys on it: trimmed and in lower case, or ''
 * when it is not one worth sending mail to.
 *
 * Lower case because every mail service people actually use treats the part
 * before the @ that way, and two accounts for John@ and john@ would be one
 * person locked out of the other.
 */
function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL) return '';
  if (!EMAIL_RE.test(email)) return '';
  if (email.indexOf('..') !== -1 || email.charAt(0) === '.' || email.indexOf('.@') !== -1) return '';
  if (!TLD_RE.test(email.slice(email.lastIndexOf('.') + 1))) return '';
  return email;
}

/**
 * The account holding this address, compared without case, or null.
 *
 * Raw SQL with COLLATE NOCASE because the unique index PocketBase keeps on
 * `users.email` compares case, while a GitHub address can arrive capitalised.
 */
function findUserByEmail(app, email) {
  if (!email) return null;
  try {
    const row = new DynamicModel({ id: '' });
    app
      .db()
      .newQuery("SELECT id FROM users WHERE email = {:email} COLLATE NOCASE AND email != '' LIMIT 1")
      .bind({ email: email })
      .one(row);
    return row.id ? app.findRecordById('users', row.id) : null;
  } catch {
    return null;
  }
}

/**
 * Whether Google speaks for this address today, so its `email_verified` shows
 * the signer holds the mailbox now.
 *
 * Google's own rule (developers.google.com/identity/gsi/web/guides/verify-google-id-token,
 * "Using email, email_verified and hd"): Google is authoritative for a Gmail
 * address, and for a verified address on a Workspace account, which carries
 * `hd`. Any other address on a Google account was verified once, when that
 * account was made, and the mailbox may have changed hands since.
 */
function googleHostsEmail(email, hostedDomain, verified) {
  if (!verified || !email) return false;
  const domain = String(email).toLowerCase().split('@')[1] || '';
  return domain === 'gmail.com' || domain === 'googlemail.com' || !!String(hostedDomain || '').trim();
}

/**
 * Whether a code sent to this account's address may open it: this box has seen
 * that very address proven for this account, by an emailed code or by a Google
 * sign-in under an address Google hosts (`users.proven_email`).
 *
 * The proof is the address rather than a yes or no, so it cannot follow the
 * account to another address. Google can move an account to an address it does
 * not host, and its word on that one can be years old (see `googleHostsEmail`).
 * GitHub's public address is never proof, so an account that only ever signed
 * in through GitHub is never opened by a code.
 */
function emailProven(user) {
  if (!user) return false;
  const address = String(user.getString('email') || '').toLowerCase();
  return !!address && String(user.getString('proven_email') || '').toLowerCase() === address;
}

/*
 * The code door also shuts for a while when the mail server could not be used
 * at all: a form that cannot deliver is worse than no form, and the editor
 * offers Google and GitHub in its place. Kept in the app's memory store, so a
 * restart opens the door again and the next code tries the server afresh.
 */
const MAIL_DOWN_KEY = 'openscreengen.mailDownUntil';
const MAIL_DOWN_MS = 5 * MINUTE;

/** Seconds until the code door opens again after a mail server failure, or 0. */
function mailDownSeconds(app) {
  let until = 0;
  try {
    until = Number(app.store().get(MAIL_DOWN_KEY)) || 0;
  } catch {
    until = 0;
  }
  return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
}

/** Shut the code door for `MAIL_DOWN_MS`. Returns the seconds it stays shut. */
function markMailDown(app) {
  try {
    app.store().set(MAIL_DOWN_KEY, Date.now() + MAIL_DOWN_MS);
  } catch (err) {
    console.warn('openscreengen: could not note that the mail server is down:', err);
  }
  return Math.ceil(MAIL_DOWN_MS / 1000);
}

/**
 * Whether a failed send means the mail server could not be used at all, for
 * any address: it could not be reached, timed out, failed TLS, turned down the
 * box's own sign-in, or said it is shutting down (421). A refusal of one
 * recipient (a 5xx after RCPT) does not count, or anybody could shut the door
 * for everybody by asking for codes to addresses the server refuses.
 */
function mailServerUnusable(err) {
  const text = String(err && err.message ? err.message : err);
  return /dial |connection refused|connection reset|reset by peer|i\/o timeout|timed out|timeout|no such host|unreachable|broken pipe|\bEOF\b|tls|x509|certificate|unencrypted connection|\b421\b|\b530\b|\b535\b|authentication/i.test(text);
}

/*
 * How long the last sign-in emails took to send. An address that is sent
 * nothing, a banned account's, gets its answer after one of these times, so
 * the time an answer takes does not say whether a mail went out. Kept in the
 * app's memory store like the mail pause; a restart starts the list again.
 */
const MAIL_TIMES_KEY = 'openscreengen.mailSendTimes';
const MAIL_TIMES_KEPT = 20;
/** Before this box has sent a mail, a guess at how long one takes. */
const MAIL_TIME_GUESS_MS = 600;
/** The longest wait in place of a mail, whatever the list holds. */
const MAIL_TIME_MAX_MS = 10 * SECOND;

function mailTimes(app) {
  let text = '';
  try {
    text = String(app.store().get(MAIL_TIMES_KEY) || '');
  } catch {
    text = '';
  }
  if (!text) return [];
  return text
    .split(',')
    .map(Number)
    .filter((ms) => isFinite(ms) && ms >= 0);
}

/** Note how long a sign-in email took to send. */
function noteMailTime(app, ms) {
  try {
    const times = mailTimes(app);
    times.push(Math.round(Math.min(Math.max(0, ms), MAIL_TIME_MAX_MS)));
    app.store().set(MAIL_TIMES_KEY, times.slice(-MAIL_TIMES_KEPT).join(','));
  } catch (err) {
    console.warn('openscreengen: could not note how long a mail took:', err);
  }
}

/** Wait as long as one of the last sign-in emails took, picked at random. */
function waitAsLongAsAMail(app) {
  const times = mailTimes(app);
  const ms = times.length
    ? times[Math.floor(Math.random() * times.length)]
    : MAIL_TIME_GUESS_MS * (0.75 + Math.random() * 0.5);
  sleep(Math.min(ms, MAIL_TIME_MAX_MS));
}

/**
 * Whether the code door can be used right now.
 *
 * The settings rows, plus PocketBase's own mail settings: with SMTP off,
 * PocketBase falls back to a `sendmail` binary the container does not have, so
 * every code would fail at the last step. Shut, too, for a few minutes after
 * the mail server could not be used (`markMailDown`). A shut door is hidden in
 * the editor, which beats a form that cannot deliver.
 */
function emailDoorOpen(app, config) {
  if (!config.enabled || !config.signin_enabled || !config.email_signin_enabled) return false;
  try {
    const current = app.settings();
    if (!(current.smtp && current.smtp.enabled && current.smtp.host && current.meta && current.meta.senderAddress)) {
      return false;
    }
  } catch {
    return false;
  }
  return mailDownSeconds(app) === 0;
}

/**
 * The key the code hashes are made with.
 *
 * Derived from the users collection's token secret, which never leaves this box
 * and which an operator already guards. Prefixed, so the HMAC here can never be
 * mistaken for anything the secret signs elsewhere. Rotating that secret signs
 * everybody out and, as a side effect, voids codes sent in the last few minutes.
 */
function emailCodeKey(app) {
  let secret = '';
  try {
    secret = String(app.findCollectionByNameOrId('users').authToken.secret || '');
  } catch {
    secret = '';
  }
  return `openscreengen email code\n${secret}`;
}

function emailCodeHash(app, email, code) {
  return $security.hs256(`${email}\n${code}`, emailCodeKey(app));
}

/** An HMAC of an IP, for the per-IP limit without keeping the IP. */
function ipHash(app, ip) {
  return ip ? $security.hs256(`ip\n${ip}`, emailCodeKey(app)) : '';
}

/** Whether the box knows real client IPs, which the per-IP limit needs. */
function knowsRealIPs(app) {
  try {
    const proxy = app.settings().trustedProxy;
    return !!(proxy && proxy.headers && proxy.headers.length);
  } catch {
    return false;
  }
}

/** A moment `ms` ago, in the text form PocketBase stores `created` in. */
function storedTimeAgo(ms) {
  return new Date(Date.now() - ms).toISOString().replace('T', ' ');
}

/**
 * Rows in `email_codes` matching `where` since `ms` ago, plus the oldest one's
 * time, so a refusal can say when the window opens again.
 *
 * Fails CLOSED, unlike `countSince`: these limits stand between the form and
 * somebody else's inbox, and a broken count is not a reason to send mail.
 */
function countEmailCodes(app, where, params, ms) {
  try {
    const row = new DynamicModel({ n: 0, oldest: '' });
    app
      .db()
      .newQuery(
        `SELECT COUNT(*) AS n, COALESCE(MIN(created), '') AS oldest FROM email_codes WHERE ${where} AND created >= {:since}`
      )
      .bind(Object.assign({ since: storedTimeAgo(ms) }, params || {}))
      .one(row);
    return { n: row.n, oldest: row.oldest };
  } catch (err) {
    console.warn('openscreengen: could not count email codes:', err);
    return { n: Number.MAX_SAFE_INTEGER, oldest: '' };
  }
}

/** Seconds until a row written at `stored` is older than `ms`. At least 1. */
function secondsUntilOlderThan(stored, ms) {
  const at = Date.parse(String(stored || '').replace(' ', 'T'));
  if (!isFinite(at)) return Math.ceil(ms / 1000);
  return Math.max(1, Math.ceil((at + ms - Date.now()) / 1000));
}

/**
 * Sign in the person who just typed the right code for `email`.
 *
 * Three cases. An account whose address was proven before is theirs. An
 * account made through GitHub, or through Google under an address Google does
 * not host, never had its address vouched for, so it is refused with a reason
 * the editor turns into "Continue with GitHub" or "Continue with Google". No
 * account at all makes one.
 *
 * A new account gets a made-up handle and no display name. The local part of
 * an address is often a real name or a work alias, and the handle and the name
 * are public in Discover, so neither is taken from the address. The editor asks
 * for a name right after (`needsName`).
 */
function signInWithEmail(app, e, email) {
  let user = findUserByEmail(app, email);

  if (user) {
    if (user.getBool('banned')) return e.json(403, { error: 'banned' });
    if (!emailProven(user)) {
      return user.getString('google_sub')
        ? e.json(409, { error: 'Continue with Google to open this account', reason: 'google_account' })
        : e.json(409, { error: 'Continue with GitHub to open this account', reason: 'github_account' });
    }
    if (!user.getBool('email_login')) {
      user.set('email_login', true);
      try {
        app.save(user);
      } catch (err) {
        // Only a marker. The person has proven the address either way.
        console.warn('openscreengen: could not mark an account as email login:', err);
      }
    }
    return sessionAnswer(app, e, user, { needsName: !user.getString('display_name') });
  }

  user = new Record(app.findCollectionByNameOrId('users'));
  user.set('email', email);
  user.set('emailVisibility', false);
  user.set('email_login', true);
  user.set('proven_email', email);
  user.set('handle', freeHandle(app, `maker${$security.randomStringWithAlphabet(4, '0123456789')}`));
  user.set('display_name', '');
  user.set('banned', false);
  user.set('followers', 0);
  user.set('post_count', 0);
  // Required on an auth collection, generated and forgotten, as in upsertAccount.
  user.setPassword($security.randomString(40));
  user.setVerified(true);

  try {
    app.save(user);
  } catch (err) {
    // Two tabs with the same code at once: the other one made the account.
    const created = findUserByEmail(app, email);
    if (!created || !created.getBool('email_login')) {
      console.warn('openscreengen: could not save an email account:', err);
      return e.json(500, { error: 'could not save your account' });
    }
    if (created.getBool('banned')) return e.json(403, { error: 'banned' });
    user = created;
  }

  return sessionAnswer(app, e, user, { isNew: true, needsName: !user.getString('display_name') });
}

// ---------- odds and ends ----------

/** A record by id, or null. Never throws, and never queries on a junk id. */
function findRecord(app, collection, id) {
  if (!RECORD_ID_RE.test(String(id || ''))) return null;
  try {
    return app.findRecordById(collection, id);
  } catch {
    return null;
  }
}

/**
 * Bump a stored counter, floored at zero.
 *
 * Floored because these are denormalized: a counter that has drifted below the
 * truth would otherwise go negative and render as "-1 likes" forever.
 */
function bump(record, field, delta) {
  const next = (record.getInt(field) || 0) + delta;
  record.set(field, next < 0 ? 0 : next);
}

/**
 * A free handle derived from whatever the provider calls this person.
 *
 * Collisions are real — two GitHub accounts can have the same display name, and
 * `handle` carries a unique index — so a taken one gets a numeric suffix rather
 * than failing the sign-in. Falls back to a random one, because a person whose
 * name is entirely non-ASCII still needs an account.
 */
function freeHandle(app, preferred) {
  let base = String(preferred || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, MAX_HANDLE - 4);
  if (base.length < 2) base = 'maker';

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}${attempt + 1}`;
    let taken = null;
    try {
      taken = app.findFirstRecordByFilter('users', 'handle = {:h}', { h: candidate });
    } catch {
      taken = null;
    }
    if (!taken) return candidate;
  }
  return `maker${$security.randomStringWithAlphabet(8, '0123456789')}`;
}

/**
 * Download a provider avatar into a PocketBase file.
 *
 * Returns a `filesystem.File` or null, and null is a perfectly good answer: the
 * UI draws an initials chip for everybody without a picture, so a fetch that
 * fails or comes back as something that is not a small image costs nothing.
 * Never throws — a sign-in must not fail because a CDN was slow.
 */
function fetchAvatar(url) {
  try {
    const clean = String(url || '');
    // An allowlist rather than "any https": this runs server side with the
    // box's own network position, so an arbitrary URL here would make the
    // sign-in route a request forwarder pointed at anything the caller names.
    // The caller cannot name it today (both URLs come from the provider's own
    // answer), and this is what keeps that true if the shape of that answer
    // ever changes.
    if (!/^https:\/\/([a-z0-9-]+\.)*(googleusercontent\.com|githubusercontent\.com)\//i.test(clean)) {
      return null;
    }
    const res = $http.send({ url: clean, method: 'GET', timeout: 8 });
    if (res.statusCode !== 200) return null;

    const header = res.headers['Content-Type'] || res.headers['content-type'] || '';
    const type = String(Array.isArray(header) ? header[0] : header)
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (AVATAR_TYPES.indexOf(type) === -1) return null;

    const bytes = res.body;
    if (!bytes || !bytes.length || bytes.length > MAX_AVATAR_BYTES) return null;

    const extension = type === 'image/jpeg' ? 'jpg' : type.split('/')[1];
    return $filesystem.fileFromBytes(bytes, `avatar.${extension}`);
  } catch (err) {
    console.warn('openscreengen: could not fetch an avatar —', err);
    return null;
  }
}

/**
 * How many rows this account has written to `collection` since `sinceMs`.
 *
 * The rate limits are all one shape, so they are all one function. Counted
 * rather than stored on the account, because a stored counter needs a rollover
 * and a rollover needs a clock nobody is watching; this reads an index.
 */
function countSince(app, collection, field, userId, sinceMs) {
  try {
    const since = new DateTime(new Date(Date.now() - sinceMs).toISOString().replace('T', ' ').replace('Z', ''));
    const rows = app.findRecordsByFilter(
      collection,
      `${field} = {:u} && created >= {:since}`,
      '',
      500,
      0,
      { u: userId, since: since }
    );
    return rows.length;
  } catch (err) {
    console.warn(`openscreengen: could not count ${collection} —`, err);
    // Fail OPEN on a counting error rather than locking somebody out of their
    // own feature because a query broke. The caps are anti-flood, not security.
    return 0;
  }
}

// ---------- cloud projects ----------

/**
 * A share slug: 22 characters of base36, ~113 bits.
 *
 * It is the entire credential for reading a link-shared project, so it is sized
 * to be unguessable rather than to be pretty, and a new one is minted every time
 * sharing is switched back on. That is what makes "stop sharing" final: the old
 * URL names a slug no row carries any more, and re-sharing cannot resurrect it.
 */
function newShareSlug() {
  return $security.randomStringWithAlphabet(22, 'abcdefghijklmnopqrstuvwxyz0123456789');
}

/** Shape of a slug, checked before it is ever put in a query. */
const SHARE_SLUG_RE = /^[a-z0-9]{22}$/;

/**
 * The cloud project row for a slug, or null.
 *
 * Null covers every reason equally — no such slug, sharing switched off since,
 * the project hidden by a moderator — because the caller answers 404 to all of
 * them. Somebody probing slugs must not be able to tell a revoked link from one
 * that never existed.
 */
function projectBySlug(app, slug) {
  if (!SHARE_SLUG_RE.test(String(slug || ''))) return null;
  let row = null;
  try {
    row = app.findFirstRecordByFilter('cloud_projects', 'share_slug = {:s}', { s: String(slug) });
  } catch {
    return null;
  }
  if (!row) return null;
  if (row.getString('visibility') !== 'link') return null;
  if (row.getBool('hidden')) return null;
  return row;
}

/**
 * The cloud project row for an id the caller claims to own, or null.
 *
 * Ownership is checked here rather than in each route, and a row owned by
 * somebody else answers exactly as a missing one does. 404 rather than 403 for
 * the same reason `deletePost` does it: probing ids must not report which of them
 * exist.
 */
function ownedProject(app, id, userId) {
  const row = findRecord(app, 'cloud_projects', id);
  if (!row) return null;
  if (row.getString('owner') !== userId) return null;
  return row;
}

/** Every asset row of a project, oldest first. Never throws. */
function projectAssets(app, projectId) {
  try {
    return app.findRecordsByFilter(
      'cloud_project_assets',
      'project = {:p}',
      'created',
      500,
      0,
      { p: projectId }
    );
  } catch (err) {
    console.warn('openscreengen: could not read project assets —', err);
    return [];
  }
}

/**
 * Bytes this account is holding across every cloud project: each project's
 * document and each of its blobs, the same total the dashboard shows against
 * the plan's storage, plus the room a save gave a project for files that have
 * not arrived yet.
 *
 * That room is `allowed_bytes` above what the project holds (see the migration
 * 1787000000_openscreengen_project_room.js). Counted so that the space one save
 * was given cannot also be given to another save while the first one's files
 * are still uploading. Once they are in, the project holds that much and the
 * extra is 0. Only until `room_until`, though: a save whose files stopped
 * coming gives back the space it added when its room lapses (`CLOUD_ROOM_MS`).
 * The space the project already had before that save stays held for those
 * files (`kept_bytes`, see `roomKept` and 1787100000_openscreengen_project_room_lapse.js).
 *
 * Summed on every read rather than kept as a column on the account: a stored
 * total drifts the first time a delete half fails, and the two places it is
 * read (before taking a save and before taking an upload) are the places a
 * wrong answer costs disk. The blobs are summed from their own rows, not from
 * `asset_bytes`, for the same reason. Three SQL sums, so no number of projects
 * or blobs is too many to count.
 */
function cloudBytesForUser(app, userId) {
  try {
    const docs = new DynamicModel({ n: 0 });
    app
      .db()
      .newQuery('SELECT COALESCE(SUM(doc_bytes), 0) AS n FROM cloud_projects WHERE owner = {:u}')
      .bind({ u: userId })
      .one(docs);
    const blobs = new DynamicModel({ n: 0 });
    app
      .db()
      .newQuery('SELECT COALESCE(SUM(size), 0) AS n FROM cloud_project_assets WHERE owner = {:u}')
      .bind({ u: userId })
      .one(blobs);
    return (Number(docs.n) || 0) + (Number(blobs.n) || 0) + roomSum(app, userId);
  } catch (err) {
    console.warn("openscreengen: could not total a user's cloud bytes:", err);
    // Fail CLOSED, unlike the anti-flood counters. This one guards the disk, and
    // "the query broke so let them upload" is how a box runs out of it.
    return Number.MAX_SAFE_INTEGER;
  }
}

/**
 * How long a save holds room for its files, and how long each file that
 * arrives holds it again. Long enough for the largest file on a slow
 * connection: 96MB at half a megabit a second is about 26 minutes.
 */
const CLOUD_ROOM_MS = 30 * 60 * 1000;

/**
 * The part of a project's room that never lapses: the space the project already
 * had before its last save (`kept_bytes`), up to what that save allowed.
 *
 * A save that swaps a file for a smaller one deletes the old file at once. If
 * that space lapsed with the rest of the room, a new file that arrived late
 * would count as growth, be refused over a lowered limit, and leave the cloud
 * copy without either file. Only space a save added on top lapses.
 */
function roomKept(project) {
  return Math.min(project.getInt('kept_bytes') || 0, project.getInt('allowed_bytes') || 0);
}

/** A project's room: `allowed_bytes` while it holds, then the part that never lapses. */
function roomAllowed(project, now) {
  return (project.getInt('room_until') || 0) > now ? project.getInt('allowed_bytes') || 0 : roomKept(project);
}

/** The rooms across an account's projects, past what each one stores. Throws when SQL fails. */
function roomSum(app, userId) {
  const room = new DynamicModel({ n: 0 });
  app
    .db()
    .newQuery(
      'SELECT COALESCE(SUM(MAX(0, ' +
        '(CASE WHEN p.room_until > {:now} THEN p.allowed_bytes ELSE MIN(p.kept_bytes, p.allowed_bytes) END) - ' +
        'p.doc_bytes - COALESCE((SELECT SUM(a.size) FROM cloud_project_assets a WHERE a.project = p.id), 0))), 0) AS n ' +
        'FROM cloud_projects p WHERE p.owner = {:u} AND (p.room_until > {:now} OR p.kept_bytes > 0)'
    )
    .bind({ u: userId, now: Date.now() })
    .one(room);
  return Number(room.n) || 0;
}

/**
 * The bytes an account's saves are holding for files not uploaded yet, for the
 * dashboard to show beside what the account stores. 0 when it cannot tell.
 */
function cloudRoomForUser(app, userId) {
  try {
    return roomSum(app, userId);
  } catch (err) {
    console.warn("openscreengen: could not total a user's held cloud room:", err);
    return 0;
  }
}

/**
 * How a cloud project goes back to the client.
 *
 * Named fields, for the same reason `authorOf` names its seven: `owner` is a
 * user id that has no business on the wire, and a serializer that lists what it
 * returns cannot accidentally grow a field somebody adds later. `shareSlug` is
 * included only when the caller is the owner, because it is a credential.
 */
function cloudProjectOf(project, assets, options) {
  const opts = options || {};
  const list = assets || [];
  let assetBytes = 0;
  for (const row of list) assetBytes += row.getInt('size') || 0;

  const summary = {
    id: project.id,
    projectId: project.getString('project_id'),
    name: project.getString('name') || 'Untitled project',
    boards: project.getInt('boards') || 0,
    docBytes: project.getInt('doc_bytes') || 0,
    assetBytes: assetBytes,
    formatVersion: project.getInt('format_version') || 1,
    docEncoding: project.getString('doc_encoding') || 'none',
    visibility: project.getString('visibility') === 'link' ? 'link' : 'private',
    created: project.getDateTime('created').string(),
    updated: project.getDateTime('updated').string(),
  };
  if (opts.owner) summary.shareSlug = project.getString('share_slug') || '';
  if (opts.assets) {
    summary.assets = list.map((row) => ({
      assetId: row.getString('asset_id'),
      kind: row.getString('kind'),
      size: row.getInt('size') || 0,
      meta: jsonObject(row, 'meta'),
    }));
  }
  return summary;
}

/**
 * A JSON column back as a real object.
 *
 * Same trap as `jsonArray`: `record.get()` on a JSON field hands back a Go
 * []byte, which JavaScript sees as an Array of numbers. Parse it, never trust it.
 */
function jsonObject(record, field) {
  let raw = null;
  try {
    raw = record.get(field);
  } catch {
    return {};
  }
  if (raw === null || raw === undefined) return {};
  try {
    const text = typeof raw === 'string' ? raw : toString(raw);
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Stream one stored file straight out of PocketBase's storage.
 *
 * Both cloud file fields are `protected`, so PocketBase's own /api/files route
 * refuses them and this is the only way in. The three headers are the reason it
 * is safe to accept an upload with no mime allowlist: whatever was stored, it
 * leaves this box as an opaque download and never as a document on this origin.
 *
 * `filename` must come from the record, never from the request. It is a path
 * segment in the storage key, and a caller-supplied one is a directory traversal.
 */
function serveStoredFile(app, e, record, field, downloadName) {
  const names = record.get(field);
  const stored = Array.isArray(names) ? String(names[0] || '') : String(names || '');
  if (!stored) return e.json(404, { error: 'no such file' });

  const fsys = app.newFilesystem();
  /*
   * Opening the file and streaming it are in separate try blocks, and the split
   * is load bearing.
   *
   * Only the open can still fail into a JSON body: once `stream` has written a
   * byte the status line is gone, and answering a half-written response with
   * `e.json(404)` produces a corrupt body plus a superuser log line about
   * headers written twice, in place of a download the client can retry.
   */
  let reader = null;
  try {
    reader = fsys.getReader(`${record.baseFilesPath()}/${stored}`);
  } catch (err) {
    console.warn('openscreengen: could not open a stored file —', err);
    fsys.close();
    return e.json(404, { error: 'no such file' });
  }

  try {
    const header = e.response.header();
    header.set('X-Content-Type-Options', 'nosniff');
    header.set('Content-Disposition', `attachment; filename="${downloadName || 'file.bin'}"`);
    // Private and unstored: the URL carries no version, the owner can overwrite
    // it on the next save, and a copy held in an intermediary would outlive a
    // revoked link.
    header.set('Cache-Control', 'private, no-store');
    return e.stream(200, 'application/octet-stream', reader);
  } finally {
    try {
      reader.close();
    } catch {
      // already closed by the stream
    }
    fsys.close();
  }
}

module.exports = {
  SECOND,
  MINUTE,
  HOUR,
  DAY,
  MAX_BODY_CHARS,
  SURFACES,
  MAX_TITLE,
  MAX_CAPTION,
  MAX_APP_NAME,
  MAX_COMMENT,
  MAX_TAGS,
  MAX_HANDLE,
  MAX_DISPLAY_NAME,
  MAX_BIO,
  MAX_AVATAR_BYTES,
  RECORD_ID_RE,
  GOOGLE_TOKENINFO_URL,
  GOOGLE_USERINFO_URL,
  GITHUB_USER_URL,
  DEFAULTS,
  settings,
  plans,
  planFor,
  idList,
  readBody,
  queryOf,
  queryValue,
  formValue,
  clampText,
  clampMultiline,
  jsonArray,
  jsonObject,
  normalizeTags,
  authUser,
  optionalUser,
  authorOf,
  postOf,
  commentOf,
  VISIBLE,
  scoreOf,
  decorate,
  searchTextOf,
  writeTagColumns,
  toggle,
  upsertAccount,
  sessionAnswer,
  MAX_EMAIL,
  normalizeEmail,
  findUserByEmail,
  googleHostsEmail,
  emailProven,
  mailDownSeconds,
  markMailDown,
  mailServerUnusable,
  noteMailTime,
  waitAsLongAsAMail,
  emailDoorOpen,
  emailCodeHash,
  ipHash,
  knowsRealIPs,
  countEmailCodes,
  secondsUntilOlderThan,
  signInWithEmail,
  findRecord,
  bump,
  freeHandle,
  fetchAvatar,
  countSince,
  SHARE_SLUG_RE,
  newShareSlug,
  projectBySlug,
  ownedProject,
  projectAssets,
  cloudBytesForUser,
  cloudRoomForUser,
  roomAllowed,
  roomKept,
  CLOUD_ROOM_MS,
  cloudProjectOf,
  serveStoredFile,
};
