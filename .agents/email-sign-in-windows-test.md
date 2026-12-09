# Email sign-in on Windows: test plan

Branch `feat/email-sign-in` adds these, and nothing in it has run on Windows yet:

- **Sign in with an emailed code** (791eacb). The app's box (PocketBase, `infra/vps`) mails a six-digit code.
- **A human check at that door** (2710d70). After 5 tries from one address or one IP in an hour, the box answers 428 with a signed challenge. The page finds the answer by brute force and sends it with the next try. The search is SHA-256 in plain JavaScript, run in 12 ms slices handed back through MessageChannel. No third-party service is involved.
- **Plans** (2710d70): Free (the default, 5 projects), Premium (15) and One-time purchase (no limit). The box's dashboard at `/dash/` gets a Plans page.
- **Cloud saves that ask first** (2710d70):
  - every save sends `expect_updated`, and when the cloud copy has changed since, the box answers 409 with that copy and the editor asks;
  - one save per project runs at a time in a tab;
  - a share or a live session that an account switch overtook stops, with "Link not copied" or "Session not started".

Your job: run the automatic checks, then test the parts that can behave differently on Windows. Those are WebView2 in the real app, Edge, the Windows clipboard, display scaling and a minimized window. Report what you measured.

## What passed on macOS

| Check | Result |
| --- | --- |
| Types, `npm run typecheck` | 152 errors, none new: 121 under `promo/`, 18 under `promo-i18n/`, 13 under `cli/` |
| Unit, `npm run test:unit` | 1267 passed |
| `tests/e2e/specs/account-email-signin.spec.ts` | 48 of 48 on `web`; the WebKit projects passed too |
| The C3 flows below, in the real Mac app (WKWebView) and in Safari 26.6 | 15 of 15 checks in each |
| Human check speed on an M1 Pro | about 2.8 million hashes a second in Chromium's engine, 1.5 million in Safari's |

## Rules

- Don't commit or push unless the user asks. Never push to `main`: a push to main deploys the editor. You may fix a bug that only happens on Windows in the working tree, with a test where one fits. Report anything bigger and leave it.
- Everything talks to a local box on `127.0.0.1:8092`. Never send a request to the production box (`pb.openscrgen.app`) or to the live session relay (`mcp.openscrgen.app`), and never put either address in an environment variable or a config file.
- Use test addresses at `example.com`. Mail goes only to the local sink from B4. Never give the box a real mail server.
- Leave the installed Open Screenshot Generator and its data alone. Part C runs a copy with its own identifier.
- Go easy on the PC. Use one browser and one page at a time, headless where you can, and close each when done. Run one spec file per Playwright run, with one worker.
- Never put a password, token or sign-in code in the report. The box's superuser password is random and stays in a file in the test folder.
- Tell the user before you write to the Windows clipboard (C1 and C3), because it replaces what they copied.
- Report only what you measured, and name the check. "WebView2 solved 1M work in 0.21 s, 0.34 s and 0.08 s" is a good line. "The check is fast" is not.
- Keep logs and screenshots in one folder, `%TEMP%\osg-email-test\logs`, and give its path.
- UI text you change has no em or en dashes, no curly quotes, and uses sentence case. Never run Prettier or `lint --fix` on whole files.

## Setup

The commands are PowerShell. In Git Bash, set a variable for one command as `NAME=value command`.

1. Test in a worktree of its own, so the user's checkout stays as it is:
   ```powershell
   git fetch origin feat/email-sign-in
   git worktree add --detach ..\osg-email-test origin/feat/email-sign-in
   cd ..\osg-email-test
   git log --oneline -3      # 2710d702 is one of them
   npm ci
   npx playwright install chromium
   npm run build:assistant-agent
   node scripts/build-cutout.mjs
   node scripts/build-template-matching.mjs
   ```
   Part C also needs Rust stable with the MSVC toolchain, and the WebView2 runtime (Windows 10 and 11 have it).
