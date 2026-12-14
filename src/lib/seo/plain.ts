// Every finding the SEO view can show, in everyday words: what's wrong, why
// it matters and what to do. The checks' own messages are written for SEO
// people; these are for someone who makes app screenshots. The checks'
// wording stays one click away ("Details"), and the AI gets both.

import { PAGE_CHECKS, SECURITY_CHECKS, severityFor, type FindingId, type PageCheckId, type SecurityCheckId, type Severity } from './checks';
import type { CheckArea } from './types';

export interface PlainFinding {
  area: CheckArea;
  title: string;
  why: string;
  fix: string;
}

/** The page checks and the security check, by their id in checks/pageChecks.ts. */
const PAGE: Record<FindingId, PlainFinding> = {
  'missing-title': {
    area: 'onpage',
    title: 'This page has no title',
    why: "Google may use a heading or other text as the link in search results",
    fix: 'Set a page title that names your app and what it does, like "Pebble Notes for shared lists"',
  },
  'title-too-long': {
    area: 'onpage',
    title: "The title is longer than 60 characters",
    why: 'People may see only the first part in search results',
    fix: "Put the most useful words first and aim for 60 characters or fewer",
  },
  'title-too-short': {
    area: 'onpage',
    title: 'The title is shorter than 30 characters',
    why: "A name alone may leave people unsure what the page offers",
    fix: 'Add a few words about the page, like "How to share lists in Pebble Notes"',
  },
  'missing-meta-description': {
    area: 'onpage',
    title: 'This page has no description for Google',
    why: "Google may pick text from the page that misses the main point",
    fix: "Write one or two sentences, 120 to 160 characters in total, about what people can do on this page",
  },
  'meta-description-too-long': {
    area: 'onpage',
    title: "The description is longer than 160 characters",
    why: 'Google may cut off the part that tells people why to visit',
    fix: 'Start with the main point and aim for 160 characters or fewer',
  },
  'duplicate-meta-tags': {
    area: 'onpage',
    title: "This page repeats some search or sharing settings",
    why: 'Google and social apps may pick a different title, description or address than you intended',
    fix: 'Open Details to see which settings repeat and keep one copy of each',
  },
  'missing-h1': {
    area: 'onpage',
    title: 'This page has no main heading',
    why: 'A clear heading helps visitors know they landed on the right page',
    fix: 'Add a heading at the top and choose Heading 1 (H1) in your editor',
  },
  'multiple-h1': {
    area: 'onpage',
    title: 'This page has more than one main heading',
    why: "Several main headings can make the page harder to scan",
    fix: 'Keep the page name as Heading 1 and use Heading 2 for the sections below it',
  },
  'heading-level-skip': {
    area: 'onpage',
    title: 'The headings skip a level',
    why: "A jump from Heading 2 to Heading 4 can make the page harder to follow with a screen reader",
    fix: 'Use Heading 2 for sections and Heading 3 for sections inside them',
  },
  'missing-canonical': {
    area: 'technical',
    title: "This page has no preferred address",
    why: 'If several addresses open this page, Google may choose any of them for search results',
    fix: "Set the preferred address, also called the canonical URL, in your page settings",
  },
  'canonical-points-elsewhere': {
    area: 'technical',
    title: 'This page lists a different address for search results',
    why: 'Google may show the other address when people search for this page',
    fix: "If you want this address to appear, set it as the canonical URL",
  },
  'og-url-differs-from-canonical': {
    area: 'onpage',
    title: 'Sharing and search use different page addresses',
    why: 'People may land on a different page when they open a shared link',
    fix: "Set the sharing address (og:url) to match the preferred address (canonical URL)",
  },
  noindex: {
    area: 'technical',
    title: 'This page asks search engines to leave it out',
    why: "A setting on the page can keep it out of search results",
    fix: 'If you want people to find this page in search, turn off the setting that hides it (noindex)',
  },
  'noindex-header': {
    area: 'technical',
    title: 'Your host asks search engines to skip this page',
    why: 'The host sends a setting that can hide this page from search results',
    fix: 'If the page should appear in search, ask your host to remove the noindex setting',
  },
  nofollow: {
    area: 'technical',
    title: "This page asks search engines to skip its links",
    why: "Search engines may miss other pages that visitors reach through these links",
    fix: "If you want search engines to follow these links, remove the nofollow setting",
  },
  'meta-refresh-redirect': {
    area: 'technical',
    title: 'This page automatically sends visitors elsewhere',
    why: 'Visitors may briefly see the wrong page before the next one opens',
    fix: 'If the page moved permanently, ask your host to send visitors straight to the new address with a 301 redirect',
  },
  'hreflang-missing-self': {
    area: 'technical',
    title: 'The list of languages leaves out this page',
    why: "Google may have trouble matching visitors to the right version",
    fix: 'Add this page and its language to the list of translations (hreflang)',
  },
  'missing-doctype': {
    area: 'technical',
    title: "The page is missing its document type",
    why: "Browsers may use older layout rules that change how the page looks",
    fix: 'Ask your developer to put <!doctype html> at the start of the page code',
  },
  'missing-charset': {
    area: 'technical',
    title: "The page has no text format setting",
    why: 'Browsers may show symbols in place of letters like é or ü',
    fix: 'Ask your host to specify how browsers should read the text by setting the character encoding',
  },
  'charset-mismatch': {
    area: 'technical',
    title: 'The page and host use different text settings',
    why: 'Visitors may see strange symbols in place of letters',
    fix: 'Ask your host to use the same character encoding for the page and the server',
  },
  'missing-lang': {
    area: 'technical',
    title: "The page language is missing",
    why: 'Screen readers may pronounce the words in the wrong language',
    fix: 'Choose the language in your page settings or set the lang attribute in the page code',
  },
  'missing-viewport': {
    area: 'technical',
    title: "The page may look too small on phones",
    why: 'Phones may shrink the whole page to fit the screen, making text hard to read',
    fix: 'Enable a mobile layout in your site editor or ask your developer to add the viewport setting',
  },
  'uses-frames': {
    area: 'technical',
    title: 'This page displays other pages inside frames',
    why: "Search engines may associate the text inside a frame with another page",
    fix: 'Put the main text and links directly on this page',
  },
  'deprecated-html-tags': {
    area: 'technical',
    title: 'The page uses outdated formatting',
    why: 'Old formatting like <center> or <font> makes it harder to keep pages consistent',
    fix: 'Move those styles into your site theme or ask your developer to use CSS',
  },
  'placeholder-text': {
    area: 'content',
    title: 'Sample text is still visible',
    why: 'Visitors may see filler like "Lorem ipsum" where they expect an explanation',
    fix: 'Replace the sample text with information about your app or remove the unfinished section',
  },
  'images-missing-alt': {
    area: 'images',
    title: 'Some images have no text description',
    why: 'People using a screen reader may miss what the images show',
    fix: 'Add a short description in the alt text field, like "Three notes pinned to the top of the list"',
  },
  'control-images-missing-alt': {
    area: 'images',
    title: 'Some image buttons or links have no label',
    why: "People using a screen reader may have to guess what will happen when they select one",
    fix: 'Label each action in the image alt text, like "Open settings"',
  },
  'decorative-images-missing-alt': {
    area: 'images',
    title: "Some decorations may be read aloud",
    why: 'A screen reader may announce the image file name and interrupt the text',
    fix: 'Mark these images as decorative in your editor or set alt=""',
  },
  'images-missing-dimensions': {
    area: 'images',
    title: 'Some images have no width or height set',
    why: "Text and buttons may move as the images load",
    fix: 'Set both the width and height so the browser can leave room for each image',
  },
  'first-image-lazy-loaded': {
    area: 'images',
    title: 'The first image may load late',
    why: 'Visitors may see an empty space while they wait for the image',
    fix: 'If the image appears at the top of the page, turn off lazy loading for it',
  },
  'links-without-text': {
    area: 'onpage',
    title: 'Some links have no label',
    why: "People using screen readers may hear \"link\" without knowing where it goes",
    fix: 'Add text that names the destination or give the icon a label',
  },
  'generic-anchor-text': {
    area: 'onpage',
    title: 'Some links give no clue where they go',
    why: "Labels like \"click here\" are hard to understand outside the sentence",
    fix: 'Name the destination or action, like "Read the setup guide"',
  },
  'links-to-http': {
    area: 'technical',
    title: 'Some links open HTTP addresses',
    why: 'Browsers may warn visitors that the next page is not secure',
    fix: 'Use the HTTPS address for each link where available',
  },
  'mixed-content': {
    area: 'technical',
    title: 'This HTTPS page loads some files over HTTP',
    why: "Browsers may block those files, leaving images or parts of the page missing",
    fix: 'Use HTTPS for images, scripts and other files on this page',
  },
  'url-too-long': {
    area: 'technical',
    title: 'The page address is longer than 100 characters',
    why: 'Long addresses are harder to read and share',
    fix: 'Use a few words that describe the page and keep the old address working with a redirect',
  },
  'url-has-parameters': {
    area: 'technical',
    title: 'This address has extra options after a question mark',
    why: 'Google may find several addresses for the same page',
    fix: 'If they show the same content, choose one preferred address as the canonical URL',
  },
  'url-uppercase': {
    area: 'technical',
    title: 'The page address contains capital letters',
    why: 'Some sites treat /Notes and /notes as different pages',
    fix: 'Use lowercase letters consistently in links and keep the old address working',
  },
  'url-underscores': {
    area: 'technical',
    title: 'The page address uses underscores',
    why: 'Search engines may read words joined by underscores as a single word',
    fix: 'Separate words with hyphens when creating new page addresses',
  },
  'url-non-ascii': {
    area: 'technical',
    title: 'Some characters in the address may change when copied',
    why: "Some apps have trouble sharing addresses with accented letters or other scripts",
    fix: 'Keep the words in your language and ask your developer to encode special characters in links',
  },
  'url-double-slash': {
    area: 'technical',
    title: 'The address has an extra slash',
    why: 'A path like /notes//today may open a duplicate page or lead to an error',
    fix: 'Use one slash between parts of the path and update links to match',
  },
  'html-over-2mb': {
    area: 'technical',
    title: "The page code is larger than 2 MB",
    why: "Google may miss text near the end of the page code",
    fix: 'Ask your developer to move large scripts and data into separate files',
  },
  'deep-dom': {
    area: 'technical',
    title: "The page has many layers of layout",
    why: 'The browser may take longer to display content inside so many layers',
    fix: "Ask your developer to remove unnecessary containers around the content",
  },
  'wide-dom-node': {
    area: 'technical',
    title: 'One section has more than 60 items',
    why: 'A browser may take longer to arrange a large group of items',
    fix: 'Split a long list into smaller groups or separate pages',
  },
  'missing-open-graph': {
    area: 'onpage',
    title: 'Shared links have no preview title or image set',
    why: 'Social apps may pick an unrelated title or image when someone shares this page',
    fix: "Choose a title and an image in the social sharing settings for this page",
  },
  'missing-og-image': {
    area: 'onpage',
    title: 'Shared links have no preview image set',
    why: 'A social app may pick an unrelated image or show only text',
    fix: "Choose a screenshot or app icon in the social sharing settings for this page",
  },
  'invalid-jsonld': {
    area: 'schema',
    title: "Search engines may miss details on this page",
    why: 'An error in the page code makes some information unreadable to search engines',
    fix: "Use the Google Rich Results Test to find the error and ask your developer to fix it",
  },
  'title-not-reflected-in-content': {
    area: 'onpage',
    title: "The title may describe something else",
    why: 'Most of the key words in the title are missing from the page',
    fix: "Choose a title that matches what visitors can read or do here",
  },
  'description-not-reflected-in-content': {
    area: 'onpage',
    title: "The description may promise something the page lacks",
    why: "Visitors may arrive expecting information they cannot find",
    fix: 'Summarize what people can actually do or learn on this page',
  },
  'thin-content': {
    area: 'content',
    title: 'This page has fewer than 200 words',
    why: "A short page can work well if it answers the question that brought someone here",
    fix: "Check for missing details people need, like pricing or supported devices",
  },
  'ai-directive-text': {
    area: 'ai',
    title: 'Hidden text appears to give instructions to AI tools',
    why: "Someone may have added text that tries to influence how AI tools describe your site",
    fix: "Remove unwanted instructions listed in Details and check which plugin or template added them",
  },
};

