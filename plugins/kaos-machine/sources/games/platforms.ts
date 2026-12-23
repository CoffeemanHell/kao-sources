import type { Console } from "./types.ts";

/**
 * Every console, once: its name on a card, the word its Wikipedia search adds, and its Wikidata item (P400).
 */
export const CONSOLES: Readonly<Record<Console, { name: string; hint: string; item: string }>> = Object.freeze({
  ps1: { name: "PS1", hint: "PS1", item: "Q10677" },
  ps2: { name: "PS2", hint: "PS2", item: "Q10680" },
  ps3: { name: "PS3", hint: "PS3", item: "Q10683" },
  ps4: { name: "PS4", hint: "PS4", item: "Q5014725" },
  gc: { name: "GameCube", hint: "GC", item: "Q182172" },
  wii: { name: "Wii", hint: "Wii", item: "Q8079" },
  wiiu: { name: "Wii U", hint: "WiiU", item: "Q56942" },
  ds: { name: "DS", hint: "DS", item: "Q170323" },
  "3ds": { name: "3DS", hint: "3DS", item: "Q203597" },
  switch: { name: "Switch", hint: "Switch", item: "Q19610114" },
});
