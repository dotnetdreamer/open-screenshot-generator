/// <reference path="../pb-data/types.d.ts" />

/**
 * Synced parts of the app: what keeps the editor's Social calendar (and the
 * next thing that syncs) the same on every computer somebody signs in on.
 *
 * The client side is src/lib/sync: a place holds folders, one per namespace
 * ("social"); a folder holds JSON documents by name and blobs by key. This is
 * that place on this box, for somebody who signed in here, beside the same
 * thing in their own Drive or gists (src/lib/account/providers).
 *
 * ## One collection
 *
 * A folder, a document and a blob are the same shape here: an owner, a
 * namespace, a kind, a name and a file. One collection with a unique index on
 * those four is what makes a write an update rather than a second copy, the
 * way `idx_cloud_projects_owner_pid` does for projects. The folder row exists
 * so "never synced" and "synced nothing yet" are different answers.
 *
 * ## Why the file is `protected` and every rule is null
 *
 * The same reason as the projects (1786300000_openscreengen_projects.js): a
 * file field is served at /api/files/... regardless of the rules, and a
 * person's posting calendar is private. Every read goes through
 * pb-hooks/080_sync.pb.js, which checks the owner.
 *
 * ## Documents are files too
 *
 * Each computer writes one JSON document with everything it has, and it can
 * grow past what a column is comfortable holding. As with project.json, the
 * box never reads inside it.
 */
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users');

    const items = new Collection({
      type: 'base',
      name: 'sync_items',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: 'autodate', name: 'created', onCreate: true },
        { type: 'autodate', name: 'updated', onCreate: true, onUpdate: true },
        {
          type: 'relation',
          name: 'owner',
          required: true,
          maxSelect: 1,
          // DELETE /api/openscreengen/account takes everything an account holds with it.
          cascadeDelete: true,
          collectionId: users.id,
        },
        // "social". Lower case letters, digits and dashes only, checked by the route too.
        { type: 'text', name: 'namespace', max: 40, required: true, pattern: '^[a-z0-9-]+$' },
        { type: 'select', name: 'kind', maxSelect: 1, required: true, values: ['folder', 'document', 'blob'] },
        // A document's name or a blob's key; empty for the folder.
        { type: 'text', name: 'name', max: 200 },
        {
          type: 'file',
          name: 'file',
          maxSelect: 1,
          // The route holds each kind to its own settings row; this is the ceiling above all of them.
          maxSize: 512 * 1024 * 1024,
          protected: true,
        },
        { type: 'number', name: 'size', onlyInt: true, min: 0 },
      ],
      indexes: [
        'CREATE UNIQUE INDEX `idx_sync_items_key` ON `sync_items` (`owner`, `namespace`, `kind`, `name`)',
        'CREATE INDEX `idx_sync_items_owner` ON `sync_items` (`owner`)',
      ],
    });
    app.save(items);
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('sync_items'));
    } catch {
      // never created, or already gone
    }
    for (const key of ['max_sync_doc_bytes', 'max_sync_blob_bytes', 'max_sync_user_bytes', 'max_sync_blobs']) {
      try {
        for (const row of app.findRecordsByFilter('settings', 'key = {:key}', '', 1, 0, { key: key })) {
          app.delete(row);
        }
      } catch {
        // never seeded, or already gone
      }
    }
  }
);
