# Social: progress and handoff

Read this first when you pick the Social feature up in a new session. Update it
whenever a major piece lands: tick the phase, add what was verified and how,
and move anything learned the hard way into "Gotchas".

## The request

On 2026-11-28 the user asked, in their words:

> in a seperate worktree, create a new button on sidebar below the editor call
> it social and go ahead and create an award winning social media schedular and
> poster by reading all exact features from https://plan.video/ and read it
> deeply. Ignore the editor part, we don't take that into consideration. I want
> the social media part from that product. make sure the feature doens't
> overload the product instead it lazy loads from that sidebar. Do nto stop and
> work on your own and believe in yourself.

Then: "create a progress document and keep upto date it time by time when u
include any major feature and continue on next sessions automatically and so
that next session have enough information on that document from previous one".
This file is that document. A memory entry (`social-feature.md`) points here.

## Where the work is

- Worktree: `/Users/ik/Documents/GitHub/open-screenshot-generator/.claude/worktrees/social`
- Branch: `feat/social`, made from `main` at `ac12d20` on 2026-11-28.
- `node_modules` is a symlink to the main folder's. Turbopack does not follow
  it, so a dev server here is webpack: `./node_modules/.bin/next dev -H 127.0.0.1 -p 9016`
  (check the port is free first; the user's `tauri:dev` owns :9002, never touch it).
- Committed and pushed to `origin/feat/social` on 2026-11-30 at the user's request (not merged to main).
  Later changes stay uncommitted until the user asks again.
- Windows has never been tried: [social-windows-test.md](social-windows-test.md) is the test plan for an
  agent on the user's Windows PC.

## Ground rules that shape the design

- **Lazy.** The Social view's code loads the first time its button is clicked
  (`LazySocialWorkspace`, the same plain `import()` pattern as
  `seo/LazySeoWorkspace.tsx`). The editor bundle gets only the button, a tiny
  sender port that reads one localStorage key, and the lazy wrapper. The
  sender itself is imported only when a post is due.
- **Its own Dexie database**, `OpenScreenshotGeneratorSocial`, like Growth's,
  so nothing social rides along with a project, a cloud save or a version, and
  the project database's version is untouched.
- **No server.** The app is a static export plus the Tauri shell. Posts go out
  from this computer while the app is open; a post more than 24 hours late
  moves to Failed instead of going out (plan.video's own rule). Say so in the
  UI, plainly.
- **Real data only** (user decision, see memory `growth-real-data-only`): no
  sample accounts or posts. Empty screens explain themselves; buttons that
  need something are disabled with the reason (`Gated` from `growth/GrowthShared.tsx`).
- **Copy** follows the `ui-text` skill and `plain-ui-copy` memory: everyday
  words, no em or en dashes, no trailing period on short UI copy. Comments go
  past the `humanizer` skill.
- **Networks need their own developer apps** for most APIs. Bluesky works with
  an app password in the browser and on desktop (its API allows CORS). The
  rest go through the desktop app (`tauri-plugin-http`, no CORS) with the
  user's own app keys or an access token they paste. The web build shows those
  networks disabled with the reason.

## plan.video's social features (the spec)

Read from about 40 plan.video pages on 2026-11-28 (home, pricing, every
/features page, every /integrations page, /character-limits and its 9
subpages, /tools, /alternatives, /docs/open-source, /about, /support). The
video editor parts were left out on purpose. plan.video is AGPL-3.0 at
github.com/plan-video/plan-video: we build from the feature descriptions and
never copy its code (this repo is MIT).

### Networks and per-network options

| Network | Types | Text limit | Media | Settings in the post form |
| --- | --- | --- | --- | --- |
| TikTok | video, photos | 2,200 by an app (4,000 in the app); photo title 90 | video up to 10 min, up to 35 photos, vertical, cover frame | who can watch (everyone, friends, followers, only you), comments, Duet, Stitch on or off, disclose your brand or branded content, send to profile or to the TikTok inbox to finish there |
| Instagram | posts, Reels, carousels, stories | 2,200, about 125 before "more"; hashtags 5 (cut from 30 in Dec 2025, the API still says 30); 20 mentions | video up to 3 min, up to 10 photos, vertical, cover frame | up to 3 collaborators (each gets an invite), share a Reel to the feed too, story with a picture or video |
| YouTube | videos (Shorts when vertical and up to 3 min) | title 100 (required), description 5,000 bytes, tags 500 chars together, hashtags up to 60 (more than 60 and all are ignored) | up to 12 h | public, unlisted or private; made for kids; tags |
| X | text, photos, video | 280 counted X's way (a link is 23, emoji 2, CJK 2); 25,000 with Premium | up to 4 photos, video up to 20 min | who can reply (everyone, people you follow, people you mention), post to a community by pasting its link, threads, plugs |
| Facebook | text, photos, video, stories | 63,206; comment 8,000 | up to 10 photos, video up to 4 h | Page posts and stories |
| LinkedIn | text, photos, video | 3,000, about 210 before "more" (140 on a phone); comment 1,250 | up to 20 photos, video up to 15 min | profile posts; follow-ups go out as comments |
| Threads | text, photos, video | 500, an emoji counts its bytes (most are 4); 5 links; 1 topic tag of up to 50; text attachment 10,000 | up to 20 photos, video up to 5 min | main post only, no follow-ups |
| Bluesky | text, photos, video | 300, each visible character is one; links count in full | up to 4 photos or 1 video (up to 3 min, 100 MB) | threads, plugs |
| Pinterest ("coming soon" there) | photos, video | description 800 (keep under 500), title 100, alt text 500 | up to 5 photos, video up to 15 min, cover frame | board (required), title, link |

Media library limits: MP4 or MOV up to 500 MB, JPG or PNG up to 8 MB; a video
posts when it is 3 s to 5 min in 9:16, 16:9, 1:1 or 4:3.

### Calendar
- Week, Month and List views; keys W, M, L; arrows go back and forward a
  week or month; T goes to today.
- Drag a post to a new time on Week, in 15 minute steps, saved on release.
  Drag the bottom edge to lengthen it. Posted posts stay where they are.
- States: draft (drawn as an outline), scheduled, posted (green check),
  failed. A filter at the top shows one kind at a time.
- A post shows each network's logo; resting on it shows the post as each
  network will show it.
- Time zone: the device's until changed in Settings; each post keeps the zone
  it was planned in.

### New post
- One caption for every network, then a caption of its own for any network,
  each checked against that network's limit as you type.
- A network can get its own video or pictures, and its own settings.
- Videos, photos and carousels where supported; stories on Instagram and
  Facebook; text posts on X, Facebook, LinkedIn, Threads and Bluesky. A
  network that does not take the chosen type is left out and the form says so.
- Previews per network. Warnings when a post won't fit (caption length, photo
  count, video length, hashtags).
- Crop, rotate and flip pictures (in a post the edit is that post's only,
  Reset puts it back); pick a cover frame for a video.
- Post now, at a set time, at the next free time, or keep it as a draft.
  "Post again" copies a post with every setting kept.
- Templates menu: pick one ("Use"), "Save as template", "Undo" after applying.
- "Vault" above any caption: whole captions, hashtag sets and snippets (a call
  to action, a sign-off), with a warning when one is too long or has too many
  hashtags for a network.

### Auto-schedule (the posting queue)
- Weekly days and times, any number a day up to 70 a week.
- "Next free time": the earliest slot at least a minute from now and up to two
  months ahead that no other post holds at that day and minute. Posts with a
  time of their own hold their slots too.
- New post warns when every time is taken. In Bulk tools, posts that don't fit
  keep their time and the page says how many.
- Each workspace has its own times, read in the dashboard's time zone.
- Best times on Analytics have "Add to Auto-schedule".

### Repeating posts
- Every weekday, or every so many days, weeks or months.
- Pause (runs while paused are skipped, not sent later), skip one (Delete,
  then "Skip this one"), end the series. Editing changes the runs to come.
- A repeating post can't use Auto-schedule; its times are held so
  Auto-schedule skips them. X may turn a repeat down as a duplicate.

### Threads (follow-ups)
- Up to 10 follow-ups, each from right away to one day after the one before.
- X and Bluesky: replies, each under the one before (280 and 300 chars, up to
  4 pictures or a video). LinkedIn: comments, words only (1,250); an empty one
  is skipped. Every other network and stories get the main post only.
- A failed follow-up stops the ones after it on that network.

### Bulk scheduling
- Up to 50 files a batch (MP4 or MOV up to 5 min, JPG or PNG), each its own post.
- One caption template with `{name}`, `{n}` and `{date}`; replace or append;
  for every post or the selected ones.
- Auto-schedule gives each the next free time.
- CSV with a `file` column plus any of `caption`, `date`, `time`,
  `platforms`, matched to the files by name.
- "Post as" Stories sends the batch to Instagram and Facebook as stories,
  with no caption.
- Open any row to change its caption per network, networks, time or repeat.

### Plugs (X and Bluesky)
- When a post reaches the likes you set, repost it or reply under it with a
  link (reply up to 280 on X, 300 on Bluesky).
- Checked 6, 12 and 18 hours after it goes out; once per post; only posts sent
  after the plug was made, from an account with the plug on.
- A switch on each plug's card turns it off and on.

### Reliable sending
- Up to 4 tries over about 40 minutes when a send might work later; then
  Failed with the reason (plan.video emails; we notify in the app and the OS).
- One record per post per account so nothing goes out twice; when it can't
  tell whether a post went out it marks it failed and the button says "Check
  again" instead of "Retry".
- More than 24 hours late: not sent, Failed; from there post now or pick a
  new time.
- Notifications inbox. Warning before a LinkedIn login runs out.

### Analytics
- Views, likes and comments per post; followers per account; charts by hour,
  day, week or month; custom date ranges and comparisons; every post ranked
  against your average; each network and account separate; covers posts made
  outside the app.
- Best times: weekday and hour over the last six months, ranked by the middle
  post's views; hours with two or more posts first; "Add to Auto-schedule".

### Workspaces and team
- A workspace per brand with a name and logo, switched at the top of the
  sidebar: its own accounts, account groups, posts, calendar, Auto-schedule,
  templates, vault, plugs and media library. Time zone is shared. At least one
  always stays.
- Team members with owner, admin and member roles, client review links
  (comment without an account, Resolve, Stop sharing) and client connect
  links (7 days). These need a server; see "Not possible without a server".

### Media library
- Upload once, use in any post. Crop, rotate, flip, "Save copy" keeps the
  original. Deleting a file never breaks a post that uses it; undo right after.
  Storage used under Settings.

### Assistant and AI agents
- A chat that reads accounts, network rules, the calendar and analytics, and
  writes, schedules, copies, changes and deletes posts. It asks first before
  posting right away, deleting, scheduling within a few minutes, or sending to
  a TikTok profile.
- MCP: agents see accounts and rules, read the calendar, attach media,
  schedule, copy, change and delete posts, and post right away when asked.

### Free tools worth folding in
Character counter (in the post form), thread splitter, hashtag counter, UTM
builder, safe zones for TikTok, Reels and Shorts (on the previews), image
resizer and crop presets per network.

## Architecture (as built)

```
src/lib/social/
  types.ts          the data model (posts, runs, deliveries, media, templates, vault, plugs, notices, stats)
  networks.ts       every network's limits, counting method, post types, follow-ups, plugs, connect methods (pure)
  logos.ts          the nine marks from Simple Icons (CC0), generated, don't hand-edit
  counting.ts       X weighting, Bluesky graphemes, Threads emoji bytes, YouTube bytes, hashtags, thread splitter (pure)
  tz.ts             wall-clock time in any zone from Intl (fromZoned picks the first 02:30 when clocks go back)
  schedule.ts       repeat runs, next free time, held minutes, 4 tries over 40 min, 24 h late rule, follow-up and plug times (pure)
  validate.ts       every check per network, levels error/warning/info/left-out (pure)
  status.ts         a run's status from its deliveries, the calendar filter (pure)
  bulk.ts           CSV (quotes before line breaks, ; or tab), {name} {n} {date}, dates and times (pure)
  insights.ts       best times (median, 2+ posts first), posts vs average, totals, chart series (pure)
  db.ts             Dexie OpenScreenshotGeneratorSocial; blobs in their own table
  events.ts         change announcements (in window + BroadcastChannel)
  store.ts          the view's state (useSocial) and every write; calls refreshPort after each
  senderPort.ts     ALWAYS LOADED, tiny: reads localStorage due time and badge, imports sender.ts only when due; relays notices for toasts
  sender.ts         sends due runs, retries, follow-ups, plugs, upkeep (token refresh, expiry warnings), Check again, Retry
  http.ts           socialFetch: page fetch on web; tauri-plugin-http on desktop, bodies over 1 MB through abs_social_upload
  mediaPrep.ts      library intake (thumbs, video probe, JPEG conversion), per-network edit/convert/shrink before upload
  quickEdit.ts      Quick edit's rules (pure): crop in a shape, 1080p even output size, trim, cover after an edit,
                    which files a post keeps (filesKeptBy: sends + each edit's original), editsDropped
  videoEdit.ts      renderVideoEdit: seeks a <video> per frame onto a canvas, WebCodecs H.264 (+ AAC through
                    decodeRecordingAudio and normalizeAacDescription), mp4-muxer; imports React via recordingAudio,
                    so unit tests import quickEdit.ts, never this
  analytics.ts      refreshAnalytics/readAnalytics per account
  connectors/       index.ts (lazy per-network loader), types.ts (contract), oauth.ts (loopback, PKCE, fixed port 47823),
                    bluesky.ts (mine), x.ts + linkedin.ts, facebook/instagram/threads/meta.ts, youtube/tiktok/pinterest.ts (agents)
src-tauri/src/social_upload.rs   abs_social_upload: raw IPC body upload with reqwest (plugin-http's re-export)
src-tauri/src/oauth.rs           abs_oauth_start takes an optional fixed port now (Social uses 47823)
src/components/open-screenshot-generator/social/
  LazySocialWorkspace.tsx  the lazy door (same pattern as the SEO view)
  SocialWorkspace.tsx      header (workspace switcher, New post), sections nav, N shortcut
  SocialShared.tsx         context, NetworkBadge/Mark, AccountAvatar, StatusChip, zone formatting, ConfirmDialog
  SocialCalendar.tsx       Week/Month/List, drag 15 min, bottom-edge resize, free slots, now line, keys
  SocialPostDetails.tsx    a run per account: Retry, Check again, Post now, new time; skip/pause/resume/end series
  SocialComposer.tsx       the post form (accounts, captions per network, meters, Vault, thread split, media,
                           settings per network, follow-ups, timing, repeat, templates + Undo, previews, checks)
  NetworkSettingsForm.tsx  each network's settings
  ComposerMedia.tsx        media strip, LibraryPicker, ProjectPicker (artboards via the layout's captureForWebsite), cover picker,
                           Quick edit on video tiles (finds the edit's original in state.media)
  VideoQuickEdit.tsx       the Quick edit dialog: two-thumb Radix trim, shape radios, draggable crop frame (arrow keys
                           too), mute, preview sound toggle, Save the edit / Stop / Use the original
  PictureEditor.tsx        turn, flip, crop with network shapes
  SocialPreviews.tsx       X, Bluesky, Threads, Instagram feed/Reel/Story, TikTok, YouTube/Shorts, LinkedIn, Facebook, Pinterest
  useMediaUrl.ts           full-size object URLs, edited copies cached per edit
  SocialAccounts.tsx       network cards, connect dialogs with plain steps, X Premium, groups
  SocialAutoSchedule.tsx   weekly times, presets, next free times, best times
  SocialBulk.tsx           up to 50 files, caption template, CSV, Post as Stories, fit report
  SocialTemplates.tsx      Templates page + editor, Vault page + editor, VaultPicker
  SocialAnalytics.tsx      tiles, bar chart, best times heatmap, posts vs average
  SocialPlugs.tsx, SocialInbox.tsx, SocialSettings.tsx (+ WorkspaceDialog)
```

Layout wiring (OpenScreenshotGeneratorLayout.tsx): `socialMounted`, `socialRequest`, `showSocial`,
`useSocialSender(!isSecondaryWindow, toast)`, the badge on the activity bar, and the overlay that
renders `LazySocialWorkspace` with `websiteProject` and `captureForWebsite`. ActivityBar has `social`
right after `editor`. `--social-accent` is in globals.css (light 340 74% 44%, dark 340 90% 74%).

## Phases

- [x] 0. Worktree, research, this document, memory pointer
- [x] 1. Foundations: types, network rules, counting, validation, schedule maths, unit tests (tests/unit/socialRules.test.ts, 20 pass)
- [x] 2. The button below Editor, the lazy view, the shell with its sections
- [x] 3. Calendar: Week, Month, List, drag, keys, filter, time zone (written, not yet seen in a browser)
- [x] 4. New post (written, not yet seen in a browser)
- [x] 5. Media library, crop/rotate/flip, pictures from the open project (written)
- [x] 6. Accounts and connectors, the sender, retries, notifications (all nine networks; the sender's review fixes of 2026-11-29 below)
- [x] 7. Auto-schedule, Bulk tools and CSV, Templates, Vault, Plugs (written)
- [x] 8. Analytics and Best times (written)
- [x] 9. Agent tools (MCP: agentTools.ts, 10 tools) and AI writing (AiWriter.tsx + aiWriting.ts, runSocialPrompt in growth/ai.ts)
- [~] 10. Typecheck clean (with cli/node_modules linked, see Gotchas), e2e (web 15/15, desktop 13 + 2 Bulk
      skips), screenshots (light, dark), docs/SOCIAL.md, AGENTS.md (map row, Dexie line, rules 89 to 94)
      done; the review agent's 12 findings fixed and checked against its report; the real desktop app
      checked; Write with AI tried on a real model; the outside audit's findings fixed (see "Outside audit").
      Still open: a live post to a real account, a test for review finding 8, and the second half of 3
- [x] 11. Approval and change requests (approval.ts; Ask for approval, Approve, Ask for changes with a note,
      Stop asking, history; Inbox list; Settings "Approval for AI agents"; agents ask, never approve)
- [x] 12. LinkedIn company Pages (connect "A company Page"; one account per Page; posts and comments as the
      organization). Not tried live: needs LinkedIn's Community Management API product
- [x] 13. Video Quick edit in New post and Bulk (trim, crop to 9:16, 16:9, 1:1 or 4:3, mute; plan.video 22 Nov).
      quickEdit.ts (rules) + videoEdit.ts (renderVideoEdit) + VideoQuickEdit.tsx. The edit is a new library file
      `<name> (edited).mp4`; the post item keeps `videoEdit` (settings + `original`), so reopening edits from the
      original and **Use the original** resets. Originals count as in use (`filesKeptBy`), a replaced or reset
      edit leaves the library unless a saved post uses it (`dropEditedCopy` in the form, `editsDropped` in
      savePost), the cover moves with the trim (`coverAfterEdit`). Bulk rows keep `original`, so names, the CSV
      and {name} go by the added file. Agents' update_social_post now keeps an item's alt, crop, cover and
      edit when the same media ids come back, and refuses unknown ids. See "Quick edit and WebKit video frames"
- [x] 14. The assistant inside Social (plan.video: a chat on every page). An Assistant button in Social's
      header opens the app's own agent chat (the editor's AgentPanel, same chat, same view and handlers, passed
      from the layout as `assistant`) beside the calendar, with post ideas to start from (AgentPanel's new
      `suggestions`). Desktop only, like the agent. Both agents' system prompts gained a "Social posts" section
      (tools, ask-first rules, approval, writing rules). New tool copy_social_post. e2e: desktop shows it with
      Claude Code found (stand-in), web has no button; a mutation (design ideas back) was caught. Not tried
      with a real Claude Code turn from Social
- [x] 15. Sync between computers through the person's GitHub or Google Drive, reusable for other parts of the
      app and for the server cloud (`src/lib/sync`; see "Sync between computers"). Proven with stand-ins only

## Outside audit (2026-11-29)

The user had GPT audit the feature. Its findings, checked one by one against the code; every one below was
real and is fixed. "Mutation": the fix undone, the test then failed (unit: scratchpad mutate-audit.mjs and
mutate-body.mjs, 16 of 16; e2e: mutate-audit-e2e.mjs, which put the code back as the audit found it, 5 of 5).

- **Bulk sent to accounts left unticked.** A CSV naming a network with no ticked account fell back to every
  account there. Now a CSV only narrows the ticked accounts, and the row says when it names one that isn't
  ticked. e2e (mutation).
- **Bulk media crossed workspaces.** The half-made batch survived a workspace switch. The section is now
  keyed by workspace, savePost refuses media of another workspace (`refusalToSave`), and the sender won't read
  it (`filesFor`). Unit and e2e (mutations).
- **A cut-off answer could post twice.** A 200 whose body broke threw a TypeError that was tried again.
  `sendRequest` now reads the whole body inside its time limit (a cut-off answer to the call that makes the
  post is unsure), every connector call tells the sender when the post-making request goes out
  (`createSending`), and an error nobody explained after that is unsure (`plainError`). Bluesky treats an
  answer without the post's address as unsure. Instagram and Threads: a publish error whose status check
  fails too is unsure. Unit and e2e (mutations; the e2e uses a stand-in answer cut after its headers).
- **A stalled body outlived the time limit** (the timer stopped at the headers). Fixed by the same body read.
  Unit (mutation).
- **TikTok photos could never work**: TikTok pulls them from a domain verified in the developer app, and
  Picture links are Facebook's addresses. TikTok takes videos only now. **TikTok Check again** could say "not
  there" while a video was processing: the publish id now travels with an unsure send (`SocialSendError.ref`,
  `Delivery.pendingRef`) and Check again asks TikTok's status (found, failed, or "still working"); without one,
  not finding it is "TikTok doesn't list it yet", never "not there". Unit (mutations).
