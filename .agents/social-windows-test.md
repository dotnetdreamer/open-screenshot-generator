# Social on Windows: test plan

Branch `feat/social` adds three things:

- **Social**: a scheduler and poster for Instagram, TikTok, YouTube, X, LinkedIn, Facebook, Threads, Bluesky and Pinterest.
- **Sync**: Social stays the same between computers, through the person's GitHub, Google Drive or the app's cloud.
- **Set up with AI**: Ask AI sets up social accounts in the browser beside the chat.

All three were built and tested on macOS. Nothing has run on Windows yet. Your job is to test every part on Windows from start to finish and report what you measured.

Read these first:

- [docs/SOCIAL.md](../docs/SOCIAL.md): what the user sees.
- [.agents/social-progress.md](social-progress.md): the "Architecture", "Sync between computers", "Ask AI sets up social accounts" and "Gotchas" sections, plus the macOS results to compare against.
- [.agents/AGENTS.md](AGENTS.md): the repo's rules.

## Rules

- Don't commit or push unless the user asks. You may fix a bug that only happens on Windows in the working tree, with a test where one fits. Report anything bigger as a finding and leave it.
- The user does every sign-in. Never type a password or a code for them. Never put a key, token or app password in a log, a screenshot you keep, or your report.
- Post to a real network only after the user says yes, and only to the account they name. The post must say it's a test, and you ask before deleting it.
- Sync uses the user's real GitHub and Google Drive.
  - Never touch their saved templates or projects.
  - Before and after, list the gists and Drive files the app can see.
  - Delete only the test data you made, and only after asking.
- Report only what you measured, and name the check, not your conclusion.
  - "Settings > Sync showed DESKTOP-4F2K, the PC's name" is a good line.
  - "Sync works" is not.
  - Keep logs and screenshots in one folder and give its path.
- UI text you change has no em or en dashes, no curly quotes, and uses sentence case. Never run Prettier or `lint --fix` on whole files.

## Setup

1. Get the branch: `git fetch`, then `git checkout feat/social`, then `npm ci`.
2. Install the tools:
   - Rust stable with the MSVC toolchain.
   - The WebView2 runtime. Windows 10 and 11 already have it.
   - Playwright's browsers: `npx playwright install chromium webkit`.
3. Run `npm run build:assistant-agent` before any `cargo` command. It builds `src-tauri/growth-browser/driver.js`, which Rust includes and git ignores.
4. Sync's sign-in settings are not in git. Ask the user to copy these lines from their Mac's `.env.local` into this checkout's `.env.local`:
   - `NEXT_PUBLIC_GITHUB_CLIENT_ID`
   - `NEXT_PUBLIC_GITHUB_OAUTH_PROXY`
   - `NEXT_PUBLIC_GOOGLE_CLIENT_ID`
   - `NEXT_PUBLIC_GOOGLE_DESKTOP_CLIENT_ID`
   - `NEXT_PUBLIC_GOOGLE_DESKTOP_CLIENT_SECRET`

   Never commit that file. Without it, mark the sync checks "not run" and say why.

## Part A: automatic checks

Record the numbers for each check:

| Check | Command | macOS result |
| --- | --- | --- |
| Types | `npm run typecheck` | Fails only under `promo/` (121), `promo-i18n/` (18) and `cli/` (13). An error under `src/` or `tests/` is new. |
| Unit | `npm run test:unit` | 1249 passed |
| Rust | `cargo test` in `src-tauri` | All passed, including `growth_browser` (11) |
| e2e | see below | All passed on `web` and `desktop` |

Run the e2e specs one file per run. `--project=` needs the `=`. Use the `web` project and the `desktop-chromium` project. WebView2 is Chromium, so `desktop-chromium` is the Windows run, and it has never been run on these specs. The `desktop` project is Playwright's WebKit, standing in for the Mac, so skip it. The command, with `--project=web` too:

```
npx playwright test --project=desktop-chromium --workers=1 --retries=0 tests/e2e/specs/<file>
```

The files:

- `social.spec.ts`
- `socialSync.spec.ts`
- `socialSyncDrive.spec.ts`
- `socialSyncSafety.spec.ts`
- `social-ai-setup.spec.ts`
- `growth-browser-driver.spec.ts`
- `growth-assistant.spec.ts`
- `claude-agent.spec.ts`
- `codex-agent.spec.ts`

Playwright starts `npm run dev` on :9002, or reuses one that's already running. When a spec fails only on `desktop-chromium`, say whether the app is wrong or the spec assumes WebKit.

## Part B: the real app

Start the app with `npm run tauri:dev`. To drive it yourself:

- Set `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` before starting.
- Connect Playwright with `chromium.connectOverCDP('http://127.0.0.1:9222')`. The editor is one page, and Ask AI's browser is a page of its own.
- For layout, take a capture of the whole window. A page screenshot leaves the side browser out.
- The app's MCP server is on 127.0.0.1:8722, for the agent checks.

Mark each item pass, fail or not run, with what you saw.

**B1. Opening Social.**
- The Social button sits right under Editor on the left edge.
- No Social code loads until it's clicked: compare the scripts loaded before and after the click.

**B2. Accounts.**
- All nine networks show, and all are enabled on the desktop.
- Each connect window shows its steps in order.
- Networks that sign in through a browser show the address `http://127.0.0.1:47823`.
- Connect Bluesky with an app password, if the user gives one.

**B3. Signing in through the system browser** (X, LinkedIn, Meta and the rest).
- Start one connect. Use a network the user has a developer app for, if any.
- Check that the system browser opens and that the answer comes back to the app.
- Check that port 47823 binds and that Windows Firewall doesn't ask. It binds 127.0.0.1 only, so it shouldn't. Report it if it does.

