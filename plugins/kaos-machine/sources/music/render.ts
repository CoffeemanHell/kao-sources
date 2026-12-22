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
  labels: string[]; credits: Credits; summary: Summary | null; links: Link[];
};
export type SongView = {
  mbid: string; title: string; artist: string; album: string; year: string; durationS: number; genres: string[]; cover: string; lyrics: Lyrics | null;
  credits: Credits;
};

const LISTENBRAINZ = "https://listenbrainz.org";
/** Logos from Simple Icons (CC0, simpleicons.org), drawn in the text colour; AllMusic has none, so it is a word. */
const LINK_ICONS: Readonly<Record<string, string>> = Object.freeze({
  // ListenBrainz's own logo (two half hexagons, metabrainz/listenbrainz-server), redrawn on a 24 grid in one colour.
  listenbrainz: "M11.58 0 1.3 6v12l10.28 6zM12.44 0l10.28 6v12L12.44 24z",
  musicbrainz: "M11.582 0L1.418 5.832v12.336L11.582 24V10.01L7.1 12.668v3.664c.01.111.01.225 0 .336-.103.435-.54.804-1 1.111-.802.537-1.752.509-2.166-.111-.413-.62-.141-1.631.666-2.168.384-.28.863-.399 1.334-.332V6.619c0-.154.134-.252.226-.308L11.582 3zm.836 0v6.162c.574.03 1.14.16 1.668.387a2.225 2.225 0 0 0 1.656-.717 1.02 1.02 0 1 1 1.832-.803l.004.006a1.022 1.022 0 0 1-1.295 1.197c-.34.403-.792.698-1.297.85.34.263.641.576.891.928a1.04 1.04 0 0 1 .777.125c.768.486.568 1.657-.318 1.857-.886.2-1.574-.77-1.09-1.539.02-.03.042-.06.065-.09a3.598 3.598 0 0 0-1.436-1.166 4.142 4.142 0 0 0-1.457-.369v4.01c.855.06 1.256.493 1.555.834.227.256.356.39.578.402.323.018.568.008.806 0a5.44 5.44 0 0 1 .895.022c.94-.017 1.272-.226 1.605-.446a2.533 2.533 0 0 1 1.131-.463 1.027 1.027 0 0 1 .12-.263 1.04 1.04 0 0 1 .105-.137c.023-.025.047-.044.07-.066a4.775 4.775 0 0 1 0-2.405l-.012-.01a1.02 1.02 0 1 1 .692.272h-.057a4.288 4.288 0 0 0 0 1.877h.063a1.02 1.02 0 1 1-.545 1.883l-.047-.033a1 1 0 0 1-.352-.442 1.885 1.885 0 0 0-.814.354 3.03 3.03 0 0 1-.703.365c.757.555 1.772 1.6 2.199 2.299a1.03 1.03 0 0 1 .256-.033 1.02 1.02 0 1 1-.545 1.88l-.047-.03a1.017 1.017 0 0 1-.27-1.376.72.72 0 0 1 .051-.072c-.445-.775-2.026-2.28-2.46-2.387a4.037 4.037 0 0 0-1.31-.117c-.24.008-.513.018-.866 0-.515-.027-.783-.333-1.043-.629-.26-.296-.51-.56-1.055-.611V18.5a1.877 1.877 0 0 0 .426-.135.333.333 0 0 1 .058-.027c.56-.267 1.421-.91 2.096-2.447a1.02 1.02 0 0 1-.27-1.344 1.02 1.02 0 1 1 .915 1.54 6.273 6.273 0 0 1-1.432 2.136 1.785 1.785 0 0 1 .691.306.667.667 0 0 0 .37.168 3.31 3.31 0 0 0 .888-.222 1.02 1.02 0 0 1 1.787-.79v-.005a1.02 1.02 0 0 1-.773 1.683 1.022 1.022 0 0 1-.719-.287 3.935 3.935 0 0 1-1.168.287h-.05a1.313 1.313 0 0 1-.71-.275c-.262-.177-.51-.345-1.402-.12a2.098 2.098 0 0 1-.707.2V24l10.164-5.832V5.832zm4.154 4.904a.352.352 0 0 0-.197.639l.018.01c.163.1.378.053.484-.108v-.002a.352.352 0 0 0-.303-.539zm-4.99 1.928L7.082 9.5v2l4.5-2.668zm8.385.38a.352.352 0 0 0-.295.165v.002a.35.35 0 0 0 .096.473l.013.01a.357.357 0 0 0 .487-.108.352.352 0 0 0-.301-.541zM16.09 8.647a.352.352 0 0 0-.277.163.355.355 0 0 0 .296.54c.482 0 .463-.73-.02-.703zm3.877 2.477a.352.352 0 0 0-.295.164.35.35 0 0 0 .094.475l.015.01a.357.357 0 0 0 .485-.11.352.352 0 0 0-.3-.539zm-4.375 3.594a.352.352 0 0 0-.291.172.35.35 0 0 0-.04.265.352.352 0 1 0 .33-.437zm4.375.789a.352.352 0 0 0-.295.164v.002a.352.352 0 0 0 .094.473l.015.01a.357.357 0 0 0 .485-.108.352.352 0 0 0-.3-.54zm-2.803 2.488v.002a.347.347 0 0 0-.223.084.352.352 0 0 0 .23.62.347.347 0 0 0 .23-.085.348.348 0 0 0 .12-.24.353.353 0 0 0-.35-.38.347.347 0 0 0-.007 0Z",
  bandcamp: "M0 18.75l7.437-13.5H24l-7.438 13.5H0z",
  discogs: "M1.7422 11.982c0-5.6682 4.61-10.2782 10.2758-10.2782 1.8238 0 3.5372.48 5.0251 1.3175l.8135-1.4879C16.1768.588 14.2474.036 12.1908.0024h-.1944C5.4091.0144.072 5.3107 0 11.886v.1152c.0072 3.4389 1.4567 6.5345 3.7748 8.7207l1.1855-1.2814c-1.9798-1.8743-3.218-4.526-3.218-7.4585zM20.362 3.4053l-1.1543 1.2406c1.903 1.867 3.0885 4.4636 3.0885 7.3361 0 5.6658-4.61 10.2758-10.2758 10.2758-1.783 0-3.4605-.456-4.922-1.2575l-.8542 1.5214c1.7086.9384 3.6692 1.4735 5.7546 1.4759C18.6245 23.9976 24 18.6246 24 11.9988c-.0048-3.3717-1.399-6.4146-3.638-8.5935zM1.963 11.982c0 2.8701 1.2119 5.4619 3.146 7.2953l1.1808-1.2767c-1.591-1.5166-2.587-3.6524-2.587-6.0186 0-4.586 3.7293-8.3152 8.3152-8.3152 1.483 0 2.875.3912 4.082 1.0751l.8351-1.5262C15.481 2.395 13.8034 1.927 12.018 1.927 6.4746 1.9246 1.963 6.4362 1.963 11.982zm18.3702 0c0 4.586-3.7293 8.3152-8.3152 8.3152-1.4327 0-2.7837-.3648-3.962-1.0055l-.852 1.5166c1.4303.7823 3.0718 1.2287 4.814 1.2287 5.5434 0 10.055-4.5116 10.055-10.055 0-2.8077-1.1567-5.3467-3.0165-7.1729l-1.183 1.2743c1.519 1.507 2.4597 3.5924 2.4597 5.8986zm-1.9486 0c0 3.5109-2.8558 6.3642-6.3642 6.3642a6.3286 6.3286 0 01-3.0069-.756l-.8471 1.507c1.147.624 2.4597.9768 3.854.9768 4.4636 0 8.0944-3.6308 8.0944-8.0944 0-2.239-.9143-4.2692-2.3902-5.7378l-1.1783 1.267c1.1351 1.152 1.8383 2.731 1.8383 4.4732zm-14.4586 0c0 2.3014.9671 4.382 2.515 5.8578l1.1734-1.2695c-1.207-1.159-1.9606-2.786-1.9606-4.5883 0-3.5108 2.8557-6.3642 6.3642-6.3642 1.1423 0 2.215.3048 3.1437.8352l.8303-1.5167c-1.1759-.6647-2.5317-1.0487-3.974-1.0487-4.4612 0-8.092 3.6308-8.092 8.0944zm12.5292 0c0 2.4502-1.987 4.4372-4.4372 4.4372a4.4192 4.4192 0 01-2.0614-.5088l-.8351 1.4879a6.1135 6.1135 0 002.8965.727c3.3885 0 6.1434-2.7548 6.1434-6.1433 0-1.6774-.6767-3.1989-1.7686-4.3076l-1.1615 1.2503c.7559.7967 1.2239 1.8718 1.2239 3.0573zm-10.5806 0c0 1.7374.7247 3.3069 1.8886 4.4252L8.92 15.1569l.0144.0144c-.8351-.8063-1.3559-1.9366-1.3559-3.1869 0-2.4502 1.9846-4.4372 4.4372-4.4372.8087 0 1.5646.2184 2.2174.5976l.8207-1.4975a6.097 6.097 0 00-3.0381-.8063c-3.3837-.0048-6.141 2.7525-6.141 6.141zm6.681 0c0 .2952-.2424.5351-.5376.5351-.2952 0-.5375-.24-.5375-.5351 0-.2976.24-.5375.5375-.5375.2952 0 .5375.24.5375.5375zm-3.9405 0c0-1.879 1.5239-3.4029 3.4005-3.4029 1.879 0 3.4005 1.5215 3.4005 3.4029 0 1.879-1.5239 3.4005-3.4005 3.4005S8.6151 13.861 8.6151 11.982zm.1488 0c.0048 1.7974 1.4567 3.2493 3.2517 3.2517 1.795 0 3.254-1.4567 3.254-3.2517-.0023-1.7974-1.4566-3.2517-3.254-3.254-1.795 0-3.2517 1.4566-3.2517 3.254Z",
  soundcloud: "M23.999 14.165c-.052 1.796-1.612 3.169-3.4 3.169h-8.18a.68.68 0 0 1-.675-.683V7.862a.747.747 0 0 1 .452-.724s.75-.513 2.333-.513a5.364 5.364 0 0 1 2.763.755 5.433 5.433 0 0 1 2.57 3.54c.282-.08.574-.121.868-.12.884 0 1.73.358 2.347.992s.948 1.49.922 2.373ZM10.721 8.421c.247 2.98.427 5.697 0 8.672a.264.264 0 0 1-.53 0c-.395-2.946-.22-5.718 0-8.672a.264.264 0 0 1 .53 0ZM9.072 9.448c.285 2.659.37 4.986-.006 7.655a.277.277 0 0 1-.55 0c-.331-2.63-.256-5.02 0-7.655a.277.277 0 0 1 .556 0Zm-1.663-.257c.27 2.726.39 5.171 0 7.904a.266.266 0 0 1-.532 0c-.38-2.69-.257-5.21 0-7.904a.266.266 0 0 1 .532 0Zm-1.647.77a26.108 26.108 0 0 1-.008 7.147.272.272 0 0 1-.542 0 27.955 27.955 0 0 1 0-7.147.275.275 0 0 1 .55 0Zm-1.67 1.769c.421 1.865.228 3.5-.029 5.388a.257.257 0 0 1-.514 0c-.21-1.858-.398-3.549 0-5.389a.272.272 0 0 1 .543 0Zm-1.655-.273c.388 1.897.26 3.508-.01 5.412-.026.28-.514.283-.54 0-.244-1.878-.347-3.54-.01-5.412a.283.283 0 0 1 .56 0Zm-1.668.911c.4 1.268.257 2.292-.026 3.572a.257.257 0 0 1-.514 0c-.241-1.262-.354-2.312-.023-3.572a.283.283 0 0 1 .563 0Z",
});
const LINK_NAMES: Readonly<Record<string, string>> = Object.freeze({ musicbrainz: "MusicBrainz", listenbrainz: "ListenBrainz", bandcamp: "Bandcamp", discogs: "Discogs", allmusic: "AllMusic", soundcloud: "SoundCloud" });

