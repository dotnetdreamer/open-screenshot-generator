/// <reference path="../pb-data/types.d.ts" />

/**
 * Plans in the control dashboard (dash/views/plans.js and the account drawer).
 *
 *   GET  /api/openscreengen/dash/plans                  -> { plans, unplanned, fallback }
 *   POST /api/openscreengen/dash/plans   { action, ... } -> { ok, note, plan? }
 *
 * The actions are `create`, `update`, `default` (make this plan the one every
 * account without a plan is on), `delete`, and `assign` (put one account on a
 * plan, or back on the default with an empty `plan`).
 *
 * The record API could make each of these writes, and a superuser can still
 * make them in the PocketBase admin. This route is what keeps the rules the
 * hooks rely on (lib/openscreengen.js planFor): exactly one default, limits
 * that are whole numbers of at least 0, keys that stay unique, and no account
 * left naming a plan that was deleted. Each action writes its `mod_log` line
 * after it has landed.
 *
 * Same two rules as 100_dash.pb.js: every handler starts with its requires,
 * because each handler runs in its own VM, and nothing here answers 403,
 * because dash/pb.js signs the operator out on one.
 */

routerAdd('GET', '/api/openscreengen/dash/plans', (e) => {
  const dash = require(`${__hooks}/lib/dash.js`);
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
  if (!dash.superuser(e)) return e.json(401, { error: 'superuser only' });

  const plans = dash.rows(
    $app,
    `SELECT p.id AS id, p.name AS name, p.key AS key, p.projects AS projects,
            p.storage_bytes AS storage_bytes, p.project_bytes AS project_bytes,
            p.is_default AS is_default, p.sort AS sort, COALESCE(p.note, '') AS note,
            COALESCE(p.updated, '') AS updated,
            (SELECT COUNT(*) FROM users u WHERE u.plan = p.id) AS accounts
       FROM plans p ORDER BY p.sort, p.created`,
    null,
    {
      id: '',
      name: '',
      key: '',
      projects: 0,
      storage_bytes: 0,
      project_bytes: 0,
      is_default: false,
      sort: 0,
      note: '',
      updated: '',
      accounts: 0,
    }
  );

  // Accounts that name no plan, or a plan that is gone: they are on the default.
  const unplanned = dash.scalar(
    $app,
    "SELECT COUNT(*) AS n FROM users WHERE COALESCE(plan, '') = '' OR plan NOT IN (SELECT id FROM plans)",
    null,
    0
  );

  // What the hooks use when no plan can be read: the three settings rows.
  const config = openscreengen.settings($app);
  return e.json(200, {
    plans: plans,
    unplanned: unplanned,
    fallback: {
      projects: config.max_cloud_projects,
      storage_bytes: config.max_cloud_user_bytes,
      project_bytes: config.max_cloud_project_bytes,
    },
  });
});

