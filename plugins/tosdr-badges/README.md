# ToS;DR badges

Shows a site's [ToS;DR](https://tosdr.org/en) grade (A to E) next to its address in degoog's search results.
Click the badge and it grows into a card with the most important points of the site's terms, worst first.

- A site ToS;DR has not graded gets no badge. A subdomain without an entry of its own has its parent's grade.
- The card says when ToS;DR has not fully reviewed the site: that grade may still change.
- Languages: English, German, French, Spanish and Dutch from ToS;DR, Turkish from this plugin. The first of these in
  the browser's language list is used, else English.
- No settings. Turn it off under Settings, Plugins.

## What leaves your server

- Once a day it downloads ToS;DR's whole service list (21 requests, about 2.5 MB). No search asks ToS;DR about its results.
- A click on a badge asks ToS;DR for that one service, at most once a day per language.

ToS;DR takes five requests in ten seconds, so the first download needs about 45 seconds; there are no badges until then.
The list is kept in `data/cache/tosdr-badges/`.

## Credits

Grades and points come from [ToS;DR](https://tosdr.org/en). Its [older project page](https://tosdr.github.io/tosdr.org/topics.html)
puts the data under CC BY-SA 3.0; `titles-tr.json`, a translation of its titles, is shared under the same terms.
Host matching, the order of the points and the colours follow ToS;DR's own
[browser extension](https://github.com/tosdr/browser-extensions) (AGPL-3.0).