/** Checks of the whole site that this app adds around the page checks. */
export const SITE_CHECKS = {
  'page-broken': { severity: 'High', area: 'technical', title: "This page could not open", why: 'Visitors and search engines may get an error when they follow this link', fix: 'Check the address and restore the page or update the links that lead to it' },
  'redirect-chain': { severity: 'Medium', area: 'technical', title: 'This link passes through several addresses', why: 'Each extra stop can make the page slower to open', fix: 'Update the link to go directly to the final address' },
  'blocked-for-google': { severity: 'Critical', area: 'technical', title: "Your site asks Google to skip this page", why: "A rule in robots.txt prevents Google from reading the page", fix: 'If Google should read this page, ask your site manager to allow it in robots.txt' },
  'duplicate-title': { severity: 'Medium', area: 'onpage', title: 'Several pages have the same title', why: 'People may have trouble telling these pages apart in search results', fix: 'Give each page a title that explains what makes it different' },
  'duplicate-description': { severity: 'Medium', area: 'onpage', title: 'Several pages have the same description', why: 'People may miss what makes each page useful when they compare search results', fix: 'Write a short summary of what visitors will find on each page' },
  'no-sitemap': { severity: 'Low', area: 'technical', title: 'No sitemap found for this site', why: 'A sitemap lists your pages and can help search engines find them', fix: 'Create a sitemap in your site editor and list its address in robots.txt' },
  'sitemap-unreadable': { severity: 'Medium', area: 'technical', title: "The sitemap could not be read", why: "Search engines may also have trouble using this list of pages", fix: "Check the file named in Details and create a fresh sitemap in your site editor" },
  'no-robots-txt': { severity: 'Low', area: 'technical', title: 'No robots.txt file found', why: "This optional file can tell search engines where to find your sitemap", fix: 'If you have a sitemap, add its address to a robots.txt file at the top level of your site' },
  'robots-in-folder': { severity: 'Low', area: 'technical', title: "Google only checks for robots.txt at the main site address", why: "A copy in a folder has no effect because Google looks at an address like example.com/robots.txt", fix: 'Move the file to the main address if you can, or submit your sitemap through Google Search Console' },
  'robots-server-error': { severity: 'Critical', area: 'technical', title: 'The site could not load robots.txt', why: 'Google may pause visits to the site while this file is unavailable', fix: 'Ask your host to restore access to /robots.txt' },
  'not-https': { severity: 'High', area: 'technical', title: "The site uses HTTP", why: 'Browsers may warn visitors that the connection is not secure', fix: 'Enable HTTPS in your hosting settings or ask your host to turn it on' },
  'ai-search-blocked': { severity: 'High', area: 'ai', title: "Some AI search tools can't read your site", why: "Rules in robots.txt ask these tools to skip your home page", fix: "If you want those tools to read the page, allow them in robots.txt" },
  'no-llms-txt': { severity: 'Low', area: 'ai', title: 'No llms.txt file found', why: "This optional file gives AI tools a short guide to your site", fix: 'If you want a guide, ask AI to draft one and save it at the top level of your site' },
  'llms-txt-invalid': { severity: 'Medium', area: 'ai', title: "The llms.txt guide has formatting errors", why: "AI tools may have trouble reading this guide to your site", fix: 'Correct the errors in Details or ask AI to draft a new guide' },
  'llms-txt-web-page': { severity: 'Medium', area: 'ai', title: 'The llms.txt address opens a web page', why: "AI tools may see a missing page message where they expect a plain text guide", fix: "Upload a plain text file named llms.txt or ask your host to return a 404 if you have no guide" },
  'not-server-rendered': { severity: 'High', area: 'ai', title: 'The home page shows almost no text without JavaScript', why: "Some search and AI tools may see a nearly empty page", fix: "Ask your developer to include the main text in the first version of the page the site sends" },
  'thin-without-javascript': { severity: 'Medium', area: 'ai', title: 'Much of the home page may depend on JavaScript', why: "Tools that skip scripts see fewer than 150 words", fix: "Ask your developer to include the main text directly in the page HTML" },
  'templated-metadata': { severity: 'Medium', area: 'onpage', title: 'Several descriptions follow the same pattern', why: "Repeating the title or the same closing line leaves less space to explain each page", fix: 'Give each page a summary that adds something useful to its title' },
  'copy-filler': { severity: 'Medium', area: 'content', title: 'Some phrases add little meaning', why: 'Phrases like "at the end of the day" can bury the point', fix: 'Read the examples in Details and remove anything that adds no information' },
  'copy-ai-phrasing': { severity: 'Medium', area: 'content', title: 'Some phrases sound like advertising', why: 'Phrases like "unlock the full potential" give visitors little idea what the app does', fix: 'Replace broad claims with a specific example of something people can do' },
  'copy-repetitive': { severity: 'Low', area: 'content', title: 'Some phrases repeat often', why: 'Visitors may have to read the same point several times', fix: 'Keep the clearest explanation and cut repeated wording' },
  'copy-low-density': { severity: 'Low', area: 'content', title: 'This page could use more specific details', why: 'Visitors may need more information to decide whether the app is right for them', fix: "Add relevant details such as the price, supported devices or available languages" },
  'no-structured-data': { severity: 'Low', area: 'schema', title: "The home page has no app details for search engines", why: "Search engines can use a separate summary in the page code to understand your app", fix: 'Ask your developer to add MobileApplication details with the app name, price and supported devices' },
  'app-details-incomplete': { severity: 'Low', area: 'schema', title: "The app details may be missing a price or category", why: "Search engines may have too little information to show extra details about your app", fix: "Ask your developer to add the missing price or category in the page code, using 0 for a free app" },
} as const satisfies Record<string, PlainFinding & { severity: Severity }>;

