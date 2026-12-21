/** "plain" looks for artists and albums; a music word first or last ("music creep", "creep şarkı") asks for a song. */
export type MusicQuery = { kind: "plain" | "track"; title: string };

const MUSIC_WORDS = new Set(["music", "müzik", "muzik", "song", "şarkı", "sarki"]);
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
  const title = parts.join(" ");
  if (title.length < MIN_LENGTH || (kind === "plain" && isMusicWord(title))) return null;
  return { kind, title };
};