2. Don't add a `.env.local` to this worktree. The only setting is `NEXT_PUBLIC_DISCOVER_URL`, below. Without a relay address the build has no live sessions, so nothing can reach the relay. If a test fails only because a Google or GitHub setting is missing, report it as that.
3. Make the test folder `$T = "$env:TEMP\osg-email-test"`, with `logs` inside it.
4. Start the dev server in the background and leave it running for all three parts. It binds 127.0.0.1 only, so Windows Firewall has nothing to ask, and port 9012 keeps it away from a dev server the user may have on 9002:
   ```powershell
   $env:NEXT_PUBLIC_DISCOVER_URL = 'http://127.0.0.1:8092'; $env:NEXT_TELEMETRY_DISABLED = '1'; npx next dev -H 127.0.0.1 -p 9012 *> "$T\logs\dev9012.log"
   ```
   Open `http://127.0.0.1:9012` once and wait for the editor, so the first test doesn't time out on the first compile.

## Part A: automatic checks

Nothing may listen on 8092 during these runs: the specs stand in for the box.

```powershell
npm run typecheck
npm run test:unit
$env:E2E_NO_SERVER = '1'; $env:E2E_BASE_URL = 'http://127.0.0.1:9012'
npx playwright test --project=web --workers=1 --retries=0 tests/e2e/specs/account-email-signin.spec.ts
npx playwright test --project=desktop-chromium --workers=1 --retries=0 tests/e2e/specs/account-email-signin.spec.ts
```

Then run the same two Playwright commands for `tests/e2e/specs/account-signin.spec.ts`. `--project=` needs the `=`.

What to expect:

- Types and unit match macOS. An error under `src/` or `tests/` is new.
- `account-email-signin` on `web`: 48 passed and 3 skipped. The three live session tests skip in a build with no relay address. Leave them skipped: the only address they accept is the real relay's, and they passed on macOS.
- `account-email-signin` on `desktop-chromium`: 47 passed and 4 skipped, the same three plus the GitHub token test, which is web only. WebView2 is Chromium, so this project is the Windows run, and it has never run these tests.
- `account-signin`: there is no macOS result since these changes. Report what you get.

When a test fails only on `desktop-chromium`, say whether the app is wrong or the test assumes WebKit.

## Part B: a local box

1. The box runs PocketBase 0.39.9 (`infra/vps/pocketbase/Dockerfile`). From the v0.39.9 release at github.com/pocketbase/pocketbase, download `pocketbase_0.39.9_windows_amd64.zip` (`windows_arm64` on an ARM PC) and `checksums.txt` into a new empty folder. Compare `Get-FileHash` with `checksums.txt`, and stop if they differ.
2. Copy `infra\vps\pb-hooks` and `infra\vps\pb-migrations` into `$T`, so nothing PocketBase writes lands in the repo. Start it in the background:
   ```powershell
   pocketbase.exe serve --http=127.0.0.1:8092 --dir="$T\pb_data" --hooksDir="$T\pb-hooks" --migrationsDir="$T\pb-migrations" --dev=false *> "$T\logs\pb.log"
   ```
   Keep `--dev=false`. Run from under `%TEMP%`, PocketBase turns its dev mode on by itself, and dev mode copies every mail it sends, sign-in code included, into `pb.log`.
   `http://127.0.0.1:8092/api/health` answers 200. If the hooks fail to load on Windows, report the error, then run the same version in WSL if the PC has it (the `linux_amd64` zip, with the same checksum step). Production runs Linux.
3. Make a superuser with `pocketbase.exe superuser upsert admin@local.test <a random password> --dir="$T\pb_data"`, and keep the password in a file in `$T`. Sign in with `POST /api/collections/_superusers/auth-with-password`.
4. Write a small Node mail sink of your own on `127.0.0.1:2525`. It speaks plain SMTP with no TLS and no AUTH, accepts every message, and appends `{to, subject}` as one JSON line to `$T\mail.jsonl`. The code is in the subject: `123456 is your Open Screenshot Generator code`.
5. Point the box at the sink: `PATCH /api/settings` with `{"smtp":{"enabled":true,"host":"127.0.0.1","port":2525,"tls":false},"meta":{"senderAddress":"codes@openscrgen.test","senderName":"Open Screenshot Generator"}}`.
6. The box's own settings are records in the `settings` collection, each a `key` with a `value`. Set:
   - `email_code_resend_seconds` to 0;
   - `email_codes_per_hour` to 100000;
   - `email_codes_per_address_hour` to 100, because Ada needs more codes in an hour than the 5 an address gets by default;
   - `avatar_fetch_enabled` to false;
   - `captcha_after_tries` to 1000, because the flows send many codes (C2 changes it).

   The hooks cache settings for 30 seconds, so wait that long after every change.
