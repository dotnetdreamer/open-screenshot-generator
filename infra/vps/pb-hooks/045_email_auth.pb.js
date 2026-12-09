/// <reference path="../pb-data/types.d.ts" />

/**
 * The code door: sign in with a six digit code sent by email.
 *
 *   POST /api/openscreengen/auth/email/code   { email }         -> { ok, resendAfter, expiresIn, digits }
 *   POST /api/openscreengen/auth/email        { email, code }   -> { token, record, isNew?, needsName }
 *
 * The first route mails a code, the second trades the right code for the same
 * session the Google and GitHub doors mint (040_auth.pb.js). An address nobody
 * has used before gets an account. An address already on an account opens it
 * only when this box has seen that address proven for it, by a code or by Google
 * where Google hosts the address (`emailProven`); otherwise the answer names the
 * door that does open it. lib/openscreengen.js has the account side,
 * `signInWithEmail`.
 *
 * ## What this door must not do
 *
 *  - **Say whether an address has an account.** The first route answers the
 *    same way for every address it accepts, including one on a banned account.
 *    That one gets no mail, and nothing else about it differs: its code counts
 *    against the limits and takes guesses like any other, and its answer takes
 *    about as long as a mail would. Only somebody holding the code learns
 *    anything, and by then they have shown the mailbox is theirs.
 *  - **Keep codes or addresses.** A code is stored as an HMAC keyed with a
 *    secret only this box has, older codes for an address stop working once a
 *    newer one has been mailed (not before, so a resend that fails leaves the
 *    last code working), and the cron at the bottom deletes every row a day
 *    after it was written. Logs carry no address: SMTP errors quote the
 *    recipient, so they are scrubbed first.
 *  - **Be a way to fill somebody's inbox.** One address gets a code at most
 *    every `email_code_resend_seconds`, `email_codes_per_address_hour` an hour
 *    and `email_codes_per_address_day` a day; one IP `email_codes_per_ip_hour`
 *    (when the box knows real IPs); the whole box `email_codes_per_hour`.
 *  - **Be guessable.** A code gets `email_code_attempts` tries, counted by an
 *    UPDATE that two tries at once cannot slip past, and is spent by another
 *    that only one request can win. With the daily cap that is at most fifty
 *    guesses at a million codes per address per day.
 *  - **Be cheap to hammer.** Both routes count every try, and once an address
 *    or an IP has made `captcha_after_tries` in `captcha_window_minutes`, the
 *    next try needs a solved human check (lib/humanCheck.js) before anything
 *    above is looked at. The check is a proof of work the editor solves in
 *    about a second, and it doubles with each try past the limit.
 *
 * Both routes stay shut until the box can send mail (`emailDoorOpen`), and the
 * editor hides the form until `/auth/methods` says `email: true`. The send
 * route also shuts for a few minutes after the mail server could not be used
 * at all (`markMailDown`); the trade route stays open then, so a code already
 * in somebody's inbox still works.
 */

// ---------- send a code ----------

