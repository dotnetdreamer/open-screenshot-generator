# The community backend

One PocketBase, two jobs:

- the **Discover** feed — the posts people share, their comments, and the likes,
  saves and follows on them
- **cloud projects** — the editable document itself, owned by one account,
  private by default, and shareable by link

They share a box and an account and nothing else. A post is finished PNGs that
everybody can see; a cloud project is somebody's working file. Each has its own
settings switch, so a box can host either without the other.

Alongside them, one much smaller thing that shares the box and nothing else: the
[MCP relay](mcp-relay/README.md), which lets an AI client drive the editor in a
browser. It has no database, no disk and no credential, and the services never
talk to each other. Everything below is about PocketBase unless it says
otherwise.

The third container is the [update server](update-server/README.md), which
hands the desktop app its updates. It keeps the published releases in a
directory of its own, talks to neither of the others, and has its own section,
[Desktop updates](#desktop-updates).

**The editor does not need this box.** Templates, elements, fonts, the AI agent,
translation and every export run in the browser, and the working copy of a
project is always the one in IndexedDB — cloud projects are a copy, never the
source of truth. With `NEXT_PUBLIC_DISCOVER_URL` unset the app builds and runs
exactly as before, minus one dialog and three menu items: no rail button, no
Community tab, no Save to cloud. Bring-your-own-storage (Drive, gists) is
untouched by any of it and remains the option for anybody who would rather we
held nothing. That is the design, not a fallback. `NEXT_PUBLIC_MCP_RELAY_URL` is
the same kind of switch for the relay.

This stack is designed to **share a VPS with another project's**, using that
stack's Caddy rather than starting a second one:

```
                    internet
                       │
                   :80 :443
                       ▼
              ┌─────────────────┐
              │  shared caddy   │  already there. One TLS terminator, one cert store
              └───┬─────────┬───┘
        edge net  │         │  edge net   ← openscreengen-pocketbase joins this
                  ▼         ▼
      ┌──────────────────┐ ┌──────────────────┐
      │ neighbour's PB   │ │  openscreengen-pocketbase  │
      │ (another repo)   │ │  pb.openscrgen   │
      └────────┬─────────┘ └────────┬─────────┘
               │                    │
       their pb-data          /opt/openscreengen/pb-data   ← separate databases, always
```

**Two PocketBases, one Caddy.** Sharing the TLS terminator is right; sharing the
database is not. The `settings` collection is keyed by a unique `key` and both
projects want the same words to mean different things, so one instance would mean
one `enabled` row for both.

It also runs perfectly well on a box of its own — see
[Running it locally](#running-it-locally) and the `own-caddy` profile.

> **The neighbour is a private repo, and this one is public.** So this file names
> no hostname, host path, network name or address belonging to it: they appear
> here as `<neighbour ...>` placeholders, and the real values are in that
> project's own deploy notes. The operational lessons below are general and are
> worth keeping; the identifiers are not this repo's to publish.

## THIS REPOSITORY IS PUBLIC

Everything below is written for that. It is the one constraint that shapes the
whole design, so it is worth being explicit about what it rules out:

| Never in this repo | Where it lives instead |
| --- | --- |
| The PocketBase superuser email **and** password | `/opt/openscreengen/.pb-superuser` on the box, chmod 600. Both halves: the address is what the password guards, and the dashboard URL is in this file. `.pb-superuser` is gitignored as a backstop |
| The SSH key for the VPS | Outside this repo entirely. See [Deploying](#deploying) |
| Google / GitHub OAuth client **secrets** | Not needed at all — see [Sign-in](#sign-in) |
| The mail account's SMTP username and password, for the email door | PocketBase's own mail settings, typed into the admin on the box and kept in `pb-data`. Encrypted there once `PB_ENCRYPTION_KEY` is set. See [Sign-in by email code](#sign-in-by-email-code) |
| `PB_ENCRYPTION_KEY` | `/opt/openscreengen/.env` on the box, and your password manager. Lose it after settings were encrypted and PocketBase will not start |
| A Caddy `basic_auth` bcrypt hash | On the box, in the Caddyfile there |
| `pb-data/` | The box. It is gitignored, and it is the one thing here that cannot be recreated |
| The update server's admin token | `UPDATES_ADMIN_TOKEN` in `/opt/openscreengen/.env` on the box, and the GitHub secret of the same name that the publishing CI jobs read |

The neighbouring stack keeps its superuser password in its own README, which is
correct *there* because that repository is private. Copying that habit here would
publish the database.

**What IS public and meant to be:** `NEXT_PUBLIC_DISCOVER_URL`, the OAuth client
**ids**, and every route in `pb-hooks/`. None of them is a credential. Reading the
feed needs no credential at all, and writing needs a session the server mints
after checking a token with Google or GitHub directly.

## The security model, in one page

**Every collection is locked in every direction.** Not "tight rules" —
`listRule`, `viewRule`, `createRule`, `updateRule` and `deleteRule` are all
`null` on all ten collections, which PocketBase reads as superuser-only. Prove
it at any time:

```bash
for c in users posts comments post_likes post_saves comment_likes follows settings \
         cloud_projects cloud_project_assets; do
  printf '%-22s ' "$c"
  curl -s -o /dev/null -w '%{http_code}\n' https://pb.openscrgen.app/api/collections/$c/records
done   # 403, ten times
```

So every read and every write goes through an explicit route in `pb-hooks/`, and
each route names the exact fields it returns. That is what keeps `email`,
`google_sub`, `github_id` and `banned` off the wire: not a rule that has to stay
correct as fields are added, but a serializer that lists seven fields and cannot
accidentally grow an eighth.

`users.authRule` is null too, which shuts every built-in auth endpoint —
`auth-with-password`, `auth-with-oauth2`, `auth-refresh`, the OTP flow and the
password-reset mail. None of them is part of this design and each one left open
is a login form on the public internet.

**Feed images are the deliberate exception.** PocketBase serves a record's files
at `/api/files/<collection>/<id>/<file>` regardless of the collection's rules
(verified against 0.39.9, not assumed). That is exactly what the feed wants: the
record API answers 403 to the world while the posted screenshots load in an
`<img>` for a signed-out visitor. Every image in the feed is public by intention.

**A cloud project is the opposite, and that took one more step.** Somebody's
unfinished work must not be reachable by URL, and an unguessable URL is not a
permission: it survives a revoked share link, which is exactly the case that has
to work. So both file fields on `cloud_projects` and `cloud_project_assets` are
`protected: true`. PocketBase then demands a file token, and a file token is only
honoured if its auth record satisfies the collection's View rule — which is
`null` here as it is everywhere else. Nothing but a superuser gets a byte through
the built-in route:

```bash
# a real stored file path, from the dashboard. 403, not 200
curl -s -o /dev/null -w '%{http_code}\n' \
  https://pb.openscrgen.app/api/files/cloud_projects/<id>/<file>
```

Every read instead goes through `pb-hooks/060_projects.pb.js`, which checks the
owner or the share slug and streams the file itself, always as
`application/octet-stream` with `nosniff` and an attachment disposition. That
last part is why those file fields carry no mime allowlist: font sniffing is
inconsistent enough that a list would reject real files, and nothing uploaded
there can be served as a document on this origin anyway.

**Guests read the feed, accounts write.** The four feed read routes work with no
`Authorization` header and answer with fewer fields. Every write route refuses
without a token. The editor disabling those buttons is courtesy — the permission
is here.

Two exceptions, both deliberate:

- `POST /posts/:id/remix` is open. It counts somebody opening a design as a
  starting point, that is the commonest thing a signed-out visitor does, and
  requiring a sign-in would make the number measure sign-ins.
- `GET /shared/:slug` and its two children are open. That is the share link, and
  a link that needed an account would not be one. Nothing else about cloud
  projects is reachable signed out: there is no anonymous save, no anonymous
  listing, and every other route checks the row's `owner` against the token.

### Sign-in

Two token doors, which **need no secret on this box**, and a third that mails a
code ([below](#sign-in-by-email-code)), which needs mail settings and stays shut
without them:

```
POST /api/openscreengen/auth/google   { accessToken }   ->  { token, record }
POST /api/openscreengen/auth/github   { accessToken }   ->  { token, record }
```

The editor already signs people in to Google or GitHub for "save to your own
storage". These routes take the access token it is already holding, ask the
provider who it belongs to, and mint a PocketBase token. No second password, no
mailbox for this box to send to, no reset flow.

**Neither route reads an identity the client claimed.** A `sub`, a `login` or an
`id` in the body is never accepted. And asking "who is this" is not enough on its
own — a token minted for *somebody else's* app answers that correctly too — so
each route also proves the token was issued to **this** app:

- **Google**: `tokeninfo` returns `aud`, the client id the token was minted for.
  It must be in `google_client_ids`.
- **GitHub**: no tokeninfo, but GitHub stamps `X-OAuth-Client-Id` on its own API
  responses. That header is written by GitHub, not the caller, and must be in
  `github_client_ids`.

A GitHub **personal access token** carries no client id, so it only ever proves
"somebody holds a GitHub token". Supported, because the editor offers a pasted
token when its sign-in Worker is not configured, but behind `github_allow_pat`
which defaults to off.

Both allowlists start empty and an empty one answers **503**, not "allow
everything": a box that has not been told which app it belongs to must not mint
accounts for whoever asks first.

### Sign-in by email code

For somebody with no Google or GitHub account, or who would rather not connect
one. The editor shows it under the two buttons once `/auth/methods` says
`email: true`.

```
POST /api/openscreengen/auth/email/code   { email }         ->  { ok, resendAfter, expiresIn, digits }
POST /api/openscreengen/auth/email        { email, code }   ->  { token, record, isNew?, needsName }
POST /api/openscreengen/auth/refresh      (bearer)          ->  { token, record }
```

The routes are [`pb-hooks/045_email_auth.pb.js`](pb-hooks/045_email_auth.pb.js),
the mail is [`pb-hooks/lib/signinMail.js`](pb-hooks/lib/signinMail.js), and the
table is `email_codes` from `1786500000_openscreengen_email_codes.js`.
PocketBase's built-in OTP routes stay shut with every other built-in auth route.

**What it promises:**

- **It never says whether an address has an account.** The first route answers
  the same for every address it accepts, a banned one included. That one is
  sent nothing, and nothing else gives it away: its code counts against the
  limits and takes guesses like any other, and the answer takes about as long
  as a real send (the box keeps the last 20 send times in memory). Only the
  person holding the code learns anything.
- **It keeps no codes and no list of addresses.** A code is stored as an HMAC
  keyed from the users collection's token secret, an older code stops working
  once a newer one has been mailed (so a resend that fails leaves the last code
  working), and a cron deletes every `email_codes` row a day after it was
  written. Logs carry no address: SMTP refusals quote the
  recipient, so the route scrubs them first.
- **It cannot be used to fill an inbox.** One address gets at most one code
  every `email_code_resend_seconds` (30), `email_codes_per_address_hour` (5) an
  hour and `email_codes_per_address_day` (10) a day. The whole box sends at most
  `email_codes_per_hour` (300) an hour.
- **It is not guessable.** A code gets `email_code_attempts` (5) tries, counted
  by an UPDATE that simultaneous tries cannot slip past, and only one request
  can spend it. That is at most fifty guesses a day per address, out of a
  million codes.
- **The public profile says nothing about the address.** A new account gets a
  handle like `maker4821` and no name, and the editor asks for a name straight
  away. The part of an address before the @ is often a real name or a work alias,
  and handles and names are public in Discover.

**How it meets the other two doors.** An address is matched only where both
sides proved it. Google proves an address only where Google hosts it: a Gmail
address, or a Workspace one (Google sends `hd`). That is Google's own rule; on
any other address `email_verified` can date from when the Google account was
made, by somebody who no longer has the mailbox. So a code for a hosted address
on a Google account signs in to that account, and a Google sign-in for a hosted
address on an account made by code joins it. A code for any other address on a
Google account is refused with "Continue with Google", and an account that only
ever used GitHub is never opened by a code either: GitHub does not tell this box
whether a public address was verified, so the editor asks the person to continue
with GitHub. Where an address is already taken by an account it cannot join, a
Google sign-in makes its own account under `google-<sub>@users.invalid` and a
GitHub one under its noreply address, instead of failing on the unique address
as it used to. The proof is kept as the address itself (`users.proven_email`,
from `1786700000_openscreengen_proven_email.js`), so when Google moves an
account to an address it does not host, a code sent to the new address is
refused. That migration marks the accounts made before it where the address is
known to be proven: ones made by code that never used Google, and Google
accounts on Gmail. A Workspace account is marked at its next Google sign-in.

**When mail cannot go out.** A send that fails because the mail server could
not be used at all (unreachable, timed out, TLS or SMTP sign-in failed) shuts the
code door for five minutes: `/auth/methods` says `email: false` and the editor
shows Google and GitHub instead of a form that fails. A refusal of one address
does not shut it. The door state is kept in memory, so restarting the box opens
it again. A code already sent keeps working while the door is shut.

**Sessions.** A token lasts the users collection's duration (five days). The
editor trades a code session in at `/auth/refresh` once it is a day old, so
somebody who comes back within five days stays signed in.

**Per-IP limit.** `email_codes_per_ip_hour` (20) counts only when the box knows
real client IPs: *Settings > Application > User IP proxy headers* set to
`X-Forwarded-For` (Caddy sets it). Without it every request looks like it
comes from Caddy, so the limit is skipped rather than turned into a second
box-wide one. IPs are stored as an HMAC, never as addresses.

### Bot protection on the code door

When sign-in tries pile up, the code door asks for a small proof of work before
it looks at a try. The editor solves it on the device and sends the same try
again with the answer, on the email step and on the code step. Nothing comes
from another company: Turnstile, hCaptcha and reCAPTCHA each need a script from
their own servers, which the desktop app's `tauri://` page cannot load, and
every sign-in would then pass through them.

The check is [`pb-hooks/lib/humanCheck.js`](pb-hooks/lib/humanCheck.js), the
editor's solver is `src/lib/discover/humanCheck.ts`, and the table is
`signin_tries` from `1786800000_openscreengen_human_check.js`.

| Setting | Default | What it does |
| --- | --- | --- |
| `captcha_enabled` | true | Off, no try is ever asked for a check |
| `captcha_after_tries` | 5 | Tries one address or one IP makes in the window before its next try gets the check. 0 asks on every try |
| `captcha_window_minutes` | 60 | How far back tries are counted, at most 1440 |
| `captcha_box_tries_per_hour` | 500 | Tries the whole box takes in an hour before every try gets the check. 0 turns this trigger off |
| `captcha_work` | 1000000 | How many numbers the first check can make a device try |
| `captcha_max_work` | 16000000 | The ceiling. Each try past the limit doubles the work, up to this |
| `captcha_checkbox` | false | An "I'm a person" box that people tick before the puzzle starts. Only the exact word `true` turns it on |

**How long a person waits.** The editor's solver tries about 2.8 million
numbers a second in Chrome's engine and 1.5 million in Safari's, measured on an
M1 Pro. On average a check takes half its work, so the default first check
takes a third of a second or less, and the 16 million ceiling at most about 11
seconds in Safari's engine. An old phone can take several times as long. The
Settings page works out these times beside the two work rows.

**The exchange.** A try that needs a check is answered 428 with
`reason: 'captcha'` and a `challenge`: `{ algorithm, challenge, salt, maxNumber,
signature, checkbox }`. The editor finds the number with
`sha256(salt + number) == challenge` and sends the same body again with
`captcha: { algorithm, challenge, salt, signature, number }`. A proof that is
turned down comes back as a new 428 with `check` saying why: `invalid`,
`expired` (a challenge lasts ten minutes), `weak` (the work needed grew since
it was issued) or `spent`.

**What it promises:**

- **Nothing is stored when a challenge goes out.** The salt names the door, a
  keyed tag of the address, the expiry and the work, and the signature is an
  HMAC only this box can make. So a challenge cannot move to another address or
  door, be made easier, or outlive its ten minutes.
- **A proof works once.** The unique index on `signin_tries.proof` spends it,
  so two requests carrying one proof cannot both get in.
- **It keeps no addresses or IPs.** Each try is a row of keyed hashes, the
  clean-up cron in `045_email_auth.pb.js` deletes rows a day old, and deleting
  an account deletes its rows.
- **It is not the limit.** Proof of work makes a burst of tries cost the
  sender, and does not stop one that will pay. The mail and guess limits above
  stay the hard ceiling behind it. A 428 is not counted as a try, and a banned
  address meets the check like any other.
- **A database that will not take the write does not lock people out.** The
  try goes on and the limits behind it still hold.

### Cloud projects

Eleven routes in [`pb-hooks/060_projects.pb.js`](pb-hooks/060_projects.pb.js).
Eight need a bearer token and then check the row's `owner` against it; three take
a share slug and no token.

```
GET    /api/openscreengen/projects                        auth    the account's projects, 200 a page
POST   /api/openscreengen/projects                        auth    save (multipart)
GET    /api/openscreengen/projects/:id                    auth    one, with its asset index
DELETE /api/openscreengen/projects/:id                    auth    delete it and its blobs
PUT    /api/openscreengen/projects/:id/share              auth    turn the link on or off
GET    /api/openscreengen/projects/:id/doc                auth    stream project.json
POST   /api/openscreengen/projects/:id/assets             auth    upload one blob (multipart)
GET    /api/openscreengen/projects/:id/assets/:assetId    auth    stream one blob
GET    /api/openscreengen/shared/:slug                    public  a link-shared project
GET    /api/openscreengen/shared/:slug/doc                public  its document
GET    /api/openscreengen/shared/:slug/assets/:assetId    public  one of its blobs
```

**A row that belongs to somebody else answers 404, not 403.** Probing ids must
not report which of them exist, the same choice `deletePost` already makes.

**Saving is two phases**, and the split is what stops a re-save re-uploading a
90MB recording. `POST /projects` carries only the document plus the list of asset
ids the finished project needs; it answers with the ids this box does not have,
and the client uploads those one request each. The cost is a window in which the
stored project references blobs that have not arrived — a load during it restores
those elements blank, exactly as Drive does when a blob upload fails, and the
repair is to save again.

**The slug is the whole credential** for a link read, so it is never logged,
never returned to anyone but the owner, and regenerated every time sharing is
switched on. `visibility` is checked on every request rather than baked into the
slug, so revoking takes effect immediately.

### The anti-flood limits

All settings rows, all changeable without a deploy: `max_posts_per_day` (10),
`max_comments_per_hour` (30), `max_images_per_post` (6), `max_image_bytes` (4MB),
`feed_max_page_size` (48). The publish route also carries a 28MB body limit, so a
client cannot stream PocketBase's 32MB default at it before the per-file checks
run.

Sign-in by email code has its own, listed under
[Sign-in by email code](#sign-in-by-email-code).

Cloud projects have their own, because what they bound is disk rather than
noise. Two settings rows hold for everybody: `max_cloud_doc_bytes` (12MB per
document, and the editor gzips it first) and `max_cloud_asset_bytes` (96MB per
recording). The other three come from the account's plan, described under
[Plans](#plans): how many projects, how much storage in total, and how big one
project may be. The two byte totals count the project documents, their blobs
and the room a save set aside for files still on their way (see
[Plans](#plans)), and they are summed in SQL on every save and every upload rather
than kept as a column, so a delete that half failed cannot leave somebody
permanently over their limit. Unlike the anti-flood counters, a failed sum
**refuses** any save or upload that would add bytes, rather than allowing it.

There is deliberately **no** rate limit on re-saving. A save replaces rather than
creates, so the ceilings above bound what a busy account can occupy but not how
often it rewrites it. If that ever matters, `cloud_projects_enabled` is the
switch, and the per-account byte cap is the thing to lower first.

### Plans

Each account is on a plan, and the plan holds three limits: how many cloud
projects the account keeps (`projects`), how much storage they use in total
(`storage_bytes`) and how big one project may be (`project_bytes`). 0 is no
limit. [`060_projects.pb.js`](pb-hooks/060_projects.pb.js) reads the plan on
every save and upload, so a change counts from the next one. The project list
answers with the account's `limit`, which the editor shows as a count. It comes
200 projects a page, last saved first: `?page=2` asks for the next 200, and `more`
says whether there is another page. The editor reads every page, up to 50 of
them (10,000 projects), so on a plan with no limit the projects past the first
200 still show. A box from before paging sends no `more`, and the editor reads
its one page as the whole list.

The table is `plans` from `1786900000_openscreengen_plans.js`, and `users.plan`
points at an account's plan. An account whose `plan` is empty, or names a plan
that is gone, is on the default plan. The migration seeds three into an empty
table:

| Plan | Key | Projects | Storage | Size per project |
| --- | --- | --- | --- | --- |
| Free, the default | `free` | 5 | 1GB | 256MB |
| Premium | `premium` | 15 | 1GB | 256MB |
| One-time purchase | `one-time` | no limit | 1GB | 256MB |

Storage and size per project come from the `max_cloud_user_bytes` and
`max_cloud_project_bytes` rows, and Free's project count from
`max_cloud_projects`, when they hold a number above 0, so a box that changed
them keeps its numbers. Those three rows now apply only when no plan can be
read at all, and there 0 is no limit too. Before plans, a 0 in
`max_cloud_projects` refused every save.

Nothing charges anybody yet: a plan is set by hand in the control dashboard. The
**Plans** page adds, edits and deletes plans and picks the default, and the
account drawer in **Accounts** shows the account's use against its plan with a
picker to move it. Both go through [`105_plans.pb.js`](pb-hooks/105_plans.pb.js),
which keeps exactly one default, whole-number limits and unique keys, and moves
the accounts of a deleted plan to the default. Every change lands in `mod_log`.

**Lowering a limit frees nothing.** An account over it keeps everything and
cannot add more until it is back under: a new project is refused with a 409
that names the limit, and a save or upload that would grow a byte total past its
limit with a 413. A save that leaves a project no bigger always goes through, so
an account over a limit can still edit its projects and make them smaller.

**A save sets aside room for the files that follow it.** The editor saves a
project in two steps: the document, with a manifest that lists every file and
its `size`, then one upload for each file the box does not hold yet. The save
checks the project as it will be once every listed file is in, against both
limits, before it removes any file the manifest dropped, and keeps that total on
the project as `allowed_bytes` (from `1787000000_openscreengen_project_room.js`).
Both totals count a project as the larger of what it stores and its
`allowed_bytes`, so an upload that stays inside the room its save set aside
always goes in, even when the account is at a limit. Before this, a save could
swap a big file for a smaller one, remove the big one, and then refuse the
smaller one for lack of the space the big one had used. For the same reason a
save that still has to send a file bigger than `max_cloud_asset_bytes` is
refused with a 413 before anything changes, since that upload would be refused
after the old file had gone. An editor from before sizes sends none, its files
count as 0 at save time, and each of its uploads is checked on its own as it
always was. When an upload is refused all the same, the editor's save message
says the project is saved without that file and why, and auto save stops with
the same reason.

**The space a save adds lapses.** A save holds its room for 30 minutes
(`room_until`, and `CLOUD_ROOM_MS` in `lib/openscreengen.js`), each file that
arrives holds it for another 30, and the last file ends it. A save whose files
stop coming, because the app closed or the connection dropped, gives back the
space it added when its room lapses, and a file that turns up later and makes
the project bigger is checked like any other upload. The space the project
already had before that save does not lapse (`kept_bytes`): the save deleted
the files it replaced, so their space stays held for the new ones, and a new
file that keeps the project within it always goes in, however late. Both
fields come from `1787100000_openscreengen_project_room_lapse.js`. The account
drawer in the dashboard shows the space held this way beside the storage the
account uses, as bytes held for files not uploaded yet.

---

## First run

You need the neighbouring stack already running on the box, one DNS record, and
about twenty minutes.

**1. DNS.** One record on the `openscrgen.app` zone:

| Type | Name | Value | TTL |
| --- | --- | --- | --- |
| A | `pb` | `<BOX_IP>` | 60 |

That zone runs on **Vercel's** nameservers (`ns1.vercel-dns.com`), which serve A
records directly and have no proxy toggle — so unlike a Cloudflare zone there is
no orange/grey cloud to get wrong, and nothing to disable.

**It has to be an explicit record, because the zone carries a wildcard.**
`anything.openscrgen.app` answers with Vercel's edge today. Without an explicit
`pb`, the wildcard answers, the HTTP-01 challenge arrives at Vercel rather than
at this box, and no certificate is ever issued — Caddy just retries on a backoff
forever. An explicit record beats a wildcard, so this needs no change to the
wildcard, to `editor` (a CNAME to GitHub Pages) or to the site.

**CAA has to authorize Let's Encrypt**, which is what Caddy issues from. CAA is
inherited down the tree, so an apex record covers `pb`. This zone already has
`letsencrypt.org`, `pki.goog` and `sectigo.com` — the third also covers Caddy's
ZeroSSL fallback, since ZeroSSL certificates are issued by Sectigo. Had the list
held `pki.goog` alone, issuance would have failed with an error that never
mentions DNS.

```bash
dig +short pb.openscrgen.app        # <BOX_IP>, not a Vercel 64.29.x / 216.198.x
dig +short CAA openscrgen.app       # must include issue "letsencrypt.org"
```

> **If the DNS panel refuses the value** with `should match format "ipv4"` on an
> address that is plainly valid, it is a stray character from the paste — a
> trailing space, or a non-breaking space picked up from copying out of rendered
> markdown. Clear the field and type the address by hand.

**2. Firewall.** Nothing to change. The shared Caddy already holds 80 and 443,
and this stack publishes no port at all.

**3. Copy this directory to the box** as `/opt/openscreengen` (see [Deploying](#deploying)
for the command).

**4. Confirm the network name.**

```bash
docker network ls | grep default     # expect <neighbour>_default
```

If it is called something else, put `OPENSCREENGEN_EDGE_NETWORK=that_name` in
`/opt/openscreengen/.env`.

**5. Up.** Both `-f` flags, every time.

```bash
cd /opt/openscreengen
docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml logs -f openscreengen-pocketbase
```

The two files in `pb-migrations/` apply on first boot and create everything. Both
are idempotent, so re-running them is a no-op rather than a duplicate.

**6. Tell the shared Caddy about the hostname — in the neighbour's *repo*, not on
the box.**

The block to add is in [`shared-caddy.Caddyfile`](shared-caddy.Caddyfile), which
is never mounted and never deployed from here. It has to be committed to **the neighbour's**
`infra/vps/Caddyfile` and deployed from there, because `<neighbour>/Caddyfile` is a
bind mount from the neighbour's deploy tree: a block that exists only on the box is
deleted by the next neighbour deploy, Caddy reloads **cleanly**, this backend stops
resolving, and that deploy reports success with nothing to explain it.

That is not hypothetical — it already happened to this project once, with the
`<translate host>` block.

**7. Make the superuser.**

```bash
cd /opt/openscreengen
ADMIN=<superuser address>       # on a domain you control. Nothing is delivered to it
NEW=$(openssl rand -base64 24 | tr -d '/+=' | head -c 24)
docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml \
  exec -T openscreengen-pocketbase /pb/pocketbase superuser upsert "$ADMIN" "$NEW"
printf 'email=%s\npassword=%s\n' "$ADMIN" "$NEW" > .pb-superuser && chmod 600 .pb-superuser
echo "$NEW"     # write it into your password manager, NOT into this repo
```

**The address is a placeholder here for the same reason the password is.** It is
half of the credential pair for a dashboard whose URL is in this file, so naming
it would leave only the password to guess at — and this repository is public. It
is not a secret in the way the password is, and it is not written down here
either.

There is no mailbox behind it, so "forgot password" cannot deliver anything:
`/opt/openscreengen/.pb-superuser` is the only copy on the box, of both halves.
`.pb-superuser` is gitignored at the repo root as a backstop against a copy
landing in this tree.

**8. Fill in the two settings rows** at `https://pb.openscrgen.app/_/`, in the
`settings` collection. Each row carries its own description explaining what it
does and what breaks when it is wrong — that is the documentation, not this file.

| Row | Set it to |
| --- | --- |
| `google_client_ids` | the **web** OAuth client id from `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, plus the desktop one if the Tauri build should sign in, comma separated |
| `github_client_ids` | the client id of the GitHub OAuth app behind `NEXT_PUBLIC_GITHUB_OAUTH_PROXY` |

Both are **public client ids**, not secrets. Until they are set, that door
answers 503 and the editor hides the button for it.

**9. Seed the showcase posts** (optional, and it is what stops the feed opening
empty on day one):

```bash
OPENSCREENGEN_PB_EMAIL='...' OPENSCREENGEN_PB_PASSWORD='...' \
  node infra/vps/seed/seed-showcase.mjs --url https://pb.openscrgen.app
```

Both halves are the ones from `.pb-superuser` on the box. In the environment
rather than in a flag, because an argument is visible in `ps` to every user on
the machine and lands in your shell history.

Run from a machine with this repo checked out — it uploads the bundled template
previews. See [`seed/seed-showcase.mjs`](seed/seed-showcase.mjs) for what it
posts and, more importantly, what it deliberately does not.

**10. Mail, for sign-in by email code** (optional; without it the email door
stays shut and the editor hides it).

You need an SMTP account at a sending service (Resend, Postmark, Amazon SES,
Brevo and Mailgun all offer one) and a sender address on a domain you control.
At `https://pb.openscrgen.app/_/`, *Settings > Mail settings*:

| Field | Set it to |
| --- | --- |
| Sender name | `Open Screenshot Generator` |
| Sender address | the address codes come from, for example `signin@openscrgen.app` |
| Use SMTP mail server | on, with the host, port, username and password from the service |

**The username and password go into that form and nowhere else.** Not this
repo, not a settings row, not a deploy script. PocketBase keeps them in
`pb-data`, and to keep them encrypted there:

```bash
cd /opt/openscreengen
echo "PB_ENCRYPTION_KEY=$(openssl rand -hex 16)" >> .env     # exactly 32 characters
chmod 600 .env
docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml up -d --build openscreengen-pocketbase
```

then save the mail settings once more in the admin, which writes them encrypted.
Put the key in your password manager as well. **Once settings are encrypted,
PocketBase will not start without the key** ("invalid settings db data or
missing encryption key"), and a copy of `pb-data` restored from a backup needs
the same key to start.
The `pocketbase` commands in this file then need `--encryptionEnv=PB_ENCRYPTION_KEY`
added, as `serve` has in the Dockerfile. With the variable empty the flag does
nothing, which is how the box runs until you set it.

Then, for mail that arrives rather than lands in spam, add the SPF and DKIM
records the sending service gives you to the `openscrgen.app` zone, and a DMARC
record if there is none. Send yourself a code from the editor to check.

Optional: *Settings > Application > User IP proxy headers* = `X-Forwarded-For`,
so the per-IP limit counts people instead of Caddy.

**11. Point the editor at it.** In `.env.local`, then rebuild:

```
NEXT_PUBLIC_DISCOVER_URL=https://pb.openscrgen.app
```

`NEXT_PUBLIC_` values are inlined at **build** time, so this is a rebuild rather
than a setting.

---

## Running it locally

The whole stack, on your own machine, with no VPS and no TLS:

```bash
cd infra/vps
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
docker compose exec -T openscreengen-pocketbase /pb/pocketbase superuser upsert admin@openscreengen.local 'LocalDevOnly12345'
# To try the email door locally, point Settings > Mail settings at a local mail
# catcher such as Mailpit (SMTP on 127.0.0.1:1025, no TLS, no login).
OPENSCREENGEN_PB_EMAIL=admin@openscreengen.local OPENSCREENGEN_PB_PASSWORD=LocalDevOnly12345 \
  node seed/seed-showcase.mjs --url http://127.0.0.1:8090 --per-surface 6
```

Then `NEXT_PUBLIC_DISCOVER_URL=http://127.0.0.1:8090` in `.env.local` and
`npm run dev`. The feed, the guest gating and the images all work; signing in
does not, because neither door is configured — which is exactly what a
contributor with no OAuth app should see.

`docker-compose.local.yml` exists only to publish the ports, bound to
`127.0.0.1`. Never use it on the box.

The relay comes up with it. Add `NEXT_PUBLIC_MCP_RELAY_URL=http://127.0.0.1:8722`
to `.env.local` and the dev editor grows an MCP pill you can connect from.

So does the update server, on `127.0.0.1:8730`, handing out download URLs on
that address. Its admin API stays off until `UPDATES_ADMIN_TOKEN` is set in
`infra/vps/.env`. On Linux, run `mkdir -p updates-data && sudo chown 1000:1000 updates-data`
first, or Docker creates the directory owned by root and the server cannot
write to it.

---

## The MCP relay

A second container, ~250 lines, one job: pass MCP requests between an AI client
and an open editor tab.

```
  Claude Code ──POST /mcp/<code>──►   relay   ──SSE /tab/<code>──►  editor tab
              ◄─────── JSON ────────         ◄── POST .../reply ───
```

The desktop app needs none of it — it opens a socket on `127.0.0.1` and hands
requests to its own webview — but a browser tab can open no socket, so the two
halves need somewhere public to meet. Every design tool still runs in the tab, in
the same code the desktop app runs. Full detail in
[mcp-relay/README.md](mcp-relay/README.md).

What it means for this box:

- **Nothing stateful.** No volume, no `.env`, no secret, no database. A restart
  costs a reconnect the tab does by itself, so it can be redeployed at any time
  and it cannot lose anything.
- **Its own hostname**, `mcp.openscrgen.app`, which needs its own explicit
  unproxied A record exactly like `pb` does, and its own site block in the
  neighbour's Caddyfile (both are in `shared-caddy.Caddyfile`).
- **One proxy requirement**: `/tab/*` must not be buffered, which is what
  `flush_interval -1` in that block is for. Get it wrong and the stream is
  silent rather than broken, which reads as a hung AI client.
- **Turn it off** by not deploying it: with `NEXT_PUBLIC_MCP_RELAY_URL` unset the
  web build has no MCP feature at all. Stopping the container is also safe on its
  own; the editor shows the connection as offline and everything else is
  untouched.

---

## Desktop updates

A third container, `openscreengen-updates`, is where the desktop app gets its
updates. The Tauri updater asks it whether there is a newer version and
downloads the signed installer from it. CI uploads each release through its
admin API, then points a channel at it.

```
  desktop app ──GET /v1/desktop/<platform>/<version>──►  update server
              ◄──── 204, or version, URL, signature ────
              ──GET /v1/files/<version>/<file>────────►
  CI          ──PUT /v1/admin/..., with the token─────►
```

The routes, the rollout rules and what it keeps on disk are in
[update-server/README.md](update-server/README.md).

What it means for this box:

- **It has state.** Every published release, the two channel pointers and the
  history of every pointer change live in `/opt/openscreengen/updates-data`, a
  bind mount like `pb-data`. A published release never changes, and no deploy
  step touches that directory.
- **One secret**, `UPDATES_ADMIN_TOKEN`, in `/opt/openscreengen/.env` and in
  the GitHub secret the publishing CI jobs read, never in this repo. Unset, or shorter
  than 32 characters, and the admin routes answer 404: the box keeps serving
  what is published and takes nothing new.
- **Its own hostname**, `updates.openscrgen.app`, with its own explicit A record
  like `pb` and `mcp`, and its own block in the neighbour's Caddyfile (in
  `shared-caddy.Caddyfile`). That Caddy only proxies by container name, so the
  container serves the installers itself.
- **Stopping it stops updates and nothing else.** Installed copies keep running
  the version they have.

### Before the first deploy

Once, on the box:

```bash
cd /opt/openscreengen
mkdir -p updates-data && chown 1000:1000 updates-data
printf 'UPDATES_ADMIN_TOKEN=%s\n' '<the token npm run updates:keygen printed>' >> .env && chmod 600 .env
```

The container runs as `node`, uid 1000. Skip the `chown` and Docker creates
`updates-data` owned by root on the first `up`, the server cannot write to it,
and it restarts in a loop, saying why in
`docker compose logs openscreengen-updates`. The token in `.env` and the
`UPDATES_ADMIN_TOKEN` secret in GitHub have to be the same value
([docs/UPDATES.md](../../docs/UPDATES.md#one-time-setup)).

Then add the `updates` A record (explicit, as in [First run](#first-run)), put
the `updates.openscrgen.app` block from
[`shared-caddy.Caddyfile`](shared-caddy.Caddyfile) into the neighbour's repo,
and deploy with [its own loop](#the-update-server-is-a-different-loop-again).

---

## The control dashboard

`https://pb.openscrgen.app/dash/` is an operator's view of this box: the feed as
it actually is, the accounts behind it, the projects sitting on the disk, and a
short list of buttons that change any of that. PocketBase serves it itself, on
the same hostname as the API, out of `pb-hooks/dash/`.

Twelve pages, each answering one question:

| Page | What it answers |
| --- | --- |
| Pulse | is anything happening right now, and is the box healthy |
| Feed | every post, by surface and by visibility. The main moderation surface |
| Comments | the comment queue, with the hidden ones one click away |
| Accounts | who signed up, which door they came through, and what they have posted |
| Cloud projects | whose working files are here, how big they are, which are shared by link |
| Growth | the same counts over a longer window, as charts with a table under each |
| Tags and surfaces | what people are making: tags, surfaces, app names, template reuse |
| Storage | is the disk filling, and where |
| Integrity | drift, orphans, bursts and over-quota rows, with the repair beside each |
| Plans | how much each account may keep in the cloud, and how many accounts are on each plan |
| Settings | every `settings` row, grouped, with the description it was seeded with |
| Tables | the raw collection browser, so nothing in the database is unreachable |

It is not a replacement for `/_/`. Schema changes, the scheduled backups, the
`_logs` collection and anything involving a field that did not exist when these
routes were written all still belong in PocketBase's own dashboard. This one
knows about the collections this project defined and nothing else.

### Getting in

Sign in with the **PocketBase superuser**: the same address and password as
`/_/`, the pair in `/opt/openscreengen/.pb-superuser`. There is deliberately no
second credential and no second user table. A separate operator account would be
another thing to rotate, another thing to lose, and another login form on the
public internet, and it would have to be granted superuser to be useful anyway,
because every route the page calls refuses anything else.

The Server field is prefilled with the origin the page was served from, so on the
box it is already correct. It stays editable because the same static page is
useful pointed at a local stack on `http://127.0.0.1:8090` with nothing to
change.

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://pb.openscrgen.app/dash/   # 200
curl -s https://pb.openscrgen.app/api/openscreengen/dash/stats             # {"error":"superuser only"}
```

**That 401 is the pass**, exactly as it is for every other route in
[Checking it works](#checking-it-works): it says the hook file parsed, the route
registered, and auth is doing its job. A 404 on either line means
`100_dash.pb.js` did not load, and the container log has the parse error in it.

### Why it is served out of `pb_hooks/dash` rather than deployed somewhere

Two reasons, and the first one is not a preference.

**Same origin as the API, because of how PocketBase does realtime.** The Pulse
page watches new posts and comments arrive, which is Server-Sent Events on
`/api/realtime`. A browser cannot put an `Authorization` header on an
`EventSource`, so PocketBase's protocol is: connect anonymously, receive a
`clientId`, then POST the list of things to subscribe to **with** the token.
Served from the same origin, that POST is an ordinary same-origin request with no
preflight and no CORS question at all. Served from anywhere else it is a
cross-origin POST carrying a custom header, so it preflights, and this box would
need a CORS policy widened for a page exactly one person ever opens. The
`flush_interval -1` on `/api/realtime` in both Caddy blocks was written
speculatively, with a comment saying nothing subscribed yet. Something does now.

**It ships with the database.** The dashboard is a directory inside the bind
mount that already carries the routes it calls, so deploying the hooks deploys
the page, and the page cannot drift from the schema and the routes it was written
against. There is no build step, no bundler and no dependency: plain ES modules
the browser loads directly, nothing vendored and nothing fetched from a CDN, so
it also works on a box with no outbound network and on the day a CDN is down.

### Read only by default

Every page reads. Everything that writes is marked as such in the interface and
asks before it does it. That is the complete list of writes:

| Where | What it writes |
| --- | --- |
| Feed, and the post drawer | hide, unhide, feature, unfeature, delete a post |
| Comments, and the post drawer | hide, unhide, delete a comment |
| Accounts, and the account drawer | ban, unban, give or take the verified badge, delete an account, move it to another plan |
| Cloud projects | revoke the share link, hide, unhide, delete a project |
| Plans | add, edit or delete a plan, make one the default |
| Settings | change one setting value, with the old one shown beside the new |
| Integrity | Recount, which rebuilds the denormalized counters |

Nothing else on any page changes anything. **Every one of those lands a row in
`mod_log`** with the operator's email, the action, the id, what the thing was
called at the time, and what the route decided in words. That collection exists
because a superuser token otherwise leaves no trace at all: hiding a post,
banning an account, revoking a link and deleting somebody's work all look
identical afterwards to a box that never recorded them, and six weeks later the
only question anybody asks is who did it and when. It holds text rather than
relations on purpose, so the row that records a deletion survives the deletion.
Its five rules are `null` like every other collection here, so it is superuser
only in both directions.

Two behaviours worth knowing before using any of it:

- **Hiding is not deleting, and it touches no counter.** A hidden post still
  exists, its images are still on the disk, its likes are still real, and its
  author can still see it. One checkbox undoes it.
- **Deleting adjusts the two columns that cascade cannot.** Deleting a post
  decrements its author's `post_count`; deleting a comment decrements its post's
  `comments`. Both are clamped at zero. The join rows go by cascade, those two
  columns do not, which is the subject of the next part.

### The counter drift story

This is the one thing an operator has to understand about this database.

`posts.likes`, `posts.comments`, `comments.likes`, `users.followers` and
`users.post_count` are not facts. They are caches of `post_likes`, `comments`,
`comment_likes`, `follows` and `posts`, kept because the feed sorts and ranks on
them and a `COUNT(*)` per row per page is not something to do on every read.

**Cascade deletes remove the join rows and do not touch those columns.** So
deleting one account that had liked forty posts removes forty rows from
`post_likes` and leaves forty posts each reading one like too many. Nothing is
broken, nothing errors, and nothing will fix it on its own. The same happens to
`followers` when a follower's account goes, and to `comments` on a post whose
commenter is deleted.

That is not a defect to hide, it is the thing the dashboard exists to surface and
repair:

- **Integrity** finds it. Five separate drift checks, each listing the rows where
  the stored number and the counted number disagree, alongside the orphan counts
  (which should all be zero, because every relation cascades, so a number there
  means a cascade did not fire) and the accounts over the posting and commenting
  limits. Every card on that page is a lead and not a verdict, and the page says
  so.
- **Recount** repairs it. Each drift card carries the fix beside the finding, and
  the account drawer carries one too when that account's own two numbers
  disagree. The scopes are `post_likes`, `post_comments`, `comment_likes`,
  `post_count`, `followers` and `all`.

Recount is bounded on purpose: 500 rows per scope by default and never more than
2000 in one call, in a transaction, with one `UPDATE` per scope that writes only
the rows actually wrong. It answers with how many it fixed and how many are still
outstanding, so a run that leaves work behind says so and you run it again. It is
safe to run at any time and safe to run twice, because it does not adjust
anything: it sets each column to what the count says it should be.

The account delete says the same thing in its own words. It reports how many
posts, comments and projects went with the account, and then that like and
follower counts elsewhere may now be stale and that Recount is how that is put
right.

### The Caddy question

**No change is needed.** Both site blocks end in a catch-all
`handle { reverse_proxy openscreengen-pocketbase:8090 }`, so `/dash/`, the module
files under it and `/api/openscreengen/dash/*` are already proxied along with
everything else PocketBase serves.

If you have uncommented the `basic_auth` block in front of `/_/` on the box,
extend it to the dashboard as well. The `path` matcher takes more than one
pattern:

```
@admin path /_/* /dash/*
```

On the shared box that edit belongs in the neighbour's repo, in the block
described in [`shared-caddy.Caddyfile`](shared-caddy.Caddyfile), for the same
reason everything else about that hostname does.

**Do not extend it to `/api/*`**, and the comment beside that block in
[`Caddyfile`](Caddyfile) is why. Basic auth on `/dash` alone is safe precisely
because the dashboard's own XHR is not under `/dash`: every call it makes goes to
`/api/openscreengen/dash/...` or `/api/collections/...`, the browser binds a basic
credential to the path prefix it was challenged on, and a request carries one
`Authorization` header rather than two. The one the XHR sends is the superuser
token, which is already what stands between `/api/*` and the world. Put basic
auth in front of `/api/*` and the page signs in, renders its shell, and then
every panel on it fails.

### Deploying it

The `dash` directory is part of `pb-hooks`, so it arrives with the hooks in the
same tar described under [Deploying](#deploying). There is nothing to build,
nothing extra to upload and no separate restart for the page itself.

**`pb-hooks` and `pb-migrations` are two independent bind mounts, and both have
to be synced together.** `pb-migrations/1786400000_openscreengen_mod_log.js` is
what creates `mod_log` and the two indexes on it. Upload the hooks without it and
everything looks fine: the page loads, every read works, and every button appears
to do its job. What actually happens is that nothing is recorded. `writeLog` is
wrapped and never throws, deliberately, because a failed audit line must not cost
the moderation action it describes, so it warns into the container log and
returns. The visible symptom is the row counts on Pulse and Storage going empty,
because the query behind them is a single `UNION ALL` across every collection and
one missing table takes the whole statement with it.

So the upload line is the one already in [Deploying](#deploying), with both
directories named, and the restart after it earns its keep twice over: hooks are
picked up by the watcher, but a migration only ever runs at boot.

```bash
tar -czf - -C infra/vps pb-hooks pb-migrations | ssh -i "$KEY" "$BOX" 'tar -xzf - -C /opt/openscreengen'
```

Then confirm the migration landed rather than assuming it, since a successful one
logs nothing:

```bash
ssh -i "$KEY" "$BOX" 'cd /opt/openscreengen && docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml exec -T openscreengen-pocketbase /pb/pocketbase migrate up --dir=/pb/pb_data --migrationsDir=/pb/pb_migrations'
# No new migrations to apply.
```

The Tables page listing `mod_log` is the other proof, and it is the one that also
shows the hooks and the schema are the same age.

### What it costs the box

**The whole overview is one request.** `dash/stats` answers every number on Pulse
and it answers them with SQL `COUNT` and `SUM` rather than pulling rows down the
wire for the browser to count. At 35 posts the difference is nothing. At a
hundred thousand likes it is the difference between a page and an outage: twenty
list calls fetching rows so JavaScript can measure their length transfers a large
part of the database to a browser once per refresh. The same shape holds
everywhere else. `dash/series` groups on a `substr` of the `created` column, so a
chart bucket is a UTC string prefix that costs the same index scan a count does.
`dash/risk` runs each finding as its own wrapped query, so a check that cannot
run costs that check and not the page.

**The one expensive thing is opt in.** The Storage page has a Measure disk
button, and only that button touches the filesystem. It exists because there is
no byte column for feed images anywhere in the database: `cloud_projects` carries
`doc_bytes` and `asset_bytes` because the quota code needs them, posted
screenshots carry nothing at all, so the only honest answer to how much disk the
screenshots are using is to go and look. The walk is bounded at 20000 files and
4000 directories, iterative rather than recursive so a deep tree cannot exhaust
the stack, and it sets `truncated` when it hits either cap so the number is
presented as a floor rather than passed off as a total. A filesystem it cannot
read returns nothing rather than a 500. The page says all of that on the page,
because a disk figure nobody can account for is worse than no disk figure.

---

## Checking it works

```bash
# this stack is up
curl https://pb.openscrgen.app/api/health

# ...and the neighbours are UNAFFECTED. Run these too, every time.
curl https://<neighbour PocketBase host>/api/health
curl -s -o /dev/null -w '%{http_code}\n' https://<translate host>/health

# the feed answers a signed-out reader
curl -s 'https://pb.openscrgen.app/api/openscreengen/discover/feed?limit=1'

# which doors are open ("cloudProjects" says whether projects can be saved here,
# "email" whether the mail settings let the email door open)
curl -s https://pb.openscrgen.app/api/openscreengen/auth/methods

# the email door registered: a made-up code for a made-up address is 400, not 404
curl -s -X POST https://pb.openscrgen.app/api/openscreengen/auth/email \
  -H 'Content-Type: application/json' -d '{"email":"nobody@example.com","code":"000000"}'   # {"reason":"expired",...}

# every write is refused without a token
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://pb.openscrgen.app/api/openscreengen/discover/posts   # 401

# ...and so is every cloud project route, including the reads
curl -s -o /dev/null -w '%{http_code}\n' https://pb.openscrgen.app/api/openscreengen/projects                # 401

# the MCP relay is up, and how many editor tabs are connected right now
curl -s https://mcp.openscrgen.app/healthz        # {"ok":true,"tabs":0}

# the update server is up, and the version each channel points at
curl -s https://updates.openscrgen.app/healthz    # {"ok":true,"channels":{"stable":"1.0.7","beta":null}}

# an install on 0.0.1 is offered stable: 200, or 204 while no stable release is out to everybody
curl -s -o /dev/null -w '%{http_code}\n' https://updates.openscrgen.app/v1/desktop/windows/x86_64/nsis/0.0.1

# the admin API wants the token. 404 instead of 401 means UPDATES_ADMIN_TOKEN is not set on the box
curl -s -o /dev/null -w '%{http_code}\n' https://updates.openscrgen.app/v1/admin/channels   # 401
```

**Every route still registered.** A hook file with a syntax error does not stop
the server, it just does not register its routes, so they answer 404 instead of
401. Ask each one:

```bash
for r in posts/aaaaaaaaaaaaaaa/like posts/aaaaaaaaaaaaaaa/save authors/aaaaaaaaaaaaaaa/follow; do
  printf "%-40s " "$r"
  curl -s -o /dev/null -w "%{http_code}\n" -X PUT https://pb.openscrgen.app/api/openscreengen/discover/$r
done

# the eight authenticated cloud-project routes. 401 on every line
PB=https://pb.openscrgen.app/api/openscreengen
for r in "GET /projects" "POST /projects" "GET /projects/aaaaaaaaaaaaaaa" \
         "DELETE /projects/aaaaaaaaaaaaaaa" "PUT /projects/aaaaaaaaaaaaaaa/share" \
         "GET /projects/aaaaaaaaaaaaaaa/doc" "POST /projects/aaaaaaaaaaaaaaa/assets" \
         "GET /projects/aaaaaaaaaaaaaaa/assets/media_x"; do
  set -- $r; printf "%-8s %-42s " "$1" "$2"
  curl -s -o /dev/null -w "%{http_code}\n" -X "$1" "$PB$2"
done
```

**401 is the pass.** It means the file parsed, the route is there, and auth is
doing its job. 404 means the hook did not load: read the container logs for a
parse error.

The three `/shared/:slug` routes are the exception: they take no token, so a
made-up slug answers **404** and that is their pass. A 405 or an HTML body means
the hook did not register.

**Proving the two databases have not become one** — worth doing once after the
first deploy, because the DNS collision it guards against is intermittent:

```bash
cd <neighbour deploy dir>
docker compose exec caddy nslookup pocketbase        # exactly ONE address
docker compose exec caddy nslookup openscreengen-pocketbase    # exactly ONE, different
```

Two addresses under either name means something is claiming a name it should not.
Nothing in this stack may ever be called `pocketbase`.

---

## Deploying

**The SSH key is not in this repo and must never be**, and `.gitignore` has a
backstop for a copy dropped in by hand. It lives outside this tree, alongside the
neighbouring project's own deploy notes. Every command below assumes `$KEY`
points at your copy:

```bash
KEY=<path to the deploy key, outside this repo>   # adjust to where yours is
BOX=root@<BOX_IP>
```

Use the **Bash** tool for anything with `ssh` in it: PowerShell drops
empty-string arguments and mangles quoting.

### 1. Back up what you are about to replace

```bash
ssh -i "$KEY" "$BOX" 'cd /opt/openscreengen && cp -a pb-hooks pb-hooks.bak-$(date +%Y%m%d-%H%M) && cp -a pb-migrations pb-migrations.bak-$(date +%Y%m%d-%H%M)'
```

`pb-data/` is the one directory that cannot be recreated from this repo, and
nothing in this loop should ever touch it.

### 2. Upload, with tar over ssh

```bash
tar -czf - -C infra/vps pb-hooks pb-migrations | ssh -i "$KEY" "$BOX" 'tar -xzf - -C /opt/openscreengen'
```

**`tar`, not `scp -r`.** `scp -r pb-hooks host:/opt/openscreengen/pb-hooks` onto a path that
already exists nests the directory inside itself (`/opt/openscreengen/pb-hooks/pb-hooks`),
PocketBase then finds no hooks, and every custom route quietly 404s while the
server looks perfectly healthy.

Upload **only the directory you changed**. Never all of `infra/vps`: that would
overwrite `docker-compose.*.yml` and, if you ever add one, any file on the box
with a real secret substituted into it.

### 3. Restart

```bash
ssh -i "$KEY" "$BOX" 'cd /opt/openscreengen && docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml restart openscreengen-pocketbase && sleep 6 && docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml logs --tail=40 openscreengen-pocketbase'
```

Hooks are a bind mount, so uploading them and restarting is genuinely all they
need. A **migration** only runs at boot, so it needs the same restart.

PocketBase also watches `pb_hooks` and restarts itself when the files change, so
you may see two "Server started" lines. That is the watcher, not a crash loop.

### 4. Verify

Run the checks above. Then confirm the migrations actually applied — a successful
one usually logs nothing at all, so silence proves nothing:

```bash
ssh -i "$KEY" "$BOX" 'cd /opt/openscreengen && docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml exec -T openscreengen-pocketbase /pb/pocketbase migrate up --dir=/pb/pb_data --migrationsDir=/pb/pb_migrations'
```

`No new migrations to apply.` is the answer you want. It is idempotent, so it is
safe against the live box.

### Turning on the cloud copy of the settings

`110_settings.pb.js` and migration `1787200000` turn on a copy of the editor's
settings that starts by itself for every signed-in person, so the order
matters:

1. **The privacy page first.** It is on Vercel, a separate deploy (see
   [website/README.md](../../website/README.md)). Open
   `https://openscrgen.app/privacy` and check that it is dated December 11, 2026
   and has the paragraph about the copy of the settings. Go on only once it does.
2. **Then the migration.** Upload `pb-migrations` alone, restart, and run the
   `migrate up` check above.
3. **Then the hook.** Upload `pb-hooks`, restart, and check the route:

```bash
# 401 signed out: the hook loaded. A 404 here means it did not.
curl -s -o /dev/null -w "%{http_code}\n" https://pb.openscrgen.app/api/openscreengen/settings
```

A hook that goes up before its migration answers 404 to a signed-in editor
("settings are not kept here yet"), as a box without the hook does, and the
editor shows no cloud copy until the next start after the migration. It
keeps nothing in the meantime.

### The relay is a different loop

Its code is baked into an image rather than bind mounted, so uploading the
directory is not enough — it has to be rebuilt:

```bash
tar -czf - -C infra/vps mcp-relay | ssh -i "$KEY" "$BOX" 'tar -xzf - -C /opt/openscreengen'
ssh -i "$KEY" "$BOX" 'cd /opt/openscreengen && docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml up -d --build openscreengen-mcp-relay'
curl -s https://mcp.openscrgen.app/healthz
```

Naming the service on that `up` line matters: without it the command rebuilds
PocketBase too, which is a restart of the database nobody asked for.

There is nothing to back up first and nothing to roll back to — the relay holds
no state, so a bad deploy is fixed by deploying again. Connected tabs reconnect
on their own within a few seconds; a call in flight during the restart fails with
a timeout its client can retry.

### The update server is a different loop again

Its code is baked into its image like the relay's, so it is rebuilt rather than
restarted:

```bash
tar -czf - -C infra/vps update-server | ssh -i "$KEY" "$BOX" 'tar -xzf - -C /opt/openscreengen'
ssh -i "$KEY" "$BOX" 'cd /opt/openscreengen && docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml up -d --build openscreengen-updates'
curl -s https://updates.openscrgen.app/healthz
```

The first time, the compose files on the box do not know the service yet, so
send them before the `up`, keeping a copy of the ones they replace:

```bash
ssh -i "$KEY" "$BOX" 'cd /opt/openscreengen && for f in docker-compose.yml docker-compose.shared-caddy.yml; do cp -a "$f" "$f.bak-$(date +%Y%m%d-%H%M)"; done'
tar -czf - -C infra/vps docker-compose.yml docker-compose.shared-caddy.yml | ssh -i "$KEY" "$BOX" 'tar -xzf - -C /opt/openscreengen'
```

The releases live in `updates-data`, outside the image, so a rebuild cannot
lose one and a bad deploy is fixed by deploying again. A download in flight
during the restart is cut off and has to start over.

### Rollback

```bash
ssh -i "$KEY" "$BOX" 'cd /opt/openscreengen && rm -rf pb-hooks && cp -a pb-hooks.bak-<stamp> pb-hooks && docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml restart openscreengen-pocketbase'
```

Hooks roll back cleanly because they are stateless. **A migration does not.** Once
it has run the schema has moved, and the `down` half is the only way back — so a
migration must be idempotent, and must never be edited after it has run anywhere.
Write a new one instead.

### A migration that throws is an outage, not a missing row

Migrations run at boot, inside a transaction. One that throws rolls back,
PocketBase exits, docker restarts it, and it throws again: a restart loop with
the feed down until somebody intervenes. This exact failure took the neighbouring stack
off the air on 8 Aug 2026 over a settings description four characters too long.

Recovery — restore service first, diagnose after. You cannot `exec` into a
container that is restarting, so do not try:

```bash
ssh -i "$KEY" "$BOX" 'cd /opt/openscreengen && mv pb-migrations/<file>.js /root/<file>.js.held && docker compose -f docker-compose.yml -f docker-compose.shared-caddy.yml restart openscreengen-pocketbase'
curl -s https://pb.openscrgen.app/api/health
```

Writing one so it cannot happen: every `app.save` that seeds a settings row goes
in a try/catch with a `console.warn` (the hooks carry a default for every key, so
a lost seed row behaves exactly as the seeded one would). The **column adds stay
un-caught** — they are the part that has to land, and a hook reading a field that
does not exist is the failure you want loud.

---

## Where the errors are, and where they are not

**Route errors do not appear in `docker compose logs`.** A handler that throws
lands in PocketBase's own `_logs` collection: Dashboard → Logs. Look there FIRST
when a route misbehaves and the container log is clean. `console.warn` from a
hook *does* reach the container log, which is why the hooks use it for anything
worth seeing without logging in.

**The one that will bite you when editing hooks:** PocketBase runs every hook
handler in its own isolated VM. A `const` or a `function` at the top of a
`*.pb.js` file is **not visible inside a handler in that same file** — the
handler sees an undefined variable, at runtime, on the first request, and the
route answers a bare 400 with nothing in the container log. That is why every
handler opens with

```js
const openscreengen = require(`${__hooks}/lib/openscreengen.js`);
```

as its **first statement**, and why every shared helper lives in `lib/openscreengen.js`
even when only one file calls it. `050_discover.pb.js` was written the obvious way
first and every route in it broke exactly that way.

`lib/openscreengen.js` is deliberately **not** named `*.pb.js`: that suffix is what
PocketBase globs for, and a library loaded as a hook is a library that runs twice.

**The `<reference>` line at the top of every hook does not resolve in a fresh
clone, and that is expected.** Each file opens with

```js
/// <reference path="../pb-data/types.d.ts" />
```

which is PocketBase's own generated type definitions for `$app`, `$http`,
`routerAdd` and the rest — a 780KB file it writes into `pb_data` at boot.
`pb-data/` is gitignored (it is the database), so nothing in this repo ships it
and your editor will flag that path as missing until the stack has been up once:

```bash
cd infra/vps
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

after which `infra/vps/pb-data/types.d.ts` exists and the completions work. It is
an editor hint and nothing else — PocketBase never reads it, the hooks behave
identically without it, and a broken path here cannot affect the box.

---

## Switching things off

Every one of these is a settings row, so none needs a deploy or an app release:

| To | Set |
| --- | --- |
| stop the whole feed | `enabled` = `false` — every route answers 503, the editor hides Discover, editing is unaffected. It also shuts sign-in, so cloud projects go with it |
| stop cloud projects only | `cloud_projects_enabled` = `false` — the feed is untouched, the editor hides Save to cloud, and every saved project stays on the disk waiting |
| go read only | `writes_enabled` = `false` — the feed and every saved project stay fully readable, every write answers 503 |
| close the doors without signing anybody out | `signin_enabled` = `false` |
| close the email door only | `email_signin_enabled` = `false` (or switch SMTP off in the mail settings) |
| slow down sign-in codes | `email_codes_per_hour`, `email_codes_per_address_hour`, `email_codes_per_address_day` |
| close one door | blank `google_client_ids` or `github_client_ids` |
| accept pasted GitHub tokens | `github_allow_pat` = `true` |
| slow down a flood | `max_posts_per_day`, `max_comments_per_hour` |
| stop the disk filling | `max_cloud_user_bytes`, `max_cloud_projects` |
| say something under an empty feed | `moderation_note` |

**Moderating a post** is `hidden = true` on the record, in the dashboard. It
leaves the feed, the tag counts and every author page, but the row and its images
stay — so a mistake is one checkbox to undo and a real report still has its
evidence. Its author can still see it. `cloud_projects.hidden` works the same way
and is the answer to a reported share link: the link stops resolving, the owner
keeps the project. **Banning** is `banned = true` on the account, checked on every
authenticated request, so a token minted before the flag was set stops working the
moment it is set.

**Revoking a share link** is the owner's own button, and it is final by
construction: turning sharing off blanks the slug, and turning it back on mints a
new one rather than reissuing the old. There is no way to bring a revoked URL
back to life, which is the whole point.

---

## Backups

`pb-data` is the whole database, **every uploaded screenshot and every project
somebody saved to the cloud**, and it is a directory you can see. The projects
are the half that cannot be re-seeded from this repo if it is lost:

```bash
tar czf /root/osg-$(date +%F).tgz -C /opt/openscreengen pb-data
```

PocketBase also has its own scheduled backups in the dashboard under
*Settings → Backups*, which is the one to turn on first because it is consistent
with respect to SQLite's write-ahead log and a naive `tar` of a live database is
not.

`updates-data` is the update server's whole state: every published installer,
the channel pointers and the history of every pointer change. Each file in it
is written whole and then renamed into place, so a `tar` of the live directory
never holds half a manifest or half a pointer:

```bash
tar czf /root/osg-updates-$(date +%F).tgz -C /opt/openscreengen updates-data
```

---

## Files

| Path | What it is |
| --- | --- |
| `docker-compose.yml` | the stack. Caddy is behind a profile and normally never starts |
| `docker-compose.shared-caddy.yml` | joins the neighbour's network. **The one used on the box** |
| `docker-compose.local.yml` | publishes the ports on 127.0.0.1. **Local only** |
| `shared-caddy.Caddyfile` | the site block to merge into the neighbour's repo. Never mounted |
| `Caddyfile` | only for a box of its own (`--profile own-caddy`) |
| `pocketbase/Dockerfile` | pinned version **and its checksum** — bump them together |
| `mcp-relay/src/server.js` | the whole relay. No dependencies, no state, no secret |
| `mcp-relay/Dockerfile` | node + one file. Nothing is installed at build time |
| `update-server/src/server.js` | the update server's routes: the updater's check, the downloads, the admin API |
| `update-server/src/store.js` | what the update server keeps in `updates-data`, each file written in `tmp/` and renamed into place |
| `update-server/src/resolve.js` | which release an install is offered. Pure: no disk, no HTTP |
| `update-server/Dockerfile` | node plus the source, like the relay's. Runs as uid 1000 |
| `updates-data/` | the published releases, the channel pointers and their history. On the box, never in this repo |
| `pb-hooks/lib/openscreengen.js` | everything shared. **Not** `*.pb.js`, deliberately |
| `pb-hooks/lib/dash.js` | the control dashboard's share of that, kept separate so it cannot inherit the feed's parsing rules. **Not** `*.pb.js` either |
| `pb-hooks/040_auth.pb.js` | the two token sign-in doors, refreshing a session, the profile, account deletion |
| `pb-hooks/045_email_auth.pb.js` | sign-in by email code: sending a code, trading it for a session, the clean-up cron |
| `pb-hooks/lib/signinMail.js` | the email that carries a code. **Not** `*.pb.js` |
| `pb-hooks/lib/humanCheck.js` | the check in front of the code door: when it is asked for, the challenge, judging a proof. **Not** `*.pb.js` |
| `pb-hooks/050_discover.pb.js` | the feed, posts, comments and the buttons |
| `pb-hooks/060_projects.pb.js` | cloud projects: save, open, delete, share by link |
| `pb-hooks/100_dash.pb.js` | the control dashboard's routes: aggregates, moderation, recount. Superuser only, every one |
| `pb-hooks/105_plans.pb.js` | the dashboard's plan routes: list, add, edit, default, delete, move an account. Superuser only |
| `pb-hooks/110_settings.pb.js` | the copy of the editor's settings each account keeps: read it, write it |
| `pb-hooks/dash/` | the dashboard page itself. Plain ES modules, no build step, and never globbed as a hook |
| `pb-migrations/*.js` | the schema. Applied in filename order, idempotent |
| `pb-migrations/1786400000_openscreengen_mod_log.js` | the one the dashboard needs: it creates `mod_log`. Sync `pb-migrations` with `pb-hooks`, always |
| `pb-migrations/1786800000_openscreengen_human_check.js` | `signin_tries` and the seven `captcha_*` rows. `045_email_auth.pb.js` needs it |
| `pb-migrations/1786900000_openscreengen_plans.js` | `plans`, `users.plan` and the three seeded plans. `060_projects.pb.js` falls back to the settings rows without it |
| `pb-migrations/1787000000_openscreengen_project_room.js` and `1787100000_openscreengen_project_room_lapse.js` | `cloud_projects.allowed_bytes`, `room_until` and `kept_bytes`. `060_projects.pb.js` needs all three: without them the storage total cannot be read, and every save or upload that adds bytes is refused. Taking `1787100000` back removes only `kept_bytes`, so the hooks from before it keep working, and `room_until` goes when `1787000000` is taken back |
| `pb-migrations/1787200000_openscreengen_editor_settings.js` | `users.editor_settings`, the copy of the editor's settings. `110_settings.pb.js` needs it, and answers 404 without it. On a box without either, the editor asks once, gets a 404, and shows no cloud copy of the settings. Deploy order: [Turning on the cloud copy of the settings](#turning-on-the-cloud-copy-of-the-settings) |
| `seed/seed-showcase.mjs` | the official showcase posts |
| `pb-data/types.d.ts` | PocketBase's generated types, written at boot. Gitignored with the rest of `pb-data`, so the `<reference>` at the top of every hook dangles until a first local run |
