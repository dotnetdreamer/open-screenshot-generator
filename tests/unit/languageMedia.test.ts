// What describes a frame's media goes with the media. A language with a
// screenshot or a recording of its own keeps its own size, length and trim,
// whatever the edit scope, so a French picture never redescribes the English
// screenshot, and an English replacement never redescribes the French one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ArtboardElement, ArtboardState, DeviceFrameElementProps, ProjectLocalization, VideoDeviceElementProps } from '@/types/artboard';
import { keepLanguageMediaDetails, projectArtboards, unprojectArtboards, withoutLanguageField } from '@/lib/i18n/project';
import { applyLocaleOverride, resetLocaleOverrides } from '@/lib/mcp/localeTools';

const LOCALIZATION: ProjectLocalization = { baseLocale: 'en-US', locales: [{ code: 'fr-FR' }] };
const ENGLISH = '/data/projects/english-screen.png';

const PHONE = {
  id: 'phone',
  type: 'device',
  deviceType: 'iphone-17-pro-max',
  position: { x: 100, y: 400 },
  size: { width: 1100, height: 2390 },
  rotation: 0,
  scale: 1,
  screenshotSrc: ENGLISH,
  naturalScreenshotWidth: 1206,
  naturalScreenshotHeight: 2622,
} as DeviceFrameElementProps;

const CLIP = {
  id: 'clip',
  type: 'video-device',
  deviceType: 'iphone-17-pro-max',
  position: { x: 100, y: 400 },
  size: { width: 1100, height: 2390 },
  rotation: 0,
  scale: 1,
  mediaId: 'media_en',
  naturalVideoWidth: 1080,
  naturalVideoHeight: 2400,
  durationSeconds: 30,
  trimStart: 2,
  trimEnd: 9,
  keepAudio: true,
} as VideoDeviceElementProps;

function design(element: ArtboardElement = PHONE, extra: Partial<ArtboardState> = {}): ArtboardState[] {
  return [
    {
      id: 'b1',
      name: 'Screen 1',
      position: { x: 0, y: 0 },
      size: { width: 1206, height: 2622 },
      elements: [element],
      backgroundColor: '#ffffff',
      localization: LOCALIZATION,
      ...extra,
    } as ArtboardState,
  ];
}

const shown = <T extends ArtboardElement>(boards: ArtboardState[], locale: string | null) => projectArtboards(boards, locale)[0].elements[0] as T;
const sizeOf = (el: DeviceFrameElementProps) => [el.naturalScreenshotWidth, el.naturalScreenshotHeight];
const clipOf = (el: VideoDeviceElementProps) => [el.mediaId, el.naturalVideoWidth, el.naturalVideoHeight, el.durationSeconds, el.trimStart, el.trimEnd, el.keepAudio];

/** The French view with the element changed by `edit`, put back as an edit made in French. */
function editInFrench(boards: ArtboardState[], edit: Record<string, unknown>, autoDetach: boolean) {
  const view = projectArtboards(boards, 'fr-FR');
  const edited = view.map((board) => ({ ...board, elements: board.elements.map((el) => ({ ...el, ...edit }) as ArtboardElement) }));
  return unprojectArtboards(boards, 'fr-FR', edited, { autoDetach });
}

/** The base element changed by `edit`, as an edit made in the base language. */
const editBase = (boards: ArtboardState[], edit: Record<string, unknown>) =>
  boards.map((board) => ({ ...board, elements: board.elements.map((el) => ({ ...el, ...edit }) as ArtboardElement) }));

test('a screenshot put in for one language keeps its size there, whatever the edit scope', () => {
  for (const autoDetach of [false, true]) {
    const next = editInFrench(design(), { screenshotSrc: 'asset:french', naturalScreenshotWidth: 1440, naturalScreenshotHeight: 1440 }, autoDetach);
    assert.deepEqual(sizeOf(shown(next, 'fr-FR')), [1440, 1440], `French shows its own size (autoDetach ${autoDetach})`);
    assert.equal(shown<DeviceFrameElementProps>(next, 'fr-FR').screenshotSrc, 'asset:french');
    const english = shown<DeviceFrameElementProps>(next, null);
    assert.equal(english.screenshotSrc, ENGLISH);
    assert.deepEqual(sizeOf(english), [1206, 2622], `English keeps its size (autoDetach ${autoDetach})`);
  }
});

