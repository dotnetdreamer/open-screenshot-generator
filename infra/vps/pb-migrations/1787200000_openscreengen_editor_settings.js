/// <reference path="../pb-data/types.d.ts" />

/**
 * `users.editor_settings`: the editor's settings file the account keeps (the
 * theme, the switches in Settings, how the panels are laid out), as the JSON
 * text the editor sent, or empty. Read and written by 110_settings.pb.js.
 *
 * Text rather than a JSON field: a JSON field reads back in a hook as an array
 * of character codes (`jsonArray` in lib/openscreengen.js), and the file only
 * ever goes back out as the text it came in as. Hidden, like every field the
 * record API never serves. It goes with the account when the account is
 * deleted.
 */
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users');
    let has = false;
    try {
      has = !!users.fields.getByName('editor_settings');
    } catch {
      has = false;
    }
    if (has) return;
    users.fields.add(new TextField({ name: 'editor_settings', max: 32768, hidden: true }));
    app.save(users);
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users');
    try {
      users.fields.removeByName('editor_settings');
      app.save(users);
    } catch (err) {
      console.warn('openscreengen: could not remove users.editor_settings:', err);
    }
  }
);
