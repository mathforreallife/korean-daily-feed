# Going to Duolingo and coming back (iPhone)

Researched 2026-11-27 (PLAN.md §19.2). Short answer: **iOS can't reliably reopen a Home Screen web app from a Shortcuts automation.** The closest thing is one swipe.

## Why not an automation
- Shortcuts' **Open URLs** with `https://mathforreallife.github.io/korean-daily-feed/` opens **Safari**, not the Home Screen app. Safari keeps its own storage, so the app there isn't signed in.
- Apple doesn't document that **Open App** lists Home Screen web apps, and an Apple forum thread asking about it (Oct 2026) has no answer.
- An undocumented address, `webapp://…`, opened the installed web app in some 2025 reports and gave "address is invalid" in others (April 2026). It's worth a one-minute test (below), nothing more.
- iOS 26.6 bug: "When Duolingo is closed" also fires when you pull down Control Center inside Duolingo, which would throw you out mid-lesson.

## One-time setup
1. In Safari, open https://mathforreallife.github.io/korean-daily-feed/.
2. Tap **Share** (or **⋯** first), then **Add to Home Screen**. Check that **Open as Web App** is on, then tap **Add**.
3. Make sure the Duolingo app is installed and signed in.
4. If Duolingo links open as web pages instead of the app: in Safari, long-press any duolingo.com link and choose **Open in "Duolingo"** once.

## Every day
1. Open the Korean app from its Home Screen icon and tap **Daily Duolingo**. The Duolingo app opens.
2. When you're done, **swipe right along the bottom edge of the screen** (the bar at the bottom). That goes straight back to the previous app, the Korean app. If iOS shows **◀** at the top left, tapping it works too.
3. The check-in opens by itself. Pick the unit you just did and, if you like, add new words.

## Optional: test the automation (one minute)
Only keep it if the test passes.

**iOS 26**
1. **Shortcuts → Automation → + → App → Duolingo**. Tick **Is Closed** only.
2. Choose **Run Immediately** and turn off **Notify When Run** if it's shown → **New Blank Automation**.
3. Add **Open URLs** with `webapp://mathforreallife.github.io/korean-daily-feed/`.

**iOS 27** (Apple changed the menus; names may differ slightly)
1. In **Shortcuts**, create a shortcut with **Open URLs** and the same `webapp://` address. (Also try **Open App** and search for the app's name.)
2. Tap **Edit → Automation**, add an **App** trigger: Duolingo, **Is Closed**.
3. Tap **ⓘ → Privacy → Allow Running When Locked** so it runs without asking.

**Test:** open Duolingo, then go to the Home Screen.
- **Keep it** if the Korean app opens full screen, with no address bar.
- **Delete it** if Safari opens, an error shows, or it fires when you pull down Control Center inside Duolingo.

## Sources
- Home Screen web apps in iOS 26: https://webkit.org/blog/17333/webkit-features-in-safari-26-0/
- Links from outside open Safari (known limitation): https://github.com/khmyznikov/pwa-install/issues/174
- Separate storage for Home Screen apps: https://bugs.webkit.org/show_bug.cgi?id=181849
- `webapp://` reports: https://community.glideapps.com/t/ios-26-beta-opening-an-installed-web-app-with-an-open-url-action/82464 , https://meta.discourse.org/t/pwa-launched-via-webapp-always-loads-homepage-not-intended-path/375036 , https://tutorials.one-sec.app/en/articles/3312386
- "When app is closed" fires from Control Center (iOS 26.6): https://developer.apple.com/forums/thread/841128
- Open App and web apps, unanswered: https://developer.apple.com/forums/thread/762073 , https://developer.apple.com/forums/thread/850613
- Swipe along the bottom edge to switch apps: https://support.apple.com/guide/iphone/iph1a1f981ad/ios
- Shortcuts automations on iOS 27: https://support.apple.com/guide/shortcuts/apdfbdbd7123/ios
- Duolingo's universal links (lists `/home`, not `/learn`): https://app-site-association.cdn-apple.com/a/v1/www.duolingo.com
- Links from a Home Screen app to other sites (WWDC23): https://developer.apple.com/videos/play/wwdc2023/10120/
