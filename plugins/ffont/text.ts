export type Lang = "en" | "tr";

export const langOf = (locale: string): Lang => (/^tr\b/i.test(locale) ? "tr" : "en");

/** Every label in English and in Turkish. */
const LABELS = {
  title: ["Fonts", "Yazı tipleri"],
  kind: ["Kind", "Tür"],
  ownText: ["Your own text", "Kendi metniniz"],
  more: ["More", "Daha fazla"],
  weight: ["Weight", "Kalınlık"],
  size: ["Size", "Boyut"],
  spacing: ["Letter spacing", "Harf aralığı"],
  line: ["Line height", "Satır yüksekliği"],
  b: ["Bold", "Kalın"],
  i: ["Italic", "İtalik"],
  u: ["Underline", "Altı çizili"],
  byKind: ["Fonts by kind", "Türe göre yazı tipleri"],
  none: ["No font or kind is called “{}”.", "“{}” adında bir yazı tipi ya da tür yok."],
  down: ["The font lists cannot be reached right now. Try again later.", "Yazı tipi listelerine şu anda ulaşılamıyor. Daha sonra yeniden deneyin."],
  off: ["ffont is turned off in the settings.", "ffont ayarlarda kapalı."],
  copy: ["Copy CSS", "CSS'i kopyala"],
  copied: ["Copied", "Kopyalandı"],
  download: ["Download", "İndir"],
  preparing: ["Preparing…", "Hazırlanıyor…"],
  weights: ["All weights", "Tüm kalınlıklar"],
  letters: ["Characters", "Karakterler"],
  count: ["{} characters", "{} karakter"],
  first: ["The first {} of {} characters", "{} karakter, toplam {}"],
  missing: ["This font does not have this character: {}", "Bu karakter bu yazı tipinde yok: {}"],
  missingMany: ["This font does not have these characters: {}", "Bu karakterler bu yazı tipinde yok: {}"],
  similar: ["Similar fonts", "Benzer yazı tipleri"],
  alone: ["No similar font found.", "Benzer yazı tipi bulunamadı."],
  sample: ["The quick brown fox jumps over the lazy dog.", "Pijamalı hasta yağız şoföre çabucak güvendi."],
} as const;

type Labels = Record<keyof typeof LABELS, string>;
const labelsAt = (index: 0 | 1) => Object.fromEntries(Object.entries(LABELS).map(([name, label]) => [name, label[index]])) as Labels;

export const TEXT: Readonly<Record<Lang, Labels>> = { en: labelsAt(0), tr: labelsAt(1) };

/** Text for fonts made for another script, by Fontsource's name for it. */
export const SAMPLES: Readonly<Record<string, string>> = {
  arabic: "نص حكيم له سر قاطع وذو شأن عظيم",
  "chinese-simplified": "天地玄黄 宇宙洪荒",
  "chinese-traditional": "天地玄黃 宇宙洪荒",
  cyrillic: "Съешь же ещё этих мягких французских булок",
  devanagari: "नमस्ते दुनिया",
  emoji: "😀 🎉 🍕 🚀 🌈 🐱",
  hebrew: "דג סקרן שט בים מאוכזב",
  japanese: "いろはにほへと ちりぬるを",
  khmer: "សួស្តី​ពិភពលោក",
  korean: "다람쥐 헌 쳇바퀴에 타고파",
  sinhala: "ආයුබෝවන් ලෝකය",
  tamil: "வணக்கம் உலகம்",
  thai: "สวัสดีชาวโลก",
};

/** Icon fonts draw an icon for its name. */
export const ICONS = "home search favorite settings";