routerAdd('POST', '/api/openscreengen/dash/plans', (e) => {
  const dash = require(`${__hooks}/lib/dash.js`);
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
  if (!dash.superuser(e)) return e.json(401, { error: 'superuser only' });

  const body = openscreengen.readBody(e);
  if (!body) return e.json(400, { error: 'Could not read the request. Refresh the page and try again.' });

  const ACTIONS = ['create', 'update', 'default', 'delete', 'assign'];
  const action = String(body.action || '');
  if (ACTIONS.indexOf(action) === -1) return e.json(400, { error: 'This change is unavailable for plans' });

  const ref = String(body.ref || '');
  if (ref && !/^dash_[a-z0-9]{6,40}$/.test(ref)) return e.json(400, { error: 'Could not submit the change. Refresh the page and try again.' });

  const MAX_PROJECTS = 100000;
  // A petabyte. Past it a number is a typo, not a plan.
  const MAX_BYTES = 1024 * 1024 * 1024 * 1024 * 1024;

  const clamp = (value, max) =>
    String(value === null || value === undefined ? '' : value)
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  /** A limit from the body: a whole number from 0 to `max`, or null when it is not one. */
  const limit = (value, max) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    if (!isFinite(n) || Math.floor(n) !== n || n < 0 || n > max) return null;
    return n;
  };

  const findPlan = (app, id) => {
    if (!dash.RECORD_ID_RE.test(String(id || ''))) return null;
    try {
      return app.findRecordById('plans', String(id));
    } catch {
      return null;
    }
  };

  const describe = (plan) => {
    const size = (bytes) => (bytes > 0 ? `${Math.round((bytes / 1048576) * 10) / 10} MB` : 'no limit');
    const projects = plan.getInt('projects');
    return `${projects > 0 ? projects : 'no limit on'} projects, ${size(plan.getInt('storage_bytes'))} per account, ${size(
      plan.getInt('project_bytes')
    )} per project`;
  };

  const shape = (plan) => ({
    id: plan.id,
    name: plan.getString('name'),
    key: plan.getString('key'),
    projects: plan.getInt('projects'),
    storage_bytes: plan.getInt('storage_bytes'),
    project_bytes: plan.getInt('project_bytes'),
    is_default: plan.getBool('is_default'),
    sort: plan.getInt('sort'),
    note: plan.getString('note'),
  });

  // ---------- put one account on a plan ----------

  if (action === 'assign') {
    const accountId = String(body.account || '');
    if (!dash.RECORD_ID_RE.test(accountId)) return e.json(400, { error: 'This account ID is invalid' });
    let account = null;
    try {
      account = $app.findRecordById('users', accountId);
    } catch {
      account = null;
    }
    if (!account) return e.json(404, { error: 'Account not found' });

    const planId = String(body.plan || '');
    let plan = null;
    if (planId) {
      plan = findPlan($app, planId);
      if (!plan) return e.json(404, { error: 'Plan not found' });
    }

    const before = account.getString('plan');
    // As SQL rather than a record save, so `updated` does not move and the
    // rename hook in 050_discover.pb.js does not reindex the account's posts.
    try {
      $app
        .db()
        .newQuery('UPDATE users SET plan = {:plan} WHERE id = {:id}')
        .bind({ plan: plan ? plan.id : '', id: account.id })
        .execute();
    } catch (err) {
      console.warn('openscreengen dash: could not change a plan:', err);
      return e.json(500, { error: 'Could not change the account plan' });
    }

    const named = plan ? plan.getString('name') : 'the default plan';
    const note = before === (plan ? plan.id : '') ? `already on ${named}` : `moved to ${named}`;
    dash.writeLog($app, e, {
      target: 'account',
      target_id: account.id,
      action: 'plan',
      label: clamp(account.getString('display_name') || account.getString('name') || account.getString('handle'), 160),
      note: note,
      ref: ref,
    });
    return e.json(200, { ok: true, note: note });
  }

  // ---------- create and update ----------

  if (action === 'create' || action === 'update') {
    let plan = null;
    if (action === 'update') {
      plan = findPlan($app, body.id);
      if (!plan) return e.json(404, { error: 'Plan not found' });
    }

    const name = clamp(body.name, 40);
    if (!name) return e.json(400, { error: 'Enter a plan name' });
    const key = clamp(body.key, 32).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(key)) {
      return e.json(400, { error: 'Start the plan ID with a letter or number. Use lowercase letters, numbers and hyphens.' });
    }
    const projects = limit(body.projects, MAX_PROJECTS);
    if (projects === null) return e.json(400, { error: `Enter a whole number from 0 to ${MAX_PROJECTS} for projects per account. Use 0 for no limit.` });
    const storage = limit(body.storage_bytes, MAX_BYTES);
    if (storage === null) return e.json(400, { error: 'Choose a valid total storage limit per account. Use 0 for no limit.' });
    const project = limit(body.project_bytes, MAX_BYTES);
    if (project === null) return e.json(400, { error: 'Choose a valid size limit per project. Use 0 for no limit.' });
    const note = clamp(body.note, 500);

    // Checked here rather than left to the unique index, so the operator reads
    // which key is taken instead of a validation error about an index.
    try {
      const same = $app.findRecordsByFilter('plans', 'key = {:key}', '', 2, 0, { key: key });
      if (same.some((row) => !plan || row.id !== plan.id)) {
        return e.json(400, { error: `Another plan uses the ID "${key}". Choose a different ID.` });
      }
    } catch {
      // the save below still meets the unique index
    }

    const before = plan ? describe(plan) : '';
    if (!plan) {
      plan = new Record($app.findCollectionByNameOrId('plans'));
      plan.set('is_default', false);
      const last = dash.scalar($app, 'SELECT COALESCE(MAX(sort), 0) AS n FROM plans', null, 0);
      plan.set('sort', last + 10);
    }
    plan.set('name', name);
    plan.set('key', key);
    plan.set('projects', projects);
    plan.set('storage_bytes', storage);
    plan.set('project_bytes', project);
    plan.set('note', note);
    try {
      $app.save(plan);
    } catch (err) {
      console.warn('openscreengen dash: could not save a plan:', err);
      return e.json(400, { error: 'Could not save the plan. Check that the plan ID is unique.' });
    }

    const after = describe(plan);
    const logNote = action === 'create' ? `created with ${after}` : before === after ? 'limits unchanged' : `from ${before} to ${after}`;
    dash.writeLog($app, e, { target: 'plan', target_id: plan.id, action: action, label: name, note: logNote, ref: ref });
    return e.json(200, { ok: true, note: logNote, plan: shape(plan) });
  }

  // ---------- make default, delete ----------

  const plan = findPlan($app, body.id);
  if (!plan) return e.json(404, { error: 'Plan not found' });
  const name = plan.getString('name');

  if (action === 'default') {
    try {
      $app.runInTransaction((txApp) => {
        txApp.db().newQuery('UPDATE plans SET is_default = (id = {:id})').bind({ id: plan.id }).execute();
      });
    } catch (err) {
      console.warn('openscreengen dash: could not change the default plan:', err);
      return e.json(500, { error: 'Could not change the default plan' });
    }
    const note = 'this is now the plan for accounts that use the default';
    dash.writeLog($app, e, { target: 'plan', target_id: plan.id, action: 'default', label: name, note: note, ref: ref });
    return e.json(200, { ok: true, note: note });
  }

  // delete
  if (plan.getBool('is_default')) {
    return e.json(400, { error: 'Make another plan the default before deleting this plan' });
  }
  let moved = 0;
  try {
    $app.runInTransaction((txApp) => {
      // Its accounts go back to the default before the plan goes, so no
      // account is left naming a plan that does not exist.
      moved = txApp
        .db()
        .newQuery("UPDATE users SET plan = '' WHERE plan = {:id}")
        .bind({ id: plan.id })
        .execute()
        .rowsAffected();
      txApp.delete(txApp.findRecordById('plans', plan.id));
    });
  } catch (err) {
    console.warn('openscreengen dash: could not delete a plan:', err);
    return e.json(500, { error: 'Could not delete the plan' });
  }
  const note = moved
    ? `deleted. ${moved} ${moved === 1 ? 'account moved' : 'accounts moved'} to the default plan.`
    : 'deleted';
  dash.writeLog($app, e, { target: 'plan', target_id: plan.id, action: 'delete', label: name, note: note, ref: ref });
  return e.json(200, { ok: true, note: note });
});
