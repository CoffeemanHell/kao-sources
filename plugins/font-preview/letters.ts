import { brotliDecompressSync } from "node:zlib";

/** Numbers of the tables WOFF2 names by number. */
const [CMAP, GLYF, LOCA, NAMED] = [0, 10, 11, 63];
const MAX_BYTES = 64 * 1024 * 1024;

/** The table of letters in a WOFF2 file (https://www.w3.org/TR/WOFF2/): never transformed, only compressed with the others. */
const cmapIn = (file: Buffer): Buffer => {
  if (file.toString("latin1", 0, 4) !== "wOF2" || file.toString("latin1", 4, 8) === "ttcf") throw new Error("not one WOFF2 font");
  let at = 48;
  // Seven bits a byte, the high bit says that more follow.
  const readLength = () => {
    let value = 0;
    let byte: number;
    do {
      byte = file.readUInt8(at++);
      value = value * 128 + (byte & 127);
    } while (byte & 128);
    return value;
  };
  let [offset, start, end] = [0, 0, 0];
  for (let left = file.readUInt16BE(12); left > 0; left--) {
    const flags = file.readUInt8(at++);
    const [table, transform] = [flags & 63, flags >> 6];
    const isCmap = table === CMAP || (table === NAMED && file.toString("latin1", at, at + 4) === "cmap");
    if (table === NAMED) at += 4;
    let length = readLength();
    if (transform !== (table === GLYF || table === LOCA ? 3 : 0)) length = readLength();
    if (isCmap) [start, end] = [offset, offset + length];
    offset += length;
  }
  return brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20)), { maxOutputLength: MAX_BYTES }).subarray(start, end);
};

/** Format 4: runs of letters up to U+FFFF. */
const shortLetters = (table: Buffer): number[] => {
  const size = table.readUInt16BE(6);
  const letters: number[] = [];
  for (let at = 14; at < 14 + size; at += 2) {
    const [end, start, delta] = [table.readUInt16BE(at), table.readUInt16BE(at + size + 2), table.readUInt16BE(at + 2 * size + 2)];
    const slot = at + 3 * size + 2;
    const away = table.readUInt16BE(slot);
    for (let code = start; code <= end && code < 0xffff; code++) {
      const glyph = away ? table.readUInt16BE(slot + away + 2 * (code - start)) : (code + delta) & 0xffff;
      if (glyph) letters.push(code);
    }
  }
  return letters;
};

/** Format 12: runs of any letters. */
const longLetters = (table: Buffer): number[] => {
  const letters: number[] = [];
  for (let at = 16, left = table.readUInt32BE(12); left > 0; left--, at += 12) {
    const [start, end, glyph] = [table.readUInt32BE(at), table.readUInt32BE(at + 4), table.readUInt32BE(at + 8)];
    for (let code = start; code <= Math.min(end, 0x10ffff); code++) if (glyph + code - start) letters.push(code);
  }
  return letters;
};

/** The letters a WOFF2 file draws, as code points. */
export const lettersIn = (file: Buffer): number[] => {
  const cmap = cmapIn(file);
  const tables = Array.from({ length: cmap.readUInt16BE(2) }, (_, i) => cmap.subarray(cmap.readUInt32BE(8 + 8 * i)));
  const long = tables.find((table) => table.readUInt16BE(0) === 12);
  if (long) return longLetters(long);
  const short = tables.find((table) => table.readUInt16BE(0) === 4);
  return short ? shortLetters(short) : [];
};
