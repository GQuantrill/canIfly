import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as unzipper from 'unzipper';
import { parseBuildFromUrl } from './parse.js';
import type { SdeSource } from './importer.js';

// CCP's "latest" URL 302s to a versioned file that names the build, e.g.
// .../tranquility/eve-online-static-data-3851707-jsonl.zip. Fixed host, no
// user input: nothing here can be pointed elsewhere.
export const SDE_URL = 'https://developers.eveonline.com/static-data/eve-online-static-data-latest-jsonl.zip';
const SDE_HOST = 'developers.eveonline.com';

// The zip is ~100 MB. The cap stops a runaway body filling the disk; the
// timeout stops a stalled download holding the import lock forever.
const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 20 * 60 * 1000;
// No real SDE line is anywhere near this; bigger means a corrupt entry.
const MAX_LINE_CHARS = 16 * 1024 * 1024;

export const SDE_CACHE_DIR = join(process.cwd(), '.sde-cache');

/** The latest build CCP offers, from one HEAD request. Null if unreachable. */
export async function fetchLatestBuild(): Promise<string | null> {
  try {
    const res = await fetch(SDE_URL, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    return parseBuildFromUrl(res.headers.get('location') ?? '');
  } catch {
    return null;
  }
}

/** Downloads the latest SDE into the cache dir. Returns the zip's path. */
export async function downloadSde(log: (msg: string) => void = () => {}): Promise<string> {
  await mkdir(SDE_CACHE_DIR, { recursive: true });
  const res = await fetch(SDE_URL, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok || !res.body) throw new Error(`SDE download failed: HTTP ${res.status}`);
  if (new URL(res.url).hostname !== SDE_HOST) throw new Error(`SDE download redirected off ${SDE_HOST}`);
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > MAX_DOWNLOAD_BYTES) throw new Error(`SDE download too large (${declared} bytes)`);

  const tmp = join(SDE_CACHE_DIR, `sde-${process.pid}.zip.part`);
  const dest = join(SDE_CACHE_DIR, 'sde.zip');
  let received = 0;
  let lastLogged = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      received += chunk.length;
      if (received > MAX_DOWNLOAD_BYTES) { cb(new Error('SDE download exceeded size cap')); return; }
      if (received - lastLogged >= 20e6) { lastLogged = received; log(`downloaded ${(received / 1e6).toFixed(0)} MB`); }
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), meter, createWriteStream(tmp));
    await rename(tmp, dest);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  log(`downloaded ${(received / 1e6).toFixed(1)} MB`);
  return dest;
}

/** Streams JSONL entries out of an SDE zip on disk, line by line. */
export async function openSdeZip(path: string): Promise<SdeSource> {
  const dir = await unzipper.Open.file(path);
  return {
    async *lines(file: string) {
      const entry = dir.files.find((f) => f.path === file);
      if (!entry) throw new Error(`${file} not found in SDE zip`);
      const rl = createInterface({ input: entry.stream(), crlfDelay: Infinity });
      for await (const line of rl) {
        if (line.length > MAX_LINE_CHARS) throw new Error(`${file}: line too long`);
        yield line;
      }
    },
  };
}