const clock = (seconds: number) => {
  const whole = Math.round(seconds);
  return whole > 0 ? `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}` : "";
};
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

/** Every genre, beside the cover. */
/** Every genre, at most two lines tall (the rest ends in "…"; the whole list is the tooltip). */
const genreLine = (list: string[]) => {
  if (!list.length) return "";
  const all = esc(list.join(", "));
  return `<div class="media-line media-line--clamp" title="${all}">${labelled(t("music.genres"), all)}</div>`;
};

const creditsBody = (credits: Credits) => {
  const rows = [
    ...credits.roles.map(({ role, names }) => labelled(t(`music.role.${role.replaceAll(" ", "")}`), esc(names.join(", ")))),
    ...credits.performers.map(({ name, parts }) => labelled(esc(name), esc(parts.join(", "))) || esc(name)),
  ];
  return rows.length ? accordion(t("music.credits"), "", plainList(rows)) : "";
};

/** Beside the cover: the official site only. Wikipedia is the title's link; everything else is in the icon row. */
const siteLine = (links: Link[]) => {
  const site = links.find((l) => l.type === "official homepage");
  return site ? `<div class="media-line media-line--muted">${anchor(site.url, t("music.website"))}</div>` : "";
};

/** Bottom right: MusicBrainz and ListenBrainz, then the stores and catalogues, as logos (a word where there is none). */
const iconRow = (links: Link[], musicbrainz: string | undefined, listenbrainz: string | undefined) => {
  const own = [{ type: "musicbrainz", url: musicbrainz }, { type: "listenbrainz", url: listenbrainz }].filter((l): l is Link => Boolean(l.url));
  const all = [...own, ...links];
  const items = all.filter((l) => LINK_NAMES[l.type]).map(({ type, url }) => {
    const name = esc(LINK_NAMES[type]);
    const icon = LINK_ICONS[type];
    const inner = icon
      ? `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="currentColor" d="${icon}"/></svg>`
      : name;
    return `<a class="media-music-link${icon ? "" : " media-music-link--text"}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${name}" aria-label="${name}">${inner}</a>`;
  });
  return items.length ? `<div class="media-music-links">${items.join("")}</div>` : "";
};

