/// <reference path="../pb-data/types.d.ts" />

/**
 * The editor's settings file (src/lib/settingsBackup in the editor): the
 * theme, the switches in Settings, how the panels are laid out. One per
 * account, kept as the text the editor sent in `users.editor_settings`.
 *
 *   GET /api/openscreengen/settings                       auth  -> { file: text | null }
 *   PUT /api/openscreengen/settings  { file, replaces }   auth  -> { ok: true }
 *
 * `replaces` is the id of the copy the editor last saw, '' for none. When the
 * copy kept here is another one the answer is 409 with that copy, so one
 * computer never writes over settings another one saved unless the person
 * chose to: that write sends `replaces: null`, which writes over whatever is
 * here. The check and the write are one transaction, so two computers saving
 * at the same moment cannot both pass it.
 *
 * Until migration 1787200000 has added the field, both routes answer 404, as
 * a box without this file does, and the editor shows no cloud copy. Without
 * that check a save would answer 200 and keep nothing: a record drops a value
 * for a field its collection does not have.
 *
 * Every handler starts with its require, because each handler runs in its
 * own VM (see lib/openscreengen.js).
 */

routerAdd('GET', '/api/openscreengen/settings', (e) => {
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
  const auth = openscreengen.authUser($app, e);
  if (auth.fail) return e.json(auth.fail.status, { error: auth.fail.error });
  if (!auth.user.collection().fields.getByName('editor_settings')) {
    return e.json(404, { error: 'settings are not kept here yet' });
  }
  const file = auth.user.getString('editor_settings');
  return e.json(200, { file: file || null });
});

routerAdd('PUT', '/api/openscreengen/settings', (e) => {
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
  const auth = openscreengen.authUser($app, e);
  if (auth.fail) return e.json(auth.fail.status, { error: auth.fail.error });
  if (!auth.user.collection().fields.getByName('editor_settings')) {
    return e.json(404, { error: 'settings are not kept here yet' });
  }

  // The same limit as the field (1787200000_openscreengen_editor_settings.js).
  const MAX_CHARS = 32768;
  const body = openscreengen.readBody(e);
  const text = body && typeof body.file === 'string' ? body.file : '';
  if (!text) return e.json(400, { error: 'no settings file' });
  if (text.length > MAX_CHARS) return e.json(413, { error: 'those settings are too large' });
  let file = null;
  try {
    file = JSON.parse(text);
  } catch {
    file = null;
  }
  if (
    !file ||
    typeof file !== 'object' ||
    file.kind !== 'open-screenshot-generator-settings' ||
    typeof file.formatVersion !== 'number' ||
    typeof file.id !== 'string' ||
    !file.id
  ) {
    return e.json(400, { error: 'that is not a settings file' });
  }

  const replaces = body.replaces === null || body.replaces === undefined ? null : String(body.replaces);
  let other = null;
  $app.runInTransaction((txApp) => {
    const user = txApp.findRecordById('users', auth.user.id);
    const current = user.getString('editor_settings');
    // With no copy here there is nothing to write over, whatever the editor last saw.
    if (replaces !== null && current) {
      let currentId = '';
      try {
        currentId = String(JSON.parse(current).id || '');
      } catch {
        currentId = '';
      }
      if (currentId !== replaces) {
        other = current;
        return;
      }
    }
    user.set('editor_settings', text);
    txApp.save(user);
  });
  if (other !== null) return e.json(409, { error: 'another copy is there', file: other });
  return e.json(200, { ok: true });
});
