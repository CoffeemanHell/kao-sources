import { accordion, card, labelled } from "../../core/card.ts";
import { esc } from "../../core/html.ts";
import { translator } from "../../core/locale.ts";
import type { Lyrics } from "./lyrics.ts";
import { MUSICBRAINZ, type Credits, type Link, type Member, type Track } from "./musicbrainz.ts";
import type { Summary } from "./wiki.ts";

/** degoog fills these tags with locales/<visitor language>.json text; English with "Use browser language" off. */
const t = translator("plugin-media");

export type ArtistView = {
  mbid: string; name: string; genres: string[]; country: string; begin: string; end: string; image: string; popular: string[];
  origin: string; members: Member[]; links: Link[]; summary: Summary | null;
};
export type AlbumView = {
  mbid: string; title: string; artist: string; year: string; genres: string[]; tracks: Track[]; cover: string;
  labels: string[]; credits: Credits; summary: Summary | null;
};
export type SongView = {
  mbid: string; title: string; artist: string; album: string; year: string; durationS: number; genres: string[]; cover: string; lyrics: Lyrics | null;
  credits: Credits;
};

const TOP_GENRES = 3;
const LINK_NAMES: Record<string, string> = { bandcamp: "Bandcamp", discogs: "Discogs", allmusic: "AllMusic", soundcloud: "SoundCloud" };

const clock = (seconds: number) => {
  const whole = Math.round(seconds);
  return whole > 0 ? `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}` : "";
};
const genres = (list: string[]) => esc(list.slice(0, TOP_GENRES).join(", "));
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

const years = (begin: string, end: string) => [begin, end].filter(Boolean).join("–");
/** `label` is HTML: escaped text, or a {{ t:… }} tag degoog fills in. */
const anchor = (href: string, label: string) => `<a href="${esc(href)}" target="_blank" rel="noopener">${label}</a>`;

const plainList = (rows: string[]) => {
  const items = rows.map((row) => "<li>" + row + "</li>").join("");
  return `<ul class="media-list media-list--plain">${items}</ul>`;
};

const memberRow = (m: Member) => {
  const span = years(m.begin, m.end);
  return span ? esc(m.name) + ' <span class="media-label">' + esc(span) + "</span>" : esc(m.name);
};

/** The whole genre list, when the meta line had room for only the first few. */
const genreBody = (list: string[]) =>
  list.length > TOP_GENRES ? accordion(t("music.genres"), String(list.length), `<div class="media-line">${esc(list.join(", "))}</div>`) : "";

const creditsBody = (credits: Credits) => {
  const rows = [
    ...credits.roles.map(({ role, names }) => labelled(t(`music.role.${role.replaceAll(" ", "")}`), esc(names.join(", ")))),
    ...credits.performers.map(({ name, parts }) => labelled(esc(name), esc(parts.join(", "))) || esc(name)),
  ];
  return rows.length ? accordion(t("music.credits"), "", plainList(rows)) : "";
};

const linksLine = (links: Link[], summary: Summary | null) => {
  const anchors = [
    ...links.map(({ type, url }) => anchor(url, LINK_NAMES[type] ? esc(LINK_NAMES[type]) : t("music.website"))),
    ...(summary?.url ? [anchor(summary.url, "Wikipedia")] : []),
  ];
  return anchors.length ? `<div class="media-line media-line--muted">${anchors.join(" · ")}</div>` : "";
};

export const artistLabel = (artist: ArtistView) => `${artist.name} (Artist)`;
export const albumLabel = (album: AlbumView) => (album.year ? `${album.title} (Album, ${album.year})` : `${album.title} (Album)`);
export const songLabel = (song: SongView) => `${song.title} (Song)`;

export const renderArtist = (artist: ArtistView) =>
  card({
    poster: artist.image,
    meta: [t("music.artist"), genres(artist.genres), artist.origin ? "" : esc(artist.country), esc(years(artist.begin, artist.end))],
    title: artist.name,
    href: link("artist", artist.mbid),
    lines: [line("origin", artist.origin), linksLine(artist.links, artist.summary)],
    plot: esc(artist.summary?.text ?? ""),
    body: [
      artist.popular.length ? accordion(t("music.popular"), String(artist.popular.length), list(artist.popular.map((title) => esc(title)))) : "",
      artist.members.length
        ? accordion(t("music.members"), String(artist.members.length), plainList(artist.members.map(memberRow)))
        : "",
      genreBody(artist.genres),
    ].join(""),
  });

export const renderAlbum = (album: AlbumView) =>
  card({
    poster: album.cover,
    meta: [t("music.album"), esc(album.year), genres(album.genres), album.tracks.length ? `${album.tracks.length} ${t("music.trackCount")}` : ""],
    title: album.title,
    href: link("release-group", album.mbid),
    lines: [line("by", album.artist), line("label", album.labels.join(", ")), linksLine([], album.summary)],
    plot: esc(album.summary?.text ?? ""),
    body: [
      album.tracks.length ? accordion(t("music.tracks"), String(album.tracks.length), list(album.tracks.map(trackRow))) : "",
      creditsBody(album.credits),
      genreBody(album.genres),
    ].join(""),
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
    body: [song.lyrics ? lyricsBody(song.lyrics) : "", creditsBody(song.credits), genreBody(song.genres)].join(""),
  });