- **The form accepted what the sender refused**: a network with no words and no picture of its own got
  through when another network had the only picture; a crop made in the form wasn't applied by the sender's
  check. `validatePost` now applies each network's own crop itself, and both sides pass the files' own sizes.
  Unit (mutations).
- **Review gaps it found**: pausing or ending a series didn't stop a waiting try (`runStopped`); ticking
  Repeat in a form opened before a one-off went out bypassed the lock (`refusalToSave` judges the saved post);
  a one-off found more than a week late got no record, notice or Post now (`lookFrom`: no week limit for
  one-offs); the wake-up guard could drop a plug check when two were due (`plugChecksDue` answers every due
  check in one look, and the guard only acts on a record its turn didn't change). Unit and e2e (mutations).

Its corrections of my own reports, which were right:
- "Type check clean" held only with the CLI's dependencies linked in; without them tsc also reports 13 errors
  under cli/ (missing packages in the worktree). None are in Social.
- "Every fix broken on purpose" was too broad: review findings 2, 3, 8, 9, 11 and 12 have no tests.
- "20 MB reached Bluesky" should read "a 20 MB request got Bluesky's answer": nothing measured how much of the
  body Bluesky read.
- Lazy loading is as built, with two deliberate exceptions it noted: the sender loads when something is due,
  and the agent tools load when an agent calls one.

## Second outside audit (2026-11-29, evening)

The user pasted a second GPT audit of the uncommitted worktree (it reran nothing automated, sent nothing,
changed nothing). Every finding below was checked against the code, was real, and is fixed. Tests: unit
socialAuditTwo (new) and new cases in socialConnectorsMeta and socialConnectorsVideo; e2e as named.
Mutations: scratchpad mutate-audit2.mjs (each fix put back as the audit found it).

- **Unclear publishes could be sent again.** Threads and Instagram read a status-less container answer after
  a publish error as "not posted": `publishedState` (meta.ts) makes only FINISHED, ERROR and EXPIRED
  "not posted"; no status, IN_PROGRESS or anything new is unsure. YouTube: a failed last chunk followed by
  a session YouTube no longer knows (404) was a try again; now unsure (the session may be gone because the
  video was made). Unit, with the audit's exact probes.
- **Recipients.** An agent's update_social_post took any account id (now only this workspace's);
  savePost refuses another workspace's accounts (`refusalToSave`, new argument); the sender resolves only the
  post's own workspace's accounts (`targetsOf`, and again before each send). The sender read its due posts
  once and sent from that list across minutes of uploads: now it reads the post and the account again before
  each send and leaves a post that changed (deleted, moved, edited, skipped, paused; `changedSince`, which
  ignores its own sentThrough) for the next look without counting the run as dealt with. A try waiting to go
  stops when its account was taken off the post (`runStopped(..., accountId)`). e2e: a post deleted while
  another is on its way never goes out; a post naming another workspace's account never reaches it; the
  agent's update with a foreign id is refused.
