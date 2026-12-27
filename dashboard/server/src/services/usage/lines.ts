import fs from 'fs';

export interface NewLines { lines: string[]; next: number; more: boolean }

const NEWLINE = 0x0a;

const CHUNK_BYTES = 8 * 1024 * 1024;

/** As readNewLinesStrict, but a file that cannot be read has nothing new. */
export async function readNewLines(file: string, from: number, chunkBytes = CHUNK_BYTES): Promise<NewLines> {
  return readNewLinesStrict(file, from, chunkBytes).catch(() => ({ lines: [], next: from, more: false }));
}

/**
 * Reads the complete lines that start at byte offset `from`. Offsets are bytes.
 * Only text up to the last newline is returned; a trailing unfinished line is
 * neither returned nor skipped. A line longer than one chunk keeps reading
 * until a newline or the end of the file. Rejects when the file cannot be
 * opened or read.
 */
export async function readNewLinesStrict(file: string, from: number, chunkBytes = CHUNK_BYTES): Promise<NewLines> {
  const none: NewLines = { lines: [], next: from, more: false };
  const handle = await fs.promises.open(file, 'r');
  try {
    const size = (await handle.stat()).size;
    if (from >= size) return none;
    const pieces: Buffer[] = [];
    let read = 0;
    let cut = -1;
    while (from + read < size) {
      const buf = Buffer.alloc(Math.min(chunkBytes, size - from - read));
      const { bytesRead } = await handle.read(buf, 0, buf.length, from + read);
      if (bytesRead === 0) break;
      const piece = buf.subarray(0, bytesRead);
      const at = piece.lastIndexOf(NEWLINE);
      pieces.push(piece);
      read += bytesRead;
      if (at >= 0) { cut = read - bytesRead + at + 1; break; }
    }
    if (cut < 0) return none;
    const whole = Buffer.concat(pieces).subarray(0, cut);
    const lines: string[] = [];
    let start = 0;
    for (let at = whole.indexOf(NEWLINE); at >= 0; at = whole.indexOf(NEWLINE, start)) {
      lines.push(whole.toString('utf8', start, at));
      start = at + 1;
    }
    const next = from + cut;
    const more = (await handle.stat()).size > from + read;
    return { lines, next, more };
  } finally {
    await handle.close().catch(() => undefined);
  }
}
