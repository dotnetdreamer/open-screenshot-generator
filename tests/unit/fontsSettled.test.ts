// When text that was measured has to be measured again, because the font it is
// set in has come onto the page since. Both engines get it wrong in their own
// way (see fontsSettled.ts), so the page here answers the way they do.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faceOnItsWay, facesDeclared, faceSpec, onFontsSettled, watchFace } from '@/lib/fontsSettled';

/** What the page was asked for, and what it does with the next question. */
const page = {
  asked: [] as string[],
  load: (): Promise<unknown> => Promise.resolve([]),
  events: new Map<string, () => void>(),
};

/** A family the page has, or has no rule for: the answer is there in the same breath. */
const atOnce = () => Promise.resolve([]);
/** A face that has to come over the network. */
const later = (ms = 5) => () => new Promise((resolve) => setTimeout(resolve, ms));

const breath = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** How often the listeners were told while `what` ran, and a moment after. */
async function toldDuring(what: () => void | Promise<unknown>): Promise<number> {
  let told = 0;
  const stop = onFontsSettled(() => (told += 1));
  await what();
  await breath(20);
  stop();
  return told;
}

test('with no page there is no face to wait for', () => {
  assert.equal(watchFace('700 16px "Inter"', 'Hi'), null);
  assert.equal(faceOnItsWay('700 16px "Inter"'), false);
});

test('a face is asked for by its style, weight and family', () => {
  (globalThis as { document?: unknown }).document = {
    fonts: {
      load: (spec: string, text: string) => {
        page.asked.push(`${spec} | ${text}`);
        return page.load();
      },
      // WebKit says yes to a face that is still loading, and Chromium to any the computer has.
      check: () => true,
      addEventListener: (name: string, listener: () => void) => page.events.set(name, listener),
    },
  };
  assert.equal(faceSpec({ fontWeight: '700', fontStyle: 'italic' }, '"Inter", sans-serif'), 'italic 700 16px "Inter", sans-serif');
  assert.equal(faceSpec({ fontStyle: 'normal' }, '', 40), '400 40px Arial');
});

test('a face that is there is asked for once, and nobody measures again for it', async () => {
  page.load = atOnce;
  const spec = '400 16px "Here"';
  const told = await toldDuring(async () => {
    const answer = watchFace(spec, 'Plan your week');
    assert.ok(answer, 'the page has not answered yet');
    await answer;
    assert.equal(watchFace(spec, 'Plan your day'), null);
  });
  assert.equal(told, 0);
  assert.equal(faceOnItsWay(spec), false);
  assert.deepEqual(page.asked.filter((one) => one.includes('"Here"')), [`${spec} | Plan your week`]);
});

test('a face that arrives later is on its way until then, and everyone measures again once', async () => {
  page.load = later();
  const specs = ['700 16px "Slow"', '400 16px "Slow"'];
  const told = await toldDuring(async () => {
    const answers = specs.map((spec) => watchFace(spec, 'Plan your week'));
    // Asking again is not another request, and waits for the same answer.
    assert.equal(watchFace(specs[0], 'Plan your week'), answers[0]);
    assert.ok(specs.every(faceOnItsWay), 'on their way');
    await Promise.all(answers);
    assert.ok(!specs.some(faceOnItsWay), 'arrived');
    assert.equal(watchFace(specs[0], 'Plan your week'), null);
  });
  assert.equal(told, 1, 'two faces in one moment are one round of measuring');
});

test('a face that cannot be had leaves the fallback that was measured, so there is nothing to tell', async () => {
  page.load = () => new Promise((_, reject) => setTimeout(() => reject(new Error('offline')), 5));
  const spec = '400 16px "Gone"';
  assert.equal(await toldDuring(() => watchFace(spec, 'Plan your week')!), 0);
  assert.equal(watchFace(spec, 'Plan your week'), null);
});

test('each script is a file of its own, so a face is asked for again in Russian and not for another English word', async () => {
  page.load = atOnce;
  page.asked.length = 0;
  for (const text of ['Plan your week', 'Plan your day', 'План на неделю', 'План на день']) await watchFace('700 16px "Scripts"', text);
  assert.deepEqual(page.asked, ['700 16px "Scripts" | Plan your week', '700 16px "Scripts" | План на неделю']);
});

test('once the rules for a family are on the page, everything that was measured without them is asked for and measured again', async () => {
  page.load = atOnce;
  const built = '700 16px "Built In", sans-serif';
  const mine = '700 16px "My Upload", sans-serif';
  // No rule for either yet, so the page has nothing to load and calls both ready.
  await watchFace(built, 'Hi');
  await watchFace(mine, 'Hi');
  assert.equal(watchFace(built, 'Hi'), null);

  // An imported font: only what was measured in it. It is on its way before
  // anybody measures again, so art fitted without it goes on waiting for it.
  page.load = later();
  page.asked.length = 0;
  let told = await toldDuring(() => {
    facesDeclared('my upload');
    assert.equal(faceOnItsWay(mine), true);
    assert.equal(faceOnItsWay(built), false, 'the other family stays as it was');
  });
  assert.deepEqual(page.asked, [`${mine} | Hi`]);
  assert.equal(told, 2, 'once for the rules, and once more when the face is in');
  assert.equal(faceOnItsWay(mine), false);

  // The stylesheet of the built-in families: all of them, in every script they were asked for in.
  await watchFace(built, 'Привет');
  page.asked.length = 0;
  // The stylesheet's faces come in together.
  const together = new Promise((resolve) => setTimeout(resolve, 5));
  page.load = () => together;
  told = await toldDuring(() => {
    facesDeclared();
    assert.ok([built, mine].every(faceOnItsWay));
  });
  const ours = page.asked.filter((one) => one.startsWith(built) || one.startsWith(mine));
  assert.deepEqual(ours.sort(), [`${built} | Hi`, `${built} | Привет`, `${mine} | Hi`].sort());
  assert.equal(told, 2);

  // Nothing was measured in this one, so nothing has to be measured again.
  assert.equal(await toldDuring(() => facesDeclared('Never Used')), 0);
});

test('a load somebody else asked for counts as well, where the browser says when one is done', async () => {
  const done = page.events.get('loadingdone');
  assert.ok(done, 'listens for it');
  assert.equal(await toldDuring(() => done()), 1);
});
