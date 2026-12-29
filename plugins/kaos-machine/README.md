# kaos-Machine

Movie, TV, book, game and music cards above the search results of [degoog](https://degoog-org.github.io/docs/index.html).

| Search | Card |
| --- | --- |
| `inception`, `the silence of the lambs` | Movie or TV show, with the novel it is based on as a second tab |
| `tom hanks movies`, `şener şen` | Person: biography and filmography |
| `1984 book`, `9780451524935` | Book, by title or ISBN |
| `I'm the King of the Castle` | Book, by its exact title when nothing else has a card |
| `orhan pamuk` | Author: life and books |
| `the witcher 3`, `mario kart wii`, `persona ps3` | PC or console game |
| `BLUS30443`, `RMCE01` | Console game by its title ID, with emulator compatibility where it is known |
| `radiohead`, `ok computer` | Artist or album |
| `music creep`, `creep şarkı` | Song with lyrics |

When a film, a game and an album or artist share the name, the best known one comes first: the one with pages on the most wikis.

Texts come in the visitor's browser language where the sources have them, else in English.
The cards also work without JavaScript.

## Settings

Everything is under Settings, Plugins, kaos-Machine. Each category (movies and TV, books, games, music) can be turned off.
If too many or too few cards show, change **Minimum votes**, **Minimum Steam reviews** or **Minimum listeners**.

## API keys

Books, games and music work without a key. Keys are only used on your server; visitors never see them.

| Key | What it adds | Where to get it |
| --- | --- | --- |
| **API Key** (TMDB) | Movie, TV and person cards; there are none without it | Create a free account at [themoviedb.org](https://www.themoviedb.org/signup), open [Settings, API](https://www.themoviedb.org/settings/api), request a key and copy the **API Key**, not the longer "API Read Access Token". Free for non-commercial use. |
| **SteamGridDB API key** | Cover art on game cards | Sign in to [SteamGridDB](https://www.steamgriddb.com) with your Steam account, open [Preferences, API](https://www.steamgriddb.com/profile/preferences/api), generate a key and copy it. Free. |
| **ListenBrainz token** | An artist's five most played songs, for the artists ListenBrainz does not list without a token | Sign in to [ListenBrainz](https://listenbrainz.org) with a free MusicBrainz account, open [Settings](https://listenbrainz.org/settings/) and copy the **User Token**. |

**Navidrome** (optional, or any Subsonic server) needs no key: enter its URL, user and password in the Music settings.
What your library has then comes before MusicBrainz. Use an `https://` address unless both servers share a trusted network.

## Good to know

- Your server asks these services about a search, so they see the searched text but not the visitor.
- MusicBrainz is often busy. A music card can then be missing or short; search again a little later.
- The first searches after an update are slower, because the plugin's saved answers start over.

## Data sources

- **Movies and TV:** TMDB, Wikidata
- **Books:** Open Library, Wikidata, Wikipedia, Inventaire
- **Games:** Steam, GOG, itch.io, ProtonDB, PCGamingWiki, SteamGridDB, GameTDB, Wikidata, Wikipedia
- **Emulator compatibility:** PCSX2, RPCS3, ShadPS4, DuckStation, Azahar, Cemu
- **Music:** MusicBrainz, ListenBrainz, Cover Art Archive, Wikidata, Wikipedia, lrc.red, lrclib

## Credits

The games source is substantially inspired by [EthanC/degoog-extensions](https://github.com/EthanC/degoog-extensions) (AGPL-3.0).

The TMDB card is based on the official degoog [TMDB extension](https://github.com/degoog-org/official-extensions/tree/main/plugins/tmdb-slot) by [fccview](https://github.com/fccview).

The store and music service logos come from [Simple Icons](https://simpleicons.org); ListenBrainz's is its own.