test('a language screenshot holds its size even when it equals the base size, so an English replacement leaves it', () => {
  const french = editInFrench(design(), { screenshotSrc: 'asset:french', naturalScreenshotWidth: 1206, naturalScreenshotHeight: 2622 }, false);
  assert.deepEqual(french[0].localized?.['fr-FR']?.phone?.detached?.slice().sort(), ['naturalScreenshotHeight', 'naturalScreenshotWidth']);
  const english = editBase(french, { screenshotSrc: 'asset:english', naturalScreenshotWidth: 1440, naturalScreenshotHeight: 1440 });
  assert.deepEqual(sizeOf(shown(english, 'fr-FR')), [1206, 2622]);
  assert.deepEqual(sizeOf(shown(english, null)), [1440, 1440]);
});

test('handed back to the base screenshot, a language takes the base size again', () => {
  const french = editInFrench(design(), { screenshotSrc: 'asset:french', naturalScreenshotWidth: 1440, naturalScreenshotHeight: 1440 }, false);
  const back = editInFrench(french, { screenshotSrc: ENGLISH, naturalScreenshotWidth: 1440, naturalScreenshotHeight: 1440 }, false);
  assert.equal(back[0].localized?.['fr-FR']?.phone, undefined, 'nothing is left for French');
  assert.deepEqual(sizeOf(shown(back, 'fr-FR')), [1206, 2622]);
  assert.deepEqual(sizeOf(shown(back, null)), [1206, 2622]);
});

test('a language screenshot stored without a size keeps the one it was shown with when the base size changes', () => {
  // As a project from before sizes were kept per language has it.
  const before = design(PHONE, { localized: { 'fr-FR': { phone: { screenshotSrc: 'asset:french' } } } });
  const after = editBase(before, { screenshotSrc: 'asset:english', naturalScreenshotWidth: 1440, naturalScreenshotHeight: 1440 });
  const kept = keepLanguageMediaDetails(before, after);
  assert.deepEqual(sizeOf(shown(kept, 'fr-FR')), [1206, 2622]);
  assert.deepEqual(sizeOf(shown(kept, null)), [1440, 1440]);
  // Nothing to keep: no language screenshot, or no change.
  const plain = design();
  const plainAfter = editBase(plain, { naturalScreenshotWidth: 1440 });
  assert.equal(keepLanguageMediaDetails(plain, plainAfter), plainAfter);
  assert.equal(keepLanguageMediaDetails(before, before), before);
  // An unknown size is kept as unknown, not taken from the new screenshot.
  const unknown = editBase(before, { naturalScreenshotWidth: undefined, naturalScreenshotHeight: undefined });
  const unknownAfter = editBase(unknown, { naturalScreenshotWidth: 1440, naturalScreenshotHeight: 1440 });
  assert.deepEqual(sizeOf(shown(keepLanguageMediaDetails(unknown, unknownAfter), 'fr-FR')), [undefined, undefined]);
});

test('a recording put in for one language keeps its size, length, trim and sound there, whatever the edit scope', () => {
  const french = { mediaId: 'media_fr', naturalVideoWidth: 1179, naturalVideoHeight: 2556, durationSeconds: 12, trimStart: undefined, trimEnd: undefined, keepAudio: false };
  for (const autoDetach of [false, true]) {
    const next = editInFrench(design(CLIP), french, autoDetach);
    assert.deepEqual(clipOf(shown(next, 'fr-FR')), ['media_fr', 1179, 2556, 12, undefined, undefined, false], `French (autoDetach ${autoDetach})`);
    assert.deepEqual(clipOf(shown(next, null)), ['media_en', 1080, 2400, 30, 2, 9, true], `English (autoDetach ${autoDetach})`);
  }
  // The same length as English's, then English gets a 20 second clip, trimmed.
  const sameLength = editInFrench(design(CLIP), { ...french, durationSeconds: 30 }, true);
  const english = editBase(sameLength, { mediaId: 'media_en2', durationSeconds: 20, trimStart: 10, trimEnd: 19 });
  assert.deepEqual(clipOf(shown(english, 'fr-FR')), ['media_fr', 1179, 2556, 30, undefined, undefined, false]);
});

