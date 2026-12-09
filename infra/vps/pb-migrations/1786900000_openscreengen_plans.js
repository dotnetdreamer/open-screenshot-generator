/// <reference path="../pb-data/types.d.ts" />

/**
 * Plans: how much one account may keep in the cloud.
 *
 * Before this, three settings rows set the same limits for every account:
 * `max_cloud_projects`, `max_cloud_user_bytes` and `max_cloud_project_bytes`.
 * Now each account is on a plan, and the plan holds those three numbers. The
 * rows stay, and the hooks read them only when no plan can be read
 * (`planFor` in pb-hooks/lib/openscreengen.js).
 *
 *  1. **`plans`**, one row per plan. A limit of 0 means no limit. One plan is
 *     the default, the plan of every account that names none. The dashboard
 *     keeps exactly one default (pb-hooks/105_plans.pb.js).
 *  2. **`users.plan`**, a relation to the account's plan, empty for the
 *     default. Moving the default moves every account that names none.
 *  3. **The three plans the product has planned**: Free (the default, with the
 *     numbers the settings rows held), Premium with 15 projects, and One-time
 *     purchase with no project limit. Storage starts the same on all three.
 *     Seeded only into an empty table.
 *  4. **`plan` in `mod_log.target`**, so plan edits from the dashboard are
 *     recorded like settings edits.
 *
 * ## Same safety pattern as the other migrations
 *
 * Migrations run at boot inside a transaction, and one that throws is a restart
 * loop, not a missing table. The collection and the field are the parts that
 * have to land and are left uncaught. The seed rows and the log value are each
 * caught on their own: without them the hooks fall back to the settings rows,
 * and a plan edit is still made, only not logged.
 */
migrate(
  (app) => {
    // ---------- plans ----------

    let plans = null;
    try {
      plans = app.findCollectionByNameOrId('plans');
    } catch {
      plans = null;
    }
    if (!plans) {
      plans = new Collection({
        type: 'base',
        name: 'plans',
        // Locked: the hooks and the dashboard (a superuser) read it.
        listRule: null,
        viewRule: null,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          { type: 'autodate', name: 'created', onCreate: true },
          { type: 'autodate', name: 'updated', onCreate: true, onUpdate: true },
          // What the dashboard shows, and what a person may one day see.
          { type: 'text', name: 'name', required: true, max: 40 },
          // A short fixed name for scripts and logs: free, premium.
          { type: 'text', name: 'key', required: true, max: 32, pattern: '^[a-z0-9][a-z0-9-]*$' },
          // Projects one account may keep. 0 is no limit.
          { type: 'number', name: 'projects', onlyInt: true, min: 0 },
          // Bytes one account may keep across all its projects. 0 is no limit.
          { type: 'number', name: 'storage_bytes', onlyInt: true, min: 0 },
          // Bytes one project may hold. 0 is no limit.
          { type: 'number', name: 'project_bytes', onlyInt: true, min: 0 },
          { type: 'bool', name: 'is_default' },
          // Where the plan goes in the list.
          { type: 'number', name: 'sort', onlyInt: true },
          // For the operator: who the plan is for, what it costs elsewhere.
          { type: 'text', name: 'note', max: 500 },
        ],
        indexes: ['CREATE UNIQUE INDEX `idx_plans_key` ON `plans` (`key`)'],
      });
      app.save(plans);
    }

    // ---------- users.plan ----------

    const users = app.findCollectionByNameOrId('users');
    let field = null;
    try {
      field = users.fields.getByName('plan');
    } catch {
      field = null;
    }
    if (!field) {
      users.fields.add(
        new RelationField({
          name: 'plan',
          collectionId: plans.id,
          maxSelect: 1,
          // Deleting a plan must never delete accounts. The dashboard moves a
          // plan's accounts to the default before it deletes the plan.
          cascadeDelete: false,
        })
      );
      app.save(users);
    }

    // ---------- the three plans ----------

    try {
      const existing = app.findRecordsByFilter('plans', 'id != ""', '', 1, 0);
      if (!existing.length) {
        /**
         * A settings row as a whole number above 0, or the fallback. A row of 0
         * refused every save under the old reading, and 0 on a plan is no limit,
         * so it is not copied: the plan gets the built in number instead, and no
         * account ends up with more room than the row gave it.
         */
        const stored = (key, fallback) => {
          try {
            const rows = app.findRecordsByFilter('settings', 'key = {:key}', '', 1, 0, { key: key });
            if (!rows.length) return fallback;
            const value = Math.floor(Number(String(rows[0].getString('value') || '').trim()));
            return isFinite(value) && value > 0 ? value : fallback;
          } catch {
            return fallback;
          }
        };
        const storage = stored('max_cloud_user_bytes', 1024 * 1024 * 1024);
        const project = stored('max_cloud_project_bytes', 256 * 1024 * 1024);

        const seed = [
          {
            name: 'Free',
            key: 'free',
            projects: stored('max_cloud_projects', 5),
            is_default: true,
            sort: 10,
            note: 'Every account starts here',
          },
          { name: 'Premium', key: 'premium', projects: 15, is_default: false, sort: 20, note: '' },
          { name: 'One-time purchase', key: 'one-time', projects: 0, is_default: false, sort: 30, note: '' },
        ];
        for (const plan of seed) {
          const record = new Record(plans);
          record.set('name', plan.name);
          record.set('key', plan.key);
          record.set('projects', plan.projects);
          record.set('storage_bytes', storage);
          record.set('project_bytes', project);
          record.set('is_default', plan.is_default);
          record.set('sort', plan.sort);
          record.set('note', plan.note);
          app.save(record);
        }
      }
    } catch (err) {
      console.warn('openscreengen: could not seed the plans, the settings rows set the limits:', err);
    }

    // ---------- plan edits in the moderation log ----------

    try {
      const logs = app.findCollectionByNameOrId('mod_log');
      const target = logs.fields.getByName('target');
      const values = [];
      let has = false;
      for (let i = 0; i < target.values.length; i++) {
        const value = String(target.values[i]);
        values.push(value);
        if (value === 'plan') has = true;
      }
      if (!has) {
        target.values = values.concat(['plan']);
        app.save(logs);
      }
    } catch (err) {
      console.warn('openscreengen: could not add plan to mod_log.target, plan edits will not be logged:', err);
    }
  },
  (app) => {
    /*
     * Down: the field and the table go, and the settings rows set the limits
     * again. The log value stays, because rows already written with it would
     * no longer validate.
     */
    try {
      const users = app.findCollectionByNameOrId('users');
      users.fields.removeByName('plan');
      app.save(users);
    } catch {
      // never added
    }
    try {
      app.delete(app.findCollectionByNameOrId('plans'));
    } catch {
      // never created, or already gone
    }
  }
);