routerAdd('POST', '/api/openscreengen/auth/email/code', (e) => {
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);

  const config = openscreengen.settings($app);
  if (!config.enabled || !config.signin_enabled) return e.json(503, { error: 'Sign-in is unavailable' });
  if (!openscreengen.emailDoorOpen($app, config)) {
    // When the door is shut for a few minutes after the mail server failed, the
    // editor is told for how long, so it hides the form until then and not for
    // the whole visit.
    const downFor = openscreengen.mailDownSeconds($app);
    return e.json(
      503,
      downFor
        ? { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: downFor }
        : { error: 'Email sign-in is unavailable', reason: 'off' }
    );
  }

  const body = openscreengen.readBody(e);
  if (!body) return e.json(400, { error: 'Could not read the request' });

  const email = openscreengen.normalizeEmail(body.email);
  if (!email) return e.json(400, { error: 'Enter a valid email address', reason: 'invalid' });

  // Behind Caddy with no trusted proxy header set, every request comes from
  // Caddy's address, and a per-IP limit would be a second box-wide one.
  let ip = '';
  if (openscreengen.knowsRealIPs($app)) {
    try {
      ip = String(e.realIP() || '');
    } catch {
      ip = '';
    }
  }

  // Before any limit below, so a script past the human check learns nothing
  // about this address without solving it.
  const checked = require(`${__hooks}/lib/humanCheck.js`).guard($app, config, 'send', email, ip, body);
  if (checked) return e.json(checked.status, checked.body);

  const MINUTE = openscreengen.MINUTE;
  const HOUR = openscreengen.HOUR;
  const DAY = openscreengen.DAY;

  /**
   * 429 with the wait in both the header and the body. `reason` lets the editor
   * word it; the seconds let it count down.
   */
  const tooMany = (reason, seconds) => {
    const wait = Math.max(1, Math.ceil(seconds));
    try {
      e.response.header().set('Retry-After', String(wait));
    } catch {
      // the body carries it as well
    }
    return e.json(429, { error: 'Too many codes requested', reason: reason, retryAfter: wait });
  };

  const sameAddress = { email: email };

  // The gap between two codes for one address.
  const gapMs = config.email_code_resend_seconds * 1000;
  if (gapMs > 0) {
    const recent = openscreengen.countEmailCodes($app, 'email = {:email}', sameAddress, gapMs);
    if (recent.n > 0) return tooMany('wait', openscreengen.secondsUntilOlderThan(recent.oldest, gapMs));
  }

  const hour = openscreengen.countEmailCodes($app, 'email = {:email}', sameAddress, HOUR);
  if (hour.n >= config.email_codes_per_address_hour) {
    return tooMany('address', openscreengen.secondsUntilOlderThan(hour.oldest, HOUR));
  }
  const day = openscreengen.countEmailCodes($app, 'email = {:email}', sameAddress, DAY);
  if (day.n >= config.email_codes_per_address_day) {
    return tooMany('address', openscreengen.secondsUntilOlderThan(day.oldest, DAY));
  }

  let ipKey = '';
  if (ip) {
    ipKey = openscreengen.ipHash($app, ip);
    if (ipKey) {
      const fromHere = openscreengen.countEmailCodes($app, 'ip_hash = {:ip}', { ip: ipKey }, HOUR);
      if (fromHere.n >= config.email_codes_per_ip_hour) {
        return tooMany('ip', openscreengen.secondsUntilOlderThan(fromHere.oldest, HOUR));
      }
    }
  }

  const everyone = openscreengen.countEmailCodes($app, '1 = 1', null, HOUR);
  if (everyone.n >= config.email_codes_per_hour) {
    return tooMany('busy', openscreengen.secondsUntilOlderThan(everyone.oldest, HOUR));
  }

  const minutes = config.email_code_minutes > 0 ? config.email_code_minutes : 10;
  const sent = {
    ok: true,
    resendAfter: config.email_code_resend_seconds,
    expiresIn: Math.round(minutes * 60),
    digits: 6,
  };

  /*
   * A banned account's address is sent nothing, and that is the only
   * difference. Its code is written, counted by the limits above, made live
   * and retired like any other, and the answer comes after about as long as a
   * mail takes to send. So neither the answers to it, nor the answers to the
   * next requests and guesses, nor the time they take say who is banned.
   * Nobody ever sees that code, and a lucky guess still meets the ban in
   * `signInWithEmail`.
   */
  const holder = openscreengen.findUserByEmail($app, email);
  const banned = !!(holder && holder.getBool('banned'));

  const code = $security.randomStringWithAlphabet(6, '0123456789');

  /*
   * The row is written before the mail goes, so the limits above count it and
   * two requests at once cannot both slip under them. It is written with no
   * expiry, which the trade route below reads as "not a code yet": until this
   * mail has left, the code sent before it, if any, is still the one that works.
   * A resend that fails then costs the person nothing.
   */
  const record = new Record($app.findCollectionByNameOrId('email_codes'));
  record.set('email', email);
  record.set('code_hash', openscreengen.emailCodeHash($app, email, code));
  record.set('expires_at', 0);
  record.set('attempts', 0);
  record.set('used', false);
  record.set('ip_hash', ipKey);
  try {
    $app.save(record);
  } catch (err) {
    console.warn('openscreengen: could not save an email code:', err);
    return e.json(500, { error: 'Could not prepare your code' });
  }

  if (banned) {
    openscreengen.waitAsLongAsAMail($app);
  } else {
    const mail = require(`${__hooks}/lib/signinMail.js`);
    const meta = $app.settings().meta;
    const startedAt = Date.now();
    try {
      $app.newMailClient().send(
        new MailerMessage({
          from: { address: meta.senderAddress, name: meta.senderName || 'Open Screenshot Generator' },
          to: [{ address: email }],
          subject: mail.subject(code),
          html: mail.html(code, minutes),
          text: mail.text(code, minutes),
        })
      );
    } catch (err) {
      /*
       * A code that never left is not one the address should be charged for,
       * so the row goes, and the code before it keeps working. The error is
       * logged without the recipient: mail servers quote it back in their
       * refusals.
       */
      try {
        $app.delete(record);
      } catch {
        // the cron takes it within a day; with no expiry it never works
      }
      console.warn(
        'openscreengen: could not send a sign-in email:',
        String(err).replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, '<address>')
      );
      // A mail server that cannot be used at all shuts the door for a while, so
      // the next person sees Google and GitHub rather than a form that fails.
      if (openscreengen.mailServerUnusable(err)) {
        const downFor = openscreengen.markMailDown($app);
        return e.json(503, { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: downFor });
      }
      return e.json(502, { error: 'Could not send your code', reason: 'send' });
    }
    openscreengen.noteMailTime($app, Date.now() - startedAt);
  }

  /*
   * Sent. One statement makes this code live and retires every older one for
   * the address, so there is no moment with two codes or with none. Only the
   * newest code counts, and a guess at an older one is a guess at nothing.
   */
  try {
    $app
      .db()
      .newQuery(
        'UPDATE email_codes SET used = (id != {:id}), expires_at = CASE WHEN id = {:id} THEN {:expires} ELSE expires_at END ' +
          'WHERE email = {:email} AND (used = FALSE OR id = {:id})'
      )
      .bind({ id: record.id, expires: Date.now() + minutes * MINUTE, email: email })
      .execute();
  } catch (err) {
    console.warn('openscreengen: could not start an email code:', err);
    return e.json(500, { error: 'Could not prepare your code' });
  }

  return e.json(200, sent);
});