test('a language recording stored without its length keeps the one it was shown with when English changes', () => {
  const before = design(CLIP, { localized: { 'fr-FR': { clip: { mediaId: 'media_fr' } } } });
  const after = editBase(before, { mediaId: 'media_en2', durationSeconds: 20, trimStart: 10, trimEnd: 19 });
  const kept = keepLanguageMediaDetails(before, after);
  assert.deepEqual(clipOf(shown(kept, 'fr-FR')), ['media_fr', 1080, 2400, 30, 2, 9, true]);
  assert.deepEqual(clipOf(shown(kept, null)), ['media_en2', 1080, 2400, 20, 10, 19, true]);
});

test('the design tools keep a language screenshot or recording with what describes it, and take both back together', () => {
  // With the size given (an uploaded asset's), and without one.
  const given = applyLocaleOverride(design(), {
    elementId: 'phone',
    locale: 'fr-FR',
    props: { screenshotSrc: 'asset:french', naturalScreenshotWidth: 1440, naturalScreenshotHeight: 1440 },
  });
  assert.ok(!('error' in given));
  assert.deepEqual(sizeOf(shown(given.artboards, 'fr-FR')), [1440, 1440]);
  assert.deepEqual(sizeOf(shown(given.artboards, null)), [1206, 2622]);
  // A size that could not be told is unknown for the French picture, never the
  // English one's (set_locale_override reads it off the file when it can).
  const bare = applyLocaleOverride(design(), { elementId: 'phone', locale: 'fr-FR', props: { screenshotSrc: 'https://example.com/french.png' } });
  assert.ok(!('error' in bare));
  assert.deepEqual(bare.artboards[0].localized?.['fr-FR']?.phone?.detached?.slice().sort(), ['naturalScreenshotHeight', 'naturalScreenshotWidth']);
  assert.deepEqual(sizeOf(shown(bare.artboards, 'fr-FR')), [undefined, undefined]);
  assert.deepEqual(sizeOf(shown(bare.artboards, null)), [1206, 2622]);
  // Cleared, and reset by field: French shows the base screenshot at the base size.
  const cleared = applyLocaleOverride(given.artboards, { elementId: 'phone', locale: 'fr-FR', props: { screenshotSrc: null } });
  assert.ok(!('error' in cleared));
  assert.equal(cleared.artboards[0].localized?.['fr-FR']?.phone, undefined);
  const reset = resetLocaleOverrides(given.artboards, { locale: 'fr-FR', scope: 'element', elementId: 'phone', fields: ['screenshotSrc'] });
  assert.ok(!('error' in reset));
  assert.equal(reset.artboards[0].localized?.['fr-FR']?.phone, undefined);
  assert.deepEqual(sizeOf(shown(reset.artboards, 'fr-FR')), [1206, 2622]);
  // A recording the same way: none of the English clip's size, length or trim,
  // and the sound the frame was set to.
  const clip = applyLocaleOverride(design(CLIP), { elementId: 'clip', locale: 'fr-FR', props: { mediaId: 'media_fr' } });
  assert.ok(!('error' in clip));
  assert.deepEqual(clipOf(shown(clip.artboards, 'fr-FR')), ['media_fr', undefined, undefined, undefined, undefined, undefined, true]);
  const trimmed = editBase(clip.artboards, { mediaId: 'media_en2', durationSeconds: 20, trimStart: 10 });
  assert.deepEqual(clipOf(shown(trimmed, 'fr-FR')), ['media_fr', undefined, undefined, undefined, undefined, undefined, true]);
  const clipReset = resetLocaleOverrides(clip.artboards, { locale: 'fr-FR', scope: 'element', elementId: 'clip', fields: ['mediaId'] });
  assert.ok(!('error' in clipReset));
  assert.equal(clipReset.artboards[0].localized?.['fr-FR']?.clip, undefined);
});

