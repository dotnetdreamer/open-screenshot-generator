// Copied from github.com/dotnetdreamer/claude-seo osg/checks/images.ts at ebcd27810b39.
// Change it there and run npm run sync:seo-checks. Edits here are lost on the next sync.

// Which pictures on a page are content, which are decorative and which belong
// to a button or link, and whether a control has a name of its own: the parts
// of scripts/parse_html.py that page_checks.py imports (select_image_src,
// classify_image, control_has_own_label, control_image_has_accessible_name).
// Python's names are kept in the comments so a change upstream is easy to
// find here.

import { attr, attrText, descendants, find, findAll, hasAttr, strings, type HtmlElement } from './html';
import { PY_DIGIT, PY_END, PY_SPACE, PY_SPACE_CHARS, PY_WORD, PyError, pyAsciiDigits, pyIgnoreCase, pyLower, pyLstrip, pyRound, pyRstrip, pySplit, pyStrip } from './py';
import { PyUrlError, pyUrljoin, pyUrlparse } from './url';

/** id to element, the first element with each id (page_checks.py builds it for the checks below). */
export type IdMap = ReadonlyMap<string, HtmlElement>;

/** page_checks.py's id_map: each id, stripped, to the first element that has it. */
export function pageIdMap(doc: HtmlElement): IdMap {
  const idMap = new Map<string, HtmlElement>();
  for (const el of descendants(doc)) {
    if (!hasAttr(el, 'id')) continue;
    const id = attr(el, 'id');
    if (id && !idMap.has(id)) idMap.set(id, el);
  }
  return idMap;
}

// --- Where a picture really comes from (select_image_src) ----------------

const LAZY_SRC_ATTRS = ['data-perfmatters-src', 'data-ewww-src', 'data-src', 'data-lazy-src', 'data-original', 'data-full-url'];
const LAZY_SRCSET_ATTRS = ['data-perfmatters-srcset', 'data-srcset', 'data-lazy-srcset'];
const PLACEHOLDER_SCHEMES = ['data:', 'blob:', 'about:'];
const MAX_SRCSET_CANDIDATES = 10;
const MAX_SRCSET_CHARS = 8192;
const MAX_URL_CHARS = 2048;
const MAX_DESCRIPTOR_CHARS = 20;

function codePoints(text: string): string[] {
  return Array.from(text);
}

function startsWithAny(text: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => text.startsWith(prefix));
}

/** Python's str.split(None, 1): the first word and the rest after the space that follows it. */
function splitOnce(text: string): string[] {
  const list = codePoints(pyLstrip(text));
  if (!list.length) return [];
  let end = 0;
  while (end < list.length && pyStrip(list[end]) !== '') end++;
  const rest = pyLstrip(list.slice(end).join(''));
  return rest ? [list.slice(0, end).join(''), rest] : [list.slice(0, end).join('')];
}

/** _parse_srcset: (url, descriptor) pairs, the URL read to the next space before any comma is looked at. */
function parseSrcset(value: string): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  let remaining = codePoints(value).slice(0, MAX_SRCSET_CHARS).join('');
  while (pairs.length < MAX_SRCSET_CANDIDATES * 5) {
    remaining = pyLstrip(remaining, ' ,\t\r\n\f');
    if (!remaining) break;
    const pieces = splitOnce(remaining);
    // A run of Python's other spaces (a vertical tab, U+00A0) splits into nothing, and pieces[0] raises.
    if (!pieces.length) throw new PyError('IndexError', 'list index out of range');
    const token = pieces[0];
    const rest = pieces[1] ?? '';
    if (token.endsWith(',')) {
      pairs.push([pyRstrip(token, ','), '']);
      remaining = rest;
    } else {
      const comma = rest.indexOf(',');
      const descriptor = comma < 0 ? rest : rest.slice(0, comma);
      remaining = comma < 0 ? '' : rest.slice(comma + 1);
      pairs.push([token, pyStrip(descriptor)]);
    }
  }
  return pairs;
}

