# App Store header and search art

With iOS 27, Apple added two new pieces of art to every app's page on the App Store.

The **header** is a wide banner across the top of your app's page, above its icon and name.

The **search result** art shows under your app when someone finds it in App Store search, where the first three screenshots used to be.

You can also make one **universal** image that Apple uses in both places.

Both are optional. If you don't add them, the App Store shows your screenshots as before. The new art shows on iPhones and iPads with iOS 27 or iPadOS 27 and later.

## Make the art

1. Open the project with your App Store screenshots.
2. In the toolbar, click the **+** button at the far left (or just rest your mouse on it), then pick **App Store header and search art**. While your project has no header or search art, the store listing preview has a button for it too.
3. Check the **App name** box at the top. It's filled in from your project's name, so change it if your app is called something else on the App Store. If the box is empty, type your app's name.
4. Pick a design for the header and one for the search result. Every design is made from your own project: its colours, fonts, headline and screenshots. Turn on **Show what an iPhone shows** to see what an iPhone cuts off: a strip down each side of a header, and nothing of the search art. To make a single image for both places, click **One universal image** instead. An iPhone cuts some off all four sides of that one.
5. Click **Add 2 artboards** (or **Add 1 artboard** for a universal image).

The art appears at the start of your canvas as new artboards (the frames you design on), already at the size Apple asks for. You can edit them like any other artboard: change the words, move things around, swap a screenshot. Changing the canvas size later changes only your screenshots. The art keeps Apple's size.

Want to test two versions on the App Store? Add the art a second time, or duplicate an artboard and change it. Every version exports, and none replaces another.

### From the sidebar

The **Header** tab in the left sidebar, next to **Previews**, shows all the designs at once, made from your project. Type your app's name at the top of the tab, then:

- click a design to add it at the start of your canvas, or
- drag it onto the canvas to put it right after the artboard you drop it on. On a phone or tablet, hold your finger on a design for a moment, then drag it. Changed your mind? Let go anywhere outside the canvas and nothing is added.

The tab adds one design at a time. To add a header and a search result together, use the toolbar's **+** button instead.

### What goes on a design

- **The headline** comes from your first screenshot that has one, out of the first five. If it's made of several pieces of text, for example one word in another colour, the design joins them into one. Badges, ratings, prices and the words inside your app's screens are left out.
- **The screens** come from your screenshots, in the same order. The **Showcase** header sets up to five of them in a row. A phone with nothing in it is skipped, and the example screens that come with a template go after screenshots of your app.
- **The colours** are the ones your headline and background already have. If a word would be almost the same colour as the background, the design picks a colour that shows.

## Keep your words inside the green box, and fill the blue one

Different iPhones and iPads cut off different parts of the art. Two guides on the canvas show what stays.

- The **green dashed box** marks the part every device shows. Apple calls it the safe area. Keep your words and logo inside it.
- The **blue dashed line**, labelled **Shown on an iPhone**, marks what an iPhone shows. That is much more than the green box: the whole header from top to bottom and most of its width, and all of the search art. A universal image loses some on every side, so the line runs further in.
- Between the two, the art is lightly shaded. An iPhone shows it, but other devices can cut it off, so use it for your screens, colour and pictures, not for words.
- Outside the blue line the art is shaded darker. An iPhone cuts that part off.
- On the header, two **dashed circles** at the top corners mark where the iPhone puts its back and share buttons. Anything under them is covered.

The green box is small. If everything sits inside it, your art looks small on an iPhone, with empty space all around. The designs the app makes keep the words inside the green box and let the screens reach out of it, so the art fills the phone.

A long app name goes onto two or three lines. A second line under the name or the headline is left out when it has no room at a size you can read on a phone. Your app name and your headline are always there. If one of them can't fit at a readable size, the design makes it smaller. When that leaves it too small to read on a phone, the check tells you.

These guides never show up in the exported art. To hide them, turn off **Show the safe area** in the check list (see below), or in **Settings**.

## Art you made before

The first designs kept everything inside the green box, so they look small on an iPhone, with empty space around them. If your project has art like that, its label says **to check**, and the list under it says **Looks small on an iPhone**.

To fix it, click the label, then **Rebuild design**. The app sets the same design out again to fill the phone:

