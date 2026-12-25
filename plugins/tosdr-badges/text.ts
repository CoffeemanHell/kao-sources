import type { Tone } from "./details.ts";
import type { Grade, Rated } from "./list.ts";

export type Lang = "en" | "de" | "fr" | "es" | "nl" | "tr";
type Text = Record<"label" | Grade | "unreviewed" | "unavailable" | Tone | "more", string>;

/** The card's own words. ToS;DR has its points in all of these but Turkish (titles-tr.json). */
export const TEXT: Record<Lang, Text> = {
  en: {
    label: "{name}: ToS;DR grade {grade}",
    A: "Fair terms that respect your rights",
    B: "Fair terms with room to improve",
    C: "Acceptable terms, some points need attention",
    D: "Uneven terms with important problems",
    E: "Terms that raise serious concerns",
    unreviewed: "Not fully reviewed yet; the grade may change.",
    unavailable: "Details could not be loaded.",
    blocker: "Very bad",
    bad: "Bad",
    good: "Good",
    more: "Read more on ToS;DR",
  },
  de: {
    label: "{name}: ToS;DR-Note {grade}",
    A: "Faire Bedingungen, die deine Rechte achten",
    B: "Faire Bedingungen, aber mit Luft nach oben",
    C: "Annehmbare Bedingungen, einige Punkte verdienen Beachtung",
    D: "Unausgewogene Bedingungen mit wichtigen Problemen",
    E: "Bedingungen, die ernste Bedenken wecken",
    unreviewed: "Noch nicht vollständig geprüft, die Note kann sich ändern.",
    unavailable: "Details konnten nicht geladen werden.",
    blocker: "Sehr schlecht",
    bad: "Schlecht",
    good: "Gut",
    more: "Mehr auf ToS;DR",
  },
  fr: {
    label: "{name} : note ToS;DR {grade}",
    A: "Conditions équitables, qui respectent vos droits",
    B: "Conditions équitables, mais perfectibles",
    C: "Conditions acceptables, certains points méritent attention",
    D: "Conditions déséquilibrées, avec des problèmes importants",
    E: "Conditions qui soulèvent de sérieuses inquiétudes",
    unreviewed: "Pas encore entièrement évalué, la note peut changer.",
    unavailable: "Impossible de charger les détails.",
    blocker: "Très mauvais",
    bad: "Mauvais",
    good: "Bon",
    more: "En savoir plus sur ToS;DR",
  },
  es: {
    label: "{name}: nota ToS;DR {grade}",
    A: "Condiciones justas que respetan tus derechos",
    B: "Condiciones justas, pero mejorables",
    C: "Condiciones aceptables, algunos puntos requieren atención",
    D: "Condiciones desequilibradas, con problemas importantes",
    E: "Condiciones que plantean serias preocupaciones",
    unreviewed: "Aún no se ha revisado por completo; la nota puede cambiar.",
    unavailable: "No se pudieron cargar los detalles.",
    blocker: "Muy malo",
    bad: "Malo",
    good: "Bueno",
    more: "Más información en ToS;DR",
  },
  nl: {
    label: "{name}: ToS;DR-cijfer {grade}",
    A: "Eerlijke voorwaarden die je rechten respecteren",
    B: "Eerlijke voorwaarden, maar voor verbetering vatbaar",
    C: "Acceptabele voorwaarden, enkele punten vragen aandacht",
    D: "Onevenwichtige voorwaarden met belangrijke problemen",
    E: "Voorwaarden die ernstige zorgen oproepen",
    unreviewed: "Nog niet volledig beoordeeld, het cijfer kan veranderen.",
    unavailable: "Details konden niet worden geladen.",
    blocker: "Zeer slecht",
    bad: "Slecht",
    good: "Goed",
    more: "Meer op ToS;DR",
  },
  tr: {
    label: "{name}: ToS;DR notu {grade}",
    A: "Koşulları adil, haklarına saygılı",
    B: "Koşulları adil, eksikleri var",
    C: "Koşulları idare eder, dikkat isteyen noktalar var",
    D: "Koşulları dengesiz, önemli sorunlar var",
    E: "Koşulları ciddi kaygı veriyor",
    unreviewed: "Henüz tam incelenmedi, not değişebilir.",
    unavailable: "Ayrıntılar alınamadı.",
    blocker: "Çok kötü",
    bad: "Kötü",
    good: "İyi",
    more: "ToS;DR'de oku",
  },
};

/** The first language of an Accept-Language header this plugin has, else English. */
export const pickLanguage = (header: string | null): Lang => {
  const wanted = (header ?? "")
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.toLowerCase().split(";").map((piece) => piece.trim());
      const q = params.find((param) => param.startsWith("q="));
      return { lang: tag.split("-")[0], q: q ? Number(q.slice(2)) : 1 };
    })
    .filter(({ q }) => q > 0)
    .toSorted((a, b) => b.q - a.q);
  return (wanted.find(({ lang }) => Object.hasOwn(TEXT, lang))?.lang ?? "en") as Lang;
};

/** "Reddit: ToS;DR grade D" */
export const label = ({ name, grade }: Rated, lang: Lang): string =>
  TEXT[lang].label.replace("{grade}", grade).replace("{name}", () => name);