/** _resolve_candidate_url: the address read against the page, or null when it's empty, too long, broken or not a web address. */
function resolveCandidateUrl(baseUrl: string | null, value: string): string | null {
  const text = pyStrip(value);
  if (!text || codePoints(text).length > MAX_URL_CHARS) return null;
  let full: string;
  let scheme: string;
  try {
    full = baseUrl ? pyUrljoin(baseUrl, text) : text;
    scheme = pyLower(pyUrlparse(full).scheme);
  } catch (error) {
    if (error instanceof PyUrlError) return null;
    throw error;
  }
  return scheme === 'http' || scheme === 'https' || scheme === '' ? full : null;
}

/** _image_sources: the real address when src isn't it, or null. */
function resolvedSource(img: HtmlElement, baseUrl: string | null, src: string): string | null {
  const candidates: string[] = [];
  let fromLazySrcset = false;
  for (const name of [...LAZY_SRCSET_ATTRS, 'srcset']) {
    for (const [url] of parseSrcset(attrText(img, name))) {
      const full = resolveCandidateUrl(baseUrl, url);
      if (full && candidates.length < MAX_SRCSET_CANDIDATES) candidates.push(full);
    }
    if (candidates.length) {
      fromLazySrcset = name !== 'srcset';
      break;
    }
  }
  const rawSrc = pyLower(pyStrip(attrText(img, 'src')));
  const srcIsPlaceholder = !rawSrc || startsWithAny(rawSrc, PLACEHOLDER_SCHEMES);
  let resolved: string | null = null;
  for (const name of LAZY_SRC_ATTRS) {
    resolved = resolveCandidateUrl(baseUrl, attrText(img, name));
    if (resolved) break;
  }
  if (!resolved && candidates.length && (fromLazySrcset || srcIsPlaceholder)) resolved = candidates[candidates.length - 1];
  if (resolved === src) resolved = null;
  return resolved;
}

/**
 * select_image_src: the address a picture really loads, looking past lazy
 * loaders' placeholders, or its data: URI when it has no web address, or ""
 * when it has neither.
 */
export function selectImageSrc(img: HtmlElement, baseUrl: string | null = null): string {
  const rawSrc = pyStrip(attrText(img, 'src'));
  let src = rawSrc;
  if (baseUrl && rawSrc) {
    try {
      src = pyUrljoin(baseUrl, rawSrc);
    } catch (error) {
      if (!(error instanceof PyUrlError)) throw error;
      src = rawSrc;
    }
  }
  const resolved = resolvedSource(img, baseUrl, src);
  if (resolved) return resolved;
  const rawLower = pyLower(rawSrc);
  if (!rawSrc || startsWithAny(rawLower, [...PLACEHOLDER_SCHEMES, 'javascript:'])) return rawLower.startsWith('data:') ? rawSrc : '';
  return src;
}

// --- Content, control or decorative (classify_image) ---------------------

export const DECORATIVE_MAX_DIMENSION = 48;

const ATTR_PX = new RegExp(`^${PY_SPACE}*(${PY_DIGIT}+(?:\\.${PY_DIGIT}+)?)${PY_SPACE}*(?:${pyIgnoreCase('px')})?${PY_SPACE}*${PY_END}`, 'u');
const styleSide = (side: string) =>
  new RegExp(`(?:^|;)${PY_SPACE}*${pyIgnoreCase(side)}${PY_SPACE}*:${PY_SPACE}*(${PY_DIGIT}+(?:\\.${PY_DIGIT}+)?)${pyIgnoreCase('px')}(?!${PY_WORD})`, 'u');
const STYLE_WIDTH_PX = styleSide('width');
const STYLE_HEIGHT_PX = styleSide('height');

const TRACKING_PIXEL_HOSTS = ['connect.facebook.net', 'google-analytics.com', 'doubleclick.net', 'bat.bing.com', 'ct.pinterest.com',
  'px.ads.linkedin.com', 'analytics.twitter.com', 'pixel.quantserve.com', 'sb.scorecardresearch.com', 'tr.snapchat.com',
  'analytics.tiktok.com', 'pixel.wp.com'];
