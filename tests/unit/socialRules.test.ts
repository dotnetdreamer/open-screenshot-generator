// Social: how each network counts a caption, wall-clock time in a zone, the
// runs of a repeating post, Auto-schedule's next free time, the tries a send
// gets, the post checks, Bulk tools' CSV and caption template, and the
// analytics maths.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countText, findHashtags, findLinks, findMentions, graphemes, splitIntoThread, utf8Length, youtubeTagsLength } from '@/lib/social/counting';
import { addDays, dayKey, fromZoned, startOfWeek, zoneOffset, zoned } from '@/lib/social/tz';
import {
  MAX_TRIES,
  describeRepeat,
  followUpTimes,
  heldMinutes,
  isTooLate,
  minuteKey,
  nextFreeTimes,
  nextRun,
  nextTryAt,
  plugCheckTimes,
  repeatRuns,
  resumeRepeat,
  tidySlots,
} from '@/lib/social/schedule';
import { communityIdFromUrl, sendingNetworks, takesPost, validatePost, type MediaInfo } from '@/lib/social/validate';
import { applyTemplate, fillTemplate, matchRows, parseCsv, readBulkCsv, readDate, readPlatforms, readTime, rowTime } from '@/lib/social/bulk';
import { bestTimes, median, rankPosts, series, totals } from '@/lib/social/insights';
import type { PostStat, SocialAccount, SocialPost } from '@/lib/social/types';

const AMS = 'Europe/Amsterdam';
const NY = 'America/New_York';

test('X counts a link as 23, an emoji and a CJK character as 2, Latin as 1', () => {
  assert.equal(countText('hello', 'x'), 5);
  assert.equal(countText('https://example.com/a/very/long/path?with=query&and=more', 'x'), 23);
  assert.equal(countText('Check example.com now', 'x'), 6 + 23 + 4);
  assert.equal(countText('日本', 'x'), 4);
  assert.equal(countText('👍', 'x'), 2);
  assert.equal(countText('👨‍👩‍👧', 'x'), 2, 'a family emoji is one emoji');
  assert.equal(countText('é', 'x'), 1, 'normalised first');
  assert.equal(countText('me@example.com', 'x'), 14, 'an email address is not a link');
  assert.equal(countText('see https://x.com.', 'x'), 4 + 23 + 1, 'the full stop after a link is not part of it');
  assert.equal(countText('a'.repeat(280), 'x'), 280);
});

test('Bluesky counts what a person sees, Threads counts an emoji by its bytes', () => {
  assert.equal(countText('👨‍👩‍👧', 'graphemes'), 1);
  assert.equal(countText('🇳🇱', 'graphemes'), 1);
  assert.equal(countText('abc', 'graphemes'), 3);
  assert.equal(graphemes('a🇳🇱b').length, 3);
  assert.equal(countText('hi 👍', 'threads'), 3 + 4);
  assert.equal(countText('hello', 'threads'), 5);
});

test('bytes, code points and UTF-16 length', () => {
  assert.equal(utf8Length('a'), 1);
  assert.equal(utf8Length('é'), 2);
  assert.equal(utf8Length('👍'), 4);
  assert.equal(countText('👍', 'utf16'), 2);
  assert.equal(countText('👍', 'codepoints'), 1);
});

test('hashtags, mentions and links are found where people write them', () => {
  assert.deepEqual(findHashtags('#one #two and #3 #four_five a#b'), ['one', 'two', 'four_five']);
  assert.deepEqual(findHashtags('Ünïcode #straße'), ['straße']);
  assert.deepEqual(findMentions('@alice and @bob.smith. me@mail.com'), ['alice', 'bob.smith']);
  assert.deepEqual(
    findLinks('go to https://a.io/x, then b.com and not c.notatld').map((link) => link.url),
    ['https://a.io/x', 'b.com']
  );
});

test('YouTube counts tags with commas between them and quotes round tags with spaces', () => {
  assert.equal(youtubeTagsLength(['one', 'two words']), 3 + 11 + 1);
  assert.equal(youtubeTagsLength([]), 0);
  assert.equal(youtubeTagsLength([' ', 'a']), 1);
});

