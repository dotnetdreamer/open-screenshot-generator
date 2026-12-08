/// <reference path="../../pb-data/types.d.ts" />

/**
 * The human check in front of the code door (045_email_auth.pb.js): a small
 * proof of work that the editor solves when sign-in tries pile up.
 *
 * ## When it is asked for
 *
 * Every try at the door, a code asked for or a code typed back, is written to
 * `signin_tries` as keyed hashes of the address and, when the box knows real
 * IPs, of the IP. Once an address or an IP has made `captcha_after_tries` tries
 * in the last `captcha_window_minutes`, the next try is answered 428 with a
 * challenge and the door does not look at it. The same happens to every try
 * while the whole box has seen `captcha_box_tries_per_hour` tries in the last
 * hour. A try answered 428 is not counted, so asking for challenges costs a
 * script nothing and buys it nothing either: what counts is a try that got in.
 *
 * ## The challenge
 *
 * The box picks a number between 0 and `maxNumber` and sends `sha256(salt +
 * number)` without the number. The editor tries numbers from 0 up until the
 * hash matches and sends the number back with the try. A person waits about a
 * second. A script making thousands of tries pays CPU time for each one, and
 * each try past the limit doubles `maxNumber`, up to `captcha_max_work`.
 *
 * Nothing is stored when a challenge is issued. The salt says what it is for
 * (the door, a tag of the address, the work and the expiry) and ends in a dot,
 * so no digits can move between the salt and the number. The signature is an
 * HMAC over the salt and the hash, keyed with a secret only this box has. So a
 * challenge cannot be moved to another address or door, made easier, or used
 * after it expires. A solved one is spent by the unique index on
 * `signin_tries.proof`, which is the one write that has to succeed.
 *
 * ## What it is not
 *
 * Proof of work slows a script down and does not stop one that will pay. The
 * limits in 045 stay the hard ceiling on mail and on guesses. This sits in
 * front of them, so a burst of tries costs the sender before it costs the box.
 * A banned address meets it the same way as any other, before anything looks
 * at the address.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** How long a challenge can be solved and used. */
const CHALLENGE_MS = 10 * MINUTE;
/** Rows are kept a day (the cron in 045), so no window can be longer. */
const MAX_WINDOW_MINUTES = 24 * 60;
/** The least work a check asks for, whatever the settings say. */
const MIN_WORK = 1000;
/**
 * The most, so a typo in the settings cannot hang the editor: about a minute at
 * worst on an M1 Pro laptop in Safari's engine, which tries 1.5 million numbers
 * a second with the editor's solver (Chrome's engine tries 2.8 million).
 */
const MAX_WORK = 100000000;
/** The doors a challenge can be for. */
const KINDS = ['send', 'code'];

const HEX64_RE = /^[0-9a-f]{64}$/;
const TAG_RE = /^[0-9a-f]{32}$/;
const NUMBER_RE = /^(0|[1-9][0-9]{0,9})$/;

/**
 * The HMAC key for tags and signatures. Derived from the users collection's
 * token secret like the email code key, with its own prefix, so nothing signed
 * here can stand in for anything signed there.
 */
function checkKey(app) {
  let secret = '';
  try {
    secret = String(app.findCollectionByNameOrId('users').authToken.secret || '');
  } catch {
    secret = '';
  }
  return `openscreengen human check\n${secret}`;
}

/** A tag of the address: enough to count and bind by, never the address. */
function addressTag(app, email) {
  return $security.hs256(`address\n${email}`, checkKey(app)).slice(0, 32);
}

/** A tag of the IP, or empty when the box cannot see real IPs. */
function ipTag(app, ip) {
  return ip ? $security.hs256(`ip\n${ip}`, checkKey(app)).slice(0, 32) : '';
}

/** A moment `ms` ago, in the text form PocketBase stores `created` in. */
function storedTimeAgo(ms) {
  return new Date(Date.now() - ms).toISOString().replace('T', ' ');
}