export type SiteCheckId = keyof typeof SITE_CHECKS;

export function isFindingId(id: string): id is FindingId {
  return Object.prototype.hasOwnProperty.call(PAGE, id);
}

/** The check's own message, for Details: a page check's or the security check's, null for the app's site checks. */
export function checkWording(id: string): string | null {
  if (Object.prototype.hasOwnProperty.call(PAGE_CHECKS, id)) return PAGE_CHECKS[id as PageCheckId][1];
  if (Object.prototype.hasOwnProperty.call(SECURITY_CHECKS, id)) return SECURITY_CHECKS[id as SecurityCheckId][1];
  return null;
}

export function isSiteCheckId(id: string): id is SiteCheckId {
  return Object.prototype.hasOwnProperty.call(SITE_CHECKS, id);
}

/** The words for a finding. An id this app doesn't know (a newer copy of the checks) gets plain fallback words. */
export function plainFinding(id: string): PlainFinding {
  if (isFindingId(id)) return PAGE[id];
  if (isSiteCheckId(id)) return SITE_CHECKS[id];
  return { area: 'technical', title: 'Review this page', why: 'Open Details to see what the check found', fix: 'Ask AI to explain the issue and suggest a fix' };
}

export function severityOf(id: string): Severity {
  if (isFindingId(id)) return severityFor(id);
  if (isSiteCheckId(id)) return SITE_CHECKS[id].severity;
  return 'Medium';
}

/** What each severity asks of the user, for badges and group headings. */
export const SEVERITY_WORDS: Record<Severity, string> = {
  Critical: 'Fix now',
  High: 'Important',
  Medium: 'Worth fixing',
  Low: 'Nice to have',
};

export const AREA_WORDS: Record<CheckArea, { title: string; hint: string }> = {
  technical: { title: 'Basics', hint: 'Can search engines open and read your pages?' },
  content: { title: 'Page text', hint: 'Does the text answer questions visitors may have?' },
  onpage: { title: 'Titles and links', hint: 'How your pages look in search results and shared links' },
  schema: { title: 'App details', hint: "App information that search engines can read directly from the page code" },
  speed: { title: 'Page speed', hint: "How quickly the page loads on a phone according to Google PageSpeed" },
  ai: { title: 'AI search', hint: 'Which AI tools can read your site' },
  images: { title: 'Pictures', hint: 'Whether images have descriptions and space to load' },
};

/** The order areas show in. */
export const AREAS: CheckArea[] = ['technical', 'onpage', 'content', 'images', 'schema', 'ai', 'speed'];