test('a long text splits into thread parts that each fit', () => {
  const sentence = 'This sentence is about forty characters. ';
  const text = sentence.repeat(20).trim();
  const parts = splitIntoThread(text, 280, 'x');
  assert.ok(parts.length >= 3);
  for (const part of parts) assert.ok(countText(part, 'x') <= 280, `part fits: ${countText(part, 'x')}`);
  assert.equal(parts.join(' ').replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
  const word = 'x'.repeat(700);
  const cut = splitIntoThread(word, 300, 'graphemes');
  assert.ok(cut.every((part) => part.length <= 300));
  assert.equal(cut.join(''), word);
  assert.deepEqual(splitIntoThread('short', 300, 'graphemes'), ['short']);
});

test('a thread keeps sentences of one paragraph on one line, and paragraphs apart', () => {
  const sentence = 'Sentence number one is here and it is long enough.';
  const paragraph = Array.from({ length: 4 }, () => sentence).join(' ');
  const parts = splitIntoThread(`${paragraph}\n\nA second paragraph.`, 120, 'graphemes');
  assert.ok(parts.length >= 2);
  // Two sentences of the first paragraph share a part, joined by a space, never a blank line.
  assert.equal(parts[0], `${sentence} ${sentence}`);
  assert.ok(parts.every((part) => countText(part, 'graphemes') <= 120));
  assert.ok(parts[parts.length - 1].endsWith('A second paragraph.'));
  // An email address is no link, and a link right after a word isn't either.
  assert.deepEqual(findLinks('mail me@pebble.app or visit pebble.app/help.').map((link) => link.url), ['pebble.app/help']);
});

test('wall-clock time in a zone, across the clocks going forward and back', () => {
  // 29 March 2026: Amsterdam goes from 02:00 CET to 03:00 CEST.
  const before = zoned(Date.UTC(2026, 2, 29, 0, 30), AMS);
  assert.deepEqual([before.hour, before.minute, before.weekday], [1, 30, 0]);
  assert.equal(zoneOffset(Date.UTC(2026, 0, 10, 12), AMS), 60);
  assert.equal(zoneOffset(Date.UTC(2026, 6, 10, 12), AMS), 120);
  assert.equal(fromZoned({ year: 2026, month: 7, day: 10, hour: 9, minute: 0 }, AMS), Date.UTC(2026, 6, 10, 7, 0));
  // 02:30 doesn't exist that night: it comes out an hour later.
  assert.equal(fromZoned({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, AMS), Date.UTC(2026, 2, 29, 1, 30));
  // 25 October 2026: 02:30 happens twice; the first one is taken.
  assert.equal(fromZoned({ year: 2026, month: 10, day: 25, hour: 2, minute: 30 }, AMS), Date.UTC(2026, 9, 25, 0, 30));
  assert.equal(dayKey(Date.UTC(2026, 0, 1, 4, 0), NY), '2025-12-31');
  // A day later on the wall clock across the change is 23 hours.
  const saturday = fromZoned({ year: 2026, month: 3, day: 28, hour: 9, minute: 0 }, AMS);
  assert.equal(addDays(saturday, 1, AMS) - saturday, 23 * 3600_000);
  const wednesday = fromZoned({ year: 2026, month: 11, day: 25, hour: 15, minute: 0 }, AMS);
  assert.equal(startOfWeek(wednesday, AMS, 1), fromZoned({ year: 2026, month: 11, day: 23, hour: 0, minute: 0 }, AMS));
  assert.equal(startOfWeek(wednesday, AMS, 0), fromZoned({ year: 2026, month: 11, day: 22, hour: 0, minute: 0 }, AMS));
});

const baseRule = { paused: false, skipped: [] as number[] };

test('a daily repeat stays at 09:00 on the wall clock across the change', () => {
  const at = fromZoned({ year: 2026, month: 3, day: 27, hour: 9, minute: 0 }, AMS);
  // One of these days is 23 hours long, so four and a half days hold five runs.
  const runs = repeatRuns({ at, timeZone: AMS, repeat: { ...baseRule, every: 'day', interval: 1 } }, at, at + 4.5 * 86_400_000);
  assert.equal(runs.length, 5);
  for (const run of runs) assert.equal(zoned(run.at, AMS).hour, 9);
});

test('every weekday leaves out Saturday and Sunday; every 2 weeks steps 14 days', () => {
  const friday = fromZoned({ year: 2026, month: 11, day: 27, hour: 8, minute: 15 }, AMS);
  const runs = repeatRuns({ at: friday, timeZone: AMS, repeat: { ...baseRule, every: 'weekday', interval: 1 } }, friday, friday + 6 * 86_400_000);
  assert.deepEqual(
    runs.map((run) => zoned(run.at, AMS).weekday),
    [5, 1, 2, 3, 4]
  );
  const fortnight = repeatRuns({ at: friday, timeZone: AMS, repeat: { ...baseRule, every: 'week', interval: 2 } }, friday, friday + 40 * 86_400_000);
  assert.deepEqual(
    fortnight.map((run) => dayKey(run.at, AMS)),
    ['2026-11-27', '2026-12-11', '2026-12-25']
  );
  assert.equal(describeRepeat({ every: 'week', interval: 2 }), 'Every 2 weeks');
  assert.equal(describeRepeat({ every: 'weekday', interval: 3 }), 'Every weekday');
});

test('a monthly repeat on the 31st falls on the last day of a shorter month', () => {
  const at = fromZoned({ year: 2026, month: 1, day: 31, hour: 10, minute: 0 }, AMS);
  const runs = repeatRuns({ at, timeZone: AMS, repeat: { ...baseRule, every: 'month', interval: 1 } }, at, at + 100 * 86_400_000);
  assert.deepEqual(
    runs.map((run) => dayKey(run.at, AMS)),
    ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']
  );
});

test('skipped runs, a paused series and an ended one', () => {
  const at = fromZoned({ year: 2026, month: 12, day: 1, hour: 9, minute: 0 }, AMS);
  const day = 86_400_000;
  const post = { at, timeZone: AMS, repeat: { every: 'day' as const, interval: 1, paused: false, skipped: [at + day] } };
  const runs = repeatRuns(post, at, at + 3 * day);
  assert.deepEqual(
    runs.map((run) => run.skipped),
    [false, true, false, false]
  );
  assert.equal(nextRun(post, at + 1), at + 2 * day, 'the skipped run is passed over');
  const paused = { ...post, repeat: { ...post.repeat, paused: true, pausedAt: at + 2 * day } };
  assert.deepEqual(
    repeatRuns(paused, at, at + 3 * day).map((run) => run.paused),
    [false, false, true, true]
  );
  const resumed = resumeRepeat(paused, at + 3 * day + 3600_000)!;
  assert.equal(resumed.paused, false);
  assert.ok(resumed.skipped.includes(at + 2 * day) && resumed.skipped.includes(at + 3 * day), 'runs due while paused stay skipped');
  const ended = { ...post, repeat: { ...post.repeat, endedAt: at + 2 * day } };
  assert.equal(repeatRuns(ended, at, at + 10 * day).length, 2);
  assert.equal(nextRun({ at, timeZone: AMS, repeat: null }, at + 1), null);
});

test('next free time: a minute ahead at least, a held minute is passed over, two months at most', () => {
  const slots = [
    { day: 1, minute: 18 * 60 },
    { day: 3, minute: 18 * 60 },
    { day: 5, minute: 18 * 60 },
  ];
  const monday = (hour: number, minute: number, second = 0) => fromZoned({ year: 2026, month: 11, day: 30, hour, minute }, AMS) + second * 1000;
  const mondaySix = fromZoned({ year: 2026, month: 11, day: 30, hour: 18, minute: 0 }, AMS);
  assert.deepEqual(nextFreeTimes(slots, new Set(), monday(17, 58), AMS), [mondaySix]);
  const wednesdaySix = fromZoned({ year: 2026, month: 12, day: 2, hour: 18, minute: 0 }, AMS);
  assert.deepEqual(nextFreeTimes(slots, new Set(), monday(17, 59, 30), AMS), [wednesdaySix], 'less than a minute away');
  assert.deepEqual(nextFreeTimes(slots, new Set([minuteKey(mondaySix)]), monday(12, 0), AMS), [wednesdaySix], 'held');
  const three = nextFreeTimes(slots, new Set(), monday(12, 0), AMS, 3);
  assert.equal(new Set(three).size, 3);
  assert.deepEqual(
    three.map((at) => zoned(at, AMS).weekday),
    [1, 3, 5]
  );
  const many = nextFreeTimes(slots, new Set(), monday(12, 0), AMS, 500);
  assert.ok(many.length > 20 && many.length < 30, `about two months of slots: ${many.length}`);
  assert.ok(many[many.length - 1] <= monday(12, 0) + 63 * 86_400_000);
  assert.deepEqual(nextFreeTimes([], new Set(), monday(12, 0), AMS), []);
});

test('posts with a time of their own hold their minutes; drafts hold nothing', () => {
  const at = fromZoned({ year: 2026, month: 12, day: 1, hour: 9, minute: 0 }, AMS);
  const posts = [
    { id: 'a', state: 'scheduled' as const, at, timeZone: AMS, repeat: null },
    { id: 'b', state: 'draft' as const, at: at + 3600_000, timeZone: AMS, repeat: null },
    { id: 'c', state: 'scheduled' as const, at: at + 7200_000, timeZone: AMS, repeat: { every: 'day' as const, interval: 1, paused: false, skipped: [] } },
  ];
  const held = heldMinutes(posts, at, at + 3 * 86_400_000);
  assert.ok(held.has(minuteKey(at)));
  assert.ok(!held.has(minuteKey(at + 3600_000)));
  assert.ok(held.has(minuteKey(at + 7200_000 + 86_400_000)), 'a repeat run');
  assert.ok(!heldMinutes(posts, at, at + 1000, 'a').has(minuteKey(at)), 'the post being moved holds nothing');
});

test('four tries over about forty minutes, the late rule, follow-ups and plug checks', () => {
  const t = 1_000_000;
  assert.equal(MAX_TRIES, 4);
  assert.equal(nextTryAt(1, t), t + 5 * 60_000);
  assert.equal(nextTryAt(2, t), t + 10 * 60_000);
  assert.equal(nextTryAt(3, t), t + 25 * 60_000);
  assert.equal(nextTryAt(4, t), null);
  assert.equal(isTooLate(t, t + 24 * 3600_000), false);
  assert.equal(isTooLate(t, t + 24 * 3600_000 + 1), true);
  assert.deepEqual(followUpTimes(t, [{ delay: 0 }, { delay: 30 }, { delay: 5000 }]), [t, t + 30 * 60_000, t + 30 * 60_000 + 24 * 3600_000]);
  assert.deepEqual(plugCheckTimes(t), [t + 6 * 3600_000, t + 12 * 3600_000, t + 18 * 3600_000]);
});

test('Auto-schedule keeps each time once, in order, 70 at most', () => {
  const slots = tidySlots([
    { day: 3, minute: 600 },
    { day: 1, minute: 600 },
    { day: 3, minute: 600 },
    { day: 8, minute: 2000 },
  ]);
  assert.deepEqual(slots, [
    { day: 1, minute: 600 },
    { day: 1, minute: 1439 },
    { day: 3, minute: 600 },
  ]);
  const lots = Array.from({ length: 100 }, (_, index) => ({ day: index % 7, minute: index }));
  assert.equal(tidySlots(lots).length, 70);
});

function account(network: SocialAccount['network'], extra: Partial<SocialAccount> = {}): SocialAccount {
  return { id: `${network}-1`, workspaceId: 'w', network, remoteId: '1', handle: 'me', name: 'Me', details: {}, status: 'ok', connectedAt: 0, ...extra };
}

function post(extra: Partial<SocialPost> = {}): SocialPost {
  return {
    id: 'p',
    workspaceId: 'w',
    state: 'scheduled',
    at: 2_000_000_000_000,
    timeZone: AMS,
    timing: 'set',
    kind: 'post',
    accountIds: [],
    caption: 'Hello',
    media: [],
    networks: {},
    followUps: [],
    repeat: null,
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  };
}

const media = new Map<string, MediaInfo>([
  ['tall', { id: 'tall', name: 'tall.jpg', kind: 'image', type: 'image/jpeg', size: 100_000, width: 1000, height: 2000 }],
  ['square', { id: 'square', name: 'square.jpg', kind: 'image', type: 'image/jpeg', size: 100_000, width: 1000, height: 1000 }],
  ['clip', { id: 'clip', name: 'clip.mp4', kind: 'video', type: 'video/mp4', size: 5_000_000, width: 1080, height: 1920, duration: 200_000 }],
]);

const context = (accounts: SocialAccount[], extra: Partial<Parameters<typeof validatePost>[1]> = {}) => ({ accounts, media, now: 1_900_000_000_000, desktop: true, publicMedia: true, scheduling: true, ...extra });

test('the post checks: caption length per network, left-out networks, stories', () => {
  const long = post({ caption: 'a'.repeat(281) });
  const issues = validatePost(long, context([account('x'), account('bluesky')]));
  assert.ok(issues.some((issue) => issue.code === 'too-long' && issue.network === 'x' && issue.message === 'The caption is 1 character too long for X'));
  assert.ok(!issues.some((issue) => issue.code === 'too-long' && issue.network === 'bluesky'), 'Bluesky takes 300');
  assert.ok(validatePost(post({ caption: 'a'.repeat(301) }), context([account('bluesky')])).some((issue) => issue.code === 'too-long' && issue.network === 'bluesky'));
  assert.ok(!validatePost(long, context([account('x', { premium: true })])).some((issue) => issue.code === 'too-long'), 'X Premium takes longer posts');

  const words = validatePost(post(), context([account('instagram'), account('x')]));
  assert.deepEqual(
    words.filter((issue) => issue.level === 'left-out').map((issue) => issue.message),
    ['Instagram needs a picture or a video']
  );
  assert.deepEqual(sendingNetworks(words, ['instagram', 'x']), ['x']);

  const story = validatePost(post({ kind: 'story', media: [{ mediaId: 'tall' }, { mediaId: 'square' }] }), context([account('instagram'), account('x')]));
  assert.ok(story.some((issue) => issue.level === 'left-out' && issue.network === 'x'));
  assert.ok(story.some((issue) => issue.code === 'story-count' && issue.network === 'instagram'));
  assert.equal(takesPost('youtube', 'post', ['image']), 'YouTube only takes videos');
});

test('the post checks: media, settings, follow-ups, the web build', () => {
  const tall = validatePost(post({ media: [{ mediaId: 'tall' }] }), context([account('instagram')]));
  assert.ok(tall.some((issue) => issue.code === 'aspect'), 'a 1:2 picture is too tall for the Instagram feed');
  const clip = validatePost(post({ media: [{ mediaId: 'clip' }] }), context([account('instagram'), account('youtube'), account('tiktok')]));
  assert.ok(clip.some((issue) => issue.code === 'video-long' && issue.network === 'instagram'), 'over 3 minutes');
  assert.ok(clip.some((issue) => issue.code === 'yt-title'));
  assert.ok(clip.some((issue) => issue.code === 'tt-privacy'));
  assert.ok(!clip.some((issue) => issue.code === 'yt-short'), 'over 3 minutes is not a Short');
  const tags = validatePost(post({ caption: '#a #b #c #d #e #f', media: [{ mediaId: 'square' }] }), context([account('instagram')]));
  assert.ok(tags.some((issue) => issue.code === 'hashtags-shown' && issue.level === 'warning'));
  const web = validatePost(post(), context([account('x'), account('bluesky')], { desktop: false }));
  assert.deepEqual(
    web.filter((issue) => issue.code === 'desktop-only').map((issue) => issue.network),
    ['x']
  );
  const thread = validatePost(post({ followUps: [{ id: 'f', text: 'b'.repeat(301), delay: 0, media: [] }] }), context([account('bluesky'), account('threads'), account('linkedin')]));
  assert.ok(thread.some((issue) => issue.code === 'follow-up-long' && issue.network === 'bluesky'));
  assert.ok(thread.some((issue) => issue.code === 'follow-ups-skip' && issue.network === 'threads'));
  assert.ok(!thread.some((issue) => issue.code === 'follow-up-long' && issue.network === 'linkedin'), 'LinkedIn comments take 1,250');
  const draft = validatePost(post({ state: 'draft', caption: '' }), context([], { scheduling: false }));
  assert.equal(draft.filter((issue) => issue.level === 'error').length, 0, 'a draft can be empty');
  assert.equal(communityIdFromUrl('https://x.com/i/communities/1493446837214187523'), '1493446837214187523');
  assert.equal(communityIdFromUrl('https://x.com/someone'), null);
});

test('CSV: quotes round line breaks, semicolons, aliases for networks', () => {
  assert.deepEqual(parseCsv('file,caption\na.mp4,"Line one\nLine ""two"""\n'), [
    ['file', 'caption'],
    ['a.mp4', 'Line one\nLine "two"'],
  ]);
  assert.deepEqual(parseCsv('file;caption\r\nb.jpg;Hi\r\n'), [
    ['file', 'caption'],
    ['b.jpg', 'Hi'],
  ]);
  const read = readBulkCsv('File,Caption,Date,Time,Platforms\nclip.mp4,Hello,2026-12-31,6pm,"ig, twitter"\n,no name,,,\nshot.png,,,,myspace\n');
  assert.equal(read.rows.length, 2);
  assert.deepEqual(read.rows[0].platforms, ['instagram', 'x']);
  assert.equal(read.problems.length, 2);
  assert.deepEqual(readBulkCsv('caption\nhi').problems, ['The CSV needs a column called file with each file name']);
  const matched = matchRows(read.rows, ['CLIP.mp4', 'shot.jpeg', 'other.mov']);
  assert.equal(matched.get('CLIP.mp4')?.caption, 'Hello');
  assert.equal(matched.get('shot.jpeg')?.file, 'shot.png', 'matched by name without the extension');
  assert.equal(matched.has('other.mov'), false);
  assert.deepEqual(readPlatforms('YouTube TikTok and Bluesky').networks, ['youtube', 'tiktok', 'bluesky']);
});

test('CSV dates and times, and the caption template', () => {
  assert.deepEqual(readDate('2026-12-31'), { year: 2026, month: 12, day: 31 });
  assert.deepEqual(readDate('31/12/2026'), { year: 2026, month: 12, day: 31 });
  assert.deepEqual(readDate('1.2.2027'), { year: 2027, month: 2, day: 1 });
  assert.equal(readDate('2026-02-30'), null);
  assert.equal(readTime('18:00'), 1080);
  assert.equal(readTime('6pm'), 1080);
  assert.equal(readTime('6:30 PM'), 1110);
  assert.equal(readTime('12am'), 0);
  assert.equal(readTime('0930'), 570);
  assert.equal(readTime('25:00'), null);
  assert.equal(rowTime({ date: '2026-12-31', time: '18:00' }, AMS, 600), fromZoned({ year: 2026, month: 12, day: 31, hour: 18, minute: 0 }, AMS));
  assert.equal(rowTime({ date: '2026-12-31' }, AMS, 600), fromZoned({ year: 2026, month: 12, day: 31, hour: 10, minute: 0 }, AMS));
  assert.equal(rowTime({ time: '18:00' }, AMS, 600), null);
  assert.equal(fillTemplate('Part {n}: {name} on {date} {other}', { name: 'demo', n: 2, date: 'Dec 31' }), 'Part 2: demo on Dec 31 {other}');
  assert.equal(applyTemplate('Mine', '#tags', 'append'), 'Mine\n\n#tags');
  assert.equal(applyTemplate('Mine', '#tags', 'replace'), '#tags');
  assert.equal(applyTemplate('', '#tags', 'append'), '#tags');
});

function stat(postedAt: number, extra: Partial<PostStat> = {}): PostStat {
  return { key: `a|${postedAt}`, accountId: 'a', workspaceId: 'w', network: 'youtube', remoteId: String(postedAt), text: '', postedAt, fetchedAt: postedAt, ...extra };
}

test('best times rank by the middle post, hours with two posts first; posts against the average', () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  const now = fromZoned({ year: 2026, month: 11, day: 28, hour: 12, minute: 0 }, AMS);
  const at = (day: number, hour: number) => fromZoned({ year: 2026, month: 11, day, hour, minute: 10 }, AMS);
  const stats = [
    // Mondays 18:00, two posts, middle 150.
    stat(at(16, 18), { views: 100 }),
    stat(at(23, 18), { views: 200 }),
    // One huge Tuesday 09:00 post on its own.
    stat(at(17, 9), { views: 10_000 }),
    // Too old.
    stat(at(16, 18) - 200 * 86_400_000, { views: 1_000_000 }),
  ];
  const best = bestTimes(stats, AMS, now);
  assert.deepEqual(
    best.map((time) => [time.weekday, time.hour, time.posts, time.median]),
    [
      [1, 18, 2, 150],
      [2, 9, 1, 10_000],
    ]
  );
  const ranked = rankPosts(stats.slice(0, 3));
  assert.equal(ranked[0].stat.views, 10_000);
  assert.ok(Math.abs(ranked[0].times - 10_000 / ((100 + 200 + 10_000) / 3)) < 1e-9);
  const sum = totals(stats, at(16, 0), now);
  assert.equal(sum.posts, 3);
  assert.equal(sum.views, 10_300);
  const midnight = (day: number) => fromZoned({ year: 2026, month: 11, day, hour: 0, minute: 0 }, AMS);
  const days = series(stats, 'views', 'day', midnight(16), midnight(19), AMS, 1);
  assert.deepEqual(
    days.map((point) => point.value),
    [100, 10_000, 0]
  );
  assert.equal(days[0].at, midnight(16), 'a bucket starts at its own midnight');
  assert.equal(series(stats, 'views', 'day', at(16, 0), midnight(19), AMS, 1)[0].at, midnight(16));
});
