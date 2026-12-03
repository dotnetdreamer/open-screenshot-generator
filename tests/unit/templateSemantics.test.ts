import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TEMPLATE_CATEGORIES } from '@/lib/templateCategories';
import { asksForFeatureGraphic, buildIntakeProfile, buildTemplateIndex, namedTemplates, rankTemplates, type IntakeProfile } from '@/lib/intake/templateIndex';
import { SEMANTIC_MODEL } from '@/lib/intake/semanticModel';
import {
  BANK_PATH,
  BANK_SCHEMA,
  DESCRIPTOR_VERSION,
  MATCHING,
  QUERY_PREFIX,
  catalogFingerprint,
  checkBank,
  decodeVector,
  encodeVector,
  fuseSemantic,
  querySimilarities,
  shotSimilarities,
  standout,
  templateDescriptor,
  templateHash,
  type Similarities,
  type TemplateBankFile,
} from '@/lib/intake/templateSemantics';
import type { ArtboardState, DeviceFrameElementProps, DeviceType, Project } from '@/types/artboard';

// --- a small catalog ------------------------------------------------------------------------

function frame(id: string, deviceType: DeviceType): DeviceFrameElementProps {
  return {
    id,
    type: 'device',
    deviceType,
    position: { x: 100, y: 400 },
    size: { width: 600, height: 1256 },
    rotation: 0,
    scale: 1,
    screenshotSrc: `/data/projects/demo-${id}.png`,
  } as DeviceFrameElementProps;
}

function board(id: string, frames: DeviceFrameElementProps[], size = { width: 1206, height: 2622 }): ArtboardState {
  return { id, name: id, position: { x: 0, y: 0 }, size, backgroundColor: '#ffffff', zoom: 1, elements: frames };
}

function phones(slug: string, count: number, description: string): Project {
  return {
    id: `template_${slug}`,
    name: slug,
    description,
    category: 'screenshots',
    timestamp: '2026-11-30T00:00:00.000Z',
    projectData: Array.from({ length: count }, (_, i) => board(`${slug}-${i}`, [frame(`${slug}-p${i}`, 'iphone-15')])),
  } as unknown as Project;
}

const CATALOG: Project[] = [
  phones('budget', 5, 'Screenshots for a budget and finance app.'),
  phones('sleep', 5, 'Screenshots for a sleep and meditation app.'),
  phones('fitness', 5, 'Screenshots for a workout app.'),
  phones('small-sleep', 3, 'Screenshots for a sleep app with three frames.'),
  {
    id: 'template_watch',
    name: 'watch',
    description: 'Apple Watch screenshots for a sleep app.',
    category: 'apple-watch',
    timestamp: '2026-11-30T00:00:00.000Z',
    projectData: Array.from({ length: 5 }, (_, i) => board(`w-${i}`, [frame(`w-${i}`, 'apple-watch')], { width: 422, height: 514 })),
  } as unknown as Project,
  {
    id: 'template_banner',
    name: 'banner',
    description: 'A Google Play feature graphic for a sleep app.',
    category: 'play-feature-graphic',
    timestamp: '2026-11-30T00:00:00.000Z',
    projectData: [board('fg', [frame('fg-p', 'iphone-15')], { width: 1024, height: 500 })],
  } as unknown as Project,
];

const INDEX = buildTemplateIndex(CATALOG);

function shots(count: number) {
  return Array.from({ length: count }, () => ({
    width: 1179,
    height: 2556,
    analysis: { device: 'iphone-15' as DeviceType, isDark: false, palette: ['#ffffff', '#222222'], deviceConfidence: 1, luminance: 0.8 },
  }));
}

function profile(count: number, query = ''): IntakeProfile {
  return buildIntakeProfile(shots(count), { query });
}

const ids = (list: Array<{ entry: { id: string } }>) => list.map((s) => s.entry.id);

