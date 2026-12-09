/// <reference path="../pb-data/types.d.ts" />

/**
 * `cloud_projects.allowed_bytes`: how big a project's last save said it would
 * be once its files arrive.
 *
 * A save is one request for the document and then one request per file the box
 * does not hold yet. The files the document stopped using are deleted during
 * the save, before the new ones arrive. Checked one request at a time, that
 * broke a smaller replacement on an account over a lowered limit: the save went
 * through because the project got smaller, the old file was deleted, and then
 * the new file was refused, because on its own it added bytes to an account
 * that was still over. The project was left without either file.
 *
 * So the editor now sends each file's size with the save, and the save route
 * checks the project as it will be when every file is in. A save that passes
 * records that size here, and the upload route takes any file that keeps the
 * project within it. The account total counts each project at the larger of
 * what it holds and this number (`cloudBytesForUser` in
 * pb-hooks/lib/openscreengen.js), so the room one save was given cannot also be
 * given to another save while its files are still uploading.
 *
 * How long that room holds is in the next migration,
 * 1787100000_openscreengen_project_room_lapse.js. It is a migration of its own
 * because boxes had already run this one when it added only this field.
 * Taking this one back also removes `room_until`, which that one leaves in
 * place when it is taken back: a later draft of this migration added it.
 *
 * 0 on every existing row, which changes nothing: a project then counts at what
 * it holds, as before. Each save writes it again.
 *
 * Left uncaught, like every field the hooks read: a migration that throws stops
 * the box at boot rather than leaving a hook that reads a missing column.
 */
migrate(
  (app) => {
    const projects = app.findCollectionByNameOrId('cloud_projects');
    let field = null;
    try {
      field = projects.fields.getByName('allowed_bytes');
    } catch {
      field = null;
    }
    if (field) return;
    projects.fields.add(new NumberField({ name: 'allowed_bytes', onlyInt: true, min: 0 }));
    app.save(projects);
  },
  (app) => {
    try {
      const projects = app.findCollectionByNameOrId('cloud_projects');
      projects.fields.removeByName('allowed_bytes');
      projects.fields.removeByName('room_until');
      app.save(projects);
    } catch {
      // never added
    }
  }
);
