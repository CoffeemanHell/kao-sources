export type Lang = "en" | "tr";

export const langOf = (locale: string): Lang => (/^tr\b/i.test(locale) ? "tr" : "en");

export const TEXT = {
  en: {
    title: "Fonts",
    kind: "Kind",
    ownText: "Your own text",
    more: "More",
    weight: "Weight",
    size: "Size",
    spacing: "Letter spacing",
    line: "Line height",
    b: "Bold",
    i: "Italic",
    u: "Underline",
    byKind: "Fonts by kind",
    none: "No font or kind is called “{}”.",
    down: "The font lists cannot be reached right now. Try again later.",
    sample: "The quick brown fox jumps over the lazy dog.",
  },
  tr: {
    title: "Yazı tipleri",
    kind: "Tür",
    ownText: "Kendi metniniz",
    more: "Daha fazla",
    weight: "Kalınlık",
    size: "Boyut",
    spacing: "Harf aralığı",
    line: "Satır yüksekliği",
    b: "Kalın",
    i: "İtalik",
    u: "Altı çizili",
    byKind: "Türe göre yazı tipleri",
    none: "“{}” adında bir yazı tipi ya da tür yok.",
    down: "Yazı tipi listelerine şu anda ulaşılamıyor. Daha sonra yeniden deneyin.",
    sample: "Pijamalı hasta yağız şoföre çabucak güvendi.",
  },
} as const;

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