test("a recording replaced for one language takes the new clip's own details, never the last clip's trim", () => {
  // French showing the English clip gets one of its own, with the size and
  // length set_locale_override reads off the stored recording.
  const first = applyLocaleOverride(design(CLIP), {
    elementId: 'clip',
    locale: 'fr-FR',
    props: { mediaId: 'media_fr', naturalVideoWidth: 1179, naturalVideoHeight: 2556, durationSeconds: 12 },
  });
  assert.ok(!('error' in first));
  assert.deepEqual(clipOf(shown(first.artboards, 'fr-FR')), ['media_fr', 1179, 2556, 12, undefined, undefined, true]);
  // French trims its clip and turns the sound off, then replaces the clip.
  const trimmed = applyLocaleOverride(first.artboards, { elementId: 'clip', locale: 'fr-FR', props: { trimStart: 1, trimEnd: 5, keepAudio: false } });
  assert.ok(!('error' in trimmed));
  assert.deepEqual(clipOf(shown(trimmed.artboards, 'fr-FR')), ['media_fr', 1179, 2556, 12, 1, 5, false]);
  const replaced = applyLocaleOverride(trimmed.artboards, {
    elementId: 'clip',
    locale: 'fr-FR',
    props: { mediaId: 'media_fr2', naturalVideoWidth: 886, naturalVideoHeight: 1920, durationSeconds: 8 },
  });
  assert.ok(!('error' in replaced));
  // No trim, and the sound as the frame was set: like the frame's own upload.
  assert.deepEqual(clipOf(shown(replaced.artboards, 'fr-FR')), ['media_fr2', 886, 1920, 8, undefined, undefined, false]);
  assert.deepEqual(clipOf(shown(replaced.artboards, null)), ['media_en', 1080, 2400, 30, 2, 9, true]);
  // The same clip again changes nothing it holds.
  const again = applyLocaleOverride(replaced.artboards, { elementId: 'clip', locale: 'fr-FR', props: { mediaId: 'media_fr2' } });
  assert.ok(!('error' in again));
  assert.equal(again.artboards, replaced.artboards);
});

test('taking back a recording a language never had keeps the trim and sound it set for itself', () => {
  // French shows the English clip, with a trim and sound of its own.
  const own = applyLocaleOverride(design(CLIP), { elementId: 'clip', locale: 'fr-FR', props: { trimStart: 4, trimEnd: 7, keepAudio: false } });
  assert.ok(!('error' in own));
  const french = ['media_en', 1080, 2400, 30, 4, 7, false];
  assert.deepEqual(clipOf(shown(own.artboards, 'fr-FR')), french);
  // The design tools' reset by field, and clearing the field.
  const reset = resetLocaleOverrides(own.artboards, { locale: 'fr-FR', scope: 'element', elementId: 'clip', fields: ['mediaId'] });
  assert.ok(!('error' in reset));
  assert.deepEqual(clipOf(shown(reset.artboards, 'fr-FR')), french);
  assert.equal(reset.result.fields, 0);
  const cleared = applyLocaleOverride(own.artboards, { elementId: 'clip', locale: 'fr-FR', props: { mediaId: null } });
  assert.ok(!('error' in cleared));
  assert.deepEqual(clipOf(shown(cleared.artboards, 'fr-FR')), french);
  // The Properties panel's reset chip has nothing to take.
  const row = own.artboards[0].localized?.['fr-FR']?.clip;
  assert.equal(withoutLanguageField(row, 'mediaId'), row);

  // A size French set on the English screenshot stays the same way.
  const sized = applyLocaleOverride(design(), { elementId: 'phone', locale: 'fr-FR', props: { naturalScreenshotWidth: 1179 } });
  assert.ok(!('error' in sized));
  const shotReset = resetLocaleOverrides(sized.artboards, { locale: 'fr-FR', scope: 'element', elementId: 'phone', fields: ['screenshotSrc'] });
  assert.ok(!('error' in shotReset));
  assert.deepEqual(sizeOf(shown(shotReset.artboards, 'fr-FR')), [1179, 2622]);

  // With a recording of its own, the recording and all it holds go back together.
  const ownClip = applyLocaleOverride(own.artboards, { elementId: 'clip', locale: 'fr-FR', props: { mediaId: 'media_fr', durationSeconds: 12 } });
  assert.ok(!('error' in ownClip));
  const ownRow = ownClip.artboards[0].localized?.['fr-FR']?.clip;
  assert.equal(withoutLanguageField(ownRow, 'mediaId'), undefined);
  const back = resetLocaleOverrides(ownClip.artboards, { locale: 'fr-FR', scope: 'element', elementId: 'clip', fields: ['mediaId'] });
  assert.ok(!('error' in back));
  assert.equal(back.artboards[0].localized?.['fr-FR']?.clip, undefined);
  assert.deepEqual(clipOf(shown(back.artboards, 'fr-FR')), ['media_en', 1080, 2400, 30, 2, 9, true]);
});

