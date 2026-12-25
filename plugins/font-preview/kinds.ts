/** A kind of font: its tags at Google Fonts ("/Sans/" is every tag that starts so) and the words !font takes for it. */
export type Kind = { group: string; label: { en: string; tr: string }; tags: string[]; words: string[] };

const kind = (group: string, en: string, tr: string, tags: string[], ...words: string[]): Kind => ({
  group, label: { en, tr }, tags, words: [...`${en}, ${tr}`.split(", "), ...words],
});

export const GROUPS: Readonly<Record<string, string>> = {
  Fancy: "Süslü", Techno: "Tekno", Gothic: "Gotik", Basic: "Temel", Script: "El yazısı", Holiday: "Özel gün", Other: "Diğer",
};

/** Groups and names after dafont.com, as far as Google Fonts has a tag for them. */
export const KINDS: Readonly<Record<string, Kind>> = {
  cartoon: kind("Fancy", "Cartoon", "Çizgi film", ["/Expressive/Childlike"], "comic", "childlike", "çizgi roman"),
  cute: kind("Fancy", "Cute", "Sevimli", ["/Expressive/Cute"]),
  bubble: kind("Fancy", "Bubble", "Balon", ["/Theme/Blobby"], "blobby"),
  wacky: kind("Fancy", "Wacky", "Çılgın", ["/Theme/Wacky"], "groovy", "distorted"),
  western: kind("Fancy", "Western", "Vahşi Batı", ["/Theme/Tuscan", "/Theme/Woodtype"], "kovboy"),
  eroded: kind("Fancy", "Eroded", "Yıpranmış", ["/Theme/Distressed"], "distressed", "grunge", "eskitilmiş"),
  stencil: kind("Fancy", "Stencil, army", "Şablon, askeri", ["/Theme/Stencil"], "military"),
  retro: kind("Fancy", "Retro", "Retro", ["/Theme/Art Deco", "/Theme/Art Nouveau"], "art deco", "art nouveau"),
  outline: kind("Fancy", "Inline, shadow", "İç çizgili, gölgeli", ["/Theme/Inline", "/Theme/Shaded"], "3d"),
  techno: kind("Techno", "Techno", "Tekno", ["/Theme/Techno"]),
  scifi: kind("Techno", "Sci-fi", "Bilim kurgu", ["/Expressive/Futuristic"], "futuristic", "fütüristik"),
  pixel: kind("Techno", "Pixel, bitmap", "Piksel", ["/Theme/Pixel"]),
  blackletter: kind("Gothic", "Blackletter", "Gotik", ["/Theme/Blackletter"], "gothic"),
  medieval: kind("Gothic", "Medieval", "Orta Çağ", ["/Theme/Medieval"]),
  sans: kind("Basic", "Sans serif", "Tırnaksız", ["/Sans/"]),
  serif: kind("Basic", "Serif", "Tırnaklı", ["/Serif/"]),
  slab: kind("Basic", "Slab serif", "Kalın tırnaklı", ["/Slab/"]),
  rounded: kind("Basic", "Rounded", "Yuvarlak", ["/Sans/Rounded"]),
  mono: kind("Basic", "Fixed width", "Eş aralıklı", ["/Monospace/"], "monospace", "monospaced", "coding", "kod"),
  calligraphy: kind("Script", "Calligraphy", "Kaligrafi", ["/Script/Formal"], "formal script"),
  handwritten: kind("Script", "Handwritten", "El yazısı", ["/Script/Handwritten"], "handwriting", "script"),
  brush: kind("Script", "Brush", "Fırça", ["/Theme/Brush"]),
  school: kind("Script", "School", "Okul", ["/Purpose/Learn To Write"]),
  valentine: kind("Holiday", "Valentine", "Sevgililer Günü", ["/Seasonal/Valentine's Day"], "valentines", "valentine's day"),
  halloween: kind("Holiday", "Halloween, horror", "Cadılar Bayramı, korku", ["/Seasonal/Halloween"], "scary"),
  christmas: kind("Holiday", "Christmas", "Noel, yılbaşı", ["/Seasonal/Christmas"], "xmas"),
  barcode: kind("Other", "Barcode", "Barkod", ["/Special use/Barcode"]),
};

/** Lower case, and one i: "YAZI TİPİ" and "yazı tipi" are the same words. */
export const fold = (text: string) => text.toLowerCase().replaceAll("\u0307", "").replaceAll("ı", "i");

/** "Jetbrains-Mono" → "jetbrainsmono" */
export const keyOf = (name: string) => fold(name).replace(/[\s-]/g, "");

const BY_WORD = new Map(Object.entries(KINDS).flatMap(([id, { words }]) => [id, ...words].map((word) => [keyOf(word), id] as const)));

export const kindNamed = (word: string): string | null => BY_WORD.get(keyOf(word)) ?? null;