7. `GET /api/openscreengen/auth/methods` now says `email: true` and `cloudProjects: true`.
8. Make two accounts through the API, with addresses new to this run, such as `ada-<run>@example.com` and `bea-<run>@example.com`. For each:
   - `POST /api/openscreengen/auth/email/code` with `{email}`, then read the code from `mail.jsonl`;
   - `POST /api/openscreengen/auth/email` with `{email, code}` for a token;
   - `PATCH /api/openscreengen/me` with `{name}`.

## Part C: the real app

Start a copy of the app with its own identifier, so the installed app's data is never touched.

1. Save this as `$T\tauri-test.json`. It is merged over `src-tauri/tauri.conf.json`:
   ```json
   {
     "identifier": "com.dotnetdreamer.openscreenshotgenerator.emailtest",
     "build": { "devUrl": "http://127.0.0.1:9012", "beforeDevCommand": "" }
   }
   ```
2. Start it with WebView2's debugging port open. The first Rust build takes a while.
   ```powershell
   $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'; npx tauri dev --config "$T\tauri-test.json" *> "$T\logs\tauri.log"
   ```
   If the installed app is open, it may hold the app's MCP port, 8722. This test doesn't need it.
3. Drive the app with Playwright: `chromium.connectOverCDP('http://127.0.0.1:9333')`, then take the page whose URL starts with `http://127.0.0.1:9012`. Use `page.route` to hold requests in C3. If it doesn't work over CDP, wrap `window.fetch` in the page instead, as the macOS run did.
4. Before the first check, set these in `localStorage` and reload, so the first-run tips stay out of the way:
   - `open-screenshot-generator.show-startup-tips` = `0`
   - `open-screenshot-generator.local-font-notice-dismissed` = `1`
   - `open-screenshot-generator.template-matching` = `0`
5. Write down the Windows version, the display scale, and the WebView2 version from `navigator.userAgent`.

Mark each item pass, fail or not run, with what you saw. Words in quotes are the app's own labels.

**C1. Sign in with an emailed code.**
- Press "Account". In "Sign in", type Ada's address in "Email address" and press "Send code". Read the code from `mail.jsonl` and type it in "Sign-in code". "Your account" shows the address.
- Sign out and sign in again. This time put the code on the Windows clipboard with a line break after it, as `clip.exe` leaves it, and paste it with Ctrl+V.

**C2. The human check.** Set `captcha_after_tries` to 0, so every try gets a check. Set `captcha_work` and `captcha_max_work` both to 1000000, so every check is that size. Both are needed because tries from 127.0.0.1 count against the IP as well as the address, and each try past the limit doubles the work. Wait 30 seconds after each change.
- Press "Send code" for a new address. "One more step" and a "Check progress" bar show, then "Check done", and the code arrives. Do this 3 times, with a new address each time. For each, record:
  - the time from "One more step" to "Check done";
  - the `number` in the `captcha` field of the request that follows. That is about how many hashes the page tried, so the number divided by the time is the speed.
- Do the same in Edge: Playwright with `channel: 'msedge'`, headless, at `http://127.0.0.1:9012`.
- Set both to 16000000 and time 2 checks in the app, one with the window in front and one minimized for 10 seconds partway through. Minimize it with the Win32 `ShowWindow` call from PowerShell, or with `plugin:window|minimize` through `window.__TAURI_INTERNALS__.invoke`. At macOS's 2.8 million hashes a second, 16M work takes up to about 6 seconds.
- A typed code gets a check too. At "Enter code", type the code, and while its 16M check runs, close the Account window with Escape. No answer goes out: the only `POST /api/openscreengen/auth/email` is the one that got the 428. Open Account again. "Enter code" still shows your code, with no error. Press "Sign in": a new check runs and the sign-in finishes.
- Set `captcha_checkbox` to true. An "I'm a person" box comes before the check and works from the keyboard (Tab, then Space). Set it back to false.
- Check the sign-in screen and the check at 100%, 125% and 150% scale. Nothing is cut off, and the screen's two halves sit on one card, with no gap where the editor shows through. Use `Emulation.setDeviceMetricsOverride` over CDP rather than changing the user's Windows setting, and take a screenshot of each.
- Afterwards, set `captcha_after_tries` to 1000, `captcha_work` to 1000000 and `captcha_max_work` to 16000000.

