/** A kind of font: its tags at Google Fonts ("/Sans/" is every tag that starts so) or its category at Fontsource, and the words !font takes for it. */
export type Kind = { group: string; label: { en: string; tr: string }; tags: string[]; words: string[] };

const kind = (group: string, en: string, tr: string, tags: string[], ...words: string[]): Kind => ({
  group, label: { en, tr }, tags, words: [...`${en}, ${tr}`.split(", "), ...words],
});

export const GROUPS: Readonly<Record<string, string>> = {
  Fancy: "Süslü", Techno: "Tekno", Gothic: "Gotik", Basic: "Temel", Script: "El yazısı", Mood: "Hava", Holiday: "Özel gün", Other: "Diğer",
};

/** Groups and names after dafont.com, as far as Google Fonts has a tag for them, then its other tags but /Quality/, which marks how well a font is drawn. */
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
  sans: kind("Basic", "Sans serif", "Tırnaksız", ["/Sans/", "sans-serif"]),
  serif: kind("Basic", "Serif", "Tırnaklı", ["/Serif/", "serif"]),
  slab: kind("Basic", "Slab serif", "Kalın tırnaklı", ["/Slab/"]),
  rounded: kind("Basic", "Rounded", "Yuvarlak", ["/Sans/Rounded"]),
  mono: kind("Basic", "Fixed width", "Eş aralıklı", ["/Monospace/", "monospace"], "monospace", "monospaced", "coding", "kod"),
  display: kind("Basic", "Display", "Başlık", ["display"], "headline"),
  readable: kind("Basic", "Easy reading", "Kolay okunan", ["/Purpose/Easy Reading"], "legible"),
  calligraphy: kind("Script", "Calligraphy", "Kaligrafi", ["/Script/Formal"], "formal script"),
  handwritten: kind("Script", "Handwritten", "El yazısı", ["/Script/Handwritten", "handwriting"], "handwriting", "script"),
  brush: kind("Script", "Brush", "Fırça", ["/Theme/Brush"]),
  school: kind("Script", "School", "Okul", ["/Purpose/Learn To Write"]),
  casual: kind("Script", "Casual", "Günlük", ["/Script/Informal"], "informal"),
  upright: kind("Script", "Upright", "Dik", ["/Script/Upright Script"]),
  active: kind("Mood", "Active", "Hareketli", ["/Expressive/Active"]),
  artistic: kind("Mood", "Artistic", "Sanatsal", ["/Expressive/Artistic"]),
  awkward: kind("Mood", "Awkward", "Tuhaf", ["/Expressive/Awkward"]),
  business: kind("Mood", "Business", "İş", ["/Expressive/Business"], "kurumsal"),
  calm: kind("Mood", "Calm", "Sakin", ["/Expressive/Calm"]),
  competent: kind("Mood", "Competent", "Yetkin", ["/Expressive/Competent"]),
  excited: kind("Mood", "Excited", "Heyecanlı", ["/Expressive/Excited"]),
  fancy: kind("Mood", "Fancy", "Süslü", ["/Expressive/Fancy"]),
  happy: kind("Mood", "Happy", "Mutlu", ["/Expressive/Happy"]),
  innovative: kind("Mood", "Innovative", "Yenilikçi", ["/Expressive/Innovative"]),
  loud: kind("Mood", "Loud", "Gösterişli", ["/Expressive/Loud"], "poster", "afiş"),
  playful: kind("Mood", "Playful", "Eğlenceli", ["/Expressive/Playful"]),
  rugged: kind("Mood", "Rugged", "Sağlam", ["/Expressive/Rugged"]),
  sincere: kind("Mood", "Sincere", "İçten", ["/Expressive/Sincere"]),
  sophisticated: kind("Mood", "Sophisticated", "Sofistike", ["/Expressive/Sophisticated"], "elegant", "zarif"),
  stiff: kind("Mood", "Stiff", "Katı", ["/Expressive/Stiff"]),
  vintage: kind("Mood", "Vintage", "Nostaljik", ["/Expressive/Vintage"]),
  valentine: kind("Holiday", "Valentine", "Sevgililer Günü", ["/Seasonal/Valentine's Day"], "valentines", "valentine's day"),
  halloween: kind("Holiday", "Halloween, horror", "Cadılar Bayramı, korku", ["/Seasonal/Halloween"], "scary"),
  christmas: kind("Holiday", "Christmas", "Noel, yılbaşı", ["/Seasonal/Christmas"], "xmas"),
  lunar: kind("Holiday", "Lunar New Year", "Ay Yeni Yılı", ["/Seasonal/Lunar New Year"], "chinese new year", "çin yeni yılı"),
  diwali: kind("Holiday", "Diwali", "Diwali", ["/Seasonal/Diwali"]),
  holi: kind("Holiday", "Holi", "Holi", ["/Seasonal/Holi"]),
  hanukkah: kind("Holiday", "Hanukkah", "Hanuka", ["/Seasonal/Hanukkah"]),
  kwanzaa: kind("Holiday", "Kwanzaa", "Kwanzaa", ["/Seasonal/Kwanzaa"]),
  symbols: kind("Other", "Symbols", "Semboller", ["/Special use/Symbols"]),
  // Not "redaction" or "redacted": two fonts have these names.
  censored: kind("Other", "Blacked out", "Karartma", ["/Special use/Redaction"]),
  barcode: kind("Other", "Barcode", "Barkod", ["/Special use/Barcode"]),
};

/** Lower case, and one i: "YAZI TİPİ" and "yazı tipi" are the same words. */
export const fold = (text: string) => text.toLowerCase().replaceAll("\u0307", "").replaceAll("ı", "i");

/** "Jetbrains-Mono" → "jetbrainsmono" */
export const keyOf = (name: string) => fold(name).replace(/[\s-]/g, "");

const BY_WORD = new Map(Object.entries(KINDS).flatMap(([id, { words }]) => [id, ...words].map((word) => [keyOf(word), id] as const)));

export const kindNamed = (word: string): string | null => BY_WORD.get(keyOf(word)) ?? null;
