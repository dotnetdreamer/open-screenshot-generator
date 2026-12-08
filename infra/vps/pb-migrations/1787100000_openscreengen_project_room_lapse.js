/// <reference path="../pb-data/types.d.ts" />

/**
 * How long the room a save sets aside for its files holds
 * (`cloud_projects.allowed_bytes`, from 1787000000_openscreengen_project_room.js).
 *
 * `room_until`: when the room lapses, in milliseconds since 1970. A save that
 * has files to send holds the room for 30 minutes (`CLOUD_ROOM_MS` in
 * pb-hooks/lib/openscreengen.js), and each file that arrives holds it for
 * another 30, so a save whose files stop coming (the app closed, the connection
 * dropped) does not keep the space it added from every other save for good.
 *
 * `kept_bytes`: the part of the room that never lapses, the space the project
 * already had before that save. A save that swaps a file for a smaller one
 * deletes the old file straight away. Without this, the new file arriving after
 * the room lapsed would count as growth, be refused over a lowered limit, and
 * leave the cloud copy without either file.
 *
 * Its own migration, rather than more fields in 1787000000, because boxes ran
 * that one when it added only `allowed_bytes`, and a migration that has run
 * does not run again. Each field is added only when it is missing, so a box
 * that ran a later draft of 1787000000 with `room_until` in it is fine too.
 *
 * Taking it back removes `kept_bytes` only. On a box that ran that later draft,
 * `room_until` came from 1787000000, and the hooks from then need it to take a
 * save that makes a project bigger on a plan with limits. Nothing before this
 * migration made `kept_bytes`. `room_until` goes when 1787000000 is taken back,
 * with `allowed_bytes`.
 *
 * 0 on every existing row, which changes nothing: a project then counts at what
 * it holds, as before. Each save writes both again.
 *
 * Left uncaught, like every field the hooks read: a migration that throws stops
 * the box at boot rather than leaving a hook that reads a missing column.
 */
migrate(
  (app) => {
    const projects = app.findCollectionByNameOrId('cloud_projects');
    let added = false;
    for (const name of ['room_until', 'kept_bytes']) {
      let field = null;
      try {
        field = projects.fields.getByName(name);
      } catch {
        field = null;
      }
      if (field) continue;
      projects.fields.add(new NumberField({ name: name, onlyInt: true, min: 0 }));
      added = true;
    }
    if (added) app.save(projects);
  },
  (app) => {
    try {
      const projects = app.findCollectionByNameOrId('cloud_projects');
      projects.fields.removeByName('kept_bytes');
      app.save(projects);
    } catch {
      // never added
    }
  }
);
