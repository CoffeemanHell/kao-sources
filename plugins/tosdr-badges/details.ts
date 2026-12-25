/** What a point means for the user, worst first; ToS;DR's neutral points are not shown. */
export const TONES = ["blocker", "bad", "good"] as const;
export type Tone = (typeof TONES)[number];
export type Point = { caseId: number; title: string; tone: Tone };
export type Details = { points: Point[]; counts: Record<Tone, number> };

const MAX_POINTS = 5;

/** The points worth showing of ToS;DR's answer for one service, and how many approved ones it has of each kind. */
export const toDetails = (service: any): Details => {
  const approved: any[] = (service.points ?? []).filter((point: any) => point.status === "approved" && point.case);
  const counts = { blocker: 0, bad: 0, good: 0 };
  const points = new Map<number, Point>();
  for (const tone of TONES) {
    const cases = approved.map((point) => point.case).filter((c) => c.classification === tone);
    counts[tone] = cases.length;
    for (const { id, title, localized_title } of cases.toSorted((a, b) => b.weight - a.weight)) {
      // Curators keep retired wordings ("[DEPRECATED] very broad") that say nothing on their own.
      if (!points.has(id) && !title.startsWith("[DEPRECATED]")) points.set(id, { caseId: id, title: localized_title || title, tone });
    }
  }
  return { points: [...points.values()].slice(0, MAX_POINTS), counts };
};
