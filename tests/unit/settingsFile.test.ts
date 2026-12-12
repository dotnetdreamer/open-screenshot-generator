// The editor's settings as one file (src/lib/settingsBackup/settingsFile.ts):
// collected, checked when it comes back, put in place, and undone.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const stored = new Map<string, string>();
const page = new EventTarget();
let applied = 0;
page.addEventListener('osg:settings-applied', () => {
  applied += 1;
});
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    },
    addEventListener: page.addEventListener.bind(page),
    removeEventListener: page.removeEventListener.bind(page),
    dispatchEvent: page.dispatchEvent.bind(page),
  },
});

// Imported after the stand-ins: the module reads them as it loads.
const {
  SETTINGS_FORMAT,
  SETTINGS_KIND,
  applySettings,
  backToUndoPoint,
  cleanSettings,
  collectSettings,
  makeSettingsFile,
  readSettingsFile,
  settingsFingerprint,
  undoPoint,
} = await import('@/lib/settingsBackup/settingsFile');
const { readPreference, writePreference } = await import('@/lib/editorPreferences');
const { panelState, setPanelSize, setBarOrder, getBarOrder, moveInOrder } = await import('@/lib/workspaceLayout');

test('every setting is collected, one nobody changed at its default', () => {
  const settings = collectSettings();
  assert.equal(settings.theme, 'system');
  assert.equal(settings.switches?.wheelZoom, true);
  assert.equal(settings.switches?.accountAutoSync, false);
  assert.deepEqual(settings.layout, { panels: {}, barOrder: null });
  assert.deepEqual(settings.rightPanel, { open: true, tab: 'properties', width: 320, layersHeight: 260 });
  assert.deepEqual(settings.timeline, { open: true, height: 160 });
  assert.equal(settings.startupTips, true);
});

test('a file saved at the defaults puts the defaults back', () => {
  const file = readSettingsFile(JSON.stringify(makeSettingsFile()));
  // The right panel closed and the tips turned off after the save.
  stored.set('abs-right-dock-open', '0');
  stored.set('open-screenshot-generator.show-startup-tips', '0');
  stored.set('abs-timeline-height', '300');
  applySettings(file.settings);
  assert.equal(stored.get('abs-right-dock-open'), '1');
  assert.equal(stored.get('open-screenshot-generator.show-startup-tips'), '1');
  assert.equal(stored.get('abs-timeline-height'), '160');
  assert.deepEqual(collectSettings(), file.settings);
  for (const key of ['abs-right-dock-open', 'abs-right-dock-tab', 'abs-right-dock-width', 'abs-right-dock-layers-height', 'abs-timeline-open', 'abs-timeline-height', 'open-screenshot-generator.show-startup-tips']) {
    stored.delete(key);
  }
});

test('a file comes back exactly, and changes the settings live', () => {
  writePreference('wheelZoom', false);
  setPanelSize('editor', 'narrow');
  setBarOrder(moveInOrder(getBarOrder(), 'seo', 0));
  stored.set('open-screenshot-generator.theme', 'dark');
  stored.set('abs-right-dock-width', '420');
  stored.set('abs-right-dock-open', '0');
  stored.set('abs-timeline-height', '220');
  stored.set('open-screenshot-generator.show-startup-tips', '0');
  const file = makeSettingsFile();
  assert.equal(file.kind, SETTINGS_KIND);
  assert.equal(file.formatVersion, SETTINGS_FORMAT);
  assert.ok(file.id.length >= 16);
  assert.ok(Date.parse(file.savedAt));
  const read = readSettingsFile(JSON.stringify(file, null, 2));
  assert.deepEqual(read, file);
  assert.deepEqual(file.settings.rightPanel, { open: false, tab: 'properties', width: 420, layersHeight: 260 });

  // Everything moved on, then the file restored.
  writePreference('wheelZoom', true);
  setPanelSize('editor', 'hidden');
  setBarOrder(null);
  stored.set('open-screenshot-generator.theme', 'light');
  stored.set('abs-right-dock-width', '700');
  stored.delete('abs-right-dock-open');
  applied = 0;
  applySettings(read.settings);
  assert.equal(applied, 1);
  assert.equal(readPreference('wheelZoom'), false);
  assert.equal(panelState('editor').size, 'narrow');
  assert.equal(getBarOrder()[0], 'seo');
  assert.equal(stored.get('open-screenshot-generator.theme'), 'dark');
  assert.equal(stored.get('abs-right-dock-width'), '420');
  assert.equal(stored.get('abs-right-dock-open'), '0');
  assert.equal(stored.get('abs-timeline-height'), '220');
  assert.equal(stored.get('open-screenshot-generator.show-startup-tips'), '0');
});