- **A changed follow-up could skip approval.** The sender read a waiting follow-up's words from the post as
  it is now. Each follow-up record now keeps the words and pictures it had when the run went out
  (`FollowUpDelivery.text/media`, `followUpToSend`); files in those copies count as in use
  (`filesWaitingIn`). e2e: the follow-up goes out as approved while the changed one waits.
- **Bulk.** A CSV naming only unknown networks (platforms=blueskky) fell back to every ticked account and was
  scheduled: `csvNetworks` (bulk.ts) makes a platforms cell decide the networks even when nothing in it could
  be read, and any unknown word holds the row as a draft with the reason on the row. A batch that failed
  partway made new post ids on the next try: each row keeps its post id (`Row.postId`), saved rows leave the
  batch at once, and a failure stops with "N posts saved, the rest weren't". e2e for both (the failure is a
  posts write that throws, as a full disk would).
- **Quick edit deleted a video the form still used** (post media muted, Bluesky's own media a copy, reset only
  there). Two layers now, each enough on its own: open forms hold their files (`holdMedia`/`letGoMedia`;
  `filesInUse` = saved posts + waiting follow-ups + open forms, used by every cleanup), and edited copies are
  let go only when the form closes (`EditSession` in ComposerMedia, `releaseEditedCopies`). e2e with the
  audit's steps; the mutation removes both layers.
- **X Check again matched an unrelated link-only post** (links were stripped from both sides). `comparableX`
  puts X's expanded links back (t.co swapped for the real address, the picture link dropped, scheme, www and
  trailing slash ignored) and a post with nothing to tell it by isn't looked for. Unit.
- **LinkedIn.** Stats came back with time 0 and no words, so date ranges dropped them: Analytics fills both
  from what was sent (`withWhatWasSent`). Company Pages now read their own feed (`recent`: posts by the
  organization, newest first, back to six months, with reactions and comments; needs r_organization_social,
  added to the Page scopes and the token steps). Unit with a fake API; not tried live.
- **The render checked visibility before a seek only.** `frameAt` (videoEdit.ts) checks after the seek too
  and reads the frame again after any wait; the filmstrip uses it, and the thumbnail reader seeks again when
  the page was hidden at seeked. No test reproduces the hide-during-seek timing; reviewed in code only.

What the audit confirmed and what stays as it was: the first audit's fixes, the approval loop, the
assistant opening the agent chat, the WebKit measurements. External approval links and team roles stay out
(they need a server; "Not possible without a server"). A real assistant conversation is still untried.

## Quick edit and WebKit video frames (2026-11-29)

Quick edit was checked in two engines. Chromium: e2e (a real H.264 + AAC MP4 made in the page with
WebCodecs and mp4-muxer, tests/e2e/helpers/social.ts `mp4Clip`; the made files read back with `videoFacts`:
moov hdlr track kinds, decoded loudness, pixel colours). System WebKit, the desktop app's engine: a Swift
WKWebView runner in the session scratchpad `webkit-qe/` (runner.swift, steps s0 to s7 as
callAsyncJavaScript bodies, compare.sh, frames.mjs), driving the web app on :9018 with a clip made by
make-clip.mjs. Playwright's WebKit can't do it: it can't keep a Blob in IndexedDB.

Found in WebKit and fixed (each measured before and after, and broken again on purpose to see it come back):
- **Every video thumbnail in the library was black** (older Social code): `readVideo` seeked at
  loadedmetadata, and WebKit draws a blank frame for a seek before there is picture data. It now seeks
  after loadeddata, and only while the page is visible (`whenVisible`, mediaPrep.ts); past 15 s the
  file goes in with no thumbnail (film icon) rather than a black one.
- **The post preview showed no picture for a video** (older code): no seek without a cover, and WebKit
  paints nothing for a paused video until it seeks. Now it always seeks, to the cover or the first frame;
  preload stays "metadata" (the seek alone loads and paints the frame, measured; "auto" would buffer
  big files in every preview).
- **A render while the page is hidden began with black frames**: WebKit hands back blank frames from a
  video in a hidden page (a locked screen, another Space, a minimised window); a render made under the
  locked screen had frames 0 and 0.033 black. `renderVideoEdit` now reads frames only while the page is
  visible (it waits, then reads the frame again) and throws away its first read.

