# kaos-Machine

Movie, TV, book, game and music cards for [degoog](https://degoog-org.github.io/docs/index.html).

| Search | Shows |
| --- | --- |
| `the silence of the lambs` | TMDB card, with the novel it is based on as a second tab |
| `şener şen`, `tom hanks movies` | The person's age, number of films and shows, Oscars (Wikidata), biography and filmography, best known titles first; someone less famous needs a title that passes **Minimum votes**. A film of the same name ("john carter") keeps its own tab |
| `9780451524935`, `kitap sefiller`, `1984 book` | Book card |
| `orhan pamuk`, `dostoyevski` | Author card: photo, dates, biography and books, best known first |
| `the witcher 3`, `fallout 2`, `mario kart wii`, `god of war ps2` | Game card: PC from Steam (else GOG, else itch.io); the same game on consoles is one card (PC, else the newest console) with "Also on PS4 · Switch", the platforms Wikidata lists (P400), else the consoles whose lists have the name |
| `radiohead`, `ok computer` | Artist or album card from MusicBrainz |
| `music creep`, `creep şarkı` | Song card with lyrics |
| `BLUS30443`, `SLUS-00594`, `CUSA00419`, `RMCE01` (up to 4) | Console card with region, and emulator compatibility where known |

- Settings: a TMDB API key (movies and TV only), a SteamGridDB API key (game covers, optional), and how popular a movie or game must be to show on a plain search (**Minimum votes**, **Minimum Steam reviews**, **Minimum listeners**). Optional: your Navidrome server for music, and a ListenBrainz token for an artist's most played songs.
- Data: TMDB, Open Library, Wikidata, Wikipedia, Inventaire; Steam, ProtonDB, PCGamingWiki, GOG, itch.io, SteamGridDB, RPCS3, PCSX2 GameIndex, DuckStation gamedb, GameTDB, ShadPS4, Azahar compatibility list and the Cemu wiki; MusicBrainz, ListenBrainz, Cover Art Archive, lrc.red and lrclib.

## Games

- PC card: Steam name, year and top tags, operating systems with the ProtonDB tier when there is no native Linux build, Steam Deck rating, the engine from PCGamingWiki, Steam's short description in the visitor's language, Steam and GOG links. A game Steam does not have (often an older one) comes from GOG by exact name, with at least 20 GOG reviews unless the search says "game".
- itch.io: a game neither Steam nor GOG has gets an itch.io card by exact name when it has at least **Minimum itch.io ratings** (default 100). Steam and GOG cards get an itch.io icon when the same game is there: Wikidata's itch.io link (P7294), else the same name by one of the store's developers or publishers. itch.io has no search API and its robots.txt keeps `/search` off limits, so the plugin reads its public best-rated list (200 pages; the only list that shows rating counts) once a day, one page at a time, and keeps games with 10 ratings or more.
- A game's title opens its Wikipedia page (page's language, else English); with none, the store it is sold on, or for consoles the emulator or database page.
- Downloaded lists (console databases, itch.io) are kept zstd-compressed beside degoog's plugins folder (`data/cache/kaos-machine`), so a restart or a deploy does not download them again while they are under a day old.
- Console card: name, Wikipedia summary, emulator compatibility, emulator wiki link. Only cards opened by a title ID show the region badge.
- Every game card: its series and entry number from Wikidata ("Series  The Witcher · #3"), found through the Steam app ID or the Wikipedia summary's item. With details on, the item's description in the page's language ("2015 action role-playing video game") replaces year and genres, and one line per role lists the developer and publisher (store, else Wikidata) and the director, producer and artist (English Wikipedia infobox, else Wikidata), at most three names each.
- Movie, TV and book cards: the Wikidata description in the page's language ("2010 film directed by Christopher Nolan", "1949 novel by George Orwell") replaces year and genres; with none in that language the line stays as it was. For films it needs "Show extra details".
- Settings come in groups (General, Movies & TV, Books, Games, Games · PC, Music); "Show movie and TV cards", "Show book cards", "Show game cards" and "Show music cards" turn each category off, and a category's other settings show only while it is on.
- Compatibility comes only from real emulator data, otherwise the card has no compatibility line: PCSX2 (PS2), RPCS3 (PS3), ShadPS4 (PS4), DuckStation (PS1, rated games only), Azahar (3DS, tested games only), Cemu wiki (Wii U). GameCube, Wii, DS and Switch never show one; GameCube and Wii cards link the Dolphin wiki.
- Title IDs: PlayStation serials, and 6-character GameCube / Wii / Wii U disc IDs (these also let movies answer, since some look like words). DS, 3DS and Switch are found by name only.
- Console words narrow a search: `ps1`/`psx`, `ps2`–`ps4`, `gamecube`, `wii`, `wii u`, `3ds`, `nds`/`nintendo ds`, `nintendo switch`.
  A name with a console word lists every matching game on that console, one card each (at most six; demos and region copies left out): `persona ps3` gives Persona 4 Arena, Persona 4 Arena Ultimax and Persona 5. A name that matches one game exactly (`persona 3 ps2`, `mario kart wii`) shows only that game.