/** One similarity map: the named templates high, everything else at the same lower value. */
function similar(high: Record<string, number>, rest = 0.55): Similarities {
  const out: Similarities = new Map();
  for (const id of INDEX.keys()) out.set(id, high[id] ?? rest);
  return out;
}

// --- fusion -----------------------------------------------------------------------------------

test('with no signals the order and every field are the baseline exactly', () => {
  for (const p of [profile(5), profile(3, 'sleep'), profile(0), profile(1, 'banner')]) {
    const ranked = rankTemplates(INDEX, p);
    const fused = fuseSemantic(ranked, {}, p);
    assert.deepEqual(ids(fused), ids(ranked));
    fused.forEach((f, i) => {
      assert.equal(f.score, ranked[i].score);
      assert.equal(f.semantic, 0);
      assert.equal(f.fits, ranked[i].fits);
      assert.equal(f.room, ranked[i].room);
      assert.deepEqual(f.reasons, ranked[i].reasons);
    });
  }
});

test('zero weights give the baseline order even with strong signals', () => {
  const p = profile(5, 'money');
  const ranked = rankTemplates(INDEX, p);
  const fused = fuseSemantic(ranked, { query: similar({ template_budget: 0.9 }), shots: similar({ template_fitness: 0.9 }) }, p, {
    query: 0,
    shots: 0,
    margin: 0.04,
    floor: 0.01,
  });
  assert.deepEqual(ids(fused), ids(ranked));
});

test('a search that names no template word still finds the design it means', () => {
  // "money" is in no name or description, so the baseline cannot tell the
  // phone designs apart on it; the model's similarity can.
  const p = profile(5, 'money');
  const ranked = rankTemplates(INDEX, p);
  const fused = fuseSemantic(ranked, { query: similar({ template_budget: 0.71 }) }, p);
  assert.equal(fused[0].entry.id, 'template_budget');
  assert.ok(fused[0].semantic > 0);
  assert.equal(fused[0].baseScore, ranked.find((s) => s.entry.id === 'template_budget')!.score);
});

test('the same templates come back: nothing added, nothing dropped', () => {
  const p = profile(5, 'sleep');
  const ranked = rankTemplates(INDEX, p);
  const signal = similar({ template_sleep: 0.8, template_unknown: 0.99 });
  signal.set('template_not_in_catalog', 0.99);
  const fused = fuseSemantic(ranked, { query: signal, shots: signal }, p);
  assert.deepEqual([...ids(fused)].sort(), [...ids(ranked)].sort());
});

test('a flat field earns no points, so it keeps the baseline order', () => {
  const p = profile(5, 'app');
  const ranked = rankTemplates(INDEX, p);
  const flat = similar({}, 0.6);
  const fused = fuseSemantic(ranked, { query: flat, shots: flat }, p);
  assert.deepEqual(ids(fused), ids(ranked));
  assert.ok(fused.every((f) => f.semantic === 0));
});

test('values that are not numbers count as missing, never as a match', () => {
  const p = profile(5, 'sleep');
  const ranked = rankTemplates(INDEX, p);
  const broken = similar({ template_budget: Number.NaN, template_fitness: Number.POSITIVE_INFINITY });
  const fused = fuseSemantic(ranked, { query: broken, shots: broken }, p);
  for (const f of fused) assert.ok(Number.isFinite(f.score));
  assert.equal(fused.find((f) => f.entry.id === 'template_budget')!.semantic, 0);
  assert.equal(fused.find((f) => f.entry.id === 'template_fitness')!.semantic, 0);
});

test('no points for a frame of another kind of device', () => {
  // With no screenshots the profile is a phone; the watch design keeps its
  // wrong-product demotion however close its words are.
  const p = buildIntakeProfile([], { query: 'sleep' });
  const ranked = rankTemplates(INDEX, p);
  const fused = fuseSemantic(ranked, { query: similar({ template_watch: 0.95 }) }, p);
  assert.equal(fused.find((f) => f.entry.id === 'template_watch')?.semantic ?? 0, 0);
});