Measured in WebKit after the fixes: H.264 and AAC encoders present; muted 1:1 edit slid to the left edge is
360x360, video track only, red at x 20 and 295 and blue at x 345; the full-frame edit with sound has a
sound track at loudness 0.28 (the source tone's is 0.283), so WebKit's AAC output with
normalizeAacDescription decodes; reopening shows 1:1 and muted; the replaced edit left the library;
thumbnails average (130, 61, 126) for the half red, half blue clip and (197, 52, 52) for the red-heavy
square; the preview reaches ready state 4 and paints. A render started on a hidden page waited, then
finished 0.7 s after the page was shown, with every frame right.

Not checked: the real Tauri app (no Rust build left; WKWebView is the same engine, but the app's own
window, IPC and file paths weren't in the loop); HEVC or rotated iPhone videos; a long (minutes) video.

## Third outside audit (2026-11-29, night)

Pasted with the sync request. Six findings, all real, all fixed. Mutations: scratchpad mutate-audit3.mjs,
11 of 11 caught.

- **Check again could send a reply still waiting for approval.** `sendRun` keeps what each run carried
  (`Delivery.sent = { text, followUps }`); `afterPosted` goes on with `record.sent.followUps` (an old record
  without it gets none while the post waits for approval); `checkDelivery` searches with `sent.text`. e2e
  "Check again on a send in doubt goes on with the follow-ups it carried".
- **A retry moved to a later time could still go out now.** `sendPending` reads each record again before
  working on it and skips one no longer due. e2e "a try moved to another time".
- **X Check again.** `linkKey` keeps a link's query and `#` part; `comparableX(text, links?)` keeps every
  link on the sent side (t.co included) and drops only unexplained t.co links on X's side; nothing to compare
  answers 'unknown', never "not there". Unit socialAuditThree.
- **Quick edit could lose a file another tab's form used.** Holds live in localStorage
  (`open-screenshot-generator.social.hold:<form>` = `{ ids, until }`, renewed every 30 seconds, 2 minute life),
  so every tab's cleanup sees every tab's forms (`heldMedia`). Bulk holds per page (`formId`). Unit.
- **LinkedIn Pages.** The feed reads up to 4 pages and stops on `paging.links` without `next`, an empty page
  or an older post, not on a short page. Stats label a post with the words that went out (`sentWords`), and
  a series is never labelled with today's caption. Unit.
- **Bulk, spaced batch.** After a partial failure the rows left keep the times they were given
  (`times`, timing 'own'), so a retry doesn't give them the saved rows' times. e2e Bulk partial failure.

## Sync between computers (2026-11-29, night)

The request: "add sync to user's github/google drive. if user is already logged in, the data should be
stored just like screen shot templates/projects there in a json. do it in a re-usable way so that in the
future we add server support... we already have cloud sync for projects which is off right now but if
enabled then this feature should work too."

**Reusable layer, `src/lib/sync/`.** `types.ts`: a `SyncRemote` (place, label, owner, per-file and file-count
limits, `read(ns)`/`create(ns)`) gives a `SyncFolder` (documents by name, blob keys, read/write a document,
put/get/remove blobs). `records.ts` (pure): one `DeviceDocument` per computer (`device-<id>.json`: every row
with its `syncAt`, and every deletion known), `mergeDocuments` (newest `syncAt` per row wins, a tie the same
way everywhere, a deletion beats a row last changed before it, a change after it brings the row back).
`device.ts`: the computer's id (the picture library's key) and name ("Mac, desktop app"). Deletions are kept
for good (no 120 day limit): a computer that stopped leaves its last document in the folder, and a
forgotten deletion would let its rows come back everywhere. `index.ts`: `currentSyncRemote(ns, lastOwner)`
keeps to the place this computer last synced with while it's there (else switching the cloud on would split
a person's computers between two places); a computer new to sync with both open goes where the person's own
storage already has a folder, else the cloud. The places: the app's cloud when configured, signed in and
switched on (`serverSyncRemote`, src/lib/cloud/syncRemote.ts; off for 10 minutes after a 503), the Account's GitHub
(`githubSyncRemote`: two secret gists per namespace, documents in `[...sync:<ns>]` and blobs as
`blob-<key>.b64` in `[...sync:<ns>:files]`, made with the first file; a sync reads only the gist list,
never a gist whole, which would carry up to 1 MB of every file, pictures included, at every sync) or
Google Drive (`googleDriveSyncRemote`: a root folder marked `appProperties absSync=<ns>`, blobs
`blob__<key>`, removed ones go to the trash). Every remote downloads a document only when it changed
(gist `raw_url` names the revision, Drive `version`, the box's `updated`), from an in-memory cache, and
a gist document over 10 MB is turned down with "Sign in with Google Drive" words. Server: migration `1786500000_openscreengen_sync.js` (`sync_items`) and hooks
`080_sync.pb.js`, gated by `cloud_projects_enabled` (writes also by `writes_enabled`), size caps in
`lib/openscreengen.js` DEFAULTS. Another part of the app syncs by picking a namespace and calling the same.

**Social's use.** `db.ts` hooks stamp `syncAt` on every write to a synced table and note deletions in
`tombstones` (v2), without the writing code knowing; a sync's own writes carry `__fromSync` and keep their
times; its deletes are in `syncDeleting`. Of `meta`, only `pictureHost:`, `sender:` and `handover:` rows
travel (and only those stamp or start a sync). `syncRules.ts` (pure, unit tested) and `sync.ts` (runs under
the sender's lock: read the folder, merge, guard, write, claim or hand over, write this computer's document
only when its digest changed, then files). `syncPort.ts` syncs 20 s after the app opens, every 5 minutes and
15 s after a change, only where Social was used, sync is on and someone is signed in. UI: Settings > Sync
(`SocialSync.tsx`), the note above every section while another computer sends (`SenderNote`), Accounts'
"Signed in on another computer", post details and the composer's "Posting from ..." toast.

Rules that matter:
- **Never travel:** `secrets` (an account removed elsewhere takes its sign-in here with it), an account's
  `status`, `statusReason` and `expiresAt` (each computer's own sign-in: `sharedPart`/`withLocalPart`),
  the workspace on screen and settings.
- **One sender per workspace** (`meta sender:<ws>` = `{ device, name, since }`): claimed by the first
  computer that syncs it (before its document is written, so a workspace never travels without one).
  Moving it is a handover: the asking computer writes `handover:<ws>` naming the `since` it wants to replace
  (no clocks compared); the sender hands over at its next sync, between sends, and that sync's document
  carries every delivery it made. **Take over now** doesn't wait (for a computer that's gone; the dialog
  says a post could go out twice while the other still runs). Without sync on, only Take over now.
- **The sender has the last word on what went out** (`guardPlan`): a one-off post with a non-failed
  delivery keeps `at`, `timing`, `repeat`, `state`, `kind`, `accountIds` and `scheduleFrom` against a change
  from elsewhere (stamped now so it wins back; Inbox notice "A change reached a post after it went out");
  `sentThrough` only moves on; a change to a delivery it has, or its deletion while the post stays, is turned
  down unless the delivery failed. Behind that, `sendNewRuns` never sends a one-off post to an account a
  second time. Retry, Check again and Post now on a run are only on the sending computer.
- **Files:** a media row's bytes go up after the document, within the place's limits (a gist ~7.8 MB each
  and 299 files, Drive ~520 MB); too big stays on its computer (Settings counts them; the sender says
  "hasn't reached this computer" if asked to send one). One file that fails to go up or come down is
  logged and tried at the next sync; it never stops the sync. A blob leaves the place only when no document names it
  and every document was read. A file deleted elsewhere stays while this computer uses it (saved post,
  waiting follow-up, open form), and comes back on the others. A media row removed by sync takes its bytes.
- **First sync:** the untouched "My workspace" a new computer starts with is dropped when the folder already
  has workspaces.

## Fourth outside audit: sync (2026-11-30)

Pasted with "if u need real accounts, launch the app and ask me to login i will do it for u". Every finding
was real and is fixed. Unit: socialSync (18 now). e2e: tests/e2e/specs/socialSyncSafety.spec.ts (new, four
tests, each fails on the old code) and a handover step in socialSync.spec.ts. Mutations: scratchpad
mutate-audit4.mjs, 4 of 4 unit and 7 of 7 e2e caught (the gist-order one only after the race test marked
the newer gist as last updated, as GitHub would list it; reads covering every gist hid the difference).

- **Signing in with another account copied Social into it.** This computer's Social belongs to the account
  it was first kept with (`syncHolder`, localStorage `...social.sync.holder`, kept when sync is turned off).
  Signed in to another, a sync stops with state `choose` before reading or writing anything; Settings > Sync
  shows "Copy it to <name>" (`syncWithThisAccount`) or "Keep sync off". `SyncRemote.who` names the account.
- **A handover could throw away the record that a post went out.** Every write stamps `syncBy` (db.ts), and
  `guardPlan` believes a delivery written by the sender before this merge (the computer that handed over,
  in the merge that brings the handover), or one that got further (posted > unsure > sending > a try) from
  anyone; otherwise the copy here stays (and is stamped again only on the sending computer).
- **A deletion made while a sync downloaded could come back.** The local rows are read under the sender's
  lock after the documents are read, tombstones are only added to (newest per row), never replaced, and
  `apply` re-checks each row: one changed here since is kept, one changed after its deletion stays.
- **A revision waiting for approval could go out on a retry.** A went-out one-off post now turns down an
  incoming change whole (no field-by-field mix), and `runStopped` and `sendNewRuns` stop while
  `post.approval` is set.
- **One stalled sync could block posting.** A sync talks to the place without the sender's lock (its own
  lock `osg-social-sync` keeps one per browser), only the local merge runs under `osg-social-sender`, and
  every request has a deadline (`within`: 2 minutes, files 2 minutes plus their size at 200 KB/s).
- **Drive files over 300 MiB never came down.** `filesToFetch` always takes the first file; files left are
  counted in the status ("N files come with the next sync"). One file failing never stops a sync.
- **Places.** Only secret gists are taken (`gist.public === false`); several sync gists or Drive folders
  (two first syncs at once) are read together, the newest copy of each document wins, and writes go to the
  oldest (by `created_at` / `createdTime`). Settings says secret gists open for anyone with the link.
- **Found while setting up the live test:** a community server without the sync routes (production today)
  answers 404 on the folder, and the sync failed instead of using the person's own storage; it is now read
  as "no sync there" like a 503 (`call(..., { missingIsOff: true })`). Not covered by a test: the e2e
  build has no community server address.
- Checked live without an account: gist raw addresses and api.github.com both answer a web page's request
  (`access-control-allow-origin: *`); raw addresses carry a 5 minute cache, harmless as each names its revision.

## Fifth outside audit: sync (2026-11-30, evening)

Pasted with no words of the user's own; it said "every finding fixed" was too strong. All eight findings were
real. The auditor ran PocketBase 0.39.9 locally for finding 7 (I may not run a downloaded binary without asking).

- **1. A first sync that failed halfway left no account binding.** `setSyncHolder` now runs before anything
  moves either way (before `create` and before `mergeHere`), not at the end; `markSynced` right after the merge.
  The untouched workspace a first sync lets go is never one the other computers have (a first sync that stopped
  inside the merge would otherwise drop theirs). e2e "copies one account's calendar into another after a first
  sync that brought it here and then stopped" (gist stand-in `fail()` turns the PATCH into a 500).
- **2. A server sync read the sign-in of the moment on every request.** `serverSyncRemote` keeps the token it
  was made with (`call(token, ...)`); a 401 drops the session only if it is still that token. Unit
  socialSyncServer.test.ts (tests/unit/helpers/discoverBox.ts: a build with a box, a fake fetch).
- **3. A "went out" record could lose to an older try stamped later.** Three layers: `mergeDocuments` takes a
  `rankOf` (Social merges through `mergeSocial` with `socialRankOf`: a posted delivery beats any other version
  whatever the stamps); `guardPlan`
  never takes a copy that moves a posted delivery back, from anyone (`backwards`); and stamps come from a clock
  that never runs back (src/lib/sync/clock.ts: `nextSyncStamp(after)` is after every stamp seen here and after
  the version it replaces, `sawSyncStamp` notes every incoming stamp; a stamp over a year ahead is not followed).
  db.ts hooks use it for `syncAt` and for deletions. e2e: the main spec's handover now has the stale try stamped
  an hour later than the record that it went out; "loses a change made here after a sync brought a version
  stamped by a clock running fast" (the Vault).
- **4. A deletion made after the merge read the rows came back.** `apply` reads the deletions table in its
  transaction, plus deletions still on their way (`deletionOnItsWay`, db.ts keeps them in memory until written),
  and `records.stillWritten` compares the row here with the row as the merge read it (`was`): changed since,
  kept; gone since, stays gone. Comparing with the incoming stamp (the old check) broke once a posted record
  can win with an older stamp. e2e "brings back a post deleted after the sync read the rows here" (an init
  script deletes the post in the same transaction as its tombstone, right after the sync's tombstones read).
- **5. Approval still had a timing gap.** `sendRun` prepares first, then `claimRun` reads the post again in the
  transaction that writes the record as sending (`changedSince`, `runStopped`, the record as read, one-off
  check); `savePost` checks and writes in one transaction. A run claimed before an approval request goes out
  as approved (a one-off can't be saved then; a series' change is for later runs; docs/SOCIAL.md says so).
  e2e "a series' try that read its post before a change went for approval doesn't go out" (social.spec.ts; a
  patched `IDBObjectStore.get` writes the approval right after the sender's read; the run time must be a whole
  minute, as a series runs on whole minutes, and the test checks the stop reason).
- **6. A timed-out write could land over a newer one and stay.** `within` (src/lib/sync/deadline.ts) aborts the
  request at its deadline (every SyncRemote/SyncFolder method takes the signal, through to fetch). The document
  is compared with the place's own copy (`ownDocumentThere`, read through each place's cache, which a write
  primes, so a quiet sync downloads nothing), not with what was last sent. `writesDocument` skips the rewrite
  only while GitHub's list may still name the copy the last write replaced (under a minute; localStorage
  `...social.sync.wrote`). e2e "trusts a write that landed late" (stand-in `callOff()` aborts a PATCH for the
  page and keeps it, `land()` applies it after a newer write). The old `...social.sync.written` key is unused.
