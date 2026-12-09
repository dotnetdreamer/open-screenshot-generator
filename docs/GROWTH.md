# Growth: your app's numbers, reviews and store page

Growth shows how your app is doing in the App Store and on Google Play, in the same app where you make your screenshots. Growth helps you answer questions like these:

- Did my new screenshots bring more downloads?
- In which countries do people download my app?
- What do people write in their reviews, and how is my star rating moving?
- What do people like and dislike about my app, and about my competitors' apps?
- What on my store page costs me downloads?
- What do my competitors show in each country, and when do my competitors change their screenshots?
- Where does my app show up when people search the App Store or Google Play, and for which words?
- How many people search a word, how hard is its top 10 to join, and which words do my competitors rank for that I don't?
- Where is my app in the top charts, and is it ready for Apple's editors to feature?

To open Growth, click **Growth** on the bar at the left of the window. After you upload screenshots to App Store Connect, you can also click **See results in Growth**. **Editor**, at the top of the same bar, takes you back to the editor, just as you left it.

Growth works in the desktop app only, except **Competitors**, **Keywords** and **Charts**. They need no key, so they also work in the web version, for App Store apps. Their Google Play parts, the App Store's web pages and the stores' typed suggestions need the desktop app. Before you add a key, Growth opens on **Ask AI**, which helps you set Growth up. After that, Growth opens on **Today**, with all your apps on one page. In the web version, and in the desktop app before you add a key, every other screen of Growth is empty. Buttons that need your app are turned off. Point at a button to see why the button is off.

At the top of Growth, pick the app. With both keys, the list shows your App Store apps and your Google Play app in two groups. **Today** doesn't need a pick: it shows every app at once.

## Set up Growth with Ask AI

The quickest way to set up Growth is to let the assistant in **Ask AI** do it for you.

1. Pick where your app is: **App Store**, **Google Play** or **Both**.
2. A browser opens next to the chat, on App Store Connect or Google Cloud. Sign in there yourself with your email, your password and the code sent to your phone. Passkeys don't work in this browser.
3. The assistant goes through the pages for you. It makes the API key or the service account key, and it finds your vendor number and your report files. Before anything changes in your account, like making a key or inviting the service account, the chat asks **Can I press...?**, or **Can I choose...?** for an option in a list. Click **Yes, press it**, or click **I'll press it myself** and press it in the browser.
4. When the key file downloads, Growth saves it for you. The key file stays on your computer, and the AI never sees the key, not even when a page shows it.

The assistant only opens App Store Connect, Google Cloud and Play Console. It never deletes, removes or turns anything off, and it doesn't touch payments or agreements. On a sign-in page it doesn't type or click anything, and it never reads your password or the codes you type. If you'd rather do it yourself, click **I'd rather set it up myself**, or use **Setup** as described below.

The card at the top of the chat shows what's connected and what's left. Click a part that's left, like **Vendor number**, and the assistant sets up that part. Already have a key file? Click **Add a key file** under the chat, or drop the file on the chat.

After setup, ask about your numbers in the same chat. Ask AI uses the same AI as the rest of Growth (see Which AI Growth uses).

**Stop** under the chat ends what the assistant is doing at once, also while it waits for the browser to open or read a page, look at a list or a button, click or type. The assistant asks the browser for nothing more after a Stop, and a page it was about to open doesn't open. After a Stop the assistant waits for your next message. A refresh it started still finishes, and the assistant tells you how the refresh went when you write again.

## Set up Growth for the App Store

Growth uses the same App Store Connect API key as the screenshot upload. If you already upload screenshots from Open Screenshot Generator, Growth may work right away.

1. Open Growth and go to **Setup**.
2. If Setup shows no API key, click **Add your key** and follow the steps. An API key with the **Admin** role loads all the data. An API key with another role loads only part of the data. The list under **Data from Apple** says which role each part needs.
3. Enter your **vendor number**. You find the vendor number in App Store Connect, at the top of **Payments and Financial Reports**. Growth needs the vendor number for downloads, in-app purchases and earnings.
4. Growth refreshes your numbers on its own when the numbers are older than 6 hours. To change the 6 hours, use **Refresh when the numbers are older than** under Setup. To get the latest numbers now, click **Refresh**. **Stop** ends a refresh and keeps everything it read before you clicked. That includes a refresh Growth started on its own while you were in the editor. The next refresh carries on from there, and the report files it already read aren't downloaded again. After a Stop, Growth waits an hour before it refreshes that app on its own again, in every window. When the hour is up, Growth refreshes the app on its own again if its numbers are still old, right away while Growth is on screen. While you work in the editor, the desktop app looks every 15 minutes. After a refresh that fails, yours too, Growth also waits an hour before it tries again on its own.

When the numbers arrive:

- **Store page, reviews and ratings:** in a few seconds.
- **Downloads, purchases and earnings** (Apple's Sales and Trends): in a few minutes, for up to a year back. Apple adds each day's numbers the next morning, Pacific time.
- **Times seen, page visits and download rate** (Apple's App Analytics): Apple first has to turn on App Analytics for your app. Apple turns on App Analytics when an API key with the Admin role asks, and Growth asks the first time you refresh with an Admin key. The first numbers take a day or two. After the first numbers, each day's numbers arrive a day or two later. Apple keeps each App Analytics file for 35 days, so after a longer break between refreshes some days can be missing. Setup then says how many, and Growth asks Apple for those days again with an Admin key, at most once a month. Until those days arrive, their downloads come from Sales and Trends, and times seen and page visits leave them out.

Apple does not accept an API key when your computer's clock is more than about two minutes ahead. Growth and the screenshot upload use Apple's time instead, so a wrong clock on your computer does not stop Growth or the upload.

## Set up Growth for Google Play

Growth uses the same Google Play service account key as the screenshot upload. Growth shows the app with the package name of the key. To see another app, change the package name of the key.

1. Open Growth and go to **Setup**.
2. If Setup shows no Google Play key, add the key under **Google Play service account key**: choose the key file (JSON) you downloaded from Google Cloud, and type the package name of your app, such as `com.example.app`.
3. Your store page and your reviews load right away. To load and answer reviews, the service account needs the **Reply to reviews** permission in Play Console.
4. Downloads, page visits and ratings come from monthly report files that Google keeps for your account. In Play Console, open **Manage account**, then **Play apps reports**, then **Statistics**. Click **Copy Cloud Storage URI**. Paste the URI under **Google Play report files** in Setup, and click **Save**.
5. In Play Console, under **Users and permissions**, give the service account the **View app information** permission for the whole account. In Play Console, the whole-account setting is called Global. The permission can take a day or more to work.
6. Crashes and freezes come from Android vitals, through the **Google Play Developer Reporting API**. Google Cloud keeps that API turned off until you turn it on for the project of your service account. Under **Crashes and freezes** in Setup, click **Turn on the API**, then click **Enable** on the page that opens. The next refresh loads the numbers. The same **View app information** permission is enough.

When the numbers arrive:

- **Store page and reviews:** in a few seconds. Google sends only the reviews written or changed in the last 7 days. Growth keeps every review Growth has loaded, and the monthly review files bring the older reviews.
- **Downloads, page visits, download rate and ratings** (Google's report files): Google adds each day's numbers 3 to 7 days later.
- **Crashes and freezes:** Google adds each day's numbers a day or two later.
- **Times seen and earnings:** Google Play does not send times seen or earnings to Growth.

Google gives a rating average without the number of ratings, and Google's average can differ a little from the stars in Play Console.

## Your data

Your keys and your numbers stay on your computer. Growth gets your numbers from Apple and Google directly.

The one exception is AI. When you ask the AI to write a reply, store page text or a report summary, or you ask a question, Growth sends the reviews, the store page text or the numbers to the AI you chose. The AI is Claude Code or Codex on your own plan, or the AI you set up in the AI panel.

When you ask the Claude Code or Codex agent instead, the agent reads your numbers itself and sends the numbers to Anthropic or OpenAI with the rest of the chat.

Competitors asks Apple's public App Store lookup about the apps you follow and about your own app, by their App Store ids, in the countries you check. The lookup needs no key and no account. In the desktop app, Competitors also opens the public Google Play page of each Google Play app you follow, and of your own Google Play app, in the countries you check, the way a web browser opens the pages. Opening the pages needs no key and no account.

In the desktop app, Competitors also opens the App Store's web page of your App Store app and of each App Store app you follow, the page anyone sees in a web browser, in the first country of your list and in the countries you track on Keywords. On a Mac it reads the words on the screenshots with the Mac's own text recognition, on your computer.

**Keywords** asks the store's public search about each keyword you track: Apple's search for an App Store app, and in the desktop app Google Play's search page for a Google Play app, the page anyone sees in a web browser. In the desktop app it also asks what each store suggests while someone types a keyword, which is how Growth estimates how popular a keyword is. **Charts** reads Apple's public top charts, and in the desktop app Google Play's. None of this needs a key or an account, and Growth sends only the keyword, the country and the chart it asks about.

For the stars of your ratings on Google Play, the desktop app opens your app's public Google Play page, the page anyone sees in a web browser. For **Competitor reviews**, Growth reads the public reviews of the apps you follow: the App Store's list of reviews, which needs no key, and the reviews on each Google Play page. When you add a Slack webhook, Growth posts the stars, the title and the start of each new review to your Slack channel, and nothing else.

To read your Google Play store page, Growth opens a draft of the store page in Play Console, reads the draft and deletes the draft again. The draft changes nothing on Google Play. Google allows one open draft per service account, so Growth waits while a screenshot upload to Google Play is running.

## Which AI Growth uses

Go to **Setup** and pick an AI under **AI to use**. **Automatic** uses the first AI that is ready on your computer: Claude Code on your plan, then Codex, then the AI from the AI panel. If a request fails, Growth shows why and does not try the next AI.

Claude Code and Codex must be installed and signed in on your computer. Each request runs once on your plan, with no tools, and the chat is not saved. Codex still updates its own cache and database files in the app's Codex folder.

The AI buttons work in every editor window, also in a tab that you moved into a window of its own. **Stop** ends a request at once, even while the AI is still sending its answer, and an answer that arrives after you click **Stop** is thrown away. Closing or reloading a window also ends the AI requests the window started. A report summary or a store page translation keeps running while you look at another section of Growth, and the result is waiting when you come back. The AI buttons stay off, with the reason, until an AI is ready.

## Checking while you work

While the desktop app is open, Growth keeps checking your apps, also while you work in the editor. Growth refreshes each app you refreshed in Growth before, one app at a time, when the numbers are older than your setting. When Growth finds a change, such as a lower download rate, a falling rating or a new record, a message tells you, and the Growth button shows the number of new insights. New reviews get a message too (see Replies under [Ratings and reviews](#ratings-and-reviews)).

Growth starts its record of your ratings the first time it reads them, so keep the desktop app open now and then: each day Growth refreshes adds a day to the record.

To turn the checking off, go to **Setup** and turn off **Keep refreshing while you edit**. Growth cannot check while the app is closed.

Competitors checks the apps you follow twice a day while the editor is open, in the desktop app and in the web version (see [Competitors](#competitors)).

## The sections of Growth

**Today.** All your apps on one page. At the top, a few sentences say what changed lately: your new downloads, a round number one of your apps just passed, and what your newest screenshots did. Under the sentences:

- **Totals for all your apps:** new downloads, page visits, download rate, earnings, rating and reviews to answer. The colored bar under a number shows how much each app adds to it. Earnings stay in the currency Apple paid them in, so euros are never added to dollars.
- **Did your new screenshots work?** For each app with new screenshots in the last 90 days, the numbers before and after the new screenshots went live.
- **A chart by day**, with one color for each app. Click an app's name under the chart to hide or show that app. Lighter columns are days where some apps' numbers aren't in yet: Google adds each day's numbers a few days after Apple does. **Show the numbers** shows the same numbers as a table.
- **Your apps**, one row for each app, with its new downloads, rating and reviews to answer. Click a row to open that app's Overview.
- **A world map** of where your new downloads come from. Point at a country to see its numbers.
- **To do**, on the right. Growth writes most of the list from your apps, like reviews waiting for a reply or problems on a store page, and each one has a button for the next step. An item goes away by itself once it's done. Click **Add a to-do** to add your own, with the app it's about and the day it's due. Your own to-dos stay on this computer. The number on **Today** at the left shows your to-dos that are due today or late.
- **What's new**: new reviews, new versions, screenshot uploads and good news from the last few weeks. A dot marks what came in since you last looked.
- **Milestones**: the next round number for each app, like 100 downloads or 50 ratings, and roughly when your app gets there if the last four weeks keep their pace.

Each app counts its own last days, the same days its Overview shows, so a number on Today matches the number on the app's own page. When an app's numbers start later, a change only compares the apps that have numbers from before, and the card says how many apps that is. **Refresh all** at the top refreshes every app, one app after another. Today also refreshes the apps you refreshed before, once their numbers are older than your setting. An app you never refreshed waits for you, because its first refresh reads a whole year.

**Overview.** Your main numbers for the time you pick, compared with the same number of days before. A chart shows any of the numbers, with your new versions and screenshot uploads marked on the chart. At the top, **Did the new screenshots work?** compares your newest screenshots with your previous screenshots (see below). For a Google Play app, the main numbers are page visits, download rate, new downloads and updates.

**Product pages.** For an App Store app, your default product page and each custom product page over
the last 28 days your numbers cover: page views, taps on Get, Buy or Pre-order, the Get tap rate (taps
divided by page views), and how each custom page's rate compares with the default page's. The Get tap
rate is not App Store Connect's conversion rate, which divides downloads by unique impressions. The
split comes from Apple's detailed App Analytics report, which Growth reads with the other report files.
Apple leaves small numbers out of that report to protect people's privacy, so the pages can add up to
less than your totals. When the split holds less than half of your page views on the days it covers,
or names no page at all, the card says so instead of comparing pages.

**Insights.** Cards about what changed and what to do next. For example: your app was seen more or less often, Apple probably featured your app, a country where your store page is not in the main language, complaints that come up again and again in reviews, a lower rating after a new version, or problems on your store page. Each card has a button for the next step. Hide a card when you are done with the card. If the same change still shows the next week, a new card appears.

**Ratings and reviews.** Five sections of their own, under **Ratings and reviews** on the left. See [Ratings and reviews](#ratings-and-reviews) below.

**Keywords.** Where your app shows up when people search the App Store, for the words you pick, in each country, every day. See [Keywords](#keywords) below.

**Store page.** Your app's name, subtitle, keywords, promotional text, description and what's new, in every language, with Apple's character limits. The checks on the right find wasted keyword space (spaces after commas, repeated words, and words already in your name or subtitle), a subtitle that repeats the name, text that is not translated, and languages without their own screenshots. Many checks have a **Fix** button.

Every edit, fix and AI suggestion goes to **Changes to apply**. Nothing changes in App Store Connect until you click **Apply in App Store Connect**. Your changes stay until you click **Apply in App Store Connect** or **Discard all**, also when you open another section, close Growth or restart the app. You can change the promotional text at any time. You can change the other fields only while a new version is being prepared.

A Google Play store page has a title (30 characters), a short description (80 characters) and a full description (4,000 characters). You can change every field at any time. **Apply in Play Console** sends all your changes together. Google checks the changes before people see the changes, which can take up to a week. When Google does not send the changes for review on its own, send the changes for review in Play Console. The checks for Google Play include words that Google's rules do not allow in a title, such as best, #1 or free, and a missing short description.

**Featuring readiness.** For an App Store app, a checklist of what Apple's editors can see before
they choose apps to feature: a featuring nomination, in-app events, promotional text in every
language, your rating, a recent update, the number of languages, your iPhone screenshots and an app
preview video. Each line says Pass, Needs work, Fail or Not measured, with the reason. Apple asks for
a nomination at least 3 weeks before a launch or an update, and only the Account Holder, Admin, App
Manager and Marketing roles can read nominations, so with another key that line says Not measured.
The checklist is not a score, and no checklist can promise that Apple features an app. Promotional
text, languages, screenshots and the preview video are counted on the version that is on the App
Store now. When you are preparing a new version, the line also says what that version changes when it
comes out. Growth reads it from App Store Connect when you open the Store page, at most every six
hours; **Check again** reads it now.

**Competitors.** Apps you follow on the App Store, and in the desktop app on Google Play, with their screenshots, rating, version and price in each country, next to your own screenshots. See [Competitors](#competitors) below.

**Charts.** The top 100 apps on the App Store and the top 200 on Google Play, in any country and category, in
the free, paid and grossing charts. Pick the store, the country, the category and the chart at the
top. Each app shows how many places it moved since Growth last read the chart on an earlier day,
and New when it wasn't in the chart then. Apps that dropped out are listed under the chart. Your app
and the apps you follow on Competitors are marked. **Your app** on the right shows your app's place
in this chart and in its own charts: its category, and All games or All apps over it, in the free
or paid chart its price puts it in, and in the grossing chart. Growth works those out from the App
Store, or from the category on your app's Google Play page, in any language. **Follow this chart** to have Growth check a chart once a
day and keep a record of your app's place in it. You can follow 12 charts. **Your place over time**
draws that record. App Store charts work in the web version too. Google Play charts need the desktop
app. Growth checks your charts and the charts you follow once a day while the app is open, and the
stores keep no past charts, so **Remove the data** keeps the record.

**Countries.** Every country with its times seen, page visits, download rate, downloads and earnings, and the main language of the App Store in that country. For a Google Play app, the table has no times seen and no earnings. Growth takes the main language from its own list, not from Apple. People whose phone is set to another App Store language see the App Store in their phone's language instead. When your store page does not have the main language of a country, **Translate screenshots** opens your project's languages with the missing language ticked.

**Timeline.** Everything that happened to your app, on one chart: new versions and screenshot uploads, which Growth adds by itself, store page changes, and events you add yourself, such as an ad campaign or a price change. A screenshot upload shows the project the screenshots came from. Each event shows what your numbers did around the event.

**Reports.** A weekly, monthly or yearly report. The report compares your numbers with the period before, and shows your top countries, how people found your app, your reviews and your events. The newest yearly report covers the year so far, next to the same days of the year before. Reports for older years come after the newest yearly report. Growth only compares a number when Growth has the number for the whole period before, and the report names the numbers Growth could not compare. With an AI set up, **Write summary** adds a few sentences about what changed and what to do next. Save the report as PDF, Markdown or text, or copy the report.

**Ask AI.** Where Growth opens before you add a key. The assistant sets Growth up for you (see Set up Growth with Ask AI), and answers questions about your numbers. The AI you chose answers from the data on your computer. If you use the Claude Code or Codex agent, **Ask the agent** sends the question to the agent instead. The agent can then change your screenshots in the same chat.

## Ratings and reviews

### Ratings

Your star rating over time, your new ratings, and the rating in every country. Pick a country at the top, or click a country in the table.

- **All ratings** shows your average rating and how many ratings you have, day by day. Click **Compare with** to draw the apps you follow on Competitors beside yours, up to 3 at a time.
- **New ratings** shows the ratings people gave each day, week or month, split by stars. A grey part is new ratings whose stars Growth can't tell.
- **Written reviews** shows the reviews with text, split by stars. The stores send every written review, so this chart goes back to your first review.

The App Store and Google Play don't keep a history of your rating. They only say what your rating is now. So Growth keeps its own record, from the first day it reads your ratings, and each refresh adds a day. New ratings are the difference between two days. Growth needs two days to show new ratings, and a day Growth didn't refresh adds its new ratings to the next day it did.

Where the numbers come from:

- **App Store:** Apple says how many ratings your app has in each country and their average, but not how many ratings have each number of stars. Growth works out the average of the new ratings from the two averages, except when an app has many ratings and only a few new ones: Apple rounds the average, and the rounding is then bigger than the change. **Ratings by stars** shows the stars of your written reviews instead.
- **Google Play:** your monthly report files give your average rating for every day, and the average of the ratings people gave that day. The files don't say how many ratings there are. The desktop app reads your Google Play page in your 3 busiest countries twice a day. Each country's page shows that country's average and mix of stars, but the number of ratings is the whole app's, the same on every page. So Growth counts new ratings for the whole app only, with **All countries** picked, and can't tell their stars. Two countries' pages can show slightly different totals at the same moment, so Growth counts new ratings from one country's page at a time, and only the ratings past the highest total any page has shown. **Ratings by stars** shows one country's page.

**Ratings goal.** Type the average you want the store to show and the number of days, and Growth says
how many five-star ratings that takes and how fast they need to come. The store shows the average
with one decimal, so showing 4.5 means reaching 4.45. Growth counts every new rating as five stars,
so the answer is the fewest it can take. With **All countries** picked, it works on your ratings in
every country together, while each country's page shows its own average; pick a country for that
country's page. On Google Play the card says why it can't count: Google Play gives recent ratings
more weight in its average, and every country's page shows the whole app's number of ratings, so no
number of ratings goes with the average a page shows.

#### App health

Under the ratings chart, on the same days, Growth shows how often your app crashes and freezes, and how many written reviews mention crashing or freezing. Point at a day on either chart to see both. Each store's numbers keep their own meaning:

- **App Store:** crashes for every 1,000 sessions, from App Analytics. Apple counts only people who share analytics with developers, and sends crash numbers only for days when at least five of them had a crash. So a small app can have no crash numbers at all, and a day without numbers isn't a day without crashes. When Apple sent crash numbers for only some of a version's days, Growth says so ("on 6 of 15 days"), and doesn't compare that version with others. Freezes are Xcode's hang rate for your newest versions: how long the app froze for each hour it was used, on a typical iPhone.
- **Google Play:** the share of people who had a crash, or a freeze of the app, while they used it, from Android vitals. Google's lines are 1.09% for crashes and 0.47% for freezes. Above them, Google Play can show your app to fewer people. The chart draws the lines when your numbers come near them.

The numbers cover every country, even when you pick one country at the top.

When a version crashes or freezes clearly more or less than the version before it, a sentence above the chart says so, with the rates of both versions, the reviews that mention crashes since that version came out, and how your rating changed since then. **Show on the charts** shades the version's days on every chart, and **Read the reviews** opens those reviews. Growth says a version came with more crashes only when both versions have enough sessions or users to compare: 200 sessions on the App Store, 200 people across the days on Google Play.

**Versions** lists every version, newest first: its dates, its new ratings (App Store) or written reviews (Google Play), its crash rate and how it compares with the version before, its freezes, and how many reviews mention crashes. Newest means the highest version number on the App Store, and the highest build number on Google Play. Click a version to shade its days on the charts.

- **Dates:** **Released** is the day the App Store put the version out, for versions Growth saw come out. **Seen** is the first and the last day the store counted people using a version. Google Play doesn't say when a build came out, so its versions show **Seen**.
- **Google Play names:** Android vitals count builds, not versions. Each written review says both its build and its version, so Growth names a build after its reviews, and a build nobody reviewed shows as **Build 205**. When you gave the release its own name in Play Console, such as "New help form", that name shows under the version.

If Ratings has no ratings yet, it still says where the crash numbers stand, with the button that fixes their setup.

### Reviews

Every written review, with the ones that still need you first. On the App Store, the first refresh reads your newest 5,000 reviews. Each refresh after that reads every review from two weeks before the newest one Growth has, however many that is, so new replies and changed stars show up too.

- **To do** has the reviews without a reply. **Replied** has the ones you answered, also replies Apple is still checking. **Done** has the reviews you marked done because they need no answer. **All reviews** has every review.
- With more than one app, click **Every app** to see the reviews of all your apps in one list, from the App Store and Google Play. Each reply goes to the right store.
- Filter the reviews by stars, country (or language on Google Play), version, tag, topic and date, or search the text of the reviews and your replies. **Stars changed** shows only the reviews whose stars changed.
- Click **Tag** on a review to add your own labels, such as Bug or Feature request. Tags are the same for all your apps.
- Click **Done** on a review that needs no answer. It leaves To do. **Back to To do** puts it back.
- Tick reviews to tag them, mark them done or export them together.
- **Export CSV** saves the reviews on the list as a spreadsheet file, with the stars, the text, your reply, the tags and the topics.

To answer a review, click **Reply**. With an AI set up, **Suggest a reply** writes a draft in the reviewer's language, from the review, your app's description and the style of your earlier replies. Pick how the reply sounds: friendly, formal or short. **Templates** fills in a reply you saved before. Growth sends nothing until you click **Send reply**. Apple checks every reply before the reply shows under the review.

People can change their stars at any time, and many do after a reply. When a refresh finds new stars on a review, the review says so, for example **Changed from 2 to 4 stars after your reply**.

Keys: **J** and **K** move between reviews. **R** opens the reply box. **E** marks a review done. **X** ticks a review. **/** jumps to the search.

On Google Play, a review shows the reviewer's language instead of the country, and you filter the reviews by language. A reply can have up to 350 characters, and Google Play shows the reply right away. Google lets you delete a reply only in Play Console, so Growth has no **Delete** button for Google Play replies. To change a reply, click **Edit**.

### Review summary

What people like, what they dislike and what they ask for, in your app or in an app you follow on Competitors. Pick the app, the country, how far back and which stars, then click **Write summary**. The summary needs an AI (see Which AI Growth uses).

The AI reads the newest reviews, up to 200, and sorts them into themes. Growth then counts the reviews in each theme and shows two of them in the reviewers' own words, so every count is a count of real reviews. Which reviews fit a theme is the AI's call: open a theme to read the reviews behind it. For your own app, **Open the reviews in Reviews** shows them in the inbox.

For your app, the summary also suggests **Lines for your screenshots** from what people like. For an app you follow, it lists **What people miss** in that app, which your screenshots could show if your app has it. Growth keeps your last 12 summaries for each app, so you can compare a new summary with the one before.

To get a summary without asking each time, pick **Every week** or **Every month** under **Write a summary on its own**. While the desktop app is open, Growth then writes a summary of the last 7 days (or 30 days) of reviews when the last one is a week (or a month) old, and a message tells you it's ready. Each summary is one request to the AI you picked under Setup.

### Competitor reviews

What people say about the apps you follow on Competitors, in each country you check. The screen shows the app's rating, its ratings by stars, and what people complain about in the 1 and 2 star reviews, next to your own app's complaints. **Summarize with AI** opens the review summary for that app.

- **App Store:** Apple shows anyone the newest 500 reviews of an app in each country. Growth reads 50 at a time, and **Show more** reads 50 more. Each read goes on until it reaches the reviews read before, also when that takes more pages than the last read, so a busy week leaves no gap. When a read ends early, the reviews it got so far are kept, and the next read fills in the reviews between them and the ones read before. The stars on the screen are those of the reviews Growth read.
- **Google Play:** Google doesn't let programs read all the reviews of other apps. An app's Google Play page shows 20 reviews that Google picks, some of them old. Growth keeps those 20 each time it checks your competitors.

### Replies

How you answer reviews, in the time you pick at the top: how many reviews got a reply, how long a reply took, how many reviews are waiting, and how many people changed their stars after your reply. Below are your **Reply templates** and your **Tags**, and the alerts for new reviews.

In a template, write `{name}` for the reviewer's name and `{app}` for your app's name. Growth fills them in when you use the template.

**Alerts for new reviews:** Growth looks for new reviews each time it refreshes your numbers, also while you work in the editor. A message tells you about every new review, or only about 1 and 2 star reviews, or about none. In the desktop app, Growth can also post new reviews to a Slack channel. In Slack, add the app Incoming Webhooks to your workspace, pick the channel, copy the Webhook URL and paste the URL under **Also post them to Slack**. **Send a test message** checks that the URL works.

## Keywords

Where your app shows up when people search its store, for the words you pick, in up to 5 countries, every day. For an App Store app, Keywords works in the desktop app and in the web version. For a Google Play app, Keywords works in the desktop app, which can read Google Play's search page. In the web version, and without a key, find your App Store app under **Which app is yours?** first. Your app is the same app you named under **Your app** on Competitors.

The tabs at the top: **Your keywords** (your ranks and ideas), **Look up** (any word before you track it), **Found for you** (words your app already ranks for), **Gaps** (your ranks against the apps you follow) and **After your changes** (how your ranks moved after a change went live).

**Add keywords.** The first time, Growth offers the words on your store page, or the words in your app's name. Pick the words, or type your own words with commas between them, and click **Track**. You can track 50 keywords.

**Import** tracks the keywords in a CSV, TSV or text file, such as a spreadsheet or another tool's export. Before anything changes, Growth shows what the file adds: the new keywords, the ones you track already and the ones that don't fit. When the first line names the columns, such as Keyword and Country, Growth reads those columns and says which ones it used. A first line that could be a search, such as "search" on its own, stays a keyword. Without names, Growth takes the first column with words in it, or with numbers when no other column has words, so "2048,US" tracks 2048 in the United States. A file of one line works the same way: its countries are read as countries and the rest of the line is keywords, so "2048,US,GB" tracks 2048 in both countries. "Global", "Worldwide", "All" or "Any" beside a country column means every country, so it adds no country. The preview names a column of them, with a button that tracks its words as keywords, so "photo editor,US,global,worldwide" can track three keywords in the United States. Anywhere else they are words like any other, so "photo editor,global,worldwide" tracks three keywords. A cell with "-", "n/a" or "none" is skipped. Columns of country codes, names or flags are read as countries, except codes in small letters such as "ai" or "id", which could be keywords too. The preview says how Growth read those columns, and a button reads them the other way. It also names any column Growth left out, such as a rank, with a button that reads it as keywords too. A column of nothing but "Global" in a table without countries is named the same way. In a table each cell is one keyword, commas and all, while in a list of words commas split a line into keywords, unless the line is in quotes. Growth works out from the first lines whether a comma, a tab, a semicolon or a bar separates the columns, and one inside quotes doesn't count, so `US;"photo, editor"` is a table of two columns. A keyword in quotes can run over two lines and stays one keyword. A country column adds those countries to the ones Growth checks, up to 5, and you can untick that. The keywords and the countries are saved together, so if the save fails nothing changes, and the preview says so. Growth checks every keyword in every country on your list, so a country in the file isn't kept with its keyword. A keyword longer than 60 characters is left out, not cut short, and Growth says which line it's on. Save an Excel or Numbers file as CSV first. A file from **Export CSV** reads back in whole, with the keywords Growth hasn't checked yet.

**Your rank.** Growth searches the store for each keyword in each country once a day while the app's main window is open, and keeps your rank for each day it checks. Rank 1 is the first app people see. **Not found** means your app isn't among the apps the search lists. Click **Check now** to search again right away. **Stop** ends a check and keeps the ranks it found, and the time above the tabs says when they came in. After a Stop, Growth doesn't check that list on its own for an hour in any window, also when you open Keywords again. **Check now** still checks. While another window checks, **Check now** waits for that check to finish and says so, and **Stop** ends the wait. When the other check is done, the line says **Starting the check** until the first search goes out.

- At the top, **Visibility** is one number from 0 to 100 for how much your app shows up across your keywords. A first place in every keyword is 100. Each keyword counts as much as people search it, and a place counts less the further down it is. Keywords that are another app's name are left out. Beside it, Growth counts your keywords in the top 10, in the top 50, found anywhere and not found, and compares each count with a week ago.
- With apps followed on Competitors, **Share of voice** shows your visibility next to theirs, over the same keywords, as parts of the total. Every app is listed under the bar from the start, with "not checked yet" until a check finds out where it ranks, so nothing below moves when a check ends. Until one keyword has been checked for every app the bar is empty and says "nothing to compare yet", and when none of the apps ranks for any of those keywords each says "not found". An app with a small part of the total says "under 1%", not 0%.
- The table shows each keyword's rank, how far the rank moved, its popularity and difficulty, the last 30 days as a small line, the app people see first, and the rank of each app you follow on Competitors. For a Google Play app, **Installs from search** shows the installs from people who searched the keyword, in the newest month Google's reports name it.
- **Day**, **Week** and **Month** compare with a check from 1 to 3 days, 7 to 10 days, or 30 to 37 days before the latest one. Point at a change to see the day it compares with. Without a check in that time, there's no change to show.
- Show only the keywords in the **Top 10**, the keywords that **Moved**, the keywords **Not found**, or the keywords **Not on your store page**.
- With more than one country, pick the country above the summary.

**How popular a keyword is, and how hard.** Each keyword gets four scores:

- **Popularity**, from 1 to 100: how much people search the keyword, compared with other words. It isn't a number of searches. Growth estimates it, and the number has a ~ in front. The estimate comes from how early the store suggests the word while people type it (a word people search a lot comes up after a letter or two), how many longer searches start with it, and how big the apps that rank for it are. In the desktop app Growth reads the store's suggestions once a week for each keyword. The web version can't read them, so it estimates from the search alone, and the estimate is rougher. Apple's suggestions can be read in 115 countries. Point at a number to see what Growth based it on. The estimate is Growth's own, not Apple's number, and for one word the two can be far apart. For an App Store app, connect Apple Ads to see Apple's own score instead (see below). Google publishes no popularity for Google Play, so there the estimate is all there is.
- **Difficulty**, from 1 to 100: how hard it is to get into the first 10. Mostly how big those apps are (their ratings on the App Store, their installs on Google Play), and partly how many of them have the keyword in their name. When the store shows the size of none of them, difficulty and opportunity say **Not known** rather than guess. When no app ranks for the keyword at all, difficulty says **None** and opportunity **Not known**, in Look up too, and the keyword goes last when you sort by difficulty.
- **Opportunity**: high when many people search the keyword and its first 10 are easy to join, low when few people search it or the first 10 are hard to join.
- **Movement**: how much the first 10 apps change from day to day. Ranks move more where the results move a lot. It shows after 4 checks in a row.

Growth also says what kind of search a keyword is: **Your brand** (your app's name), **Another app's brand** (the name of another big app: people who search it mostly want that app, so it's left out of your visibility), or a general search. In the list, a brand keyword has that app's icon beside it: point at the icon to read which kind it is. If Growth guessed wrong, change it under **Kind of search** when you click the keyword.

**Apple's own popularity.** For an App Store app, in the desktop app, connect Apple Ads to see Apple's own popularity for each keyword instead of Growth's estimate. Apple Ads gives each keyword a score from 1 to 100 in each country, and 100 is the word people search most in that country. The score compares words with each other. It isn't a number of searches. Apple Ads gives a new score each week, for the week from Sunday to Saturday. Growth only reads the scores. Growth never makes ads and never spends money.

- To connect, click **Connect Apple Ads** on Keywords or under Setup, then click **Make a key** and **Copy public key**. In Apple Ads, go to Account Settings, then API, paste the public key and click Save. Apple Ads then shows a clientId, a teamId and a keyId. Paste the three lines in Growth and click **Connect**. The private half of the key stays on your computer. If you made a key with OpenSSL before, click **I have a key already** instead.
- Apple Ads shows API only to a user with an API role. An admin of your Apple Ads account can invite you, or another Apple Account of yours, under Account Settings, then User Management. The API Account Read Only role is enough for Growth.
- The **Popularity** column then shows Apple's score with solid bars and no ~. For a keyword Apple Ads doesn't list, Growth's estimate stays, held at 15 at most, and its tooltip says Apple Ads lists no score: Apple Ads only lists words with at least 500 searches in the week, so a word it leaves out is searched little. Before the keyword's first check there is nothing to estimate from, and the column says **No score**.
- Click a keyword to see its score, and how much the score moved in about a month. **Popularity** shows the score week by week.
- **Map** puts your keywords on one chart, with Apple Ads or without it. Higher up, the keyword is searched more. Further left, the app with the fewest ratings in the top 10 has fewer ratings. The dashed line is your app's number of ratings, so for a keyword left of the line, an app with no more ratings than yours made the top 10. The color of each dot is your rank now. Popular keywords left of the line are your best chances. Click a dot to see the keyword up close. A keyword goes on the map once it has a popularity and every other app in its top 10 shows its ratings. For a Google Play app, the map runs from an easy top 10 on the left to a hard one on the right, since Google Play's search shows no number of ratings. The keywords that aren't on the map are listed under it, with the reason.
- Growth asks Apple Ads again only for scores more than a day old, normally with one request for all your keywords in a country. The ideas on screen are asked about the same way. When Apple Ads gives no answer for a country, the table says why, and **Check now** asks again.

**One keyword up close.** Click a keyword. Its scores show at the top. **Rank over time** draws one point for each day Growth checked, with the apps you follow beside yours, and marks your new versions, new screenshots and store page changes. **Search results** shows the first 10 apps people see for the keyword, with the first three screenshots of the first three apps. Click **Follow** to follow one of the apps on Competitors. When every app in the top 10 shows its ratings, Growth also says how many ratings the app with the fewest has, next to the number of ratings your app has. **Why they rank** shows, for your app and each app you follow that the search lists, which fields the store searches have the keyword: all of it, every word, some words or none. On the App Store those are the name, the subtitle and, for your app only, your keywords, since other apps' keywords are private. On Google Play they are the title, the short description and the full description. Growth reads the other apps' subtitles from their App Store pages in the desktop app (see Competitors). The words on screenshots show apart: Apple hasn't said it searches them.

**Your store page.** The App Store finds your app by the words in its name, subtitle and keywords, and puts single words from the three fields together. For each keyword, Growth says if the words are on the store page that people in that country read. When a word is missing, **Add to keywords** adds the word at the end of your keywords as a change on **Store page**. Nothing changes in App Store Connect until you apply the change on Store page. For a Google Play app, Growth checks the title, the short description and the full description, and **Open Store page** takes you there to add a missing word.

On **Store page**, each keyword under your keywords that you track shows its rank in one country whose shoppers read that language. A keyword you don't track yet has a dashed line around it, and **Track** tracks it. Two checks on Store page come from Keywords:

- Keywords you track that aren't on your store page. **Fix** adds the missing words to your keywords, as many words as fit in 100 characters.
- Keywords on your store page that search didn't find your app for in any of Growth's last 7 checks, when the last check is recent. **Find other keywords** opens Keywords.

In the desktop app on a Mac, Growth also says if the keyword's words are on your own screenshots, from the words it reads on them (see Competitors).

**Look up.** Look up any word in any country before you track it. Growth searches the store and shows the first 50 apps, your app's rank, the word's popularity, difficulty and opportunity, and in the desktop app the longer searches the store suggests when people type the word. Click a longer search to look it up too, and click **Track** to track the word. Look the same word up again later, and Growth says what moved since: your rank, the scores, and the apps that came into or left the first 10. Growth keeps the last 5 look-ups of each word, under **Looked up lately**.

**Ideas.** Words worth a look, in these lists:

- **Top apps**: the words the first apps for your keywords put in their names, and how many of those apps use each word.
- **Your store page**: the words on your store page that you don't track yet.
- **App Store suggests** or **Google Play suggests**: the longer searches the store offers when people type your keywords, read in the desktop app once a week.
- **A to z**, in the desktop app, also before you track a keyword: type a word and click **Look a to z**. Growth types the word into the store's search, then the word and a space, then the word and each letter from a to z, and lists everything the store suggests, the ones it put highest first. Growth waits a moment between questions, so a look takes half a minute to a minute, and it keeps each answer for a week. **Stop** ends a look at once and keeps what it found. Tracking an idea from the list keeps A to z open. A word in Cyrillic goes through the alphabet of the country on screen: Ukrainian, Belarusian, Bulgarian or Kazakh in those countries, Russian everywhere else. A Greek word goes through the Greek alphabet. For Chinese, Japanese, Korean and other scripts with too many letters, Growth types only the word and the word with a space.
- **Searches that found you**, for a Google Play app: the searches that brought people to your store listing in the last 3 months, from Google's monthly reports, with the installs they brought. Google names a search only for the visits it files under Google Play search, and only the searches enough people made, so a small app may see none.
- **Your words**: phrases the words on your store page make, including pairs of words from two fields, which the App Store matches too.
- **Reviews**: phrases people repeat in reviews of 3 stars or fewer, of your app and the apps you follow, in the country on screen. Each says whose reviews it comes from.
- **Seasonal**: searches that come back every year around events the country keeps, like Christmas, Black Friday, back to school, Ramadan or Mother's Day, in the country's store language, from 3 weeks before each event to its end. A new keyword needs a new version and App Review takes days, so add seasonal keywords early. Ramadan's dates follow the moon and can be a day out.
- **Competitors**: the words in the names of the apps you follow.
- **AI**: words the AI you set up thinks people search for. The AI only suggests words. Growth never shows a number the AI wrote.

You can click **Check** to search the store for an idea and see where your app is for that word before you track it, or **Check all** to check every idea in the list that isn't checked yet. **Within reach** means an app with no more ratings than your app is in the top 10 for that word. **Crowded** means the top 10 is full and every app there has more ratings than your app. A word with fewer than 10 apps, or with an app that doesn't show its ratings, gets neither. Google Play's search shows no rating counts, so Google Play ideas get neither.

With Apple Ads connected, each idea shows its popularity, and the ideas come best chance first: first the words your app can rank for (your app is in the top 10 already, or the word is within reach), then the words Growth can't judge yet, such as the ones you haven't checked, then the crowded words. In each group, the words people search most come first.

**Found for you.** Once a week, Growth looks for phrases your app already ranks for that you don't track yet. It tries words from your store page and pairs of them, what the App Store or Google Play suggests as your keywords are typed (in the desktop app), phrases people repeat in reviews of 3 stars or fewer, and words in the names of the apps you follow. Each phrase is one search, and Growth uses at most 30 searches a week in each country. **Ranks** lists the phrases search found your app for, with the rank and the app that comes first. Click **Track** to track a phrase, or the cross to dismiss it. Growth never looks a dismissed phrase up again, and **Dismissed** lists the recent ones so you can bring one back. **Look now** uses the week's searches left in the country on screen. **Stop** ends a look and keeps the phrases found so far, and Growth doesn't look on its own for that list for an hour, in any window. Growth looks up a phrase found before again after 4 weeks.

**Gaps.** How your ranks compare with the apps you follow, from the same daily checks. **Only competitors rank** lists the keywords where an app you follow is in the top 30 and your app is below 100 or not found. **Competitors ahead**: your app is found, and an app you follow ranks higher. **You're ahead**: your app ranks above every app you follow that search found. **No one ranks**: neither your app nor any app you follow is found. A keyword can be in more than one list. Pick an app under **Every app you follow** to compare with that app alone. **Export CSV** saves the list with every app's rank. An app you started following after the latest check has no rank for that day, which Growth never counts as not found.

**After your changes.** For each new version, new screenshots, store page change, price change or in-app event, how your keywords moved 7, 14 and 28 days after the change went live. New screenshots and store page text count from the day their version came out. Growth compares each keyword's last check in the week before the change with its first check on or after the 7th, 14th and 28th day, up to 3 days later. Each column shows the middle move of the keywords found both times, how many went up and down, how many search found or lost, and your visibility before and after when popularity is known. When another change went live in the same days, the column says so, because the numbers cover both. Other things move ranks too, like a competitor's update, so this shows what moved after a change, not what the change did. Without a check in the week before a change, Growth can't measure it, and the change says so.

**How Growth reads your rank.** Growth reads Apple's public App Store search, which needs no key. That is not the App Store app on an iPhone, and the App Store app can put apps in a different order. On 15 November 2026 we compared Apple's public search with the search on the App Store website, for 18 searches in 8 countries. The first app was the same in all 18 searches. Of the first 10 apps on the website (180 places in all), 108 were at the same place in Apple's public search, 170 were within two places, and one was 30 places off. The App Store app itself wasn't compared. Ads aren't counted. Apple's servers can answer with a copy from up to a day earlier, so a change can show up a day late.

Growth checks only while the app's main window is open, so a day without a check has no rank, and Growth never counts that day as a miss. Apple asks for about 20 searches a minute. 50 keywords in 5 countries take about 13 minutes, and Growth searches in the background while you work.

On Google Play, Growth reads the search page Google Play shows on the web, the way a web browser does. It lists 11 to 50 apps depending on the country (30 in the United States and Germany, 50 in Brazil, 14 in Japan when we looked), so an app further down shows as **Not found**. Ads aren't counted. A page is about 1.3 MB, so Growth waits 2 seconds between pages, and 50 keywords in 5 countries take about 9 minutes. If Google changes how the page is built, Growth can't find the apps and says so, rather than showing them as not found.

**Remove the data** under Setup keeps your keywords and their past ranks: no store keeps past ranks.

## Competitors

Follow up to 10 apps on the App Store, and in the desktop app on Google Play too. Under **Follow an app**, type the name of an App Store app, or paste the link of an app on the App Store or on Google Play, then click **Follow**. To stop following an app, click the cross on the app.

Growth reads App Store apps from Apple's public App Store lookup, the same lookup the screenshot import uses. The lookup needs no key and no account, so Competitors works in the web version too. Growth reads a Google Play app from the app's public page on Google Play, the page anyone sees in a web browser. Google does not let programs search Google Play, so a Google Play app needs its link. Only the desktop app can read Google Play pages, so in the web version Competitors follows App Store apps only.

**Screenshots in a country.** Pick a country at the top. **Search results** shows the first three screenshots of every app, the way store search shows the apps. **All screenshots** shows every screenshot. Switch between **iPhone** and **iPad** at the top. With a Google Play app in the list, the switch says **Phone** and **Tablet**. Google Play shows the screenshots for every device in one list, so a Google Play app shows all its screenshots under **Phone**. Your own screenshots come first:

- With an App Store app in Growth, Growth looks up your app together with the apps you follow.
- With a Google Play app in Growth, Growth reads your app's Google Play page together with the apps you follow. Until the first check, your phone screenshots come from your Google Play key.
- In the web version, and without a key, name your app under **Your app**. In the desktop app, your app can be on the App Store or on Google Play.
- The project open in the editor shows as **Open project**, in the language on screen in the editor. So you can see your new screenshots next to the competitors' screenshots before you upload the new screenshots. Growth draws up to 6 3D frames in 3D, as the store preview in the editor does, and draws the rest flat.

**In each country.** A table with every country you check and every app: the rating and the number of ratings, the price, the version, or the number of screenshots. Some Google Play pages show no version number, so for those apps Growth shows the day of the last update instead. Google Play gives each country its own rating. **Own set** marks a country where an app shows other screenshots than in the first country of your list. Click a country to see the screenshots in that country.

**Countries to check.** A new list starts with your busiest countries, then the big App Store countries. You can check up to 20 countries. Each country is one look at the App Store, and Apple allows about 20 looks a minute. So a check of 8 countries takes about half a minute. Each Google Play app adds one look at Google Play in each country, and Growth waits 2 seconds between two Google Play pages. When you follow an app on a list that Growth checked in the last 12 hours, Growth looks up only the new app.

**What changed.** Growth checks the apps you follow twice a day while the editor is open, in the desktop app and in the web version. Growth compares each check with the check before. Growth lists new screenshots, new versions with what is new in each version, new names, new icons and new prices. For a Google Play app whose page shows no version number, Growth lists a new update day with what is new in the update. When an app you follow changes its screenshots, a message tells you, and the Growth button shows the number of new screenshot changes. Click **Compare** in the message, or **Show before and after** on the change, to see the old and the new screenshots. **Compare with yours** shows the new screenshots next to your screenshots. Click **Check now** to check right away. **Stop** ends a check and keeps every answer that came in before it, also the App Store's answer for a country whose Google Play page was still loading. After a Stop, Growth doesn't check those apps on its own for an hour in any window, also when you open Competitors again. **Check now** still checks. While another window checks, **Check now** waits for that check to finish and says so, and **Stop** ends the wait. When the other check is done, the line says **Starting the check** until the first store is asked.

**What the App Store page shows.** In the desktop app, Growth also opens the App Store's web page of your app and of each App Store app you follow. The page shows what Apple's lookup leaves out: the subtitle, the **Editors' Choice** badge, the app's place in its category's chart (such as **#18 in Family**), the stories on the App Store that feature the app, and its in-app events. Each app shows its subtitle under its name, and its badges under its rating. Growth reads each page in the first country of your list once a day, and in the countries you track on **Keywords** once a week. Each page is about 0.8 MB, so Growth reads at most 40 pages in one check, and the rest in the next check.

A new subtitle, a new in-app event, an event that ended, a new story about the app and the Editors' Choice badge coming or going show under **What changed**. A new description shows there too, on the App Store and on Google Play, and on Google Play a new short description. Click **Show before and after** to see the old and the new text.

**Pages that recommend your app.** Under **You Might Also Like**, each App Store page lists up to 10 other apps. On the right, Growth says on how many of the pages of the apps you follow the App Store lists your app, at which place, and since when. **Not listed** says when the page listed your app last. Growth reads the pages in the first country of your list, so the counts are about the apps you follow and that country, never the whole App Store.

**The words on screenshots.** On a Mac, the desktop app reads the big words on each screenshot, the caption, with the Mac's own text recognition, and shows them under the screenshot. The desktop app on Windows or Linux doesn't read them. Growth reads the screenshots of the first country of your list. Nothing but the screenshots themselves is downloaded, and nothing leaves your computer. When an app you follow puts up new screenshots with other words, **What changed** says so, and **Show the words before and after** lists the words of each screenshot. Growth keeps only big text: the words inside the phone's screen are left out. Event art or a logo drawn as large as a caption can be read as one. Apple has not said that it searches the words on screenshots, so Keywords shows them beside your store page, never as part of it.

In the web version, and on Windows and Linux, Competitors reads no App Store pages and no words on screenshots, and says so.

Apple's servers can answer with a copy from up to a day earlier, so Growth can see a change up to a day late. A copy from before a change can also answer after the change. So Growth skips an answer about an older version, and counts a new price only after two checks show the new price. Growth cannot check while the app or the web page is closed.

When the App Store or Google Play does not answer in some countries, Competitors says so, and Growth asks that store again about an hour later.

Google has no public service for Google Play pages, so Growth reads the pages the way a web browser does. If Google changes how the pages are built, Growth may not find the screenshots, the name or the icon. Then Growth says that Growth could not read the Google Play pages, and still checks the App Store apps. Other changes to the pages can leave a detail such as the rating empty without a message. A developer can test other screenshots with a store listing experiment on Google Play. Growth may then see one set in one check and the other set in the next check, and report a change each time.

## How Growth checks if new screenshots worked

When you upload screenshots to App Store Connect from Open Screenshot Generator, Growth saves the day, the version the screenshots went to and the project the screenshots came from.

New screenshots are not in the App Store until the version with the new screenshots is released. So Growth waits for the release. Then Growth compares your **download rate** (how many of the people who saw your app downloaded your app) in the 14 days before the release with the 14 days after the release. Growth leaves out the release day itself, because half of the release day is before the release and half is after.

With only a few hundred visitors, the download rate goes up and down by chance. So Growth checks if a change is real or just luck. Growth gives no result in the first 7 days after the release. Until all 14 days are in, Growth only says up or down when Growth is at least 99% sure, because Growth checks again every day, and a lucky day could otherwise look like a real change. After 14 days, 90% sure is enough. Until Growth is sure, Growth says how many days are left. Without App Analytics, Growth compares downloads per day instead.

Growth compares the weeks before and after the release. Growth does not run a controlled test. An App Store feature, a sale, a holiday or a store page change in the same weeks can change the same numbers. So Growth lists all other events on the timeline from the same weeks next to the result, and never says the screenshots caused the change. For a controlled test, use product page optimization in App Store Connect. Product page optimization shows two sets of screenshots to different people at the same time.

### On Google Play

When you upload screenshots to Google Play from Open Screenshot Generator, Growth saves the day and the project the screenshots came from. On Google Play, new screenshots do not wait for a new version of the app: Google checks the new screenshots, often in a few days and sometimes in a week, and then shows the new screenshots. Google does not tell apps when the new screenshots went live. So Growth counts from the upload day. If Google took longer, set **Day the new screenshots went live** on the Overview, and Growth counts from that day instead.

Sometimes Google Play does not send new screenshots for review on its own, for example after Google rejected an earlier change. Then the new screenshots wait in Play Console until you send the changes for review. The Overview says **Not on Google Play yet**, and Growth waits until you set the day the new screenshots went live. With managed publishing in Play Console, set the day you published the changes.

On Google Play, the download rate is how many of the people who opened your store page then installed your app. Google calls the download rate the store listing conversion rate. For a controlled test on Google Play, use a store listing experiment in Play Console.

## The AI agents

The Claude Code and Codex agents in the desktop app can read the same numbers, for the App Store and for Google Play, with nine tools: `get_store_overview`, `get_store_metrics`, `list_store_reviews`, `list_store_insights`, `get_store_listing`, `list_store_events`, `list_store_keywords`, `list_store_competitors` and `list_store_charts`. `list_store_keywords` gives the ranks from Keywords with each keyword's popularity, difficulty, opportunity and kind, and your visibility and share of voice. `list_store_competitors` gives what Competitors saw of the apps you follow, and `list_store_charts` your places in the top charts and the charts you follow. `get_store_overview` and **Ask AI** see your best ranks and biggest moves in each country too. The agents can only read, and they never ask the App Store or Apple Ads themselves: they read what Growth's own checks saved. You always send replies and store page changes yourself, from Growth, and you choose the keywords to track.

Other AI tools connected to the app cannot see your store numbers, because the numbers include your sales. To let other AI tools see your numbers, go to **Setup** and turn on **Let external AI tools see your store numbers**.
