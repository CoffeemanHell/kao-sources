// Lists kept on disk, zstd-compressed, so a degoog restart does not download them again.
// degoog's own cache lives in memory only (unless Valkey is set up); the plugin folder is replaced on every deploy.
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { constants, zstdCompress, zstdDecompress } from "node:zlib";
import { debug } from "./log.ts";

const compress = promisify(zstdCompress);
const decompress = promisify(zstdDecompress);

// Written once a day, read on every start: the slowest level costs ~1 s once and saves a third of the disk.
const LEVEL = 19;

/**
 * Beside degoog's plugins folder: data/plugins/kaos-machine → data/cache/kaos-machine, like the image-search plugin's
 * data/cache/image-search. Derived from where the plugin lives, so no setting or input can move it.
 */
let base = fileURLToPath(new URL("../../../cache/kaos-machine/", import.meta.url));
const folder = () => base;

/** Tests keep their lists in a throwaway folder. */
export const useStoreFolder = (path: string) => {
  base = path;
};

/** A list's file; the name cannot leave the folder. */
export const storedPath = (name: string) => join(folder(), `${name.replaceAll(/[^\w-]/g, "_")}.zst`);

export type Stored = { text: string; savedAt: number };

/** The list as it was written, with when; null when there is none or it cannot be read. */
export const readStored = async (name: string): Promise<Stored | null> => {
  const path = storedPath(name);
  try {
    const [{ mtimeMs }, bytes] = await Promise.all([stat(path), readFile(path)]);
    return { text: (await decompress(bytes)).toString("utf8"), savedAt: mtimeMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") debug(`disk store: could not read ${name}:`, error);
    return null;
  }
};

const writing = new Set<Promise<void>>();

/** Writes the list; a half-written file never replaces a whole one. A failure only costs a download next start. */
export const writeStored = (name: string, text: string): Promise<void> => {
  const write = save(name, text).finally(() => writing.delete(write));
  writing.add(write);
  return write;
};

const save = async (name: string, text: string): Promise<void> => {
  const path = storedPath(name);
  const partial = `${path}.${process.pid}.partial`;
  try {
    await mkdir(folder(), { recursive: true });
    await writeFile(partial, await compress(Buffer.from(text, "utf8"), { params: { [constants.ZSTD_c_compressionLevel]: LEVEL } }));
    await rename(partial, path);
  } catch (error) {
    debug(`disk store: could not write ${name}:`, error);
    await rm(partial, { force: true }).catch(() => { });
  }
};

/** Deletes one stored file; unlike a write, a failure is thrown so the caller can try again. */
export const removeStored = async (name: string): Promise<void> => {
  await Promise.all(writing);
  await rm(storedPath(name), { force: true });
};

/** Every stored list, so tests start from nothing; a write still running finishes first. */
export const clearStored = async () => {
  await Promise.all(writing);
  await rm(folder(), { recursive: true, force: true });
};