/** Tries since `ms` ago, for one tag column or for the whole box. Null when the count failed. */
function countTries(app, column, value, ms) {
  try {
    const row = new DynamicModel({ n: 0 });
    // `column` is one of the two literals below, never anything a caller sent.
    const where = column ? `${column} = {:value} AND ` : '';
    app
      .db()
      .newQuery(`SELECT COUNT(*) AS n FROM signin_tries WHERE ${where}created >= {:since}`)
      .bind({ value: value || '', since: storedTimeAgo(ms) })
      .one(row);
    return row.n;
  } catch (err) {
    console.warn('openscreengen: could not count sign-in tries:', err);
    return null;
  }
}

function wholeNumber(value, low, high) {
  const n = Math.floor(Number(value));
  if (!isFinite(n)) return low;
  return Math.min(high, Math.max(low, n));
}

/**
 * How much work this try needs before the door looks at it, or 0 for none.
 *
 * A count that fails asks for the check rather than skipping it: the check
 * costs a person a second, and a box that cannot count should not be the
 * easiest one to hammer.
 */
function workNeeded(app, config, tags) {
  if (!config.captcha_enabled) return 0;

  const windowMs = wholeNumber(config.captcha_window_minutes, 1, MAX_WINDOW_MINUTES) * MINUTE;
  const allowed = wholeNumber(config.captcha_after_tries, 0, 1000000);

  const byAddress = countTries(app, 'email_hash', tags.address, windowMs);
  const byIp = tags.ip ? countTries(app, 'ip_hash', tags.ip, windowMs) : 0;

  // How many tries past the allowance this one is: 0 for the first that needs
  // a check, -1 or less for one that does not.
  let past = byAddress === null || byIp === null ? 0 : Math.max(byAddress, byIp) - allowed;

  const boxLimit = wholeNumber(config.captcha_box_tries_per_hour, 0, 100000000);
  if (past < 0 && boxLimit > 0) {
    const everyone = countTries(app, '', '', HOUR);
    if (everyone === null || everyone >= boxLimit) past = 0;
  }
  if (past < 0) return 0;

  const base = wholeNumber(config.captcha_work, MIN_WORK, MAX_WORK);
  const ceiling = Math.max(base, wholeNumber(config.captcha_max_work, MIN_WORK, MAX_WORK));
  return Math.min(ceiling, base * Math.pow(2, Math.min(past, 30)));
}

/** A whole number in [0, max], from the box's own random source. */
function secretNumber(max) {
  const drawn = Number($security.randomStringWithAlphabet(15, '0123456789'));
  return drawn % (max + 1);
}

/** A new challenge for this door and address. */
function issue(app, kind, tags, work, checkbox) {
  const expires = Math.floor((Date.now() + CHALLENGE_MS) / SECOND);
  const salt = `${$security.randomStringWithAlphabet(24, '0123456789abcdef')}.${kind}.${tags.address}.${expires}.${work}.`;
  const challenge = $security.sha256(salt + secretNumber(work));
  return {
    algorithm: 'SHA-256',
    challenge: challenge,
    salt: salt,
    maxNumber: work,
    signature: $security.hs256(`${salt}\n${challenge}`, checkKey(app)),
    // How the editor shows it. Not signed: a client that ignores it still has
    // to do the work.
    checkbox: !!checkbox,
  };
}

/**
 * Whether `proof` solves a challenge this box issued for this door and
 * address, with at least `work` behind it.
 *
 * 'ok', 'expired', 'weak' (solved, but the work needed has grown since it was
 * issued), or 'invalid'. The signature is checked before any hashing.
 */