test('no points for a feature graphic nobody asked for, and its points when they did', () => {
  const plain = profile(1, 'sleep');
  const fusedPlain = fuseSemantic(rankTemplates(INDEX, plain), { query: similar({ template_banner: 0.95 }) }, plain);
  assert.equal(fusedPlain.find((f) => f.entry.id === 'template_banner')!.semantic, 0);

  const asked = profile(1, 'sleep feature graphic');
  assert.equal(asksForFeatureGraphic(asked.query), true);
  const fusedAsked = fuseSemantic(rankTemplates(INDEX, asked), { query: similar({ template_banner: 0.95 }) }, asked);
  assert.ok(fusedAsked.find((f) => f.entry.id === 'template_banner')!.semantic > 0);
});

test('no points for a design that would drop some of the screenshots', () => {
  const p = profile(5, 'sleep');
  const ranked = rankTemplates(INDEX, p);
  const small = ranked.find((s) => s.entry.id === 'template_small-sleep')!;
  assert.ok(small.fits < p.count);
  const fused = fuseSemantic(ranked, { query: similar({ 'template_small-sleep': 0.95 }), shots: similar({ 'template_small-sleep': 0.95 }) }, p);
  assert.equal(fused.find((f) => f.entry.id === 'template_small-sleep')!.semantic, 0);
  // Before anything is uploaded nothing is dropped, so the same design may rise.
  const none = buildIntakeProfile([], { query: 'sleep' });
  const before = fuseSemantic(rankTemplates(INDEX, none), { query: similar({ 'template_small-sleep': 0.95 }) }, none);
  assert.ok(before.find((f) => f.entry.id === 'template_small-sleep')!.semantic > 0);
});

test('ties break as rankTemplates breaks them: fewer frames, then the id', () => {
  const p = profile(5, 'zzz');
  const ranked = rankTemplates(INDEX, p);
  const same = similar({ template_budget: 0.9, template_sleep: 0.9, template_fitness: 0.9 });
  const once = fuseSemantic(ranked, { query: same }, p);
  const again = fuseSemantic([...ranked].reverse(), { query: same }, p);
  assert.deepEqual(ids(once), ids(again));
  for (let i = 1; i < once.length; i++) {
    const a = once[i - 1];
    const b = once[i];
    assert.ok(a.score > b.score || (a.score === b.score && (a.entry.slots.length < b.entry.slots.length || (a.entry.slots.length === b.entry.slots.length && a.entry.id < b.entry.id))));
  }
});

test('standout gives nothing at the floor and everything a margin past it', () => {
  const sims: Similarities = new Map([['a', 0.5], ['b', 0.5], ['c', 0.5], ['d', 0.7]]);
  const out = standout(sims, ['a', 'b', 'c', 'd'], { margin: 0.04, floor: 0.01 });
  assert.equal(out.get('a'), 0);
  assert.equal(out.get('d'), 1);
  // The mean is 0.55: 0.56 is the floor above it, so (nearly, in floating point) nothing.
  const edge = standout(new Map([['a', 0.54], ['b', 0.56]]), ['a', 'b'], { margin: 0.04, floor: 0.01 });
  assert.ok(edge.get('b')! < 1e-9);
});

// --- searches that name a design ---------------------------------------------------------------

function phonesNamed(slug: string, name: string, description: string, count = 5): Project {
  return { ...phones(slug, count, description), name } as Project;
}