const TRACKING_PIXEL_HOST_PATHS: Array<[string, string]> = [
  ['facebook.com', '/tr'],
  ['googleadservices.com', '/pagead/conversion'],
  ['googleadservices.com', '/pagead/viewthroughconversion'],
  ['t.co', '/i/adsct'],
  ['mc.yandex.ru', '/watch'],
];
const TRACKING_PIXEL_BASENAME = new RegExp(
  `^(?:${['1x1', 'spacer', 'blank', 'pixel', 'clear', 'trans', 'transparent', 'beacon', 'track', 'tracking'].map(pyIgnoreCase).join('|')})\\.(?:${['gif', 'png', 'webp', 'svg'].map(pyIgnoreCase).join('|')})${PY_END}`,
  'u'
);
const DATA_URI_1X1_GIF_PREFIX = 'data:image/gif;base64,r0lgodlhaqab';

const CONTENT_PATH_SEGMENTS = new Set(['product', 'products', 'catalog', 'catalogue', 'item', 'items', 'article', 'articles', 'blog', 'post',
  'posts', 'news', 'photo', 'photos', 'gallery', 'uploads', 'editorial', 'hero', 'banner', 'banners', 'screenshot', 'screenshots',
  'diagram', 'diagrams', 'chart', 'charts', 'illustration', 'illustrations']);
const CONTENT_FILENAME_TOKENS = new Set(['screenshot', 'screenshots', 'diagram', 'diagrams', 'chart', 'charts', 'illustration',
  'illustrations', 'photo', 'hero', 'banner', 'product', 'mockup']);
const UI_PATH_SEGMENTS = new Set(['icon', 'icons', 'sprite', 'sprites', 'badge', 'badges', 'glyph', 'glyphs', 'emoji', 'emojis', 'bullets',
  'tooltip', 'tooltips']);
const UI_FILENAME_TOKENS = new Set(['icon', 'icons', 'ico', 'sprite', 'sprites', 'badge', 'badges', 'chevron', 'caret', 'spinner', 'loader',
  'checkmark', 'tooltip', 'bullet', 'divider', 'spacer']);
const UI_CLASS_TOKENS = new Set(['icon', 'icons', 'ico', 'sprite', 'badge', 'tooltip', 'glyph', 'emoji', 'chevron', 'caret', 'spinner',
  'loader', 'tracker', 'tracking', 'decorative', 'ornament', 'divider', 'spacer']);
const INTERACTIVE_CONTROL_TAGS = new Set(['button', 'summary', 'label']);
// WAI-ARIA 1.2 widget roles that take their name from their content.
const INTERACTIVE_CONTROL_ROLES = new Set(['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'switch', 'checkbox',
  'radio', 'option', 'treeitem']);
const POPUP_BOUNDARY_ROLES = new Set(['tooltip', 'dialog', 'alertdialog']);
const ROLE_NAME_BOUNDARY_ROLES = new Set(['tooltip', 'dialog', 'alertdialog', 'menu', 'menubar', 'listbox', 'tablist', 'tree', 'grid',
  'tabpanel', 'region', 'article', 'group', 'combobox']);
const ROLE_NAME_BOUNDARY_TAGS = new Set(['main', 'section', 'article', 'aside', 'nav', 'header', 'footer', 'dialog', 'form', 'table', 'ul',
  'ol', 'dl']);
const LAYOUT_PRESENTATION_TAGS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'ul', 'ol', 'li', 'dl', 'dt', 'dd']);
const NON_RENDERED_LABEL_TAGS = new Set(['script', 'style', 'noscript', 'template', 'metadata', 'defs', 'desc']);
const INLINE_HIDDEN_STYLE = /(?:^|;)(?:display:none|visibility:hidden)(?:!important)?(?:;|$)/;
/** Reasons a decorative picture needs no alt="" (NON_ACTIONABLE_DECORATIVE_REASONS). */
export const NON_ACTIONABLE_DECORATIVE_REASONS: ReadonlySet<string> = new Set(['aria-hidden', 'role-presentation', 'hidden-control', 'tracking-pixel']);
const UI_CONTAINER_ROLES = new Set(['tooltip']);
const UI_CONTAINER_CLASS_TOKENS = new Set(['tooltip', 'tooltips', 'popover', 'badge', 'badges']);
const UI_CONTAINER_BOUNDARY_TAGS = new Set(['html', 'body', 'main', 'section', 'article', 'aside', 'nav', 'header', 'footer', 'dialog',
  'form', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'ul', 'ol', 'dl', 'figure']);