- Your words stay as you wrote them, in your colours and fonts, in every language, with any outline or gradient you gave them, and in their groups. A font, style, size or gradient you gave one language stays too, also while that language has the line switched off, made smaller if the words would not fit. Only a colour or gradient the label says is hard to read changes, to one you can read, also in a language where you hid the card under the words. Words you made see-through stay see-through, in a colour that still shows. If no colour would show through, they stay as you made them. Words on a card or ring of yours are judged on its colour, and in a ring's hole on what shows through it. When part of the words is on a card of yours and the rest on the background, and no colour reads on both, they get the colour that reads on most of them, and the label still names them so you can move the card. Words on a picture or a phone, all or partly, keep their colour unless another colour would surely be easier to read, whatever the picture shows there, as on a picture you faded almost away or one under a shape you can barely see through. When a line gets a new colour, a language whose words lie where that colour would be harder to read, like a short translation that sits only on a dark picture, keeps the colour it had. If a second line has no room at a size you can read on a phone, it's left out, and a message tells you.
- If you renamed your app, a language that kept the name as it was follows the new name, even if you changed its size or font since, or copied the artboard to a project in another language. A real translation of the old name stays, and the Translations table shows it as needing a look.
- Your screens stay, and so does the background. Each language shows its own screenshots in the phones they fit, zoomed and cropped the way they are on their own phone. A language's own screenshots come before ones it shows from your original language, and those come before the app's examples. A phone you turned into an iPad in one language counts as an iPad there, so its screenshot never goes into an iPhone. On the design, a phone you turned into an iPad or showed in 3D in one language stays that way there, with its screenshot, in the place of the phone. A 3D phone's screenshot is shown whole, and a language that shows that phone flat keeps the zoom it had. If you copied an artboard from a project with another original language, a screenshot a language kept from there counts as one from your original language, not as its own. The screenshots of the language that was the original there still count as its own.
- Anything you added yourself stays where it was, in the same order, including a copy of one of the design's layers that you pasted, also on an artboard you duplicated. If you pasted your own app name and deleted the design's, the design doesn't add its name back, even if you renamed the copy in Layers or moved it. On a Wordmark, where the name was all the design had, there's then nothing left to rebuild. A headline or a second line you paste where a header's name was stays yours too, with its words and translations. If a screen now comes down over something of yours, like a badge, that layer is brought in front of the screen, along with anything grouped with it or lying on top of it. Something hidden under a solid shape of yours, like a number under its pill, stays where it was, also when the shape or both of them are turned. A number you can see through a faint or outlined shape is brought in front too.
- Only the sizes and places change. If you don't like the result, **Undo** brings the old layout back.

Search art made the old way had your app name in small letters above the headline. The rebuilt design leaves it out, because a search result already shows your app's name right above the art.

## Check it before you upload

Next to the name of each header and search artboard is a small label, for example **Header Ready**. It checks the art against Apple's rules while you work.

- **Green, "Ready"**: it found nothing.
- **Amber, "1 to check"**: something that may cause trouble, or may be hard to see on a phone. Take a look.
- **Red, "1 to fix"**: something Apple's rules don't allow. Change it before you upload.

Click the label to see the list. It looks for:

- prices and sales, like "$4.99", "50% off" or "free trial"
- web addresses
- the copyright sign ©
- Apple's own awards, like "Editors' Choice", "App of the Day" or "App of the Year"
- other stores and platforms, like Google Play or Android
- claims Apple can't check, like "#1", "the best app", "1M+ users" or star ratings
- words outside the green box, under the iPhone's buttons, too small to read on a phone, almost the same colour as what's right behind the letters, or cut off by their own text box. That's the background, or a shape of yours under the words, like a card, or the background through the hole of a ring. A thin line or a small dot under the words doesn't count, since it can't hide the letters. Words on a picture or a phone aren't checked for colour, because only you can see what's there, unless you faded the picture almost away or covered it with a shape you can barely see through, like a white one at 90%. Words partly on a picture are named only when the part you can't read is bigger than the part on the picture. A gradient that fades out counts as the colour you see. Where the words or the background use a colour the check can't read, it says so, and you have to look for yourself. If it says your words are too small, click **Rebuild design** in the same list, or make them bigger yourself. If it says so about a long app name on a universal image, shorten the name there, or make a header and a search result in place of the universal image
- small screens that all sit inside the green box, which makes the art look small on an iPhone. **Rebuild design** fixes that too
- screens an iPhone cuts off almost completely. **Rebuild design** fixes those as well
- a phone that shows none of its screenshot, because the screenshot is moved out of the screen. Set **Screenshot Left** and **Top** back toward 0%
- a phone with no screenshot of your app in it, such as the example screen a design shows while your project has none, or an example screen that came with a template
- more than about ten words, since Apple asks for a short phrase
- a language that still shows your original words
- a language that shows nothing but the background, because its words and screens are switched off or left out there. Switch a text layer back on or add a screen
- the wrong size

