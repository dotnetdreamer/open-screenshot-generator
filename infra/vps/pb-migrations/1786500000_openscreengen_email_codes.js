/// <reference path="../pb-data/types.d.ts" />

/**
 * The third sign-in door: a six digit code sent to an email address.
 *
 * Google and GitHub sign in with a token the editor already holds
 * (`pb-hooks/040_auth.pb.js`). This door is for somebody with neither, or who
 * would rather not connect either: they type an address, the box mails a code,
 * and typing the code back mints the same PocketBase session the other two
 * doors mint. The routes are in `pb-hooks/045_email_auth.pb.js`.
 *
 * Three things here, and nothing else:
 *
 *  1. **`users.email_login`**, set the first time an account signs in with a
 *     code. The dashboard shows it as one of the account's doors, and the
 *     editor asks such an account for a name. It is not what lets a code open
 *     an account, or Google join one: that is the address proven for it,
 *     `users.proven_email`, from 1786700000_openscreengen_proven_email.js.
 *  2. **`email_codes`**, one row per code sent. The code itself is never stored,
 *     only an HMAC of it, and a cron in 045 deletes every row a day after it was
 *     written, so the table never becomes a list of addresses.
 *  3. **The settings rows** for the door and its limits.
 *
 * ## The built-in OTP flow stays shut
 *
 * PocketBase has its own one-time-password routes, and `users.authRule = null`
 * keeps them closed on purpose (see 1786000000_openscreengen_accounts.js). They
 * would send PocketBase's stock mail, answer in PocketBase's shape, and could
 * not join an address to an account made through the Google door. The routes in
 * 045 are written out instead, like every other route on this box.
 *
 * ## Same safety pattern as the other migrations
 *
 * Migrations run at boot inside a transaction, and one that throws is a restart
 * loop, not a missing table. The field and the collection are the parts that
 * have to land and are left uncaught. Every seed row is caught on its own,
 * because lib/openscreengen.js carries a default for each.
 */
migrate(
  (app) => {
    // ---------- users.email_login ----------

    const users = app.findCollectionByNameOrId('users');
    let existing = null;
    try {
      existing = users.fields.getByName('email_login');
    } catch {
      existing = null;
    }
    if (!existing) {
      users.fields.add(new BoolField({ name: 'email_login' }));
      app.save(users);
    }

    // ---------- email_codes ----------

    let codes = null;
    try {
      codes = app.findCollectionByNameOrId('email_codes');
    } catch {
      codes = null;
    }

    if (!codes) {
      codes = new Collection({
        type: 'base',
        name: 'email_codes',
        // Locked in every direction, like every other collection here. The two
        // routes in 045 are the only readers and writers.
        listRule: null,
        viewRule: null,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          // Not implicit since v0.23. The rate limits and the clean-up both
          // read `created`.
          { type: 'autodate', name: 'created', onCreate: true },
          { type: 'autodate', name: 'updated', onCreate: true, onUpdate: true },
          // Lower case, trimmed. 254 is the longest address SMTP carries.
          { type: 'text', name: 'email', max: 254, required: true },
          /*
           * HMAC-SHA256 of the address and the code, keyed with a secret only
           * this box holds. A copy of the database is then not a list of live
           * codes, and the HMAC rather than a plain hash means six digits cannot
           * be recovered by trying all million of them against it.
           */
          { type: 'text', name: 'code_hash', max: 128, required: true, hidden: true },
          // Epoch milliseconds. A number rather than a date field so the
          // comparison in the route is arithmetic, not date formatting. Zero
          // while the code's mail is still on its way: not a code yet.
          { type: 'number', name: 'expires_at', onlyInt: true, min: 0 },
          // Every try counts, right or wrong, and the route stops at the limit
          // with an UPDATE that cannot race past it.
          { type: 'number', name: 'attempts', onlyInt: true, min: 0 },
          // Set when the code signs somebody in, and on every older code for
          // the same address once a newer one has been mailed.
          { type: 'bool', name: 'used' },
          /*
           * An HMAC of the sender's IP, for the per-IP limit, and empty unless
           * the box knows real IPs (Settings > Application > User IP proxy
           * headers). Hashed so the table holds no addresses of either kind
           * that outlive the day it is kept for.
           */
          { type: 'text', name: 'ip_hash', max: 128, hidden: true },
        ],
        indexes: [
          'CREATE INDEX `idx_email_codes_email` ON `email_codes` (`email`, `created`)',
          'CREATE INDEX `idx_email_codes_ip` ON `email_codes` (`ip_hash`, `created`)',
          'CREATE INDEX `idx_email_codes_created` ON `email_codes` (`created`)',
        ],
      });
      app.save(codes);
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
        'email_signin_enabled',
        'true',
        'Let people sign in with email codes. Requires SMTP under Mail settings',
      ],
      [
        'email_code_minutes',
        '10',
        'How many minutes a code works after sending',
      ],
      [
        'email_code_attempts',
        '5',
        'How many tries a code allows before the person needs a new one',
      ],
      [
        'email_code_resend_seconds',
        '30',
        'How many seconds to wait before resending to the same email address',
      ],
      [
        'email_codes_per_address_hour',
        '5',
        'Maximum codes per email address per hour',
      ],
      [
        'email_codes_per_address_day',
        '10',
        'Maximum codes per email address in 24 hours',
      ],
      [
        'email_codes_per_ip_hour',
        '20',
        'Maximum codes per IP address per hour. Requires User IP proxy headers under Application settings',
      ],
      [
        'email_codes_per_hour',
        '300',
        'Maximum codes this server sends per hour',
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
    /*
     * Down. The codes table and its settings go; `users.email_login` stays, for
     * the reason the accounts migration keeps its fields: dropping it would make
     * every account made by email a stranger to the Google door.
     */
    try {
      app.delete(app.findCollectionByNameOrId('email_codes'));
    } catch {
      // never created, or already gone
    }
    for (const key of [
      'email_signin_enabled',
      'email_code_minutes',
      'email_code_attempts',
      'email_code_resend_seconds',
      'email_codes_per_address_hour',
      'email_codes_per_address_day',
      'email_codes_per_ip_hour',
      'email_codes_per_hour',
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