// ---------- trade a code for a session ----------

routerAdd('POST', '/api/openscreengen/auth/email', (e) => {
  const openscreengen = require(`${__hooks}/lib/openscreengen.js`);

  const config = openscreengen.settings($app);
  if (!config.enabled || !config.signin_enabled) return e.json(503, { error: 'Sign-in is unavailable' });
  // The settings switch only, not the mail settings: a code already in
  // somebody's inbox still works if SMTP is switched off after it was sent.
  if (!config.email_signin_enabled) {
    return e.json(503, { error: 'Email sign-in is unavailable', reason: 'off' });
  }

  const body = openscreengen.readBody(e);
  if (!body) return e.json(400, { error: 'Could not read the request' });

  const email = openscreengen.normalizeEmail(body.email);
  if (!email) return e.json(400, { error: 'Enter a valid email address', reason: 'invalid' });

  // Spaces and dashes from a pasted "123 456" or "123-456" are dropped.
  const code = String(body.code === null || body.code === undefined ? '' : body.code).replace(/[\s-]+/g, '');
  if (!/^[0-9]{6}$/.test(code)) return e.json(400, { error: 'Enter all six digits', reason: 'format' });

  let ip = '';
  if (openscreengen.knowsRealIPs($app)) {
    try {
      ip = String(e.realIP() || '');
    } catch {
      ip = '';
    }
  }
  // Before the code is looked at, so a try that needs the human check costs
  // the code none of its tries.
  const checked = require(`${__hooks}/lib/humanCheck.js`).guard($app, config, 'code', email, ip, body);
  if (checked) return e.json(checked.status, checked.body);

  // The newest code that went out. One still being mailed has no expiry yet
  // and is skipped, so the code before it works until the new one arrives.
  let row = null;
  try {
    const rows = $app.findRecordsByFilter('email_codes', 'email = {:email} && used = false && expires_at > 0', '-created', 1, 0, {
      email: email,
    });
    row = rows.length ? rows[0] : null;
  } catch {
    row = null;
  }
  if (!row || row.getInt('expires_at') <= Date.now()) {
    return e.json(400, { error: 'This code has expired', reason: 'expired' });
  }

  // Count the try before looking at it. The WHERE is the limit, so two tries
  // arriving together cannot both read "one left".
  let counted = 0;
  try {
    counted = $app
      .db()
      .newQuery('UPDATE email_codes SET attempts = attempts + 1 WHERE id = {:id} AND used = FALSE AND attempts < {:max}')
      .bind({ id: row.id, max: config.email_code_attempts })
      .execute()
      .rowsAffected();
  } catch (err) {
    console.warn('openscreengen: could not count an email code try:', err);
    return e.json(500, { error: 'Could not check your code' });
  }
  if (counted !== 1) return e.json(400, { error: 'Too many tries for this code', reason: 'locked' });

  if (!$security.equal(row.getString('code_hash'), openscreengen.emailCodeHash($app, email, code))) {
    const left = Math.max(0, config.email_code_attempts - (row.getInt('attempts') + 1));
    return e.json(400, {
      error: left ? 'This code is incorrect' : 'Too many tries for this code',
      reason: left ? 'wrong' : 'locked',
      attemptsLeft: left,
    });
  }

  // Spend it. However many requests carried the right code, one gets past here.
  let spent = 0;
  try {
    spent = $app
      .db()
      .newQuery('UPDATE email_codes SET used = TRUE WHERE id = {:id} AND used = FALSE')
      .bind({ id: row.id })
      .execute()
      .rowsAffected();
  } catch (err) {
    console.warn('openscreengen: could not spend an email code:', err);
    return e.json(500, { error: 'Could not check your code' });
  }
  if (spent !== 1) return e.json(400, { error: 'This code has already been used', reason: 'used' });

  return openscreengen.signInWithEmail($app, e, email);
});

// ---------- forget them ----------

/*
 * Every code row goes a day after it was written, used or not. That is longer
 * than the longest limit window (a day per address) and short enough that the
 * table never becomes a list of addresses that tried to sign in.
 */
cronAdd('openscreengen_email_codes_cleanup', '23 * * * *', () => {
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().replace('T', ' ');
    $app.db().newQuery('DELETE FROM email_codes WHERE created < {:cutoff}').bind({ cutoff: cutoff }).execute();
  } catch (err) {
    console.warn('openscreengen: could not clear old email codes:', err);
  }
});

/*
 * The tries the human check counts go after a day too, the longest window it
 * can be set to (lib/humanCheck.js). A proof is spent by its row, and a
 * challenge expires ten minutes after it was issued, so dropping the row cannot
 * let a proof be used twice.
 */
cronAdd('openscreengen_signin_tries_cleanup', '37 * * * *', () => {
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().replace('T', ' ');
    $app.db().newQuery('DELETE FROM signin_tries WHERE created < {:cutoff}').bind({ cutoff: cutoff }).execute();
  } catch (err) {
    console.warn('openscreengen: could not clear old sign-in tries:', err);
  }
});