const UI_CONTAINER_BOUNDARY_ROLES = new Set(['main', 'region', 'article', 'navigation', 'banner', 'contentinfo', 'complementary', 'dialog',
  'alertdialog', 'document']);
const UI_CONTAINER_ATTRS = ['data-tooltip', 'data-tip', 'data-tippy-content'];
const TOKEN_SPLIT = new RegExp(`[${PY_SPACE_CHARS}_\\-.]+`, 'u');

const tagName = (el: HtmlElement): string => pyLower(el.name);
const stripLower = (value: string): string => pyLower(pyStrip(value));
const intersects = (set: ReadonlySet<string>, values: Iterable<string>): boolean => {
  for (const value of values) if (set.has(value)) return true;
  return false;
};

/** int(round(float(text))) for the digits a pattern above matched. */
function roundedPixels(digits: string): number {
  const value = Number(pyAsciiDigits(digits));
  if (!Number.isFinite(value)) throw new PyError('OverflowError', 'cannot convert float infinity to integer');
  return pyRound(value, 0);
}

/** _parse_px_value: a whole number of pixels from a width or height attribute, or null. */
function parsePxValue(raw: string): number | null {
  if (!raw) return null;
  const match = ATTR_PX.exec(raw);
  return match ? roundedPixels(match[1]) : null;
}

/** _parse_img_dimensions: (width, height) from the attributes, else from the inline style. */
function imageDimensions(img: HtmlElement): [number | null, number | null] {
  let width = parsePxValue(attrText(img, 'width'));
  let height = parsePxValue(attrText(img, 'height'));
  const style = attrText(img, 'style');
  if (style) {
    if (width === null) {
      const match = STYLE_WIDTH_PX.exec(style);
      if (match) width = roundedPixels(match[1]);
    }
    if (height === null) {
      const match = STYLE_HEIGHT_PX.exec(style);
      if (match) height = roundedPixels(match[1]);
    }
  }
  return [width, height];
}

/** _first_role_token. */
function firstRole(el: HtmlElement): string {
  return pySplit(pyLower(attrText(el, 'role')))[0] ?? '';
}

function hiddenStyle(el: HtmlElement): boolean {
  const style = pySplit(pyLower(attrText(el, 'style'))).join('');
  return Boolean(style) && INLINE_HIDDEN_STYLE.test(style);
}

/** _is_rendered_hidden: the element or one of its ancestors below `stopAt` isn't drawn. */
function isRenderedHidden(node: HtmlElement, stopAt: HtmlElement | null = null): boolean {
  for (let current: HtmlElement | null = node; current && current !== stopAt; current = current.parent) {
    if (NON_RENDERED_LABEL_TAGS.has(tagName(current)) || hasAttr(current, 'hidden') || hiddenStyle(current)) return true;
  }
  return false;
}

/** _is_hidden_from_at: the element or one of its ancestors below `stopAt` is hidden from assistive technology. */
function isHiddenFromAt(node: HtmlElement, stopAt: HtmlElement | null = null): boolean {
  for (let current: HtmlElement | null = node; current && current !== stopAt; current = current.parent) {
    if (NON_RENDERED_LABEL_TAGS.has(tagName(current)) || hasAttr(current, 'hidden')) return true;
    if (stripLower(attrText(current, 'aria-hidden')) === 'true') return true;
    if (hiddenStyle(current)) return true;
  }
  return false;
}