test("a language's own trim of the base recording gives way where a new recording leaves nothing of it to play", async () => {
  const { artboardTimeline } = await import('@/lib/video/timeline');
  const { analyzeArtboardForVideo } = await import('@/lib/video/videoExport');
  // English replaces its 30 second clip with a 15 second one, the way an
  // upload does: the new clip starts with no trim.
  const upload = { mediaId: 'media_en2', naturalVideoWidth: 886, naturalVideoHeight: 1920, durationSeconds: 15, trimStart: undefined, trimEnd: undefined };
  const swap = (boards: ArtboardState[]) => keepLanguageMediaDetails(boards, editBase(boards, upload));
  const frenchFor = (props: Record<string, unknown>) => {
    const own = applyLocaleOverride(design(CLIP), { elementId: 'clip', locale: 'fr-FR', props });
    assert.ok(!('error' in own));
    return own.artboards;
  };
  const length = async (boards: ArtboardState[]) => {
    const view = projectArtboards(boards, 'fr-FR')[0];
    return [artboardTimeline(view).contentEndSeconds, (await analyzeArtboardForVideo(view)).contentEndSeconds];
  };

  // French plays the last 15 seconds of the English clip: none of the new
  // clip is in that, so French plays the new clip whole, as English does.
  const last = swap(frenchFor({ trimStart: 15, trimEnd: 30 }));
  assert.deepEqual(clipOf(shown(last, 'fr-FR')), ['media_en2', 886, 1920, 15, undefined, undefined, true]);
  assert.equal(last[0].localized?.['fr-FR']?.clip, undefined);
  assert.deepEqual(await length(last), [15, 15]);

  // Only the trim goes: the sound French set for itself stays.
  const late = swap(frenchFor({ trimStart: 20, trimEnd: 28, keepAudio: false }));
  assert.deepEqual(clipOf(shown(late, 'fr-FR')), ['media_en2', 886, 1920, 15, undefined, undefined, false]);

  // A trim with some of the new clip in it stays. It plays to the end of the
  // clip, so the preview is as long as the 10 seconds that play.
  const part = swap(frenchFor({ trimStart: 5, trimEnd: 20 }));
  assert.deepEqual(clipOf(shown(part, 'fr-FR')), ['media_en2', 886, 1920, 15, 5, 20, true]);
  assert.deepEqual(await length(part), [10, 10]);

  // English trimming the clip it has, with no new recording, leaves French's trim alone.
  const own = frenchFor({ trimStart: 15, trimEnd: 30 });
  const shortened = keepLanguageMediaDetails(own, editBase(own, { trimEnd: 12 }));
  assert.deepEqual(clipOf(shown(shortened, 'fr-FR')), ['media_en', 1080, 2400, 30, 15, 30, true]);
});