const lbLink = (kind: "artist" | "album", mbid: string) => (mbid ? `${LISTENBRAINZ}/${kind}/${mbid}/` : undefined);

export const artistLabel = (artist: ArtistView) => `${artist.name} (Artist)`;
export const albumLabel = (album: AlbumView) => (album.year ? `${album.title} (Album, ${album.year})` : `${album.title} (Album)`);
export const songLabel = (song: SongView) => `${song.title} (Song)`;

export const renderArtist = (artist: ArtistView) =>
  card({
    square: true,
    poster: artist.image,
    meta: [t("music.artist"), artist.origin ? "" : esc(artist.country), esc(years(artist.begin, artist.end))],
    title: artist.name,
    // The Wikipedia page the summary comes from, else MusicBrainz (in the icon row either way).
    href: artist.summary?.url || link("artist", artist.mbid),
    lines: [line("origin", artist.origin), genreLine(artist.genres), siteLine(artist.links)],
    plot: esc(artist.summary?.text ?? ""),
    body: [
      artist.popular.length ? accordion(t("music.popular"), String(artist.popular.length), list(artist.popular.map((title) => esc(title)))) : "",
      artist.members.length
        ? accordion(t("music.members"), String(artist.members.length), plainList(artist.members.map(memberRow)))
        : "",
      iconRow(artist.links, link("artist", artist.mbid), lbLink("artist", artist.mbid)),
    ].join(""),
  });

export const renderAlbum = (album: AlbumView) =>
  card({
    square: true,
    poster: album.cover,
    meta: [t("music.album"), esc(album.year), album.tracks.length ? `${album.tracks.length} ${t("music.trackCount")}` : ""],
    title: album.title,
    href: album.summary?.url || link("release-group", album.mbid),
    lines: [line("by", album.artist), genreLine(album.genres), line("label", album.labels.join(", ")), siteLine(album.links)],
    plot: esc(album.summary?.text ?? ""),
    body: [
      album.tracks.length ? accordion(t("music.tracks"), String(album.tracks.length), list(album.tracks.map(trackRow))) : "",
      creditsBody(album.credits),
      iconRow(album.links, link("release-group", album.mbid), lbLink("album", album.mbid)),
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
    square: true,
    poster: song.cover,
    meta: [t("music.song"), esc(song.year), clock(song.durationS)],
    title: song.title,
    href: link("recording", song.mbid),
    lines: [line("by", song.artist), line("onAlbum", song.album), genreLine(song.genres)],
    body: [song.lyrics ? lyricsBody(song.lyrics) : "", creditsBody(song.credits)].join(""),
  });