/** _visible_label_text: some text under `root` that nothing below it hides. */
function visibleLabelText(root: HtmlElement): boolean {
  for (const node of strings(root)) {
    if (!pyStrip(node.value)) continue;
    if (node.parent && isHiddenFromAt(node.parent, root)) continue;
    return true;
  }
  return false;
}

function svgTitleNames(svg: HtmlElement): boolean {
  const title = find(svg, 'title');
  return title !== null && !isHiddenFromAt(title, svg) && visibleLabelText(title);
}

/** _target_has_accessible_name: an aria-labelledby target gives a name. */
function targetHasAccessibleName(target: HtmlElement): boolean {
  const name = tagName(target);
  if (NON_RENDERED_LABEL_TAGS.has(name)) return false;
  if (pyStrip(attrText(target, 'aria-label'))) return true;
  if (name === 'img' && pyStrip(attrText(target, 'alt'))) return true;
  if (name === 'svg' && svgTitleNames(target)) return true;
  if (visibleLabelText(target)) return true;
  for (const img of findAll(target, 'img').slice(0, 10)) {
    if (isHiddenFromAt(img, target)) continue;
    if (pyStrip(attrText(img, 'alt')) || pyStrip(attrText(img, 'aria-label')) || pyStrip(attrText(img, 'title'))) return true;
  }
  for (const svg of findAll(target, 'svg').slice(0, 10)) {
    if (isHiddenFromAt(svg, target)) continue;
    if (pyStrip(attrText(svg, 'aria-label')) || pyStrip(attrText(svg, 'title'))) return true;
    if (svgTitleNames(svg)) return true;
  }
  return Boolean(pyStrip(attrText(target, 'title')));
}

/** _has_resolved_labelledby: aria-labelledby names an element that gives a name. */
function hasResolvedLabelledby(el: HtmlElement, idMap: IdMap): boolean {
  for (const id of pySplit(attrText(el, 'aria-labelledby')).slice(0, 10)) {
    const target = idMap.get(id);
    if (!target || target === el) continue;
    if (targetHasAccessibleName(target)) return true;
  }
  return false;
}

/** _element_has_own_label_attrs: an aria-label, an aria-labelledby that resolves, or a title. */
function hasOwnLabelAttrs(el: HtmlElement, idMap: IdMap): boolean {
  return Boolean(pyStrip(attrText(el, 'aria-label')) || hasResolvedLabelledby(el, idMap) || pyStrip(attrText(el, 'title')));
}

const TABINDEX = new RegExp(`^([+-]?)(${PY_DIGIT}(?:_?${PY_DIGIT})*)$`, 'u');

/** _has_nonnegative_tabindex: int(tabindex) >= 0, with Python's int(): any script's digits, a sign, single underscores. */
function hasNonnegativeTabindex(el: HtmlElement): boolean {
  const tabindex = pyStrip(attrText(el, 'tabindex'));
  if (!tabindex) return false;
  const match = TABINDEX.exec(tabindex);
  if (!match) return false;
  return match[1] !== '-' || /^[0_]*$/.test(pyAsciiDigits(match[2]));
}

/** _is_interactive_image: the picture is itself a control. */
function isInteractiveImage(img: HtmlElement): boolean {
  if (INTERACTIVE_CONTROL_ROLES.has(firstRole(img))) return true;
  if (hasAttr(img, 'onclick') || pyStrip(attrText(img, 'usemap'))) return true;
  return hasNonnegativeTabindex(img);
}

/** _explicit_decorative_reason: markup marks the picture decorative. */
function explicitDecorativeReason(img: HtmlElement, stopBefore: HtmlElement | null): string | null {
  let crossed = false;
  for (let node: HtmlElement | null = img; node; node = node.parent) {
    if (node === stopBefore) crossed = true;
    if (stripLower(attrText(node, 'aria-hidden')) === 'true') return 'aria-hidden';
    if (!crossed) {
      const roles = new Set(pySplit(pyLower(attrText(node, 'role'))));
      if ((roles.has('presentation') || roles.has('none')) && (node === img || !LAYOUT_PRESENTATION_TAGS.has(tagName(node)))) return 'role-presentation';
    }
  }
  return null;
}