The check only reads words, not pictures, and it can be wrong both ways: it can miss a price written out in words, or flag a harmless word. That's why anything it isn't sure about is amber, not red. It's a helper: Apple's reviewers make the final call.

## See it on the App Store

Click the **Preview** button (the eye), then **Store listing**. You'll see your app's page the way the App Store in iOS 27 shows it: your header at the top, your icon and name under it, then your screenshots. Click **Search results** to see the search result art, and **Light** or **Dark** to switch the look.

Pick **iPhone**, **iPhone Duo** or **iPad** to see the page on each one. The iPhone Duo and the iPad also turn on their side, and the iPhone Duo has an outer and an inner screen. Each of them cuts the art in its own way, which is why your words belong in the green box.

The preview cuts the art the way the one in App Store Connect (Apple's site for managing your app) does. Apple doesn't publish the numbers and can change them, so look at Apple's preview too after you upload.

On an iPhone and an iPad, the strip behind the clock is a blurred mirror image of the top of your header. Leave the top of the header plain, or whatever is there shows upside down above it.

## More than one language

If your project is in several languages, the header and search art come in all of them.

- The headline uses the translations you already made for your screenshots.
- The screenshots inside the phones change with the language, if you added a screenshot for each language. A language with a screenshot where your original language has none shows its own. A language where you switched a phone off, or took its screenshot out, never shows another language's screenshot there. A phone you made see-through counts as switched off, and one whose screenshot you moved out of its screen counts as having none. The phones in the art are never faded or blurred, even where they are on your screenshots. A screenshot only goes into a frame of its own shape, so an iPad screenshot never ends up in an iPhone. Where a language has no screenshot of the right shape for a phone, that phone is switched off in that language.

Use the language menu in the toolbar to look at each language. The check label always checks the language on screen. If it says "Not translated into German", some words still show in your original language. Translate them the same way you translate your screenshots.

When a headline is joined from several pieces of text, a language needs all of them translated. Where only some are, the art keeps your original headline and the check tells you, so you never end up with half of each language.

## Export

Click **Export**, then **Artboards as images**, then **Export** in the window that opens. The header and search art export with your screenshots, each at its own size, as a PNG without transparency, which is what App Store Connect asks for.

Each file is named for where it goes and has no number, so your screenshots still start at 01:

```
AppStore_Header_3840x1646.png
AppStore_SearchResult_3840x2560.png
01_Home_iPhone_iPhone-6_3-Portrait_1206x2622.png
```

- If you have two headers, the second one's file ends in `_2`, so neither replaces the other.
- If you renamed an artboard, say to "Winter", that name goes in the file name: `AppStore_Header_Winter_3840x1646.png`.
- With several languages, the desktop app makes a folder for each language, named with its code (`de-DE` is German). The web version puts the code at the start of each file name instead: `de-DE_AppStore_Header_3840x1646.png`.

The extra iPhone and iPad sizes in the export window are for screenshots. They don't change the header or search art.

## Upload it

1. Open your app in App Store Connect.
2. On the version page, add the files under **Header and Search Results**. Or add them on their own in the **Asset Library**. Apple reviews them there, and you can change them later without sending a new version of your app.
3. If you made one universal image, tick **Use header asset in search results**.

The desktop app's store upload sends only screenshots and preview videos for now, so add this art in App Store Connect yourself.

## Sizes

The app sets these for you. They're here in case you need them.

| Art | Size in pixels | File type |
| --- | --- | --- |
| Header | 3840 x 1646 | PNG or JPEG |
| Search result | 3840 x 2560, or as small as 1920 x 1280 | PNG or JPEG |
| Universal | 5244 x 2950 | PNG only |

None of them may have transparent parts. Apple also takes a short looping video for the header and the search result, which the app can't make yet.

## AI assistants

If you use an AI assistant with the app, it can make header and search art too, and the app tells it where the green box is.

---

For developers: how this is built, Apple's exact numbers and the research behind it are in the [developer notes](APP-STORE-HEADER-AND-SEARCH-NOTES.md).