test("a language's own end of the base recording holds where English moves its other end past it", async () => {
  const { artboardTimeline } = await import('@/lib/video/timeline');
  const { analyzeArtboardForVideo } = await import('@/lib/video/videoExport');
  // The reported case: one 30 second clip, French playing it to 15 seconds,
  // and English then starting it at 15. French plays what it played, on a
  // Video layer and in a Recording Mockup alike, from where English started
  // it before: the start of the clip, or 2 seconds in.
  const video = {
    id: 'clip',
    type: 'video',
    position: { x: 0, y: 0 },
    size: { width: 886, height: 1920 },
    rotation: 0,
    scale: 1,
    objectFit: 'cover',
    borderRadius: 0,
    mediaId: 'media_en',
    naturalVideoWidth: 886,
    naturalVideoHeight: 1920,
    durationSeconds: 30,
  } as ArtboardElement;
  const whole = { ...CLIP, trimStart: undefined, trimEnd: undefined } as VideoDeviceElementProps;
  const plays = async (boards: ArtboardState[], locale: string | null) => {
    const view = projectArtboards(boards, locale)[0];
    const clip = view.elements[0] as VideoDeviceElementProps;
    return [clip.mediaId, clip.trimStart, clip.trimEnd, artboardTimeline(view).contentEndSeconds, (await analyzeArtboardForVideo(view)).contentEndSeconds];
  };
  const frenchFor = (element: ArtboardElement, props: Record<string, unknown>) => {
    const own = applyLocaleOverride(design(element), { elementId: 'clip', locale: 'fr-FR', props });
    assert.ok(!('error' in own));
    return own.artboards;
  };
  for (const [label, element, start] of [
    ['a Video layer', video, undefined],
    ['a Recording Mockup', whole, undefined],
    ['a Recording Mockup trimmed in English', CLIP, 2],
  ] as const) {
    const ended = frenchFor(element, { trimEnd: 15 });
    const started = keepLanguageMediaDetails(ended, editBase(ended, { trimStart: 15 }));
    assert.deepEqual(await plays(started, 'fr-FR'), ['media_en', start, 15, 15 - (start ?? 0), 15 - (start ?? 0)], label);
    assert.equal((await plays(started, null))[1], 15, `${label}: English starts at 15`);

    // The other way round: French starts at 20, and English ends at 12.
    const late = frenchFor(element, { trimStart: 20 });
    const cut = keepLanguageMediaDetails(late, editBase(late, { trimEnd: 12 }));
    const end = element === CLIP ? 9 : undefined;
    // With English's old end of 9 French played nothing already, and it gives
    // its start up for the trim English has now.
    assert.deepEqual(
      await plays(cut, 'fr-FR'),
      end === undefined ? ['media_en', 20, undefined, 10, 10] : ['media_en', 2, 12, 10, 10],
      `${label}: French starts at 20`,
    );

    // An end of English's that leaves French some of the clip to play is
    // French's too.
    const moved = keepLanguageMediaDetails(ended, editBase(ended, { trimStart: 10 }));
    assert.deepEqual(await plays(moved, 'fr-FR'), ['media_en', 10, 15, 5, 5], `${label}: English starts at 10`);
  }
});

test("a recording uploaded in one language for all languages leaves the base clip's source alone", () => {
  // A clip the design tools put in by path, as a demo clip is.
  const demo = { ...CLIP, mediaId: undefined, videoSrc: '/data/demo.mp4' } as unknown as VideoDeviceElementProps;
  // The frame's own upload: the new recording, and no path any more.
  const upload = { mediaId: 'media_fr', videoSrc: undefined, naturalVideoWidth: 1179, naturalVideoHeight: 2556, durationSeconds: 12, trimStart: undefined, trimEnd: undefined, keepAudio: false };
  for (const autoDetach of [false, true]) {
    const next = editInFrench(design(demo), upload, autoDetach);
    const english = shown<VideoDeviceElementProps>(next, null);
    assert.equal(english.videoSrc, '/data/demo.mp4', `English keeps its clip (autoDetach ${autoDetach})`);
    assert.deepEqual(clipOf(english), [undefined, 1080, 2400, 30, 2, 9, true]);
    const french = shown<VideoDeviceElementProps>(next, 'fr-FR');
    assert.deepEqual(clipOf(french), ['media_fr', 1179, 2556, 12, undefined, undefined, false]);
  }
});

test("the reset chip hands a language's screenshot back with its size, and words on their own", () => {
  const french = editInFrench(design(), { screenshotSrc: 'asset:french', naturalScreenshotWidth: 1440, naturalScreenshotHeight: 1440 }, false);
  const row = french[0].localized?.['fr-FR']?.phone;
  assert.equal(withoutLanguageField(row, 'screenshotSrc'), undefined, 'nothing is left for French');
  // Another detached property stays, and the size goes all the same.
  const moved = { ...row, detached: [...(row?.detached ?? []), 'opacity'], opacity: 0.5 } as typeof row;
  const kept = withoutLanguageField(moved, 'screenshotSrc') as Record<string, unknown> | undefined;
  assert.deepEqual(kept?.detached, ['opacity']);
  assert.equal(kept?.naturalScreenshotWidth, undefined);
  assert.equal(kept?.opacity, 0.5);
  // Words go on their own, and the row with them once only bookkeeping is left.
  assert.equal(withoutLanguageField({ content: 'Bonjour', origin: 'manual', sourceHash: 'abc' }, 'content'), undefined);
  assert.deepEqual(withoutLanguageField({ content: 'Bonjour', imageSrc: 'asset:x', origin: 'manual' }, 'content'), {
    imageSrc: 'asset:x',
    origin: 'manual',
    sourceHash: undefined,
  });
});