/** urlparse(url).hostname, before Python lowers it (_hostinfo): after the last "@", inside brackets or before a ":". */
function rawHostname(netloc: string): string {
  const hostinfo = netloc.slice(netloc.lastIndexOf('@') + 1);
  const open = hostinfo.indexOf('[');
  if (open >= 0) {
    const bracketed = hostinfo.slice(open + 1);
    const close = bracketed.indexOf(']');
    return close >= 0 ? bracketed.slice(0, close) : bracketed;
  }
  const colon = hostinfo.indexOf(':');
  return colon >= 0 ? hostinfo.slice(0, colon) : hostinfo;
}

function parsedOrNull(url: string): { host: string; path: string } | null {
  try {
    const parts = pyUrlparse(url);
    return { host: pyLower(rawHostname(parts.netloc)), path: pyLower(parts.path) };
  } catch (error) {
    if (error instanceof PyUrlError) return null;
    throw error;
  }
}

const onHost = (host: string, tracker: string): boolean => host === tracker || host.endsWith(`.${tracker}`);

/** _is_tracking_pixel_url: a known analytics pixel, a 1x1 gif or a spacer file. */
function isTrackingPixelUrl(src: string): boolean {
  if (!src) return false;
  if (pyLower(pyStrip(src)).startsWith(DATA_URI_1X1_GIF_PREFIX)) return true;
  const parsed = parsedOrNull(src);
  if (!parsed) return false;
  const { host, path } = parsed;
  if (host) {
    if (TRACKING_PIXEL_HOSTS.some((tracker) => onHost(host, tracker))) return true;
    if (TRACKING_PIXEL_HOST_PATHS.some(([tracker, prefix]) => onHost(host, tracker) && (path === prefix || path.startsWith(`${prefix}/`)))) return true;
  }
  const basename = path.slice(path.lastIndexOf('/') + 1);
  return Boolean(basename) && TRACKING_PIXEL_BASENAME.test(basename);
}

/** find_enclosing_control: the nearest button, link or other control around the picture. */
export function findEnclosingControl(img: HtmlElement): HtmlElement | null {
  let crossedRoleBoundary = false;
  for (let node = img.parent; node; node = node.parent) {
    const name = tagName(node);
    const role = firstRole(node);
    if (name === 'dialog' || POPUP_BOUNDARY_ROLES.has(role)) return null;
    if (INTERACTIVE_CONTROL_TAGS.has(name)) return node;
    if (name === 'a' && hasAttr(node, 'href')) return node;
    if (!crossedRoleBoundary && INTERACTIVE_CONTROL_ROLES.has(role)) return node;
    if (ROLE_NAME_BOUNDARY_TAGS.has(name) || ROLE_NAME_BOUNDARY_ROLES.has(role)) crossedRoleBoundary = true;
  }
  return null;
}

/** _is_nested_name_boundary: the node sits in a popup or another control below `stopAt`. */
function isNestedNameBoundary(node: HtmlElement, stopAt: HtmlElement, allowLabelField = false): boolean {
  let first = true;
  for (let current: HtmlElement | null = node; current && current !== stopAt; current = current.parent) {
    const name = tagName(current);
    const role = firstRole(current);
    if (name === 'dialog' || POPUP_BOUNDARY_ROLES.has(role)) return true;
    if (INTERACTIVE_CONTROL_TAGS.has(name)) return true;
    if (name === 'a' && hasAttr(current, 'href')) return true;
    if (name === 'input' || name === 'select' || name === 'textarea') {
      if (!(first && allowLabelField)) return true;
    } else if (INTERACTIVE_CONTROL_ROLES.has(role)) {
      return true;
    } else if (name === 'img' && hasNonnegativeTabindex(current)) {
      return true;
    }
    first = false;
  }
  return false;
}

const UNNAMED_FIELD_TYPES = new Set(['hidden', 'button', 'submit', 'reset', 'image']);