**B4. Set up with AI.** This is the newest part and the most likely to break on Windows. Start it three ways:
- Social > Accounts > **Set up with AI**.
- X's connect window > **Let AI walk me through it**.
- In Growth's Ask AI, type "help me set up my X account".

Check:
- The browser opens beside the chat, in the right place and at the right size:
  - at 100%, 125% and 150% display scaling;
  - after resizing, maximizing, and minimizing then restoring the window;
  - on a second monitor, if there is one.

  The side browser is a WebView2 child webview, and its placement is the main risk.
- Typing works in the browser's fields, and the keyboard goes back to the chat after a click there.
- developer.x.com goes to X's sign-in. The chat then shows a "Your turn" card and waits.
- Does X offer a passkey that works in WebView2 (Windows Hello)? The AI tells people that passkeys don't work in this browser, which was true of the Mac's browser. Report what you find so the wording can change.
- Keys stay hidden from the AI. After the user signs in and makes keys, the chat and the prompts the AI receives show `[credential 1a2b3c4d, 25 characters]` in their place. Read the prompts from the app's logs or Claude Code's transcript.
- A made-up key pasted into the chat shows only as its mark.
- Buttons:
  - A Copy button is pressed without asking.
  - Create, Generate and Save ask first.
  - Regenerate, Delete and Revoke are refused.
- Run the setup with each AI the user has: Claude Code, Codex and the AI panel. Report how the app finds Claude Code and Codex on Windows (PATH, `.cmd` shims, npm's global folder).
- The side browser says "did not open here" for frames it blocks. List every one seen while signing in to X, LinkedIn, Meta, TikTok and Pinterest.
- Store and SEO actions are refused during the social setup.
- **New chat** forgets the held keys.

**B5. New post.** Check every step in docs/SOCIAL.md "Write a post", plus:
- the counters: on X a link counts as 23 characters, on Bluesky an emoji counts as one;
- adding files through the Windows file picker and by dragging them from Explorer;
- **From the open project**;
- the picture editor;
- the video cover;
- follow-ups;
- each network's settings;
- Post now, Set a time, Next free time, repeat, and Save draft;
- the previews and Safe zones.

**B6. Quick edit.**
- Trim, each shape, dragging the frame and moving it with the arrow keys, mute, and the sound preview.
- **Save the edit** makes an MP4 (H.264 and AAC through WebCodecs in WebView2). Open the file in a player and record its length and size.
- **Use the original** undoes the edit.
- Minimize the window halfway through saving. It should wait, then carry on when restored.

**B7. Sending.** Each of these needs the user's yes.
- A video over 1 MB posted to Bluesky. Bodies over 1 MB go through Rust's `abs_social_upload`, which has never run on Windows.
- Retries, **Check needed**, Inbox, and the number on the Social button.
- Close the app at a post's time and open it again: the post goes out when the app opens.

**B8. Calendar.**
- Week, Month and List; the W, M, L and T keys and the arrows.
- Drag a post in 15 minute steps, drag its bottom edge, and click an empty time.
- The filter, the post details and their links, and the series controls.
- The time zone in Settings against Windows' own.

**B9. Auto-schedule.** Free times show as dashed boxes.

**B10. Bulk tools.**
- 50 files, and the `{name}`, `{n}` and `{date}` placeholders.
- Post as Stories, and saving that stops partway.
- A CSV saved by Excel on Windows: CRLF line ends, UTF-8 with a BOM, and `;` as the separator where the region setting uses it.

**B11. Templates, the Vault and Undo template.**

**B12. Media.**
- The size limits, **Save copy**, and delete then **Undo**.
- The Picture links setting.

**B13. Analytics, with Bluesky.**
- Refresh, compare with the period before, and posts against the average.
- Best times, and **Add to Auto-schedule**.

**B14. Plugs.**

**B15. Approval.**
- Ask for approval, Approve, Ask for changes and Stop asking.
- Approval for AI agents.

**B16. Workspaces.**

**B17. AI agents.**
- The Assistant button inside Social.
- Claude Code or Codex through the app's MCP server:
  - list the accounts;
  - schedule a draft;
  - it asks before posting right away;
  - with Approval for AI agents on, its posts wait for an OK.

**B18. Write with AI in New post.**

**B19. Sync.** This needs the sign-in settings and the user's yes to use their accounts.
- The two computers:
  - the desktop app;
  - the same branch in Edge at http://localhost:9002, which has its own storage, so it counts as a second computer;
  - add the user's Mac if it runs this branch.
- Settings > Sync on the desktop app shows the PC's name, which comes from `COMPUTERNAME` on Windows. Check that it reads well.
- GitHub:
  - the first sync makes two secret gists;
  - the second computer gets the workspace, a draft and a picture of the same size;
  - changes go both ways;
  - hand over with **Send from this computer**, and use **Take over now**;
  - a deletion reaches the other computer;
  - two quiet rounds leave both gists' `updated_at` alone.
- Google Drive:
  - the choose screen comes first;
  - the folder is "Open Screenshot Generator social";
  - repeat the same checks. Compare files by `modifiedTime`: Drive's `version` moves on its own.
- Sign-ins never travel: an account connected on the other computer says "Signed in on another computer".

**B20. Look and keyboard.**
- Light and dark mode.
- A 1280x720 window, and full screen.
- New post filled in and sent using the keyboard only.

## Report

- A table of B1 to B20 and Part A: pass, fail or not run, with what was measured.
- Each bug:
  - the steps;
  - what you expected and what you saw;
  - the cause, if you found it;
  - any fix (file:line) and the test that covers it.
- What still needs the user: sign-ins, posts, a second monitor.
- The folder with the logs and screenshots.
- Clean up:
  - stop the servers and the app you started;
  - list the test data left in GitHub, Drive and the networks, and ask before deleting any of it.