- Plain searches: the closer the name, the fewer Steam reviews it needs (exact: **Minimum Steam reviews**, default 1000; starts with the search: 3×; shares words: 8×). A game with the searched name only after its colon ("Wargame: Red Dragon") gives way to a film or show of that name. A trailing "game" or "oyunu" marks a game search. Console names are matched against local databases, downloaded once a day, so typed text goes to Steam and GOG (and to TMDB when its API key is set); the name of a matched Wii U game goes to the Cemu wiki.

## Authors

- A plain search for a writer's exact name (or an alias on Wikidata) shows their card when at least three of their books have a Wikipedia page, so an actor who wrote one book has none. A pen name of one word ("voltaire") needs a page on 30 Wikimedia wikis, a surname alone ("dostoyevski", "kafka") on 200.
- The books come from Wikidata: one entry per title, in the page's language, with the first year. Their covers come from Open Library, by its work id or the same title; a book without one shows its first letter. A book opens its Wikipedia page, else Open Library.
- Beside a TMDB person card the author card comes first for someone TMDB knows for writing, and after the person for any other work (Zülfü Livaneli: sound); a director or an actor keeps the filmography only.
- An author card does not wait for MusicBrainz, which is often busy: an artist of the same name shows only when already there. For a writer who makes music too (Leonard Cohen; the rule is under Music) it waits up to 3 seconds, like a film card.
- Every plain search that looks like a name (letters only, up to five words) sends one search to Wikidata. A cover or a biography that is late is left out and is there on the next search. "Show book cards" turns the card off.

## Music

