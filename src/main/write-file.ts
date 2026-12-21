import { promises as fs } from 'node:fs';

/**
 * Write a file so that, whatever happens (a crash, a power cut), it is either the old version or
 * the complete new one: written next to it, forced onto the disk, then put in its place.
 */
export async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp`;
  const handle = await fs.open(tmp, 'w');
  try {
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmp, file);
}