const NAMED = buildTemplateIndex([
  phonesNamed('endless-podcasts', 'Endless Podcasts', 'Screenshots for a podcast player.'),
  phonesNamed('endless-communities', 'Endless Communities', 'Screenshots for a community and group chat app.'),
  phonesNamed('podly-podcasts', 'Podly Podcasts', 'Screenshots for a podcast app.'),
  phonesNamed('threadly-social', 'Threadly Social', 'Screenshots for a social feed app.'),
  phonesNamed('postbox-mail', 'Postbox Mail', 'Screenshots for an email client.'),
  phonesNamed('inboxly-mail', 'Inboxly Mail', 'Screenshots for a mail app.'),
  phonesNamed('wallet-your-app', 'Wallet Your App', 'A store banner for a payments app.'),
  phonesNamed('coinly-crypto', 'Coinly Crypto', 'Screenshots for a crypto wallet app.'),
  phonesNamed('trading-app', 'Trading App', 'Screenshots for an investing app.'),
]);

function similarIn(index: Map<string, unknown>, high: Record<string, number>, rest = 0.55): Similarities {
  const out: Similarities = new Map();
  for (const id of index.keys()) out.set(id, high[id] ?? rest);
  return out;
}

test('a search names a design by its whole name, or by a first word no other design uses', () => {
  const entries = [...NAMED.values()];
  const named = (query: string) => [...namedTemplates(query, entries)].sort();
  // A whole name, in any order, names that design and not its namesake.
  assert.deepEqual(named('Endless Podcasts'), ['template_endless-podcasts']);
  assert.deepEqual(named('podcasts endless app'), ['template_endless-podcasts']);
  assert.deepEqual(named('trading app'), ['template_trading-app']);
  // A first word no other design uses names every design that starts with it.
  assert.deepEqual(named('endless'), ['template_endless-communities', 'template_endless-podcasts']);
  assert.deepEqual(named('postbox for email'), ['template_postbox-mail']);
  assert.deepEqual(named('trading'), ['template_trading-app'], 'no other design mentions trading');
  // Words other designs use too, or that are not the start of a name, name nothing.
  assert.deepEqual(named('podcasts'), []);
  assert.deepEqual(named('mail'), []);
  assert.deepEqual(named('wallet'), [], 'another design is a crypto wallet');
  assert.deepEqual(named(''), []);
});

test('a design the search names keeps its lead, however close the model reads another', () => {
  const p = buildIntakeProfile(shots(3), { query: 'Endless Podcasts' });
  const ranked = rankTemplates(NAMED, p);
  assert.equal(ranked[0].entry.id, 'template_endless-podcasts', 'the plain order puts the named design first');
  // The model reads the search and the screenshots as Endless Communities.
  const toward = { 'template_endless-communities': 0.9, 'template_threadly-social': 0.85 };
  const signals = { query: similarIn(NAMED, toward), shots: similarIn(NAMED, toward) };
  const fused = fuseSemantic(ranked, signals, p);
  assert.equal(fused[0].entry.id, 'template_endless-podcasts');
  // Below it the model still reorders: Threadly rises past designs the plain order put above it.
  assert.ok(ids(fused).indexOf('template_threadly-social') < ids(ranked).indexOf('template_threadly-social'));
  // The same signals with a search that names nothing put Endless Communities first.
  const plain = buildIntakeProfile(shots(3), { query: 'podcast player' });
  assert.equal(fuseSemantic(rankTemplates(NAMED, plain), signals, plain)[0].entry.id, 'template_endless-communities');
});

