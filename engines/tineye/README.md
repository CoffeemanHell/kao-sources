# TinEye

Searches with a picture on [degoog](https://degoog-org.github.io/docs/index.html)'s Images tab: drop, paste or pick one in
the search bar, and [TinEye](https://tineye.com) lists the pages that use it, best match first.

- No key.
- It finds copies of the same picture, also resized, cropped or edited ones. It does not find pictures that only look alike.
- A result shows the site, the picture's size and format, and when TinEye first saw it there.
- Words typed next to the picture are ignored: TinEye has no text search.

## What leaves your server

**The picture is uploaded to TinEye**, a third party, once for each page of results. TinEye sees your server's address, not
the visitor's.

## Limits

This uses the website's own endpoint, not TinEye's paid API. TinEye's `robots.txt` closes that endpoint to bots, so it can
block a busy server or change the endpoint without notice. degoog then shows the engine as blocked or failed.
