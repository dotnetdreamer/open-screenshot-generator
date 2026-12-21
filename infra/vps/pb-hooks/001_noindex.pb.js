/// <reference path="../pb-data/types.d.ts" />

/**
 * Keeps pb.openscrgen.app out of Google.
 *
 * Nothing on this host is meant to be found by search: it is the JSON API, the
 * pictures behind Discover posts, the operator dashboard at /dash/ and
 * PocketBase's own admin login at /_/. In December 2026 Search Console listed
 * /_/ under "Duplicate without user-selected canonical", so Google had crawled
 * it and was weighing whether to show it.
 *
 * The answer is an `X-Robots-Tag: noindex` header on every response, the
 * header form of a robots meta tag, because most of what this host serves is
 * not HTML and cannot carry the tag. It is set before the route runs, so it
 * reaches PocketBase's built-in routes (the admin UI, /api/files, /api/health)
 * as well as the ones in this folder.
 *
 * There is deliberately no robots.txt that disallows the host. Google has to
 * fetch a page to read its noindex, and a page it may not fetch can stay in
 * the index as a bare address for as long as something links to it.
 */
routerUse((e) => {
  e.response.header().set('X-Robots-Tag', 'noindex, nofollow');
  return e.next();
});