test('a named design never ends lower than its plain place, and the rule lifts it no higher', () => {
  const p = buildIntakeProfile(shots(3), { query: 'endless' });
  const ranked = rankTemplates(NAMED, p);
  const signals = { query: similarIn(NAMED, { 'template_podly-podcasts': 0.95, 'template_threadly-social': 0.95 }) };
  const fused = fuseSemantic(ranked, signals, p);
  for (const id of ['template_endless-podcasts', 'template_endless-communities']) {
    assert.ok(ids(fused).indexOf(id) <= ids(ranked).indexOf(id), `${id} kept its place`);
  }
  assert.deepEqual([...ids(fused)].sort(), [...ids(ranked)].sort(), 'nothing added or dropped');

  // A named design the plain score puts third (in the app, a Mac design among
  // phone screenshots) stays third when two designs from below pass it, where
  // the first version of the rule moved it to the front.
  const five = buildTemplateIndex([
    phonesNamed('first', 'Kicksy Sneakers', 'Screenshots for a shoe shop.'),
    phonesNamed('second', 'Parsnap Golf', 'Screenshots for a golf score app.'),
    phonesNamed('postbox-mail', 'Postbox Mail', 'Screenshots for an email client.'),
    phonesNamed('sleep-a', 'Hushwave Sleep', 'Screenshots for a sleep sounds app.'),
    phonesNamed('sleep-b', 'Somnia Sleep', 'Screenshots for a sleep tracker.'),
  ]);
  const p5 = buildIntakeProfile(shots(5), { query: 'postbox' });
  const plain = ['template_first', 'template_second', 'template_postbox-mail', 'template_sleep-a', 'template_sleep-b'].map((id, i) => ({
    entry: five.get(id)!,
    score: 100 - i * 10,
    reasons: [],
    fits: 5,
    room: 5,
  }));
  const sleepy = { shots: similarIn(five, { 'template_sleep-a': 0.9, 'template_sleep-b': 0.88 }) };
  const fusedFive = fuseSemantic(plain, sleepy, p5);
  assert.deepEqual(ids(fusedFive).slice(0, 2), ['template_sleep-a', 'template_sleep-b'], 'the model lifts the sleep designs');
  assert.equal(ids(fusedFive).indexOf('template_postbox-mail'), 2);
});

test('screenshot similarity is the mean over the shots', () => {
  const bank = new Map([
    ['x', new Float32Array([1, 0])],
    ['y', new Float32Array([0, 1])],
  ]);
  const sims = shotSimilarities([new Float32Array([1, 0]), new Float32Array([0, 1])], bank);
  assert.equal(sims.get('x'), 0.5);
  assert.equal(sims.get('y'), 0.5);
  assert.equal(querySimilarities(new Float32Array([1, 0]), bank).get('x'), 1);
  assert.equal(shotSimilarities([], bank).size, 0);
});

// --- the bank ---------------------------------------------------------------------------------

function unitVector(seed: number, dims: number): number[] {
  const out: number[] = [];
  let s = seed;
  for (let i = 0; i < dims; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    out.push(s / 2147483648 - 0.5);
  }
  const n = Math.hypot(...out);
  return out.map((x) => x / n);
}

function catalogItems() {
  return [...INDEX.values()].map((entry) => {
    const project = CATALOG.find((p) => p.id === entry.id)!;
    return { id: entry.id, hash: templateHash(templateDescriptor(project, entry)) };
  });
}

function bankFile(items = catalogItems(), patch: Partial<TemplateBankFile> = {}): TemplateBankFile {
  return {
    schema: BANK_SCHEMA,
    descriptorVersion: DESCRIPTOR_VERSION,
    model: {
      model: SEMANTIC_MODEL.model,
      modelRevision: SEMANTIC_MODEL.modelRevision,
      export: SEMANTIC_MODEL.export,
      exportRevision: SEMANTIC_MODEL.exportRevision,
      dtype: SEMANTIC_MODEL.dtype,
    },
    runtime: 'test',
    dims: MATCHING.dims,
    queryPrefix: QUERY_PREFIX,
    encoding: 'int8',
    catalog: catalogFingerprint(items),
    templates: items.map((item, i) => ({ id: item.id, hash: item.hash, ...encodeVector(unitVector(i + 1, MATCHING.dims)) })),
    ...patch,
  };
}

test('a vector survives the trip through signed bytes', () => {
  const v = unitVector(7, MATCHING.dims);
  const { vector, scale } = encodeVector(v);
  const back = decodeVector(vector, scale, MATCHING.dims)!;
  let cos = 0;
  for (let i = 0; i < v.length; i++) cos += v[i] * back[i];
  assert.ok(cos > 0.9995, `cosine ${cos}`);
  assert.equal(decodeVector(vector, scale, 256), null);
  assert.equal(decodeVector('not base64 !!', scale, MATCHING.dims), null);
  assert.equal(decodeVector(encodeVector(new Array(MATCHING.dims).fill(0)).vector, 1, MATCHING.dims), null);
  assert.equal(decodeVector(vector, Number.NaN, MATCHING.dims), null);
});

