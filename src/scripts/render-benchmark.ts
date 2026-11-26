// scripts/render-benchmark.ts
//
// Times local renders (RENDER_PROVIDER=local) of one saved project at several
// browser-tab counts, so render settings and machine sizes can be compared on
// the same input. It renders to a temp file and deletes it: nothing is
// uploaded, charged or written to the database (it only reads the job).
//
//   node dist/scripts/render-benchmark.js --job <renderJobId> [--frames 600] [--concurrency 2,3,4] [--repeat 1]
//   pnpm tsx src/scripts/render-benchmark.ts --job <renderJobId>
//
// --job       a render job whose saved project to render (any status)
// --frames    render only the first N frames (default 600: 20 s at 30 fps); 0 = all
// --concurrency  comma-separated tab counts to try (default: 2,3,4)
// --repeat    runs per tab count (default 1)
//
// A short warm-up render runs first so Chrome start-up and media caching
// don't count against the first setting.

import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { RenderJob } from '../models/RenderJob';
import { closeBrowser, renderVideo, resolveServeUrl } from '../services/render.service';

export interface BenchmarkArgs {
  job: string;
  frames: number;
  concurrency: number[];
  repeat: number;
}

export function parseArgs(argv: string[]): BenchmarkArgs {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const job = get('job');
  if (!job) throw new Error('--job <renderJobId> is required');
  const frames = get('frames') === undefined ? 600 : Number(get('frames'));
  const concurrency = (get('concurrency') || '2,3,4').split(',').map((n) => Number(n.trim()));
  const repeat = get('repeat') === undefined ? 1 : Number(get('repeat'));
  if (!Number.isInteger(frames) || frames < 0) throw new Error('--frames must be a whole number (0 = all)');
  if (concurrency.some((n) => !Number.isInteger(n) || n < 1)) throw new Error('--concurrency must be whole numbers ≥ 1');
  if (!Number.isInteger(repeat) || repeat < 1) throw new Error('--repeat must be ≥ 1');
  return { job, frames, concurrency, repeat };
}

/** Frames per second and seconds of render per second of video */
export function summarize(frames: number, fps: number, ms: number) {
  const seconds = ms / 1000;
  return { seconds, renderFps: frames / seconds, perVideoSecond: seconds / (frames / fps) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await mongoose.connect(env.mongodbUri);
  const job = await RenderJob.findById(args.job).select('+inputProps outputFormat scale').lean();
  await mongoose.disconnect();
  if (!job) throw new Error(`Render job ${args.job} not found`);

  const project = (job as any).inputProps?.project;
  const elements = (job as any).inputProps?.elements || [];
  const fps = Number(project?.fps) || 30;
  const total = Math.ceil((Number(project?.duration) || 0) * fps);
  const frames = args.frames === 0 ? total : Math.min(args.frames, total);
  const serveUrl = await resolveServeUrl();
  const outputPath = path.join(os.tmpdir(), 'shotline-benchmark', `${args.job}.${job.outputFormat || 'mp4'}`);
  const base = {
    serveUrl,
    project,
    elements,
    outputFormat: job.outputFormat || 'mp4',
    scale: job.scale || 1,
    outputPath,
    frameRange: [0, frames - 1] as [number, number],
  };

  console.log(
    `${os.cpus().length} CPUs (${os.cpus()[0]?.model}), ${Math.round(os.totalmem() / 2 ** 30)} GB | ` +
      `${project?.width}x${project?.height} @ ${fps} fps, scale ${base.scale} | ${frames} of ${total} frames | bundle ${serveUrl}`
  );

  try {
    // Warm-up: Chrome start, composition load, first media fetches.
    await renderVideo({ ...base, frameRange: [0, Math.min(frames, 30) - 1] });

    for (const tabs of args.concurrency) {
      for (let run = 1; run <= args.repeat; run++) {
        const started = Date.now();
        await renderVideo({ ...base, concurrency: tabs });
        const s = summarize(frames, fps, Date.now() - started);
        const row = `tabs ${tabs}${args.repeat > 1 ? ` run ${run}` : ''}: ${s.seconds.toFixed(1)} s, ${s.renderFps.toFixed(1)} fps, ${s.perVideoSecond.toFixed(2)} s per video second`;
        console.log(row);
      }
    }
  } finally {
    await closeBrowser();
    await fs.rm(path.dirname(outputPath), { recursive: true, force: true }).catch(() => undefined);
  }
}

if (require.main === module) {
  main().then(
    () => process.exit(0),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
  );
}