function judge(app, kind, tags, proof, work) {
  if (!proof || typeof proof !== 'object') return 'invalid';
  if (proof.algorithm !== 'SHA-256') return 'invalid';

  const salt = String(proof.salt === null || proof.salt === undefined ? '' : proof.salt);
  const challenge = String(proof.challenge === null || proof.challenge === undefined ? '' : proof.challenge);
  const signature = String(proof.signature === null || proof.signature === undefined ? '' : proof.signature);
  const number = String(proof.number === null || proof.number === undefined ? '' : proof.number);

  if (salt.length > 200 || !HEX64_RE.test(challenge) || !HEX64_RE.test(signature) || !NUMBER_RE.test(number)) {
    return 'invalid';
  }
  if (!$security.equal(signature, $security.hs256(`${salt}\n${challenge}`, checkKey(app)))) return 'invalid';

  // random . kind . address tag . expiry . work . (nothing after the last dot)
  const parts = salt.split('.');
  if (parts.length !== 6 || parts[5] !== '') return 'invalid';
  if (parts[1] !== kind || !TAG_RE.test(parts[2]) || !$security.equal(parts[2], tags.address)) return 'invalid';

  const expires = Number(parts[3]);
  const issuedWork = Number(parts[4]);
  if (!isFinite(issuedWork) || Number(number) > issuedWork) return 'invalid';
  if ($security.sha256(salt + number) !== challenge) return 'invalid';
  if (!isFinite(expires) || expires * SECOND <= Date.now()) return 'expired';
  if (issuedWork < work) return 'weak';
  return 'ok';
}

/**
 * Write the try. With a proof, the unique index on `proof` is what spends it,
 * so two requests carrying one proof cannot both get in.
 *
 * 'saved', 'spent' when the proof was used already, or 'unsaved' when the row
 * could not be written for another reason. An unsaved try is let through: the
 * limits behind this still hold, and a table that will not take writes should
 * not lock everybody out of signing in.
 */
function recordTry(app, kind, tags, proof) {
  try {
    const row = new Record(app.findCollectionByNameOrId('signin_tries'));
    row.set('kind', kind);
    row.set('email_hash', tags.address);
    row.set('ip_hash', tags.ip);
    row.set('proof', proof || '');
    app.save(row);
    return 'saved';
  } catch (err) {
    if (proof) {
      try {
        const spent = new DynamicModel({ n: 0 });
        app.db().newQuery('SELECT COUNT(*) AS n FROM signin_tries WHERE proof = {:proof}').bind({ proof: proof }).one(spent);
        if (spent.n > 0) return 'spent';
      } catch {
        // fall through to the warning
      }
    }
    console.warn('openscreengen: could not record a sign-in try:', err);
    return 'unsaved';
  }
}

/**
 * The check in front of one try at the code door.
 *
 * Returns null when the try may go on (it has been counted), or the answer to
 * send instead: 428 with a fresh challenge. `check` in it says why a proof that
 * came with the try was turned down, so the editor can tell a stale challenge
 * from a first one. The route sends the answer itself, because `e.json` returns
 * nothing a caller could test for.
 */
function guard(app, config, kind, email, ip, body) {
  if (KINDS.indexOf(kind) === -1) throw new Error(`no human check for ${kind}`);
  const tags = { address: addressTag(app, email), ip: ipTag(app, ip) };

  const work = workNeeded(app, config, tags);
  if (!work) {
    recordTry(app, kind, tags, '');
    return null;
  }

  const proof = body ? body.captcha : null;
  let why = '';
  if (proof) {
    why = judge(app, kind, tags, proof, work);
    if (why === 'ok') {
      if (recordTry(app, kind, tags, String(proof.challenge)) !== 'spent') return null;
      why = 'spent';
    }
  }

  const answer = {
    error: 'Confirm you are a person to go on',
    reason: 'captcha',
    challenge: issue(app, kind, tags, work, config.captcha_checkbox),
  };
  if (why) answer.check = why;
  return { status: 428, body: answer };
}

/** Forget the tries for one address, as when its account is deleted. */
function forgetAddress(app, email) {
  try {
    app
      .db()
      .newQuery('DELETE FROM signin_tries WHERE email_hash = {:tag}')
      .bind({ tag: addressTag(app, email) })
      .execute();
  } catch (err) {
    console.warn('openscreengen: could not forget sign-in tries:', err);
  }
}

module.exports = {
  CHALLENGE_MS,
  MIN_WORK,
  MAX_WORK,
  addressTag,
  ipTag,
  workNeeded,
  issue,
  judge,
  recordTry,
  guard,
  forgetAddress,
};