test('the bank is accepted only when it fits this model and every template being ranked', () => {
  const items = catalogItems();
  const good = checkBank(bankFile(), items);
  assert.equal(good.ok, true);
  if (good.ok) assert.equal(good.bank.size, items.length);

  const reason = (file: unknown, list = items) => {
    const result = checkBank(file, list);
    return result.ok ? 'ok' : result.reason;
  };
  assert.equal(reason(null), 'unreadable');
  assert.equal(reason({ ...bankFile(), schema: 99 }), 'format');
  assert.equal(reason({ ...bankFile(), dims: 256 }), 'format');
  assert.equal(reason({ ...bankFile(), queryPrefix: 'query: ' }), 'format');
  assert.equal(reason({ ...bankFile(), model: { ...bankFile().model, exportRevision: 'main' } }), 'model');
  assert.equal(reason({ ...bankFile(), model: { ...bankFile().model, dtype: 'q4f16' } }), 'model');

  // A template edited since the bank was made.
  const edited = items.map((item, i) => (i === 0 ? { ...item, hash: 'deadbeef' } : item));
  assert.equal(reason(bankFile(), edited), 'catalog');
  // A template added since.
  assert.equal(reason(bankFile(), [...items, { id: 'template_new', hash: '00000000' }]), 'catalog');
  // The same id twice.
  const twice = bankFile();
  twice.templates.push(twice.templates[0]);
  assert.equal(reason(twice), 'format');
  // A vector that is not one.
  const broken = bankFile();
  broken.templates[1] = { ...broken.templates[1], vector: 'AAAA' };
  assert.equal(reason(broken), 'vector');
  // A template whose file did not load is simply not used.
  assert.equal(reason(bankFile(), items.slice(1)), 'ok');
});

// --- the shipped bank ---------------------------------------------------------------------------

test('the shipped bank was made from the catalog as it is now', () => {
  // Loaded the way projectService and scripts/gen-template-embeddings.mjs load it.
  const projects = TEMPLATE_CATEGORIES.flatMap((category) =>
    category.files.map((filename) => {
      const data = JSON.parse(fs.readFileSync(path.join('public/data/projects', filename), 'utf8'));
      const baseName = filename.replace('.json', '');
      const displayName = baseName.charAt(0).toUpperCase() + baseName.slice(1);
      const name = (!Array.isArray(data) && data.name) || displayName;
      return {
        id: `template_${baseName}`,
        name,
        description: (!Array.isArray(data) && data.description) || `${name} project template`,
        category: category.id,
        projectData: Array.isArray(data) ? data : data.projectData || [],
      } as unknown as Project;
    })
  );
  const index = buildTemplateIndex(projects);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const items = [...index.values()].map((entry) => ({ id: entry.id, hash: templateHash(templateDescriptor(byId.get(entry.id)!, entry)) }));
  const file = JSON.parse(fs.readFileSync(path.join('public', BANK_PATH), 'utf8')) as TemplateBankFile;
  const stale = items.filter((item) => file.templates.find((t) => t.id === item.id)?.hash !== item.hash).map((item) => item.id);
  assert.deepEqual(stale, [], 'Templates changed since the bank was made: run npm run gen:template-embeddings');
  assert.deepEqual(file.templates.map((t) => t.id), items.map((item) => item.id), 'The bank lists other templates than the catalog: run npm run gen:template-embeddings');
  assert.equal(file.catalog, catalogFingerprint(items));
  const checked = checkBank(file, items);
  assert.equal(checked.ok, true, checked.ok ? '' : `the shipped bank was refused: ${checked.reason}`);
});