/** control_has_own_label: the control has a name that doesn't come from `targetImg`. */
export function controlHasOwnLabel(control: HtmlElement, targetImg: HtmlElement | null, idMap: IdMap): boolean {
  if (hasOwnLabelAttrs(control, idMap)) return true;
  for (const node of strings(control)) {
    if (!pyStrip(node.value)) continue;
    const parent = node.parent;
    // The return stays inside an if. Next 15.2's Turbopack takes a loop whose
    // body always ends in a return for the end of the function, and leaves the
    // imports used after it undefined.
    if (!parent || (!isHiddenFromAt(parent, control) && !isNestedNameBoundary(parent, control))) return true;
  }
  for (const other of findAll(control, 'img').slice(0, 20)) {
    if (other === targetImg) continue;
    if (isHiddenFromAt(other, control) || isNestedNameBoundary(other, control)) continue;
    if (pyStrip(attrText(other, 'alt')) || hasOwnLabelAttrs(other, idMap)) return true;
  }
  for (const svg of findAll(control, 'svg').slice(0, 10)) {
    if (isHiddenFromAt(svg, control) || isNestedNameBoundary(svg, control)) continue;
    if (hasOwnLabelAttrs(svg, idMap)) return true;
    if (svgTitleNames(svg)) return true;
  }
  if (tagName(control) === 'label') {
    for (const field of findAll(control, ['input', 'select', 'textarea']).slice(0, 10)) {
      if (isHiddenFromAt(field, control) || isNestedNameBoundary(field, control, true)) continue;
      if (UNNAMED_FIELD_TYPES.has(stripLower(attrText(field, 'type')))) continue;
      if (hasOwnLabelAttrs(field, idMap)) return true;
    }
  }
  return false;
}

/** control_image_has_accessible_name: a picture that is (or is in) a control gives it a name. */
export function controlImageHasAccessibleName(img: HtmlElement, idMap: IdMap): boolean {
  const stopAt = isInteractiveImage(img) ? img.parent : findEnclosingControl(img);
  if (isHiddenFromAt(img, stopAt)) return false;
  if (pyStrip(attrText(img, 'alt'))) return true;
  return hasOwnLabelAttrs(img, idMap);
}

/** _in_ui_container: the picture sits in a nearby tooltip, popover or badge. */
function inUiContainer(img: HtmlElement): boolean {
  let depth = 0;
  for (let node = img.parent; node && depth < 4; node = node.parent, depth++) {
    const name = tagName(node);
    const role = firstRole(node);
    if (UI_CONTAINER_BOUNDARY_TAGS.has(name) || UI_CONTAINER_BOUNDARY_ROLES.has(role)) return false;
    if (UI_CONTAINER_ROLES.has(role)) return true;
    if (depth < 2) {
      if (UI_CONTAINER_ATTRS.some((attribute) => hasAttr(node as HtmlElement, attribute))) return true;
      if (intersects(UI_CONTAINER_CLASS_TOKENS, pySplit(pyLower(attrText(node, 'class'))))) return true;
    }
  }
  return false;
}

function tokens(text: string): Set<string> {
  return new Set(text.split(TOKEN_SPLIT).filter(Boolean));
}

export type ImageClass = 'content' | 'control' | 'decorative';

/**
 * classify_image: ['content', null], ['control', reason] or
 * ['decorative', reason]. Markup that says decorative counts first, then
 * tracking pixels, then the picture's part in a control, then small sizes and
 * icon-like names, which never win over a large picture or one from a
 * content folder.
 */