test('undo puts back what a restore changed, a key that was not there taken out', () => {
  stored.delete('abs-right-dock-open');
  stored.delete('abs-timeline-height');
  writePreference('wheelZoom', true);
  const before = collectSettings();
  const point = undoPoint();
  applySettings({
    theme: 'light',
    switches: { wheelZoom: false, cloudAutoSave: false },
    layout: { panels: {}, barOrder: null },
    rightPanel: { open: true, tab: 'history', width: 500 },
    timeline: { height: 90 },
  });
  assert.equal(readPreference('cloudAutoSave'), false);
  assert.equal(stored.get('abs-right-dock-open'), '1');
  backToUndoPoint(point);
  assert.deepEqual(collectSettings(), before);
  assert.equal(stored.has('abs-right-dock-open'), false);
  assert.equal(stored.has('abs-timeline-height'), false);
  assert.equal(readPreference('cloudAutoSave'), true);
});

test('values that do not fit are left out, so those settings keep what they have', () => {
  assert.deepEqual(
    cleanSettings({
      theme: 'sepia',
      switches: { wheelZoom: 'yes', creativeSafeArea: false, notASwitch: true },
      layout: { panels: { editor: { size: 'narrow', lastOpen: 'narrow' }, nowhere: { size: 'wide' } }, barOrder: 'seo' },
      rightPanel: { open: 1, tab: 'secret', width: -20, layersHeight: 300.4 },
      timeline: { open: false, height: 'tall' },
      startupTips: 'no',
      apiKey: 'must never be carried',
    }),
    {
      switches: { creativeSafeArea: false },
      layout: { panels: { editor: { size: 'narrow', lastOpen: 'narrow' } }, barOrder: null },
      rightPanel: { layersHeight: 300 },
      timeline: { open: false },
    }
  );
  assert.deepEqual(cleanSettings(null), {});
  assert.deepEqual(cleanSettings([1, 2]), {});
});

test('a file that is not ours, or from a newer version, is refused with the reason', () => {
  const notOurs = /isn't a settings file/;
  assert.throws(() => readSettingsFile('not json'), notOurs);
  assert.throws(() => readSettingsFile('{"kind":"something-else","formatVersion":1}'), notOurs);
  assert.throws(() => readSettingsFile({ kind: SETTINGS_KIND, formatVersion: '1' }), notOurs);
  assert.throws(() => readSettingsFile(`{"kind":"${SETTINGS_KIND}","formatVersion":1,"pad":"${'x'.repeat(40_000)}"}`), notOurs);
  assert.throws(() => readSettingsFile({ kind: SETTINGS_KIND, formatVersion: SETTINGS_FORMAT + 1 }), /newer version/);
  // Ours, with its extras made safe.
  const read = readSettingsFile({ kind: SETTINGS_KIND, formatVersion: 1, id: 7, savedAt: 'sometime', device: '  Mac\n app ', settings: null });
  assert.deepEqual(read, { kind: SETTINGS_KIND, formatVersion: 1, id: '', savedAt: '', device: 'Mac app', settings: {} });
});

test('the same settings make the same fingerprint, whatever order they came in', () => {
  const a = { theme: 'dark' as const, switches: { wheelZoom: true, cloudAutoSave: false }, layout: { panels: { seo: { size: 'narrow' as const, lastOpen: 'narrow' as const } }, barOrder: null } };
  const b = { layout: { barOrder: null, panels: { seo: { lastOpen: 'narrow' as const, size: 'narrow' as const } } }, switches: { cloudAutoSave: false, wheelZoom: true }, theme: 'dark' as const };
  assert.equal(settingsFingerprint(a), settingsFingerprint(b));
  assert.notEqual(settingsFingerprint(a), settingsFingerprint({ ...a, theme: 'light' }));
});
