import { isQuestion } from "../../core/match.ts";

/** "plain" looks for artists and albums; a music word first or last ("music creep", "creep şarkı") asks for a song. */
export type MusicQuery = { kind: "plain" | "track"; title: string };

const MUSIC_WORDS = new Set(["music", "müzik", "muzik", "song", "şarkı", "sarki"]);
// "king crimson red album": the word only says what is looked for; artists and albums are the plain search anyway.
const ALBUM_WORDS = new Set(["album", "albüm", "albumu", "albümü"]);
// "MUSIC" lowered the Turkish way is "musıc", "ŞARKI" the English way is "şarki": either form counts.
const folds = (word: string) => {
  const composed = word.normalize("NFC");
  return [composed.toLowerCase(), composed.toLocaleLowerCase("tr")];
};
const MIN_LENGTH = 2;
const MAX_LENGTH = 80;

export const parseMusicQuery = (raw: string): MusicQuery | null => {
  const text = String(raw ?? "").trim();
  if (text.length < MIN_LENGTH || text.length > MAX_LENGTH) return null;
  const parts = text.split(/\s+/);
  const isMusicWord = (word: string | undefined) => folds(String(word)).some((form) => MUSIC_WORDS.has(form));
  let kind: MusicQuery["kind"] = "plain";
  if (parts.length > 1 && isMusicWord(parts[0])) {
    parts.shift();
    kind = "track";
  } else if (parts.length > 1 && isMusicWord(parts.at(-1))) {
    parts.pop();
    kind = "track";
  }
  // "Weather Report album" is judged as "Weather Report"; "album Weather" as typed, for "Weather" alone is a question.
  let asked = text;
  const isAlbumWord = (word: string | undefined) => folds(String(word)).some((form) => ALBUM_WORDS.has(form));
  if (kind === "plain" && parts.length > 1 && isAlbumWord(parts.at(-1))) {
    parts.pop();
    asked = parts.join(" ");
  } else if (kind === "plain" && parts.length > 1 && isAlbumWord(parts[0])) parts.shift();
  const title = parts.join(" ");
  if (title.length < MIN_LENGTH || (kind === "plain" && isMusicWord(title))) return null;
  // A music word asks for a song whatever its name ("why can't we be friends music").
  if (kind === "plain" && isQuestion(asked)) return null;
  return { kind, title };
};
