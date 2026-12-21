import { accordion, card, labelled } from "../../core/card.ts";
import { esc } from "../../core/html.ts";
import { translator } from "../../core/locale.ts";
import type { Lyrics } from "./lyrics.ts";
import { MUSICBRAINZ, type Track } from "./musicbrainz.ts";

/** degoog fills these tags with locales/<visitor language>.json text; English with "Use browser language" off. */
const t = translator("plugin-media");

export type ArtistView = { mbid: string; name: string; genres: string[]; country: string; begin: string; end: string; image: string; popular: string[] };
export type AlbumView = { mbid: string; title: string; artist: string; year: string; genres: string[]; tracks: Track[]; cover: string };
export type SongView = {
  mbid: string; title: string; artist: string; album: string; year: string; durationS: number; genres: string[]; cover: string; lyrics: Lyrics | null;
};

const clock = (seconds: number) => {
  const whole = Math.round(seconds);
  return whole > 0 ? `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}` : "";
};
const genres = (list: string[]) => esc(list.slice(0, 3).join(", "));
const link = (kind: string, mbid: string) => (mbid ? [MUSICBRAINZ, kind, mbid].join("/") : undefined);
const list = (items: string[]) => {
  const rows = items.map((item) => `<li>${item}</li>`).join("");
  return `<ol class="media-list">${rows}</ol>`;
};
const line = (key: string, value: string) => {
  if (!value) return "";
  const label = t(`music.${key}`);
  return `<div class="media-line">${labelled(label, esc(value))}</div>`;
};
const trackRow = (track: Track) => {
  const length = track.lengthMs ? ` <span class="media-label">${clock(track.lengthMs / 1000)}</span>` : "";
  return esc(track.title) + length;
};

export const artistLabel = (artist: ArtistView) => `${artist.name} (Artist)`;
export const albumLabel = (album: AlbumView) => (album.year ? `${album.title} (Album, ${album.year})` : `${album.title} (Album)`);
export const songLabel = (song: SongView) => `${song.title} (Song)`;

export const renderArtist = (artist: ArtistView) =>
  card({
    poster: artist.image,
    meta: [t("music.artist"), genres(artist.genres), esc(artist.country), esc([artist.begin, artist.end].filter(Boolean).join("–"))],
    title: artist.name,
    href: link("artist", artist.mbid),
    body: artist.popular.length ? accordion(t("music.popular"), String(artist.popular.length), list(artist.popular.map((title) => esc(title)))) : "",
  });

export const renderAlbum = (album: AlbumView) =>
  card({
    poster: album.cover,
    meta: [t("music.album"), esc(album.year), genres(album.genres), album.tracks.length ? `${album.tracks.length} ${t("music.trackCount")}` : ""],
    title: album.title,
    href: link("release-group", album.mbid),
    lines: [line("by", album.artist)],
    body: album.tracks.length
      ? accordion(t("music.tracks"), String(album.tracks.length), list(album.tracks.map(trackRow)))
      : "",
  });

/** lrc.red and lrclib ask for a link wherever their lyrics are shown; the owner's Navidrome is never named. */
const CREDIT: Record<string, string> = { "lrc.red": "https://lrc.red", lrclib: "https://lrclib.net" };

const lyricsBody = (lyrics: Lyrics) => {
  const credit = CREDIT[lyrics.source];
  const source = credit
    ? `<div class="media-line media-line--muted">${t("music.lyricsFrom")} <a href="${credit}" target="_blank" rel="noopener">${esc(lyrics.source)}</a></div>`
    : "";
  return accordion(t("music.lyrics"), "", `<p class="media-lyrics">${esc(lyrics.text)}</p>${source}`);
};

export const renderSong = (song: SongView) =>
  card({
    poster: song.cover,
    meta: [t("music.song"), esc(song.year), clock(song.durationS), genres(song.genres)],
    title: song.title,
    href: link("recording", song.mbid),
    lines: [line("by", song.artist), line("onAlbum", song.album)],
    body: song.lyrics ? lyricsBody(song.lyrics) : "",
  });