**C3. Saves that ask first.** Press "Start with a blank canvas". Add a picture so that saves upload a file: open the "Custom" tab, set a PNG on its file input `[data-testid="custom-file-input"]`, then press the tile "Add <name> (custom:img_...)". Sign in as Ada.
- **A: one save at a time.**
  - Hold the first `POST /api/openscreengen/projects`, which the auto save sends.
  - While it's held, choose "Save this project, or upload it to a store", then "To the cloud" (or "Update the cloud copy"). No second POST goes out.
  - Release the first. "Saved to the cloud" shows.
  - The first POST's `expect_updated` is `none`, and the second's is a stamp from the first save, not `none`.
  - No "There is already a copy in the cloud" dialog opens, and the box lists the project for Ada.
- **B: Replace only the copy shown.**
  - Save from "another device" through the API as Ada: a multipart `POST /api/openscreengen/projects` with `project_id`, `name` "Saved on the phone", `boards` 1, `format_version` 1, `doc_encoding` none, `manifest_assets` `[]`, `expect_updated` set to the cloud copy's `updated`, and a small JSON file as `doc`.
  - In the app, choose "Update the cloud copy". "There is already a copy in the cloud" names "Saved on the phone".
  - While the dialog is open, save "Saved on the tablet" the same way.
  - Press "Replace it". The box turns it down, the dialog asks again and names "Saved on the tablet", and the box still has the tablet's copy.
  - Press "Replace it" again. "Saved to the cloud" shows, and the box's copy is the app's, newer than the tablet's.
- **C: a share overtaken by a switch.**
  - Put a marker line on the Windows clipboard.
  - Hold `PUT /api/openscreengen/projects/<id>/share`, then choose "Share this project", then "Get a link to share".
  - While the share is held, press the account button (its name starts with "Account, ") and then "Sign out", and sign in as Bea.
  - Release the share. "Link not copied" shows, and no "Link copied" toast.
  - The PUT carried Ada's token. Ada's copy has `visibility` link and a share slug, and Bea has no copies. Read Bea's copies within 10 seconds of her sign-in: after that, auto save gives the open project a copy in her cloud, which is by design (`src/lib/cloud/links.ts` keeps one link per local project).
  - `Get-Clipboard` still returns the marker.
- If A, B and C pass, show that B can fail:
  - delete the line `if (input.expectUpdated) form.set('expect_updated', input.expectUpdated);` from `src/lib/cloud/api.ts`;
  - reload the page and run B again. The first "Replace it" should now overwrite the tablet's copy without asking;
  - run `git checkout -- src/lib/cloud/api.ts` and check that `git status` is clean.

**C4. Plans.**
- Through the API, save new projects for Ada until she has 5, each with a new `project_id` and `expect_updated` none.
- In the app, save a new blank project to the cloud. It is refused with a message about the plan's limit.
- In Edge, headless, open `http://127.0.0.1:8092/dash/` and sign in as the superuser. The Plans page lists Free (the default, 5 projects), Premium (15) and One-time purchase (no limit).
- On Ada's account, choose Premium in "Plan for this account" and press "Change plan".
- Save again in the app. "Saved to the cloud" shows, and the cloud list has 6 projects.

## Clean up

- Close the app window, which ends `tauri dev`. Stop the dev server, PocketBase and the sink. Check that ports 9012, 9333, 8092 and 2525 are free, and that no `open-screenshot-generator.exe` from this worktree is left running.
- Delete the test copy's data, `%APPDATA%\com.dotnetdreamer.openscreenshotgenerator.emailtest` and `%LOCALAPPDATA%\com.dotnetdreamer.openscreenshotgenerator.emailtest`, where they exist. Don't delete anything without `.emailtest` in its name.
- Delete `$T\pb_data`, which holds only test accounts. Keep `$T\logs`.
- Ask the user before you remove the worktree (`git worktree remove ..\osg-email-test`).

## Report

- A table of Part A and C1 to C4: pass, fail or not run, with what was measured.
- The C2 times and speeds for WebView2 and Edge, next to the macOS numbers.
- Each bug:
  - the steps;
  - what you expected and what you saw;
  - the cause, if you found it;
  - any fix (file:line) and the test that covers it.
- The path of the logs folder.