- A plain search shows an artist or album card only when the name matches exactly and it has at least **Minimum listeners** ListenBrainz listeners (default 1000; 0 turns the check off). When ListenBrainz does not answer in time, one that Wikidata lists with its MusicBrainz id shows without a count; an answer that leaves it out counts as 0. The artist and the album together also work, either way round, with or without a trailing `album`/`albüm` ("King Crimson Red", "red king crimson"); this costs one more MusicBrainz request, sent only when nothing matched by name. Songs show only with a music word first or last (`music`, `müzik`, `song`, `şarkı`); when Wikidata knows music by the whole text, that is looked up instead ("Roxy Music", "The Black Album", "Your Song"). For a song the original wins: the first performer of the best-known song with that title on Wikidata (the item with the most Wikipedia articles: Lennon's "Imagine", Toto's "Africa"), else, among the artists who released that title as a single, the most listened-to one (ListenBrainz); then that artist's earliest studio take (the album one over the single edit). Your Navidrome copy of that artist's song wins its fields even when it is another take; another artist's cover never replaces the original. Without either (an album track, a song Wikidata lacks while MusicBrainz is busy), the most listened-to of MusicBrainz's own hits shows.
- When MusicBrainz is busy (it answers 503 to most requests at times), its searches get 4.5 of the 7 seconds, and Wikidata stands in: an artist or an album by exact name with a MusicBrainz id, an album by "artist album" from its description ("1991 studio album by Sezen Aksu"), a song's artist even with no recording (the card then has the title, artist and lyrics).
- Beside an actor's filmography the artist card shows only for a musician: someone with genres on MusicBrainz, or on Wikidata with a record label, or a singer with a genre or a discography (Meryl Streep is a "singer" there without either).
- Artist card: genres, origin, active years, members, the official site, the Wikipedia summary and, with a **ListenBrainz token** (free at https://listenbrainz.org/settings/; ListenBrainz gives this list only to its users), the five most played songs. Album card: the full-size cover (Cover Art Archive), year, label, the Wikipedia summary, the track list and its credits (producer, engineers, players). Song card: artist, album, length, credits and, with **Show lyrics**, the lyrics. Every genre is listed in a line beside the cover. The title opens the Wikipedia page the summary comes from (else MusicBrainz); the official site stays beside the cover; MusicBrainz, ListenBrainz, Bandcamp, Discogs, SoundCloud (as plain logos: Simple Icons, ListenBrainz's own) and AllMusic go bottom right. The summary is in the visitor's language, else English.
- Details (credits, members, summary) come from extra MusicBrainz and Wikipedia lookups: when MusicBrainz is busy, the card shows without them and they fill in from the cache on later searches.
- Lyrics: Navidrome, else lrc.red by the recording's ISRC, else lrclib by name; lrc.red and lrclib are linked under their lyrics.
- Navidrome (optional; any Subsonic server): the URL, user and password go in the Music settings. It is searched alongside MusicBrainz, and whatever it has (genres, year, cover, tracks, lyrics) wins; anything in the library skips the listener check. It is read on the server only: its address and token never reach a page, the image proxy, the disk or the log, and its cover comes inline (the original, or 1200 px when the original is over 2 MB). Use an `https://` URL unless degoog and Navidrome share a trusted network: the user name and token travel in the request.
- MusicBrainz allows one request a second: requests wait their turn (1.1 s apart) and a 503 pauses them for 1.1 s. Answers are kept on disk in `data/cache/kaos-machine` for weeks (searches 30 days, artists/albums/lyrics 60 days, listener counts 30 days); degoog's "clear cache" empties that file too. An update empties it as well, and degoog's cache starts over under the new version's namespaces, so cards built by an older release never show; the first searches after an update are slower while MusicBrainz is asked again. Navidrome answers stay in this process's memory for a day, covers only the last 32 (never in degoog's cache, which can be a shared Valkey).

## Layout

```
index.ts        the slot: runs the sources, merges their tabs, draws them
core/           shared parts: types, escaping, card layout, tabs, title match, cache, HTTP, locale, debug log
sources/tmdb/   movies, TV, people
sources/books/  Open Library, Wikidata: books and authors
sources/games/  Steam, ProtonDB, PCGamingWiki, GOG, console databases and emulator compatibility
sources/music/  MusicBrainz, ListenBrainz, Navidrome, lyrics
```

A source is `{ id, wants(query), tabs(query, ctx) }` and returns `[{ label, html, score, ref? }]`.
Optional: `extend(topTab)` adds a tab tied to another source's best tab (the book a film is based on),
`fallback: true` runs it only when the other sources found nothing, and `exclusive(query)` makes it
the only source for that query (a game title ID). Adding a source is one folder
plus one entry in `SOURCES`.

## Rules

- No inline JavaScript: tabs are hidden radios plus `:checked`, so they work without JS and under a strict CSP.
- degoog's page without JavaScript (`/nojs`, off by default in degoog) shows the cards too, with their style sheet. That page
  waits for every slot, so there the cards take 3 seconds at most; what came too late is there on the next search.
- Every source draws its panel with `card()` from `core/card.ts` (poster, `TYPE · year · …` line, title, short lines, text), so all tabs look alike. Shared classes use `media-`; a source's own extras keep its prefix (`tmdb-`, `imdb-`, `media-game-`).
- Labels are plain text; `renderTabs` escapes them. Panels escape their own values with `esc`.
- No match is `[]`, not an error. A thrown error only drops that source.
- Every outside request goes through `core/http.ts` (`getJson`, `httpGet`): one User-Agent, a timeout, a size limit, and 404 as nothing found.
- `ctx.useCache().get()` returns `null` on a miss; `core/cache.ts` stores `{ value }` so "not found" is cacheable, and callers asking for the same key meanwhile share one load.
- Language: `core/locale.ts` holds the one "Use browser language" setting. Fetched text uses `contentLanguage(locale)`, labels use `translator(namespace)`; both fall back to English when the setting is off.
- Cache lifetimes per outcome: found long, not found shorter, failure short or not at all.
- The version lives in `core/version.ts` (User-Agent, cache namespaces, the music disk store's stamp) and in the root `package.json`: bump both.
- A source imports only `core/`, never another source.
- Each source sets its own title-match weights (`similarity(a, b, weights)`).

The games source is substantially inspired by [EthanC/degoog-extensions](https://github.com/EthanC/degoog-extensions) (AGPL-3.0).
The TMDB card is based on the official degoog [TMDB extension](https://github.com/degoog-org/official-extensions/tree/main/plugins/tmdb-slot) by [fccview](https://github.com/fccview).