export function classifyImage(img: HtmlElement, effectiveSrc: string, idMap: IdMap): [ImageClass, string | null] {
  const hasAlt = Boolean(pyStrip(attrText(img, 'alt')));
  const selfInteractive = isInteractiveImage(img);
  const control = selfInteractive ? null : findEnclosingControl(img);
  let controlLabeled = false;
  let controlHidden = false;
  if (selfInteractive) {
    controlLabeled = hasOwnLabelAttrs(img, idMap);
    controlHidden = isRenderedHidden(img) || (img.parent !== null && isHiddenFromAt(img.parent) && !hasNonnegativeTabindex(img));
  } else if (control) {
    controlLabeled = controlHasOwnLabel(control, img, idMap);
    controlHidden = isHiddenFromAt(control);
  }
  const inOrIsControl = selfInteractive || control !== null;

  const explicit = explicitDecorativeReason(img, selfInteractive ? img : control);
  if (explicit && !hasAlt && (!inOrIsControl || controlHidden || (control !== null && controlLabeled))) return ['decorative', explicit];

  const [width, height] = imageDimensions(img);
  const isLarge = (width !== null && width > DECORATIVE_MAX_DIMENSION) || (height !== null && height > DECORATIVE_MAX_DIMENSION);

  // 1. Tracking pixels. A tracker-like name never wins over a large size.
  if (!inOrIsControl) {
    if (width === 0 || height === 0) return ['decorative', 'tracking-pixel'];
    if (width !== null && height !== null && width <= 1 && height <= 1) return ['decorative', 'tracking-pixel'];
    if (!isLarge && isTrackingPixelUrl(effectiveSrc)) return ['decorative', 'tracking-pixel'];
  }

  let pathSegments = new Set<string>();
  let filenameTokens = new Set<string>();
  if (effectiveSrc && !pyLower(pyStrip(effectiveSrc)).startsWith('data:')) {
    const path = parsedOrNull(effectiveSrc)?.path ?? '';
    const parts = path.split('/').filter(Boolean);
    if (parts.length) {
      pathSegments = new Set(parts.slice(0, -1));
      const last = parts[parts.length - 1];
      const dot = last.lastIndexOf('.');
      filenameTokens = tokens(dot < 0 ? last : last.slice(0, dot));
    }
  }
  const hasContentPath = intersects(CONTENT_PATH_SEGMENTS, pathSegments);
  const hasContentFilename = intersects(CONTENT_FILENAME_TOKENS, filenameTokens);

  // 2. A picture that is or sits in a control works as part of it, unless the control has its own name and alt="".
  if (inOrIsControl) {
    if (controlHidden && !hasAlt) return ['decorative', 'hidden-control'];
    if (selfInteractive) {
      if (hasAlt && !isHiddenFromAt(img, img.parent) && (isLarge || hasContentPath)) return ['content', null];
      return ['control', 'interactive-control'];
    }
    if (hasAttr(img, 'alt') && !hasAlt) {
      if (controlLabeled) return !isLarge && !hasContentPath ? ['decorative', 'labeled-control-empty-alt'] : ['content', null];
      return ['control', 'interactive-control'];
    }
    if ((isLarge || hasContentPath) && (!hasAttr(img, 'alt') || controlLabeled || !isHiddenFromAt(img, control))) return ['content', null];
    return ['control', 'interactive-control'];
  }

  // 3. Small sizes (48 pixels or less) are icons and badges, unless the picture comes from a content folder.
  if (!hasContentPath) {
    if (width !== null && height !== null) {
      if (width <= DECORATIVE_MAX_DIMENSION && height <= DECORATIVE_MAX_DIMENSION) return ['decorative', 'small-dimensions'];
    } else if ((width !== null && width <= DECORATIVE_MAX_DIMENSION) || (height !== null && height <= DECORATIVE_MAX_DIMENSION)) {
      return ['decorative', 'small-dimensions'];
    }
  }

  // 4. Icon-like folders, file names, classes and ids, and 5. tooltips and badges around it.
  if (!isLarge && !hasContentPath && !hasContentFilename) {
    if (intersects(UI_PATH_SEGMENTS, pathSegments) || intersects(UI_FILENAME_TOKENS, filenameTokens)) return ['decorative', 'ui-pattern'];
    const own = tokens(pyLower(`${attrText(img, 'class')} ${attrText(img, 'id')}`));
    if (intersects(UI_CLASS_TOKENS, own)) return ['decorative', 'ui-pattern'];
    if (inUiContainer(img)) return ['decorative', 'ui-container'];
  }
  return ['content', null];
}
