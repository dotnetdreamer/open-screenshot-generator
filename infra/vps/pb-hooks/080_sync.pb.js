/// <reference path="../pb-data/types.d.ts" />

/**
 * Synced parts of the app: one folder per namespace ("social") for each
 * account, holding JSON documents by name and blobs by key. The editor's
 * src/lib/cloud/syncRemote.ts is the client, and src/lib/sync says what goes
 * in: each computer writes its own document, so two never overwrite each
 * other, and reads everybody else's.
 *
 *   GET    /api/openscreengen/sync/{namespace}                   auth  the folder (exists: false when never made)
 *   POST   /api/openscreengen/sync/{namespace}                   auth  make it, or answer it as it is
 *   GET    /api/openscreengen/sync/{namespace}/documents/{name}  auth  stream one document
 *   POST   /api/openscreengen/sync/{namespace}/documents/{name}  auth  write one (multipart `file`)
 *   GET    /api/openscreengen/sync/{namespace}/blobs/{key}       auth  stream one blob
 *   POST   /api/openscreengen/sync/{namespace}/blobs/{key}       auth  write one (multipart `file`)
 *   DELETE /api/openscreengen/sync/{namespace}/blobs/{key}       auth  take one out
 *
 * Every route needs a token and works only on that account's rows; nothing is
 * ever shared. All of it sits behind `cloud_projects_enabled`: the cloud being
 * on means projects and synced parts both, and off means neither, so the
 * editor falls back to the person's own Drive or GitHub.
 *
 * PocketBase runs every handler in its own VM, so each opens with the require
 * (see 060_projects.pb.js).
 */

routerAdd('GET', '/api/openscreengen/sync/{namespace}', (e) => {
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
  const config = openscreengen.settings($app);
  if (!config.cloud_projects_enabled) return e.json(503, { error: 'the cloud is switched off' });
  const auth = openscreengen.authUser($app, e);
  if (auth.fail) return e.json(auth.fail.status, { error: auth.fail.error });
  const namespace = String(e.request.pathValue('namespace') || '');
  if (!openscreengen.SYNC_NAMESPACE_RE.test(namespace)) return e.json(400, { error: 'no such place' });
  try {
    return e.json(200, openscreengen.syncFolderOf(openscreengen.syncItems($app, auth.user.id, namespace), config));
  } catch (err) {
    console.warn('openscreengen: could not read a sync folder —', err);
    return e.json(500, { error: 'that could not be read' });
  }
});

routerAdd('POST', '/api/openscreengen/sync/{namespace}', (e) => {
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
  const config = openscreengen.settings($app);
  if (!config.cloud_projects_enabled) return e.json(503, { error: 'the cloud is switched off' });
  if (!config.writes_enabled) return e.json(503, { error: 'this box is read only right now' });
  const auth = openscreengen.authUser($app, e);
  if (auth.fail) return e.json(auth.fail.status, { error: auth.fail.error });
  const namespace = String(e.request.pathValue('namespace') || '');
  if (!openscreengen.SYNC_NAMESPACE_RE.test(namespace)) return e.json(400, { error: 'no such place' });
  if (!openscreengen.syncItem($app, auth.user.id, namespace, 'folder', '')) {
    const row = new Record($app.findCollectionByNameOrId('sync_items'));
    row.set('owner', auth.user.id);
    row.set('namespace', namespace);
    row.set('kind', 'folder');
    row.set('name', '');
    row.set('size', 0);
    try {
      $app.save(row);
    } catch (err) {
      // Another computer made it this moment: the unique index refused the second. Read on.
      console.warn('openscreengen: making a sync folder —', err);
    }
  }
  try {
    return e.json(200, openscreengen.syncFolderOf(openscreengen.syncItems($app, auth.user.id, namespace), config));
  } catch (err) {
    console.warn('openscreengen: could not read a sync folder —', err);
    return e.json(500, { error: 'that could not be read' });
  }
});

routerAdd('GET', '/api/openscreengen/sync/{namespace}/documents/{name}', (e) => {
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
  const config = openscreengen.settings($app);
  if (!config.cloud_projects_enabled) return e.json(503, { error: 'the cloud is switched off' });
  const auth = openscreengen.authUser($app, e);
  if (auth.fail) return e.json(auth.fail.status, { error: auth.fail.error });
  const namespace = String(e.request.pathValue('namespace') || '');
  const name = String(e.request.pathValue('name') || '');
  if (!openscreengen.SYNC_NAMESPACE_RE.test(namespace) || !openscreengen.SYNC_NAME_RE.test(name)) return e.json(400, { error: 'no such place' });
  const row = openscreengen.syncItem($app, auth.user.id, namespace, 'document', name);
  if (!row) return e.json(404, { error: 'no such document' });
  return openscreengen.serveStoredFile($app, e, row, 'file', name);
});

routerAdd(
  'POST',
  '/api/openscreengen/sync/{namespace}/documents/{name}',
  (e) => {
    const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
    return openscreengen.syncPut($app, e, 'document');
  },
  // A document at its ceiling, plus the form.
  $apis.bodyLimit(20 * 1024 * 1024)
);

routerAdd('GET', '/api/openscreengen/sync/{namespace}/blobs/{key}', (e) => {
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
  const config = openscreengen.settings($app);
  if (!config.cloud_projects_enabled) return e.json(503, { error: 'the cloud is switched off' });
  const auth = openscreengen.authUser($app, e);
  if (auth.fail) return e.json(auth.fail.status, { error: auth.fail.error });
  const namespace = String(e.request.pathValue('namespace') || '');
  const key = String(e.request.pathValue('key') || '');
  if (!openscreengen.SYNC_NAMESPACE_RE.test(namespace) || !openscreengen.SYNC_NAME_RE.test(key)) return e.json(400, { error: 'no such place' });
  const row = openscreengen.syncItem($app, auth.user.id, namespace, 'blob', key);
  if (!row) return e.json(404, { error: 'no such file' });
  return openscreengen.serveStoredFile($app, e, row, 'file', 'file.bin');
});

routerAdd(
  'POST',
  '/api/openscreengen/sync/{namespace}/blobs/{key}',
  (e) => {
    const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
    return openscreengen.syncPut($app, e, 'blob');
  },
  // A blob at its ceiling, plus the form.
  $apis.bodyLimit(100 * 1024 * 1024)
);

routerAdd('DELETE', '/api/openscreengen/sync/{namespace}/blobs/{key}', (e) => {
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
  const config = openscreengen.settings($app);
  if (!config.cloud_projects_enabled) return e.json(503, { error: 'the cloud is switched off' });
  if (!config.writes_enabled) return e.json(503, { error: 'this box is read only right now' });
  const auth = openscreengen.authUser($app, e);
  if (auth.fail) return e.json(auth.fail.status, { error: auth.fail.error });
  const namespace = String(e.request.pathValue('namespace') || '');
  const key = String(e.request.pathValue('key') || '');
  if (!openscreengen.SYNC_NAMESPACE_RE.test(namespace) || !openscreengen.SYNC_NAME_RE.test(key)) return e.json(400, { error: 'no such place' });
  const row = openscreengen.syncItem($app, auth.user.id, namespace, 'blob', key);
  if (!row) return e.json(200, { deleted: false });
  try {
    $app.delete(row);
  } catch (err) {
    console.warn('openscreengen: could not take out a synced file —', err);
    return e.json(500, { error: 'that file could not be taken out' });
  }
  return e.json(200, { deleted: true });
});
