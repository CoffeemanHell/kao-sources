import { labelled } from "./card.ts";
import { esc } from "./html.ts";
import { translator } from "./locale.ts";

const t = translator("kaos-machine-slot.template");

export const today = () => new Date().toISOString().slice(0, 10);

const isDay = (date: string) => date.length === 10;

const formatDate = (date: string, locale: string) =>
  isDay(date) ? new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(date)) : date;

/** Whole years between two ISO dates, as " (88 years old)"; "" when either is unusable. */
const age = (birthday: string, on: string) => {
  if (!isDay(birthday) || !isDay(on)) return "";
  const years = Number(on.slice(0, 4)) - Number(birthday.slice(0, 4)) - (on.slice(5) < birthday.slice(5) ? 1 : 0);
  return years > 0 ? ` (${years} ${t("yearsOld")})` : "";
};

/** A person's "Born … (74 years old), Istanbul · Died …" line (HTML); a date is an ISO day, or only a year. */
export const lifeLine = ({ born, died, place }: { born?: string | null; died?: string | null; place?: string | null }, dateLocale: string) => {
  const ageNow = born && !died ? age(born, today()) : "";
  const ageThen = born && died ? age(born, died) : "";
  const birth = born ? [esc(formatDate(born, dateLocale)) + ageNow, esc(place)].filter(Boolean).join(", ") : "";
  const death = died ? esc(formatDate(died, dateLocale)) + ageThen : "";
  return [labelled(t("born"), birth), labelled(t("died"), death)].filter(Boolean).join(" · ");
};
