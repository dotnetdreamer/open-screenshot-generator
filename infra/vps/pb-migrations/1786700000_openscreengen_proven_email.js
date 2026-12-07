/// <reference path="../pb-data/types.d.ts" />

/**
 * `users.proven_email`: the address this box has seen proven for an account,
 * lowercased, or empty.
 *
 * A code sent to an account's address opens it only when that address is the
 * one proven here (`emailProven` in `pb-hooks/lib/openscreengen.js`). Two doors
 * write it. The code door writes the address a code was typed for. The Google
 * door writes the address Google signed in with, but only where Google hosts it
 * (Gmail, or Workspace, which Google marks with `hd`): on any other address
 * Google's `email_verified` can be left over from when the Google account was
 * made, by somebody who no longer has the mailbox.
 *
 * The proof is the address rather than a yes or no so that it cannot follow an
 * account to a new address. Google can move an account to an address it does
 * not host; the proof then stays with the old address, stops matching, and a
 * code sent to the new one is refused with "Continue with Google".
 *
 * ## Accounts made before this file
 *
 * Marked here where the address on them is known to be proven: an account made
 * by code that never signed in with Google, whose address nothing else can
 * change, and a Google account on a Gmail address. A Workspace account is
 * marked at its next Google sign-in, the first time this box sees its `hd`;
 * until then a code sent to it says "Continue with Google", and the Google
 * button still opens it.
 *
 * ## The earlier draft
 *
 * An earlier draft of this change, 1786600000_openscreengen_google_hosted_email.js,
 * kept a yes or no in `users.google_hosted_email`. It never left test boxes.
 * Where it ran, its marks are carried over and the field is removed.
 *
 * The field is the part that has to land and is left uncaught. The marking is
 * caught: an account it misses is marked at its next sign-in.
 */
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users');
    const has = (name) => {
      try {
        return !!users.fields.getByName(name);
      } catch {
        return false;
      }
    };
    if (has('proven_email')) return;

    users.fields.add(new TextField({ name: 'proven_email', max: 255, hidden: true }));
    app.save(users);

    const draft = has('google_hosted_email');
    try {
      app
        .db()
        .newQuery(
          "UPDATE users SET proven_email = LOWER(email) WHERE email != '' AND (" +
            "(email_login = TRUE AND google_sub = '') " +
            "OR (google_sub != '' AND (LOWER(email) LIKE '%@gmail.com' OR LOWER(email) LIKE '%@googlemail.com'))" +
            (draft ? ' OR google_hosted_email = TRUE' : '') +
            ')'
        )
        .execute();
    } catch (err) {
      console.warn('openscreengen: could not mark proven addresses, their owners sign in once to mark them:', err);
    }

    if (draft) {
      users.fields.removeByName('google_hosted_email');
      app.save(users);
    }
  },
  () => {
    /*
     * Down keeps the field, for the reason the accounts migration keeps its
     * own: without it no code opens any account, and an account made by email
     * has no other way in.
     */
  }
);