- **7. The server routes failed on their first upload.** PocketBase turns an empty string filter parameter into
  the two characters `""`, so the folder row was never found. `syncItem` finds the folder by kind alone.
  Checked with the user's OK against PocketBase 0.39.9 (darwin arm64, checksum matched the release list), run
  on 127.0.0.1:8099 from copies of the migrations and hooks, two users made by the superuser's impersonate
  route (the box's sign-in needs Google or GitHub). The app's own client (`serverSyncRemote`, bundled like a
  unit test: scratchpad a5/pb-client.ts, pb-run.mjs) made the folder, wrote and updated a document (read back
  as the same JSON), wrote a 200 KB file and read it back byte for byte, took it out; the second user saw no
  folder and got 404 on the first user's document by name; no sign-in got 401. With the old `syncItem` in the
  copy, the document upload answered 404, as the audit said. PocketBase, its data and the copies were deleted.
- **8. A file that kept failing blocked the files behind it.** `filesToFetch(files, budget, failures)` puts
  files that failed behind the rest, fewest failures first; sync.ts counts failures per media id. e2e "holds up
  the files behind one that keeps failing" (a media row said to be 310 MB, its download failing).
- **The report's wording, corrected:** the live check compared the picture's size and type, not its bytes; the
  Drive check covered what the app's own sign-in can see (its files and folders), not every file; the timing
  covered the syncs watched, not every sync.
- **A test made deterministic:** the fourth audit's race test ("writes to a public gist, or splits two
  computers") failed twice in a row today: the first computer's background sync (15 s after its draft) made
  its gist before the test set its hold, as the second computer took longer to open on a loaded Mac. The hold
  is now set before either computer opens, and each sync starts right after its draft.

## Ask AI sets up social accounts (2026-11-30, night)

The user: "in AI feature, add the ability to social account. we already have browser integrated which be
opened on right side. e.g a user can say help me setup my x account and it should guide user. in additional to
that make sure this feature works in macos sandbox i.e appstore version as well".

Built as the Growth Ask AI assistant's third setup job (`goal` 'social'), as SEO's Google setup was the second:
the same chat, browser, driver, approvals and AI choice. AGENTS.md rule 58f has the rules.
- Entry: Social > Accounts > **Set up with AI** (any network), Connect > **Let AI walk me through it** (that
  network), both through the layout's `setUpSocialWithAi` > `showGrowth('ask', { setupGoal: 'social', network })`
  > GrowthAsk > `startSocialSetup`; desktop main window only (`onSetUpWithAi` undefined on the web and in tab
  windows). Asked in any Ask AI chat ("help me set up my X account"), the model answers `start_social_setup`
  and the job switches in place. The agents' prompts (Claude Code, Codex) say to send the person there.
- `src/lib/social/connect.ts`: the connect methods, steps, fields and `connectAccount`, moved out of
  SocialAccounts.tsx so the Connect form and the assistant share them; `src/lib/social/setupPort.ts`: facts
  (workspace, accounts, redirect address) and connect + addAccount, loaded by the assistant on demand.
- Credentials (`src/lib/growth/setup/credentials.ts`): FNV-marked `[credential <id>, <n> characters]`, held by
  the driver in hold mode (hold before `redactSecrets` and before any cut; a held piece the key hiding swallows
  is forgotten), by the editor for pasted messages and connect errors. Copy buttons go free in this job; every
  other button asks (strict). Store and SEO actions refused, no key files.
- Hosts: OPEN_HOSTS + developer.x.com, developer.twitter.com, www.linkedin.com, developers.facebook.com,
  developers.tiktok.com, developers.pinterest.com, bsky.app; FRAME_DOMAINS + the networks' sites, Arkose,
  hCaptcha, Cloudflare challenges; driver SIGN_IN_PAGES for X (/login, /i/flow, /i/jf/onboarding), LinkedIn,
  Facebook (incl. business.facebook.com/business/loginpage), Instagram, TikTok, Pinterest.
- Tests: unit growthCredentials (7), growthSocialSetup (9); e2e growth-browser-driver +2 (hold before cut, a
  network's sign-in frame), social-ai-setup.spec.ts (web: no button; desktop: Connect X > Ask AI > Copy free >
  connect with marks > X stand-in got the real keys > account in Social, no key in any prompt or on screen);
  Rust opens_the_social_networks_developer_sites. Found while testing: the old key hiding ate a 49-character X
  secret alone in its element (now held first).
- Sandbox, checked live in a sandboxed test copy (scratchpad desktop/make-sandbox-app.sh: the dev binary in an
  .app with bundle id ...socialsandbox, signed ad hoc with app-sandbox, network client and server, user-selected
  files; container created; helper copied into its Application Scripts folder as a user's save would): Ask AI
  used Claude Code (Max plan) through the helper, opened developer.x.com and stopped at X's sign-in (read as a
  sign-in page); a made-up Bluesky app password typed into the chat showed only as its mark, the assistant moved
  to Bluesky and connected, and Bluesky's real API refused it (the connector's network path works sandboxed);
  the sign-in callback server bound port 47823 and returned a redirect's code; bsky.app, LinkedIn, TikTok,
  Meta (to business.facebook.com's sign-in) and Google Cloud loaded with nothing blocked. The copy was rebuilt
  after the last SIGN_IN_PAGES edits and the X run repeated: developer.x.com in 9 s, then x.com/i/jf/onboarding
  with a "Your turn" sign-in card.
- Last runs: mutations 15/15 caught (scratchpad mutate-social-ai.mjs); tsc at the baseline; unit 1249/1249;
  Chromium growth-browser-driver, social-ai-setup, growth-assistant, social: 51 passed, 6 skipped (desktop only);
  desktop WebKit, one file per run: driver 21/21, social-ai-setup 1 (+1 web-only skipped), growth-assistant 6/6,
  social 21 (+7 skipped).
- NOT verified: a real account connected end to end (needs the user's sign-in; offered), an OAuth way's
  consent in the person's browser from the sandbox (only the callback server), a real App Store-signed build,
  Windows (WebView2) and Linux, and whether X's, LinkedIn's or Meta's later sign-in steps load frames outside
  FRAME_DOMAINS (the user can allow one from the pane).

## Live sync check with the user's real accounts (2026-11-30)

Two desktop test copies built from this worktree (scratchpad `live/`: build-copy.sh with its own identifier and
devUrl per copy, binaries copied out as osg-sync-live-a and -b so each keeps its own WebKit data; proxies on
:9010 and :9011 in front of the worktree's dev server, with the command channel; `.env.local` with only the
sign-in settings copied from the main checkout, deleted after). The user signed both in to GitHub, then to
Google Drive. Steps were run through the channel (step.sh with s-lib.js).

- GitHub: the first sync made two secret gists (documents, files); the second copy got the workspace (its own
  untouched one dropped), the draft and the picture (the same size, 6,185 bytes, and type; the bytes themselves
  were not compared); drafts went both ways; a handover went A to B and back; two quiet rounds left both gists'
  `updated_at` alone; the syncs timed took 1 to 2 s (not every sync was timed).
  Both copies had a community session from the production server, which has no sync routes: the sync used
  GitHub, so the 404 fallback works live.
- Google Drive: signed in to Google, both copies stopped at `choose` and nothing reached Drive until "Copy it to"
  was pressed; then one folder with each document and the picture as is; two quiet rounds changed no file
  (Drive's `version` moves on its own, so compare `modifiedTime`); a draft made on B reached A.
- **Found live and fixed:**
  - A sync's own write leaves the marker's key on a row it updated (`__fromSync`, emptied), and a later save here
    that replaces the whole row (sender rows, accounts, templates, the Vault, analytics) showed it in its changes
    as removed: the updating hook took that for a sync write and stamped nothing, so the change never travelled.
    The hooks now check the marker's value (`=== true`). e2e "loses a change saved here to something a sync
    changed here before" (the Vault) fails with the old check (mutate-marker.mjs).
  - Two Macs were both "Mac, desktop app". computer_name.rs (`abs_computer_name`: the Mac's Computer Name through
    SCDynamicStoreCopyComputerName, else the host name or COMPUTERNAME) and `loadComputerName` (device.ts); a
    sync keeps this computer's name current in the sender rows it owns. Seen live as the Mac's own name.
- The user's own Drive folders and gists: checked before and after, nothing trashed or changed but the sync's
  own folder, as far as the app's own sign-in sees (Drive's `drive.file` scope shows only files the app made or
  opened, which is where the saved projects and templates are; not proof about every file in the Drive). At their request the test data was deleted (the Drive folder to the trash, the two test gists
  deleted after checking each was one; 7 gists became 5), and the copies' local data, binaries and the env file.
- Gotchas: a button found right after a section opens can be replaced by React before the click (wait, check
  `isConnected`, confirm the sync started); GitHub's list can serve a document's previous revision for a few
  seconds after a write, so a computer can read an older copy and gets the newer at its next sync.

## Review findings and their fixes

The review agent ("Review Social code for real bugs", run 2026-11-28 22:58 to 23:18, report in this
session's transcript) found 12 bugs. They were fixed on 2026-11-29 from a summary of the report; a
second pass the same day checked each against the report's own words and closed two gaps (the calendar
half of 1, the TikTok and story half of 5). Numbered as in the report. "Mutation": the fix was undone
and the test then failed.

1. **A series saved with past runs fails or resends them**, and the agent's `readRepeat` cleared skips,
   the pause and the end. `savePost` sets `sentThrough` (`sentThroughAfterSave`: a new start, time or
   rhythm counts every run up to now as dealt with) and `scheduleFrom` (`scheduleFromAfterSave`, new
   in SocialPost). The calendar (`occurrences` in status.ts) leaves out runs before `scheduleFrom`
   unless something went out at them, and keeps what went out at a series' old times, which a new time
   used to wipe off the calendar. Agent tools merge a new rhythm with `changeRepeat`; the form's repeat
   control already kept skips, pause and end. Proof: the reviewer's cases (scratchpad review/series2.ts)
   send nothing late; socialSafety unit tests (mutations); e2e, an agent's daily series whose first day
   is yesterday sends nothing and lists nothing before it was saved (mutations: the old save rule posted
   yesterday's run to the stand-in; without `scheduleFrom` the list showed it).
2. **Calendar drag can drop a post into the past.** `movePost` answers 'past' for a scheduled post
   dropped less than a minute ahead and 'locked' for a series or a post with any delivery; the calendar
   says why. Only one-off drafts and scheduled posts can be dragged. The rule is `moveRefusal`
   (schedule.ts, pure); unit test in socialReviewGaps (mutations). The drag itself has no test.
3. **Saving in the composer after the post went out posts it again**, and next-free posts moved on
   every save. `savePost` throws `PostLockedError` for a one-off post with any delivery that isn't
   failed (one whose sends all failed can be fixed: those records go); the composer shows "The post
   wasn't saved" with the reason. A saved post opens on its own time and keeps its next-free label while
   the time is unchanged. The save rule (`refusalToSave`) has unit tests in socialAudit (mutation: the
   rule off fails them); the form keeping a next-free post's own time has no test.
4. **Follow-ups and plug actions aren't recorded per call.** Each follow-up is saved as `sending` before
   the reply and again after; one still `sending` 10 minutes later becomes failed ("may be there") with
   a notice and the rest are skipped. Plugs the same ("may have run"). `pendingOf` brings the sender back
   to them. Proof: e2e (a reply that never answers, a reload, records aged 11 minutes: no second reply;
   two mutations), unit tests for `pendingOf` (mutations).
5. **Check again turns a blind search into "not on the network".** `checkAgainBlocker` (validate.ts):
   no words, a story, or on TikTok an inbox upload, a post not public to everyone, or photos (TikTok's
   list holds only public videos on the profile). Then `checkDelivery` answers 'unknown' and the dialog
   shows the reason in place of Check again, so the person looks before posting again. Unit tests
   (mutations for each rule).
6. **Check again "found" drops the thread.** It goes through `afterPosted`, so follow-ups and the plug
   carry on. e2e: the lost-answer test's follow-up goes out after Check again (mutation).
7. **A 5xx on the final publish call is retried.** `sendRequest` makes a 5xx on the call that makes the
   post (or a reply) unsure; Instagram and Threads keep `publishOnce`'s container check
   (`containerCheck`). Unit tests (mutation).
8. **A picture-hosting failure blames the wrong account.** `withPublicAddresses` catches the Page's
   error, marks the Facebook Page as needing sign-in with a notice, and fails the post without a sign-in
   flag on the Instagram, Threads or TikTok account. No test (needs a Facebook stand-in).
9. **"Skip this one" doesn't stop a run that is retrying.** `runStopped` in `sendPending` (skipped,
   paused, ended, turned into a draft). Unit tests in socialAudit (mutations for skipped and draft).
10. **An empty caption on one network passes.** Error `empty-network` in `validatePost`, in the form and
    at send time. Unit test (mutation); the reviewer's review/empty.ts now shows it.
11. **`manual` lifts the 24-hour rule for good; follow-ups and plugs have no late limit.** `lateFrom`
    replaces `manual` (the rule counts from the time the person picked); follow-ups and plug checks more
    than a day late are skipped. e2e: follow-ups due 26 hours ago are skipped with no reply sent; the
    eight-days-late test's Post now goes out only because of `lateFrom` (mutations for both).
12. **Bulk ignores Picture links being off; `blockingIssue` drops 'public-media'.** `canHostPictures`
    (store.ts) in Bulk, the composer and agent tools; `blockingIssue` asks `pictureHost` at send time and
    keeps the error, through `sendBlocker` (validate.ts, pure). Unit tests in socialReviewGaps (mutations).

Also fixed while working on these:
- A network call that never answers held the sender's lock forever, so nothing else could post until
  the app restarted. `sendRequest` now gives up after `answerWait()` (2 minutes, plus 1 second per
  50 kB of body): unsure for the call that makes the post, a try again for anything else.
- A record still due after its turn would wake the sender every 5 seconds; sendPending works its next
  time out again.

## Live desktop check (2026-11-29)

An isolated test copy of the desktop app, built from this worktree: its own identifier
(`...openscreenshotgenerator.sociallive`), the build in the session scratchpad (CARGO_TARGET_DIR, an
incremental build took 27 s), started under `env -i` with `tauri dev --config` (devUrl :9010, no
beforeDevCommand). First a blank page with a command channel, then a proxy on :9010 in front of the
worktree's dev server (:9018) that appends the same channel to the app's chunk scripts. Scripts were in
the session scratchpad `live/` (server.mjs, proxy.mjs, launch.sh, t1 to t15). Measured:

- `abs_social_upload` (raw IPC body, the path every file over 1 MB takes): 2 MB and 20 MB to Bluesky's
  uploadBlob unsigned came back 401 AuthMissing (505 ms, 627 ms); 900 kB of text and a multipart form
  with a file echoed byte for byte by httpbin.org (it refuses bodies over about 1 MB with 413); http,
  a JSON body and a missing address are refused with their messages.
- tauri-plugin-http's own IPC steps: GET of a public Bluesky profile, 200. The main window's capability
  allows `https://*`, so every network's host is reachable.
- Sign-in listener on 47823: starts, a second start is refused ("in use"), a redirect hands back code
  and state, and a waiting sign-in cancelled and replaced by a new one frees the port in time 25 of 25.
- The real WKWebView: a 3 MB Blob stored in IndexedDB and read back exactly (Playwright's WebKit
  can't, which is why the Bulk e2e test skips there), Intl.Segmenter, crypto.subtle, Web Locks,
  BroadcastChannel and structuredClone all present.
- The Social view in the real app: Social right below Editor, the week calendar, Accounts with Connect
  on all nine networks, the Connect X dialog and New post, in a 1440x900 window. Screens looked at.

Found by it and fixed:
- A sign-in that failed between starting the listener and waiting on it (the browser not opening) kept
  port 47823 until the app restarted, so every later sign-in said another program had the port.
  `signInInBrowser` now frees the port however it ends, makes a waiting sign-in give way to a new one,
  and tracks which sign-in owns the port so an older one ending late can't close a newer one's
  listener. tests/unit/socialSignIn.test.ts (5 tests, a stand-in for oauth.rs whose cancel answers late
  as the real one does); three mutations, each caught.
- The Connect dialog ran past a 900 px window, hiding Connect. Its title and buttons now stay put and
  the steps scroll between them; "Open the X developer site" is back to its own width (it was full width
  inside the grid).
- Connect buttons on the account cards sat at different heights when a description took two lines.
- Dialogs' main buttons used the app's teal while the rest of Social uses its pink accent; all twelve
  now use `ACCENT_BUTTON`.

## Verification log

(Add an entry per check: date, what ran, the result, where the log is.)

- 2026-11-28: `npm run test:unit -- socialRules`: 20 of 20 pass. Two real bugs were found by it first
  (fromZoned took the second 02:30 when the clocks go back; chart buckets didn't start at their own
  midnight); each new assertion failed before its fix.
- 2026-11-28: X and LinkedIn agent: `npm run test:unit -- socialConnectorsXLinkedIn` 19 pass; it broke
  seven behaviours on purpose and the tests caught each. Its open points: X's Feb 2026 rule that apps
  may only reply where the author mentioned them (replies under your own post likely fine, unconfirmed);
  LinkedIn stats need r_member_social_feed (approved apps only), so stats throw a plain error; LinkedIn
  may refuse an http://127.0.0.1 redirect, so the token method is the main one.
- 2026-11-28: YouTube/TikTok/Pinterest agent: 16 tests pass, 31 deliberate breaks each caught.
  Meta agent (Facebook, Instagram, Threads, meta.ts): 16 pass, 21 breaks caught. Graph v27.0,
  Threads on graph.threads.com. Instagram Reels upload directly only for Page-connected accounts
  (details.login 'facebook'); validate.ts now says so (code ig-video-login), and Threads videos
  (need a web address) give code video-url.
- 2026-11-28: all Social unit tests: `npm run test:unit -- social` 71 of 71 pass.
- 2026-11-28: `tsc --noEmit` clean outside promo/ and promo-i18n/ (needs a temporary
  `ln -s ../../../../cli/node_modules cli/node_modules` in the worktree; remove it after, git sees it).
- 2026-11-28: dev server (webpack, :9018) + Playwright tour: no Social script before the click,
  one chunk (SocialWorkspace) after; every section and the post form render with no console errors.
  Screens looked at: week, post form, accounts, auto-schedule, bulk, analytics; fixes made
  (monospace textareas, cut-off labels, empty states, accent buttons, Desktop app pills).
- 2026-11-28: tests/e2e/specs/social.spec.ts with tests/e2e/helpers/social.ts (stand-in Bluesky):
  web 7 of 7 pass; desktop (WebKit + Tauri stand-in) 6 pass, Bulk skipped (Playwright WebKit can't
  store Blobs in IndexedDB, as tests/e2e/README.md records). Mutation checks: importing the view
  eagerly fails the laziness test (it searches every loaded script for the view's subtitle);
  counting Bluesky facet offsets in characters fails the posting test (14/36 instead of 16/38).
  Run: `E2E_NO_SERVER=1 E2E_BASE_URL=http://127.0.0.1:9018 ./node_modules/.bin/playwright test --project=web --workers=1 tests/e2e/specs/social.spec.ts`
- 2026-11-28: Rust: `cargo test --lib -- oauth social_upload` 6 of 6 pass (new: a fixed port is the
  one bound and can't be taken twice; percent decoding). Needs `npm run build:assistant-agent` first in
  a fresh worktree (include_str! of agent.js and driver.js), and CARGO_TARGET_DIR in the scratchpad so
  the main checkout's target isn't touched.
- 2026-11-28: agent tools (src/lib/social/agentTools.ts, McpDesignApi.social, 10 tools in TOOLS,
  6 in READ_ONLY_TOOLS, add_artboards_to_social_media in all three SLOW_TOOLS lists). The e2e test
  for them found a real bug: notices had no postId index (delete and Retry used it). Fixed in db.ts.
- 2026-11-28: full spec after that: web 8 of 8, desktop 7 pass + Bulk skipped.
- 2026-11-28: design pass with seeded content (scratchpad tool social-filled.mjs, a throwaway profile):
  week posts now an hour tall by default (HOUR_HEIGHT 60) with picture and caption; narrow overlapping
  cards drop the thumbnail; accounts without a picture show their network's mark; "in 1 day".
- 2026-11-29: live read probe of the real Bluesky API through the app's own connector (scratchpad
  tools/bluesky-live-probe.ts, bundled with esbuild and the @ alias): recent posts with likes, replies and
  reposts, followers, stats by URI, and facets with a mention resolved to the real DID all came back right.
  Bluesky's public post view has no view count (bookmarkCount is new), so the copy says Bluesky doesn't
  share views with apps.
- 2026-11-29: no regex lookbehind in Social code any more (Safari 15.6, rule 88); the thread splitter also
  rejoined sentences of one paragraph with blank lines, fixed and tested (socialRules 21 pass).
  Write/Edit tools turned some \u escapes into raw characters (BOM, keycap, curly quotes, dashes); fixed
  with scripts and checked with scratchpad tools/scan-chars.mjs.
- 2026-11-29: Write with AI: socialAiWriting tests 5 pass. Not tried against a real AI yet.
- Dark mode screenshots looked at: fine.
- 2026-11-29, review fixes: `npm run test:unit -- social` 84 of 84 pass (new tests/unit/socialSafety.test.ts,
  7 tests). Nine mutations, each undoing one fix (scratchpad mutate.mjs), each failed a test. The TikTok
  test's `quickPauses` now lets the answer wait (>= 2 minutes) run at its real length.
  e2e: three new tests (a follow-up goes out as a reply; one cut off mid-send isn't sent twice, using
  a reply that never answers, a reload and records aged 11 minutes; Check again carries the thread on).
  Web 10 of 10, desktop 9 + Bulk skipped (scratchpad guarded-e2e.mjs, peak WebKit 1.3 GB). Three e2e
  mutations (no save before the reply; a cut-off follow-up sent again; Check again without
  afterPosted) each failed their test. tsc clean outside promo/ (121) and promo-i18n/ (18).
  The reviewer's own repro scripts (scratchpad review/series2.ts, empty.ts) now show nothing sent late
  and `empty-network` at form and send time.
- 2026-11-29, after the live desktop check's fixes: `npm run test:unit -- social` 89 of 89; e2e web 10 of
  10, desktop 9 + Bulk skipped (peak WebKit 1.47 GB, close to the guard's 1.5 GB); tsc clean outside promo/.
- 2026-11-29, Write with AI against a real model: the two prompts built by the shipped aiWriting.ts (a
  made-up app, Pebble Notes, with a link) went to the Claude Code CLI with the flags claude_code.rs
  `prompt_command` uses (no tools, no MCP, no settings, no saved session, prompt on stdin), on Haiku 4.5
  (scratchpad ai/make-prompts.ts, run.sh, check.ts). The per-network answer came in a ```json fence and
  readNetworkCaptions read it; every caption fit its network, kept the link, had no dashes or hype
  words. The first answers were all lowercase, the app's name too, so RULES now asks for normal capital
  letters and the name as given; the second run had both, and Instagram led with a hook and ended with
  three hashtags. Not tried: Codex, the web AI panel's providers, the app's own Claude Code path end to end.
- 2026-11-29, review report check: the review agent's own report (in this session's transcript) read
  finding by finding against the code. Two gaps found and fixed: runs before a series' current times
  still showed as Sending or Missed and a new time wiped the posts that went out off the calendar
  (`scheduleFrom`, `occurrences`); Check again could still answer "not there" for TikTok inbox
  uploads, private posts and photos (`checkAgainBlocker`). `npm run test:unit -- social` 90 of 90;
  seven unit mutations and two e2e mutations each caught; tsc clean outside promo/ (121) and
  promo-i18n/ (18); e2e web 10 of 10, desktop 9 + Bulk skipped (peak WebKit 1.45 GB).
- 2026-11-29, after the outside audit, approval and LinkedIn Pages: `npm run test:unit -- social` 108 of 108
  (new: socialAudit 11, socialApproval 4, LinkedIn Pages 3, TikTok status 1); tsc with cli/node_modules linked:
  only promo/ (121) and promo-i18n/ (18). e2e (new: cut-off answer, one-off eight days late, plug checks after
  time away, Bulk recipients and workspace, approval loop with an agent): web 15 of 15, desktop 13 + 2 Bulk
  skips (peak WebKit 1.27 GB). Mutations: unit 16 of 16, e2e 5 of 5. The approval e2e first passed on a weak
  check ("Approved" also matched "until it's approved"); it now waits for the panel's "Approved." and polls.
- 2026-11-29, Quick edit, the review gaps and WebKit video frames: `node scripts/test-unit.mjs social` 118 of
  118 (new: socialQuickEdit 7, socialReviewGaps 3). tsc: nothing in src/ or tests/; promo/ 121, promo-i18n/ 18,
  cli/ 13 (this worktree has no cli/node_modules link). e2e web 19 of 19 (new: Quick edit in New post, Quick
  edit on Bulk, follow-ups more than a day late); desktop 15 + 4 skips (2 Bulk, 2 Quick edit: Playwright WebKit
  can't keep a Blob), peak test WebKit 1,359 MB. Mutations: Quick edit 16 of 16 (6 unit, 10 e2e; scratchpad
  mutate-quick-edit.mjs; the Bulk name one first caught for the wrong reason, "Edited" matching the file
  name, and was rerun after the exact match); review gaps and WebKit fixes 12 of 12 (7 unit, 2 e2e, 3 through
  the Swift WebKit runner; mutate-gaps.mjs). System WebKit results are in "Quick edit and WebKit video
  frames". Screens looked at: the Quick edit dialog with its filmstrip in light and dark, the composer after
  an edit (Chromium), and the WebKit composer snapshot that showed the black thumbnail and preview.
- 2026-11-29 evening, the second outside audit's fixes: `node scripts/test-unit.mjs social` 128 of 128 (new:
  socialAuditTwo 8, a Meta case, a YouTube case). tsc: nothing in src/ or tests/; promo/ 121, promo-i18n/ 18,
  cli/ 13 (no cli/node_modules link). e2e web 25 of 25 (new: a post deleted while another is on its way; a post
  naming another workspace's account; a follow-up changed while waiting for approval; Quick edit undone for
  one network; a CSV naming an unknown network; a batch failing partway; the agent's foreign account id);
  desktop 18 + 7 skips (the Bulk and Quick edit tests need a Blob in IndexedDB), peak test WebKit 1,393 MB.
  Mutations (mutate-audit2.mjs): 21 of 21 caught. Two needed correcting before they meant anything: the
  Instagram one first broke the build (caught for the wrong reason) and was rewritten; the Bulk one was not
  caught with only the post ids undone, because saved rows leaving the batch already prevents the copy, so
  it undoes both layers (the test can't tell the id layer apart). Quick edit's and the sender's workspace
  mutations also undo both of their layers. Two tests changed with the behaviour: the Quick edit test now
  expects a replaced edit to leave the library when the form closes, and the Auto-schedule test looks at next
  week (late on a Sunday every slot of this week is past; it failed on the clock, not the code). System
  WebKit after the changes (runner, unoccluded): thumbnail (130, 61, 126), preview ready state 4, ten strip
  frames, square crop colours, sound 0.28, settings restored.
- 2026-11-29 night, the third outside audit and sync: unit `node scripts/test-unit.mjs` 1221 of 1221 (Social
  148; socialSync 15: merge, deletions kept, handover by `from`, the guard, sign-in fields). tsc: nothing in
  src/ or tests/ (baseline promo/ 121, promo-i18n/ 18, cli/ 13). e2e web 29 of 29 before the gist change
  (social.spec.ts 27, socialSync.spec.ts, socialSyncDrive.spec.ts), then both sync specs again after it.
  socialSync.spec.ts: two browser contexts (the second says Mac, so the names differ), one stand-in gist API
  (helpers/social.ts serveGists: list without contents, raw addresses per revision, writes and whole reads
  counted). It checks: the first sync makes the two gists with no sign-in in them; the second computer drops
  its untouched workspace, gets the post and the picture's bytes, says who sends, and shows "Signed in on
  another computer"; signed in there too, its Post now goes out from the first computer only; a stale time
  change and a stale Retry from the second never send again (notice, the first's copies win back); a
  handover; a deletion; no document writes when nothing changed (twice); no whole gist reads.
  socialSyncDrive.spec.ts: serveDrive (queries, multipart uploads, downloads, trash): the marked folder, the
  picture byte for byte, versions unchanged when nothing changed, a changed document read again, one file
  per name. Mutations: scratchpad mutate-sync.mjs 12 of 12 e2e caught (the sender's own once-per-account
  check alone isn't caught, as the guard holds; with both undone it is), 7 of 7 unit; mutate-drive.mjs 2 of
  2; mutate-reads.mjs 3 of 3 (gist read whole, gist cache by name, Drive cache without version). One
  catch first hit the test's own race (syncNow re-read the status after a background sync started); the
  helper now returns the status it saw, and the rerun was caught by the notice check.
- 2026-11-30, the fourth audit, the live sync check and its fixes: unit 1224 of 1224 (socialSync 18). tsc:
  nothing in src/ or tests/. e2e web 35 of 35 (social.spec.ts 27, socialSync 1, socialSyncDrive 1,
  socialSyncSafety 6). Desktop 20 + 7 skips, peak test WebKit 1,509 MB. Mutations: mutate-audit4.mjs 4 of 4
  unit and 7 of 7 e2e caught; mutate-marker.mjs 1 of 1. Live: see "Live sync check with the user's real accounts".
- 2026-11-30 evening, the fifth audit: unit 1233 of 1233 (socialSync 25, socialSyncServer 2). tsc: nothing in
  src/ or tests/ (promo/ 121, promo-i18n/ 18, cli/ 13). e2e web, all four Social specs: 40 passed, 1 failed (the
  fourth audit's race test, failing alone too; made deterministic, then passing); after the later changes the
  sync specs 12 of 12, socialSyncDrive 1, the approval test 1. Mutations (scratchpad a5/mutate-audit5.mjs):
  first run 17 of 19 caught. Not caught: (1) the merge's rank wiring alone (the guard and the clock cover it with
  two computers; with both layers undone the e2e catches it): moved into `mergeSocial`, now caught by unit with a
  three-computer case; (2) the claim's re-read alone: the approval test passed for the wrong reason, as its
  series run time had seconds in it, so the sender stopped the try as "the series changed" before any send.
  Fixed to a whole minute, and the test now checks the stop reason; a logging copy showed the mutated claim
  posting the approved words after the approval request committed, as the audit described. Rerun: both caught,
  19 of 19. Final e2e web, all four Social specs with every change in: 41 of 41 (log a5/e2e-web-final.log).
  Desktop (WebKit, guarded): social.spec.ts 21 passed, 7 skipped, peak test browser 1,289 MB.
  PocketBase: see the fifth audit section. Logs in scratchpad a5/.
- NOT verified yet: any live post to a real network (no accounts in private/); LinkedIn Pages and their feed
  against a real Page; the approval screens looked at in light and dark; Quick edit in the real Tauri window
  (same WebKit, but not the app's own window), on HEVC or rotated phone videos, and on videos minutes long;
  the render's hide-during-seek fix (no reproducible test); review finding 8. Sync: live on GitHub and Drive
  only between two desktop copies on one Mac (not two machines: clock skew, sleep, two networks); the web
  build against real GitHub or Drive (only the CORS answers were checked); the server routes ran against a local
  PocketBase only (never the live box); a blob leaving the place (removeBlobs) isn't in an e2e (it needs the one
  minute undo window), only in unit rules; a computer name read inside the App Store sandbox; the deadline's
  abort reaching each place's fetch (unit covers `within`, no test aborts a provider request); `savePost`'s
  check inside its transaction (the save side of the approval race) has no test of its own; the GitHub list
  lag rule is unit-tested only (no stand-in lags); a first sync that stops inside the merge keeping the other
  computers' untouched workspaces has no test.

## Not possible without a server (say so, don't fake it)

- Posts going out with the computer off.
- Team members, roles, client review links with comments, client connect links.
- Email when a post fails (the app notifies instead).
- Instagram and Threads pictures (and TikTok photo posts) need a public address for the file.
  Decision: Settings > Picture links puts each picture on a connected Facebook Page as an
  unpublished photo (`hostPictureOnPage` in connectors/facebook.ts, `pictureHost` in sender.ts)
  and passes its address on. Instagram Reels and TikTok videos upload directly. Without a Page,
  validate.ts gives the error "...only takes pictures from a web address. Set that up in Settings".
  A real fix would be a temporary public upload on our own server (infra/vps PocketBase hooks).

## Gotchas

- tauri-plugin-http turns a request body into a JSON array of numbers (Array.from(Uint8Array)),
  so videos can't go through it. http.ts routes bodies over 1 MB to abs_social_upload (raw IPC).
- Tailwind's default opacity scale has no /12: use /10 or /15 or an arbitrary value.
- The worktree isolation check refuses multi-line python heredocs and shell loops with variables in
  paths; use the Edit tool, or a script file in the scratchpad.
- macOS has no `timeout` command.
- `npm run typecheck` is the gate; it already fails on 7 files under `promo/`
  and `promo-i18n/`, nothing under `src/`.
- Never run `npm run lint` or Prettier.
- Check `memory_pressure | tail -1` before starting servers or browser tests;
  stop everything started when done.
- The desktop e2e project is Playwright WebKit: run it through a memory guard, one spec file per run
  (memory e2e-webkit-memory-crash). The session's guard was scratchpad `guarded-e2e.mjs`; a new
  session's scratchpad won't have it, so write one again (own process group, stop at 1.5 GB WebKit RSS,
  +3 GB wired, or free level under 20).
- The Tauri HTTP stand-in (tests/e2e/fixtures/tauri-runtime.ts) can `hold` an answer, `fail` with no
  answer, and match on the body with `bodyMatch`; its rules and request list start afresh on a reload.
  On the web, a page.route handler that returns without answering leaves the request open, which is
  how the spec makes a reply that never answers.
- Every network call goes through `sendRequest` (connectors/types.ts); a connector must never call
  `context.fetch` itself, or it loses the time limit and the unsure rules. sendRequest hands back a response
  whose body is already read in full (a rebuilt Response: no `url` or stream).
- A mutation harness must kill the whole test process group: scripts/test-unit.mjs runs `node --test` as a
  child, so killing only its parent left a hung test holding the output pipe, and the mutated file in place,
  for 13 minutes (scratchpad mutate-body.mjs does it right: `spawn(..., { detached: true })`, `kill(-pid)`).
- Python heredocs in Bash sometimes do nothing under the worktree guard (no output, no change): write the
  script to the scratchpad and run it.
- An e2e check for "Approved" also matches "until it's approved": match the exact panel text. Same for
  "Edited", which matched "clip (edited).mp4": use `{ exact: true }`.
- WebKit video frames: a page that can't be seen (locked screen, other Space, ordered-out window) gets
  blank frames from drawImage(video), and a seek made before loadeddata draws blank even when visible.
  Read frames after loadeddata, while visible (`whenVisible` in mediaPrep.ts).
- The scratchpad WKWebView runner: a non-persistent data store can't keep a Blob in IndexedDB;
  `WKWebsiteDataStore(forIdentifier:)` crashes a command-line binary (no bundle), so it uses its own
  default store and wipes it before and after. With the screen locked every window is hidden; the
  runner's QE_WINDOW=unoccluded turns WebKit's occlusion detection off (key-value coding,
  "windowOcclusionDetectionEnabled") so the page counts as visible. `HIDE` and `SHOWIN:<s>` steps hide
  and show it mid-run. Key presses sent in one synchronous burst all read the same Radix slider value:
  space them out.
- mp4-muxer writes QuickTime's "mhlr" in the hdlr box's pre_defined field; read track kinds from the
  moov box only (media data can hold "hdlr" by chance).
- AAC adds an encoder delay and pads its last frame, so a file with sound reads up to about 0.15 s longer
  than its video in Chromium.
- A `tauri dev` test copy keeps the binary name of the user's own dev app, so its WebKit storage folder
  is shared; only the page origin keeps them apart (:9010 for tests, :9002 for the user). Wipe the
  :9010 origin's IndexedDB and localStorage from the page before quitting, and delete the test
  identifier's folders under ~/Library/Application Support and ~/Library/Caches.
