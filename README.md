<h1><img src="kaosources.svg" alt="kao-sources" height="80"></h1>

A [repository for the Degoog Community Extensions Store](https://degoog-org.github.io/community-extensions/#/?repos=github.com%2Fcoffeemanhell%2Fkao-sources).

| **Extension** | **What it does** |
| --- | --- |
| [kaos-Machine](plugins/kaos-machine/README.md) | Movie, TV, book, game and music cards in one slot: TMDB with the source novel as a tab, books for ISBNs, queries like `1984 book` and exact titles, PC games from Steam (GOG for the rest) and console games (PS1–PS4, GameCube, Wii, Wii U, DS, 3DS, Switch) with emulator compatibility where it is known; artists and albums, and songs with lyrics for queries like `music creep` |
| [ToS;DR-Badges](plugins/ToS;DR-Badges/README.md) | A site's [ToS;DR](https://tosdr.org/en) grade next to its search results; click the badge for the most important points of its terms |
| [ffont](plugins/ffont/README.md) | `inter font` shows the font with your own text; `!font` lists fonts by kind, such as pixel, western or handwritten |
| [TinEye](engines/tineye/README.md) | Search with a picture on the Images tab: finds the pages that use it, also when it was resized, cropped or edited |
| [kaosearch](themes/kaosearch) | kaosearch name and logo on the home and results pages; click the home logo three times for a kaomoji (kept for 12 hours) |

kaos-Machine replaces the former Open Library, EmuCompat and local TMDb (forked from fccview's official extension) extensions.

## Install

In degoog open Settings, then Store, then Add, and paste this repository's clone URL.
`package.json` lists what the Store shows; bump an extension's `version` there when users should update.

## Develop

```bash
bun run test         # everything, fake fetch, no network
bun run test:live    # calls the real APIs
```

The live tests skip what needs a key, unless `TMDB_API_KEY` and `LISTENBRAINZ_TOKEN` are set.
The tests of the ToS;DR-Badges and ffont page scripts need Chrome or Chromium; without one they are skipped, or fail in CI.

No dependencies.

## Credits

The games source (`plugins/kaos-machine/sources/games/`) is substantially inspired by [EthanC/degoog-extensions](https://github.com/EthanC/degoog-extensions) (AGPL-3.0).

kaos-Machine's TMDB card (`plugins/kaos-machine/sources/tmdb/`, `style.css`, `template.html`) is based on the official degoog [TMDB extension](https://github.com/degoog-org/official-extensions/tree/main/plugins/tmdb-slot) by [fccview](https://github.com/fccview).

ToS;DR-Badges shows [ToS;DR](https://tosdr.org/en)'s data and follows its [browser extension](https://github.com/tosdr/browser-extensions) (AGPL-3.0); see the [plugin's credits](plugins/ToS;DR-Badges/README.md#credits).

ffont shows [Fontsource](https://fontsource.org)'s fonts by the tags of [google/fonts](https://github.com/google/fonts); see the [plugin's credits](plugins/ffont/README.md#credits).

## License

[AGPL-3.0](LICENSE)
