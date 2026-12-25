# ToS;DR-Badges

Shows a site's [ToS;DR](https://tosdr.org/en) grade (A to E) next to its address in degoog's search results.
Click the badge to open a card with the most important points of the site's terms, worst first.
Or keep the results as they are and open the card from the site's icon: point at it, or tap it on a phone.

![Grades at the right edge of the results, and the open card for Google](tosdr-badges/screenshots/1.webp)

- A site ToS;DR has not graded gets no badge. A subdomain without an entry of its own has its parent's grade,
  except where every name is somebody else's site (`gov.uk`, `github.io` and the like).
- A ring instead of a dot: ToS;DR has not fully reviewed the site, so that grade may still change. The card says so too.
- Languages: the ones ToS;DR has, English, German, French, Spanish and Dutch. The first of these in the browser's
  language list is used, else English.
- One setting, under Settings, Plugins: a badge at the right edge of each result (default), or the card behind the
  site's icon. With the icons nothing shows which sites have a grade.
- Browsers before Chrome 129, Safari 26 or Firefox 147 show the card in the middle of the screen instead of beside the
  badge. A browser without popovers (iOS 16) gets no badges.
- Without JavaScript: degoog's `/nojs` page (off by default in degoog) lists the graded sites of the results in its
  sidebar, each with a link to ToS;DR.

## What leaves your server

- Once a day it downloads ToS;DR's whole service list (21 requests, about 2.5 MB). No search asks ToS;DR about its results.
- Opening a card asks ToS;DR for that one service, at most once a day per language.

ToS;DR takes five requests in ten seconds, so the first download needs about 45 seconds; there are no badges until then.
The list is kept in `data/cache/tosdr-badges/`.

## Credits

Grades and points come from [ToS;DR](https://tosdr.org/en). Its [older project page](https://tosdr.github.io/tosdr.org/topics.html)
puts the data under CC BY-SA 3.0.
Host matching, the order of the points and the colours follow ToS;DR's own
[browser extension](https://github.com/tosdr/browser-extensions) (AGPL-3.0).
