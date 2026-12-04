# Social

Social plans your posts about your app and sends them to Instagram, TikTok, YouTube, X, LinkedIn, Facebook, Threads, Bluesky and Pinterest. Write a post once, give each network its own words if you like, put it on the calendar, and it goes out at its time.

Click **Social** on the left edge of the window, right under the editor.

## Connect your accounts

Click **Accounts**, then **Connect** next to a network. Each network shows the steps to follow, in order.

- **Bluesky** needs your handle and an app password, which you make in Bluesky under Settings, Privacy and security, App passwords. It works in the browser and in the desktop app.
- **The other networks** connect two ways, in the Open Screenshot Generator desktop app. **Sign in to** the network is free and needs no developer account: see [Signing in to a network in the app](#signing-in-to-a-network-in-the-app). Or use the network's API, with an app or a token you make on its developer site; the connect window says where to click and which address to add there. X charges for posting through its API, and TikTok and YouTube keep what an app they haven't reviewed posts private.
- **LinkedIn** connects your profile or your company Pages: pick **Your profile** or **A company Page** in the connect window. Pages need the Community Management API product on your LinkedIn app, which LinkedIn reviews and gives to registered organizations only, and you need to be an admin or content admin of the Page. Every Page you can post for is added as its own account, and Analytics reads the Page's own posts, including ones made on LinkedIn. A profile shows only the posts sent from here: LinkedIn doesn't let apps read a member's feed.
- **LinkedIn** and **Facebook** sign-ins last about 60 days. The app reminds you a week before one runs out.
- **TikTok** takes videos from the app. Its photo posts need pictures on a website verified with TikTok, which the app can't give it. TikTok posts can only be seen by you until TikTok has reviewed your app.

Your keys and tokens stay on this computer, in the app's own storage. They go nowhere but the network they belong to.

### Signing in to a network in the app

In the Windows app, **Sign in to X** (or Facebook, LinkedIn, Instagram, Threads, TikTok, YouTube, Pinterest) opens a window on the network's own site. You sign in as you always do, the window closes once you're in, and from then on posts go out from that sign-in in a hidden window of the app, as if you pressed Post.

- Your sign-in stays on this computer, in a window of the app with storage of its own for each account, and it never syncs. You type your password on the network's own page; the app doesn't keep it. The network may tell you about a new sign-in from Edge on Windows: that's the app's window, which runs on Microsoft Edge.
- The app adds nothing to the network's pages. It reads them, and types, clicks and adds files the way a person does.
- Before anything goes out, the app checks that the window is still signed in as that account: from the network's cookies, or from the network's own page when its cookies don't say (always on LinkedIn, Pinterest and YouTube, and on Threads and TikTok when their cookie names no one). On the page it goes by the network's own menu (the bar that also links to the network's home page), never by a post in a feed or a column of suggested accounts, and only once the page it opened for the check has loaded, not one still on screen from before. A window whose page doesn't answer is tried again a few minutes later, never guessed at. A window signed in as someone else, or one the app can't tell, posts nothing. **Sign in again** only takes the same account; to add another one, use **Connect**.
- When the network doesn't say where a new post is, the app finds it on the account's own page: one of the account's own posts, made after Post was pressed, with the same words and links. A post the page shows in full must have all the words; only a post the page shortens (with "…" or "See more") is matched by its start, and a post that is only a link is matched by that link. If two would do, another new post's words can't be read, a post of the account's own that the page gives no time for could be it, or the page doesn't reach back that far, the post shows **Check needed** instead.
- When the network does say ("Your post was sent. View"), that link counts only if it showed after the click, for a post made since Post was pressed. On X, LinkedIn and Threads it also counts only once the post box has let the post go. A link that was already up before the click, such as an earlier post's, never counts. When a post window keeps the words after Post is pressed and the network says something new after the click, the app looks for the post on the account's page three times, a few seconds apart: found on any of them, it's posted; and the network didn't post it only when the page shows the post isn't there every time. If any of those looks can't tell, the post shows **Check needed**. Words alone never say so, as they can be the network's "sent". A message with a link in it (such as "Your post was sent. View") is never taken for a refusal, nor is any message that only says its words again, with or without its "View" ("Your post was sent." in an alert), even once the message with the link has gone, and a message already showing before the click doesn't count. Once a message with a link shows after the click, the network said it did something, so the post is either found or shows **Check needed**, never "didn't post it". A link to a post made before Post was pressed is about that post, and doesn't count. Facebook's page can't show that a post isn't there, so there it stays **Check needed**. Otherwise the app looks for the post, and shows **Check needed** if it doesn't find it.
- A post found counts only once the page has shown everything the account made since Post was pressed: the app scrolls until the page reaches back past that moment, or until it shows no more with the page at its end and nothing over it (a new account's first post). "At its end" counts the page and any box the site keeps its list in. A dialog over the page, such as a cookie notice, keeps the page from moving, so then the post shows **Check needed**. On every network the app waits for the list to stop changing (new posts, or the words of posts it already shows) and for the site's spinner to go. If the list is still changing, or the spinner still shows, when the app stops waiting, another post with the same words could still come, so the post shows **Check needed**, whether or not one was found. A page that doesn't answer, or doesn't say whether it is loading, counts as still changing. Only a spinner on screen counts: Threads keeps one below its list for as long as it has more posts, and fills them in once it's scrolled to. A post the page shows and then takes away is no longer counted, and if it could have been the new post, the post shows **Check needed**. A post counts as scrolled out of sight only when it leaves the page from above the posts still shown, after the app last saw it wholly above the window; one that leaves while any of it was in view was taken away. Posts that scroll out of sight still count among the account's posts, but the post found must still be on the page when the app last reads it: one the page dropped once it scrolled away may have been taken away since, so then the post shows **Check needed**. That holds on Instagram, TikTok and Pinterest too, where the app also opens the post's own page, and on Facebook, where the post found must still show when the app reads the profile once more.
- X lists the account's posts and its replies on two tabs. A post is looked for on Posts, and a follow-up (a reply) on Replies: a post with the same words on the other tab can't be the one sent. The tab shown empty never counts as the end of anything: the post would be on it, so empty means X didn't show it, and X shows a tab it failed to load the same way.
- On Instagram, TikTok and Pinterest, the words under each post on the account's page are the picture's alt text (Instagram writes its own, such as "Video by … May be an image of …", and TikTok cuts the caption short or adds "created by" and the sound), never the caption. So the app opens each new post's own page and reads its caption there. On a Pin's page, it reads the title and words only inside the close-up Pinterest marks as the Pin's own, never anything Pinterest shows beside it, and only where the close-up shows one title and one set of words. Inside the close-up, a link to another Pin, a part Pinterest marks as a recommendation, a related Pin or an ad (even one that shows the Pin's own picture), a shopping part that doesn't hold the Pin's picture, and a card with its own picture above its words are never the Pin's, and a box of words that holds any of those, or a picture of its own, is read as having none. A page without that close-up says nothing about the Pin. On Threads, a post's words are the ones after its own date and before anything else in it: a post it quotes (in a box of its own or not), a link to another post, a picture, or another account's name outside the words. A block of words that holds a picture or a quoted post's box is never the post's words, and a post it quotes is never one of the account's posts on the page, even one of the account's own with the same words. The same goes for a post shared into a LinkedIn post. On X, the words, buttons, time and link of a post it quotes are never its own, even when it has none, and neither is a box of words that holds a post it quotes. On LinkedIn, a post shared into another is never the sharing post's words, nor is a box of words that holds the shared post, and a post a company wrote is never taken for the member's.
- Facebook and Pinterest posts don't show when they were made, so before posting the app notes the account's newest posts. Later, only a post listed above those counts as the new one. A post with the same words between them could be an older one that loaded late, so it shows **Check needed**, and so does a new post under a pinned one: the app can't yet tell a pinned post on those sites. If those posts no longer show as they were (one was deleted, say), the post shows **Check needed**. On Facebook, a new post whose words don't show could be the one, so a match beside it shows **Check needed** too, and a post's address is read from its own date, in its own header: the poster's picture and name, with nothing a person sees outside its links but separators. It is never read from a post shared into it or a link in its words. A post whose date isn't a link there gets no address, so it shows **Check needed**. Its words are its own too: a post shared into it begins with its poster's picture or name, linked or not, or with its own date, so a share with no words of its own reads as having none, never as the shared post's words. A box of words that holds where the shared post begins reads as none as well. On Pinterest, the Pin must have the title the send gave it as well as its words.
- Each box holds what the post has and nothing else. For a post without words, the app empties the box first: TikTok puts the video's file name in its caption box, YouTube's upload defaults can fill the description, and a draft can leave words in a post box. A post goes only when its box shows exactly the post's pictures and videos, each counted once however many ways the site draws it: with one a draft left, or one the site dropped, nothing is pressed and the app tries again a few minutes later. On Instagram that's checked at Share. The box must also hold none right before the app puts the post's own in, after anything it presses to make room for them (LinkedIn's Add media can bring a draft's picture back), and keep holding none for a moment, and the app reads it once more in the same look that finds where the files go, as it counts the files and can't tell one picture from another: a picture or video a draft left there, one still on its way into the box, or another video's upload already open or still sending on TikTok or YouTube, stops the post before anything goes in. A picture or video the site is still sending isn't in yet: nothing is pressed until every one is, so Instagram's Share, TikTok's Post now and YouTube's Publish wait for it, as Post does elsewhere. Open the network from Accounts (**Open X**, **Open LinkedIn**...) and take it out. On Facebook, the app takes a draft's pictures out itself.
- Before Post is pressed, the app scrolls it into view and saves the moment on this computer, which takes a moment. Once that's saved it looks at the boxes again (and Pinterest's board, and on YouTube every setting the video has), and clicks Post where it saw it, straight away: nothing scrolls or waits between that look and the click. If a box holds something else, nothing is pressed and the app tries again a few minutes later.
- In a post window of several steps (Instagram, LinkedIn's picture editor, YouTube Studio), the app presses Next once a step, and again only if that step still shows 15 seconds later, so a Next the site is still taking never lands on the Share, Post or Publish the next step draws in its place.
- The app answers only the questions it knows, once each: Instagram's notice that videos are now shared as Reels, by its one button, OK, and TikTok's "Continue to post?", by its Post now, with the caption and the video read together with that button: with the video gone from the page, it isn't answered. Neither site marks those with anything that stays the same across languages, so they are answered only in English. A question still showing after its answer is left as it is. Anything else in front of Instagram's post window stops the post before Share, and the app tries again a few minutes later: click **Open Instagram** in Accounts and close it. Anything else TikTok shows after Post is left for you, and the post shows **Check needed** and says so.
- On YouTube, Publish is on the Visibility step, after the boxes. Studio keeps the Details step in its window, so the app reads the title, description, tags and "made for kids" there, just before Publish. A post without tags goes without the tags the channel's upload defaults put in: the app takes them out, and if Studio keeps them, the video doesn't go out and the message says where they come from. Publish is pressed only while the upload window still shows the post's own video, the one whose link Studio showed when its upload started, and once Studio has the whole video. The post counts as posted only when Studio's "Video published" window names that video; if it names another one, or none, or two, the post shows **Check needed**.
- A repost on X is pressed only on a post whose Repost button X marks as one that reposts, not as Undo repost, and the app looks again once it has saved the moment, just before the click: a post X marks as reposted meanwhile is left as it is. Repost is pressed only in the menu the post's own Repost button opened (never the button of a post it quotes), while that button says its menu is open and the two name each other (the button names the menu, or the menu names the button): with a menu already open when the app starts, two open at once, a menu that names another post's button, or a button that doesn't say, nothing is pressed and the app tries again a few minutes later. On Instagram, Create is pressed only with no menu open, and in what it opens the app presses only the item named Post, never an item by its place (Instagram can list Live video first). Instagram names its items only in your language, and the app reads them in English: with no item it can tell is Post, nothing is pressed, and the post says to post it on Instagram or switch Instagram to English. A follow-up comment on LinkedIn counts once LinkedIn empties its comment box, which stays on the page.
- The window icon next to the account in Accounts opens its window, to look or to do what the network asks (a check, a notice, cookies). When the network signs the account out, click **Sign in again to keep posting**.
- Disconnecting the account signs it out of its window and deletes that window's storage.
- It works in the Windows app for now. On a Mac, the networks connect through their APIs.

What each network's website can't do, and New post says so before sending:

| Network | Through its website | Needs the network's API |
| --- | --- | --- |
| X | Posts, threads, reposts, Check again, Analytics, plugs | Who can reply, communities, picture descriptions |
| Facebook | Posts to your profile, with the audience Facebook gives your new posts | Posting for a Page, stories |
| LinkedIn | Posts and comments from your profile | Posting for a company Page, connections-only posts |
| Instagram | Posts, carousels, videos (as Reels); any account, no professional account needed | Stories, collaborators, Reels kept off the grid, a video cover you pick |
| Threads | Posts with words, pictures and videos | A topic, who can reply |
| TikTok | Videos, with comments, Duet and Stitch on. Who can watch is TikTok's own setting for the account: Everyone, unless the account is private | Any other choice in TikTok's settings, a video cover you pick |
| YouTube | Videos with their title, visibility, "made for kids" and tags. A video counts as posted once Studio says it's published | Nothing; if Google turns the sign-in away, use the API |
| Pinterest | One picture or video per Pin, on a board you pick by its name | Carousel Pins, a video cover you pick |

Picture descriptions need the API on every network. On live accounts, X was checked with a post with a picture, a reply and Check again, and Facebook with a post with a picture and Check again. X's videos, reposts, Analytics and plugs, and the other networks' windows, follow each site as it was in 2025 and get their first live run when you sign in to them.

### Set it up with AI

In the desktop app, the AI can walk you through it. Click **Set up with AI** at the top of Accounts, or **Let AI walk me through it** in a network's connect window. You can also ask in Growth's **Ask AI**, for example "help me set up my X account".

For every network but Bluesky, Ask AI first asks how Social should post: by signing in to the network in a window of the app, or through its API. If you pick signing in, it opens the sign-in window and the account connects once you're in. The AI can't see that window.

For the API, Ask AI opens the network's developer site in a browser beside the chat and shows you each step. You sign in yourself, and it asks before every button that changes something in your account. When the keys or the token are ready, it connects the account to Social for you.

- Keys and tokens never reach the AI. Wherever they show, on a page, in something a Copy button copies or in a message you paste, the AI sees "[credential …, 50 characters]" in their place, and the app fills them in when it connects.
- It never accepts agreements or terms for you, never fills in a use-case or business form, never touches payments, and never presses Regenerate, Delete or Revoke. It points at those and lets you do them.
- It uses Claude Code, Codex or the AI panel, whichever Ask AI is set to. In the Mac App Store version, Claude Code and Codex need the helper file from the editor's Agent tab.

## Write a post

Click **New post** (or press N).

1. **Post to**: pick the accounts. A network that can't take this kind of post is left out, and the form says why. For example, Instagram needs a picture or a video.
2. **Caption**: write it once for every network. The counters under it show how much room each network has left, counted the way that network counts: on X a link counts as 23 characters, on Bluesky an emoji counts as one.
   - Click a network's tab to give it a caption, pictures or settings of its own.
   - **Vault** puts in a saved caption, hashtag set or snippet.
   - When a caption is too long for X or Bluesky, **Split into a thread** turns it into a post with replies.
3. **Pictures and video**: upload files, pick them from the media library, or click **From the open project** to turn your artboards into pictures. Point at a picture to crop, turn or flip it for this post, or to describe it for people who can't see it. Point at a video to pick its cover, or to trim, crop or mute it with **Quick edit**.
4. **Follow-ups**: replies under the post on X and Bluesky, and comments on LinkedIn, each some time after the one before. Follow-ups go out as they were when the post went out: a change made after that is for the next time a series runs.
5. **Settings for each network**: TikTok asks who can watch, and whether comments, Duet and Stitch are allowed. YouTube needs a title. Pinterest needs a board. And so on.
6. **When**: **Post now**, **Set a time**, or **Next free time** (see Auto-schedule). A set time can repeat every weekday, or every so many days, weeks or months. **Save draft** keeps the post without sending it.

The right side shows the post the way each network shows it, and a list of what to fix first. On TikTok, Reels and Shorts, turn on **Safe zones** to see what the buttons cover.

## Quick edit for videos

Point at a video in a post and click the scissors, or click the scissors on a video's row in Bulk tools.

- **Trim**: drag the two ends of the strip. The preview plays the part that's kept, which is at least half a second long.
- **Shape**: keep the **Full frame**, or pick 9:16, 16:9, 1:1 or 4:3. Drag the frame on the preview, or use the arrow keys, to choose the part that's kept.
- **Mute the sound** takes the sound out. The speaker button plays the sound in the preview.

**Save the edit** makes a new MP4 on your computer, up to 1080p, and adds it to the media library beside the original, which stays as it was. The post uses the new video, and its tile says **Edited**. Open Quick edit again to change the edit, or click **Use the original** to undo it. An edited video you replace or undo leaves the media library, unless a saved post still uses it. A cover picked earlier stays on the same moment of the video, unless the trim cut that moment out.

Making the video needs a recent browser engine: the desktop app on a recent macOS, Chrome or Edge. Where it's missing, Quick edit says so and the video can still be posted as it is. Keep the app on screen while it works: a hidden app waits and carries on when you come back.

## When posts go out

Posts go out from this computer while Open Screenshot Generator is open, whichever part of the app you're in. With Social on more than one computer, they go out from the one that sends that workspace's posts (see [On more than one computer](#on-more-than-one-computer)).

- If the app is closed at a post's time, the post goes out when you open it again, up to a day late. After that it moves to **Failed**, so nothing old goes out by surprise. Open it and click **Post now** or **Pick a new time**.
- When a network is busy or down, the app tries again 4 times over about 40 minutes.
- If the app can't tell whether a post went out (the connection dropped while sending, or the network's answer was cut off), it doesn't send it twice. The post shows **Check needed**: click **Check again** and the app looks on the network, for a post made from the moment Post was pressed. The app saves that moment on this computer before the post goes out; if it can't, nothing is sent and the app tries again a few minutes later. Some posts can't be looked up that way, such as stories, posts with no words, and TikTok inbox uploads: then the post says why, and you look on the network yourself before you post it again. That's asked of the words the send carried, so a post edited since is looked up as it went out. Through a network's API, Check again takes a post only when it's the one post with those words made since, in a list of the account's posts that reaches back past the send or ends. Two posts with the words, one the network gives no time for, or a list longer than the ten pages the app reads, show **Check needed**, never "not there". So does an answer X sends as a success while saying that part of it went wrong, and an answer that isn't a list in the network's own form: no answer, an empty one, a list with something in it that isn't a post, any post in it (older ones too) without the id the app keeps for it, or on X a page whose count of posts isn't the number it lists. A list reaches back past the send only once a whole page after its first older post holds only older ones, at least one of them: a newer post there means the network lists in some other order, and then the list can't say. Every page must be a new one: a page that gives back a post already read, or leads back to a page already asked for, is the network giving the same page again, which says nothing of where the list ends, so the post shows **Check needed**. Pinterest doesn't say in what order it lists Pins, so the app reads its whole list, up to ten pages of 250 Pins. Through YouTube's API, a video counts as posted only as the send would have counted it: when YouTube says who can see it, and that's exactly who the post asked for. One YouTube kept private when the post asked for public, one it shows to more people than the post asked for, or one whose answer doesn't say, shows **Check needed**, and one YouTube turned down isn't there. A send from before the app kept what it carried is looked up with the post as it is only if nobody saved the post after the time it was set to go out: the send read the post then or later, and a change saved while it was sending didn't go with it. Otherwise only you can tell. On Pinterest, through its website or its API, Check again also looks for the title the send gave the Pin. Through Instagram's website, the app opens each new post to read its caption: a post with no words is the one post made within 20 minutes of Share whose page shows no caption, and the app says a post isn't there only 20 minutes after Share, once the profile shows older posts too. Through YouTube's website, Check again finds a video once anyone with its link can watch it; a private one you check in Studio.
- A follow-up that may have gone out says so, and the follow-ups after it are skipped. Look on the network before you send it again.
- Anything that didn't go out shows in **Inbox**, with the reason in plain words, and as a number on the Social button.

## The calendar

**Week**, **Month** and **List** show every post. Press W, M or L to switch, the arrows to go back and forward, and T for today.

- Drag a post to a new time on Week, in 15 minute steps. Drag its bottom edge to make it taller. Posts that went out stay where they are.
- Click an empty time to write a post for it.
- The filter at the top shows drafts, scheduled, posted or failed posts on their own.
- Click a post that went out to see each account's result, with a link to the post.
- For a repeating post: **Skip this one**, **Pause the series**, **Resume** or **End the series**. Runs that came due while a series was paused stay skipped.

## Auto-schedule

Set the days and times you post each week, once. A post set to **Next free time** takes the next time no other post holds, up to two months ahead. Free times show on Week as dashed boxes: click one to write a post for it.

## Bulk tools

Schedule a week of posts at once:

1. Drop in up to 50 pictures or videos, or take them from the open project. Each one becomes its own post.
2. Write one caption for all of them. `{name}` is the file's name, `{n}` its number and `{date}` the day it goes out. Put it in place of each caption, or after it.
3. Pick when they go out: Auto-schedule, from a start time spaced out, or each its own time.
4. Click **Schedule**. Posts that don't fit in Auto-schedule are saved as drafts, and the page says how many.

A CSV can fill in the batch. It needs a `file` column with each file's name, and can have `caption`, `date` (like 2026-12-31), `time` (like 18:00) and `platforms` (like `instagram, tiktok`). The platforms only narrow the accounts ticked under **Post to**, and a post whose platforms name a network the app doesn't know (a typo, say) is saved as a draft, so nothing goes out on a guess. **Post as Stories** sends the batch to Instagram and Facebook as stories.

If saving a batch stops partway, the posts saved so far leave the batch and the rest stay, so you can try again without making any twice.

A video's row has **Quick edit** (the scissors). The row keeps the name of the file you added, so `{name}` and the CSV still find it after an edit.

## Templates and the Vault

A **template** keeps the accounts, captions, each network's settings, follow-ups and a time. Media isn't kept: each post brings its own. Start a post from **Templates** in New post, or click **Use** on the Templates page. **Undo template** puts back what was there.

The **Vault** keeps whole captions, hashtag sets and snippets such as a call to action. It warns when one is too long or has too many hashtags for a network in the post.

## Media

Every picture and video of the workspace, uploaded once and used in any post. Videos can be MP4 or MOV up to 500 MB. Pictures can be JPG or PNG, and bigger ones are shrunk to 8 MB. Crop, turn or flip a picture and click **Save copy** to keep the original. Deleting a file never breaks a post that uses it, and **Undo** brings it back right after.

Instagram and Threads only take pictures from a web address. The app can put each picture on one of your Facebook Pages as an unpublished photo, which nobody sees, and pass its address on. Turn that on in **Settings**, under Picture links.

## Analytics

Click **Refresh** to read views, likes, comments and reposts from each network, for posts made here and in the networks' own apps, over the last six months. Bluesky doesn't share views with apps, so its posts count likes, replies and reposts.

- Compare a period with the one before it.
- See each post against your average: 2.0x did twice as well as usual.
- **Best times** ranks each weekday and hour by its middle post, so one hit doesn't decide it. Click **Add to Auto-schedule** to post at those times.

## Plugs

When a post on X or Bluesky reaches the likes you set, the app reposts it or replies under it with a link, such as your App Store page. It looks 6, 12 and 18 hours after the post goes out, while the app is open.

## Approval

A post can wait for an OK before it goes out. In **New post**, click **Ask for approval** instead of Schedule. The post shows **Needs approval** on the calendar and in the **Inbox**, and nothing goes out, not even with Post now.

- **Approve** schedules it for its time. If that time passed while it waited, it isn't sent late: it stays a draft until you give it a new time.
- **Ask for changes** sends it back with a note. It shows **Changes requested** until it's changed and asked for again.
- **Stop asking** makes it a plain draft.
- If a repeating post is already going out when you ask for approval, that one goes out as it was approved. The ones after it wait for your OK.

Each post keeps who asked and decided, and when. Turn on **Approval for AI agents** in Settings and every post an AI agent makes or changes waits for your OK.

## Workspaces

One workspace for each brand or app, with its own accounts, calendar, Auto-schedule, templates, vault, plugs and media. Switch between them at the top of Social. The time zone, in Settings, is the same for all of them.

## On more than one computer

When you're signed in under **Account** with Google Drive or GitHub, Social stays the same on every computer you sign in on: the calendar, posts, templates, the Vault, plugs, analytics and media. **Settings > Sync** shows when it last synced and has **Sync now**. Its switch turns sync off on that computer.

- **Where it's kept.** On GitHub, in two secret gists: "Open Screenshot Generator social" for the calendar and "Open Screenshot Generator social files" for pictures and videos. On Google Drive, in a folder called "Open Screenshot Generator social", which the app can see and nothing else of yours. Each computer writes its own file there. When the app's own cloud is switched on and you're signed in to it, a computer that hasn't synced before syncs there, unless your other computers already sync through your Drive or GitHub. A computer keeps to the place it started with, so your computers never end up in two places. Secret gists aren't private: anyone with a gist's link can open it. Google Drive keeps it to you.
- **One account at a time.** Social on a computer belongs to the account it first synced with. Signed in with another account, it doesn't sync until you choose, in **Settings > Sync**, to copy it to that account too, or keep sync off.
- **Sign-ins stay on each computer.** Your network sign-ins never leave the computer you made them on. An account connected on another computer says **Signed in on another computer**: connect it here too if this computer should post.
- **One computer sends.** Each workspace's posts go out from one computer, the first that synced it, so none goes out twice. The others show the calendar and can change it. Their changes reach the sending computer at its next sync, every few minutes while the app is open there. To send from another computer, click **Send from this computer** on it: the computer that sends now hands over at its next sync. If that computer is gone for good, **Take over now** doesn't wait. While it still runs and can't sync, though, a post could go out from both.
- **Retry and Check again** are on the computer that sends the workspace's posts.
- **A post that already went out stays as it went out.** When another computer changes a post before hearing it went out, the change isn't used, and Inbox says so.
- **Big files.** A gist takes files up to about 7.8 MB each and 299 in all. Drive takes files up to about 520 MB. A bigger file stays on the computer you added it on, and Settings says how many did. A post with one goes out from that computer.
- **Deleting** something on one computer deletes it on the others at their next sync.

## AI agents

Claude Code, Codex and other AI agents connected to the app can read your accounts, each network's rules and the calendar, put your artboards in the media library, and schedule, copy, change or delete posts. An agent asks you first before it posts right away, deletes a post, schedules one due within ten minutes, or sends one straight to a TikTok profile. With **Approval for AI agents** on, its posts wait for your OK, it sees your note when you ask for changes, and no agent can approve.

## Each network's limits

| Network | Caption | Pictures | Video |
| --- | --- | --- | --- |
| Instagram | 2,200 characters, 5 hashtags shown | up to 10 | up to 3 minutes (stories up to 60 seconds) |
| TikTok | 2,200 | none from the app (photo posts need a website verified with TikTok) | up to 10 minutes |
| YouTube | title 100, description 5,000 bytes | none | up to 12 hours; tall and up to 3 minutes is a Short |
| X | 280 (25,000 with Premium) | up to 4 | up to 2 minutes 20 seconds |
| LinkedIn | 3,000 | up to 20 | up to 15 minutes |
| Facebook | 63,206 | up to 10 | up to 4 hours |
| Threads | 500 | up to 20 | up to 5 minutes |
| Bluesky | 300 | up to 4 | up to 3 minutes |
| Pinterest | 800, title 100 | up to 5 | up to 15 minutes |

Two things the app can't send yet: videos to Threads, and videos to an Instagram account connected with an Instagram token. Both networks only take those videos from a web address. Connect the Instagram account through its Facebook Page and its Reels go out fine.
