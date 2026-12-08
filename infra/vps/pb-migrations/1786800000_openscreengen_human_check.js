/// <reference path="../pb-data/types.d.ts" />

/**
 * The human check in front of the code door: the table that counts sign-in
 * tries, and the settings rows that tune the check.
 *
 * The check itself is `pb-hooks/lib/humanCheck.js`, and the routes that call it
 * are in `pb-hooks/045_email_auth.pb.js`.
 *
 *  1. **`signin_tries`**, one row per try at the door: a code asked for or a
 *     code typed back. It holds keyed hashes of the address and of the IP,
 *     never either one, and the proof a check was solved with. The cron in 045
 *     deletes every row a day after it was written. The unique index on
 *     `proof` is what spends a solved check, so it is created with the table.
 *  2. **The settings rows** for when the check is asked for and how hard it is.
 *
 * ## Same safety pattern as the other migrations
 *
 * Migrations run at boot inside a transaction, and one that throws is a restart
 * loop, not a missing table. The collection is the part that has to land and is
 * left uncaught. Every seed row is caught on its own, because
 * `lib/openscreengen.js` carries a default for each key.
 */
migrate(
  (app) => {
    // ---------- signin_tries ----------

    let tries = null;
    try {
      tries = app.findCollectionByNameOrId('signin_tries');
    } catch {
      tries = null;
    }
    if (!tries) {
      tries = new Collection({
        type: 'base',
        name: 'signin_tries',
        // Locked like every other collection here: only the hooks read it.
        listRule: null,
        viewRule: null,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          // Every count reads it, and it is not implicit since v0.23.
          { type: 'autodate', name: 'created', onCreate: true },
          // `send` for a code asked for, `code` for a code typed back.
          { type: 'text', name: 'kind', max: 8 },
          // A keyed hash of the address (lib/humanCheck.js addressTag).
          { type: 'text', name: 'email_hash', max: 64, hidden: true },
          // A keyed hash of the IP, empty unless the box knows real IPs.
          { type: 'text', name: 'ip_hash', max: 64, hidden: true },
          // The hash of the challenge this try solved, empty when none was needed.
          { type: 'text', name: 'proof', max: 64, hidden: true },
        ],
        indexes: [
          'CREATE INDEX `idx_signin_tries_email` ON `signin_tries` (`email_hash`, `created`)',
          'CREATE INDEX `idx_signin_tries_ip` ON `signin_tries` (`ip_hash`, `created`)',
          'CREATE INDEX `idx_signin_tries_created` ON `signin_tries` (`created`)',
          "CREATE UNIQUE INDEX `idx_signin_tries_proof` ON `signin_tries` (`proof`) WHERE `proof` != ''",
        ],
      });
      app.save(tries);
    }

    // ---------- settings ----------

    let settings = null;
    try {
      settings = app.findCollectionByNameOrId('settings');
    } catch {
      settings = null;
    }
    if (!settings) return;

    const seed = [
      [
        'captcha_enabled',
        'true',
        'Ask for a human check at the email code door when sign-in tries pile up',
      ],
      [
        'captcha_after_tries',
        '5',
        'Tries one email address or one IP address gets before the check. 0 asks on every try',
      ],
      [
        'captcha_window_minutes',
        '60',
        'How many minutes back tries are counted, at most 1440',
      ],
      [
        'captcha_box_tries_per_hour',
        '500',
        'Tries this server takes in an hour before everyone gets the check. 0 turns this off',
      ],
      [
        'captcha_work',
        '1000000',
        'How hard the first check is: the most hashes a device tries. Each try past the limit doubles it',
      ],
      [
        'captcha_max_work',
        '16000000',
        'The hardest a check gets, however many tries were made',
      ],
      [
        'captcha_checkbox',
        'false',
        "Show an I'm a person box that people tick before the check runs. Only the exact word true turns it on",
      ],
    ];

    for (const [key, value, description] of seed) {
      try {
        let rows = [];
        try {
          rows = app.findRecordsByFilter('settings', 'key = {:key}', '', 1, 0, { key: key });
        } catch {
          rows = [];
        }
        if (rows.length) continue;
        const record = new Record(settings);
        record.set('key', key);
        record.set('value', value);
        record.set('description', String(description).slice(0, 500));
        app.save(record);
      } catch (err) {
        console.warn(`openscreengen: could not seed settings.${key}, using the hook default:`, err);
      }
    }
  },
  (app) => {
    // Down: the table and its settings rows go. Nothing else points at either.
    try {
      app.delete(app.findCollectionByNameOrId('signin_tries'));
    } catch {
      // never created, or already gone
    }
    for (const key of [
      'captcha_enabled',
      'captcha_after_tries',
      'captcha_window_minutes',
      'captcha_box_tries_per_hour',
      'captcha_work',
      'captcha_max_work',
      'captcha_checkbox',
    ]) {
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
