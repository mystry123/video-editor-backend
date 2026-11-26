// The render benchmark's argument parsing and maths, and the renderVideo
// options it relies on (frame range, per-call tab count).
import { describe, expect, it, vi } from 'vitest';

const renderer = vi.hoisted(() => ({
  ensureBrowser: vi.fn(async () => undefined),
  openBrowser: vi.fn(async () => ({ close: vi.fn() })),
  selectComposition: vi.fn(async () => ({ durationInFrames: 900 })),
  renderMedia: vi.fn(async () => undefined),
  renderStill: vi.fn(),
  makeCancelSignal: vi.fn(() => ({ cancelSignal: vi.fn(), cancel: vi.fn() })),
}));
vi.mock('@remotion/renderer', () => renderer);
vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>();
  return { ...actual, default: { ...actual, mkdir: vi.fn(async () => undefined), stat: vi.fn(async () => ({ size: 10 })) } };
});

const { parseArgs, summarize } = await import('../../src/scripts/render-benchmark');
const { renderVideo } = await import('../../src/services/render.service');
const { env } = await import('../../src/config/env');

describe('render benchmark', () => {
  it('parses its arguments with defaults', () => {
    expect(parseArgs(['--job', 'j1'])).toEqual({ job: 'j1', frames: 600, concurrency: [2, 3, 4], repeat: 1 });
    expect(parseArgs(['--job', 'j1', '--frames', '0', '--concurrency', '4, 8', '--repeat', '2'])).toEqual({ job: 'j1', frames: 0, concurrency: [4, 8], repeat: 2 });
    expect(() => parseArgs([])).toThrow(/--job/);
    expect(() => parseArgs(['--job', 'j', '--concurrency', '0'])).toThrow(/concurrency/);
  });

  it('reports frames per second and render time per video second', () => {
    expect(summarize(600, 30, 120_000)).toEqual({ seconds: 120, renderFps: 5, perVideoSecond: 6 });
  });
});

describe('renderVideo options', () => {
  const base = { serveUrl: '/b', project: { fps: 30 }, elements: [], outputFormat: 'mp4', outputPath: '/tmp/x/o.mp4' };

  it('renders all frames with REMOTION_CONCURRENCY by default', async () => {
    env.remotionConcurrency = null;
    const result = await renderVideo(base);
    const opts = renderer.renderMedia.mock.calls.at(-1)![0] as any;
    expect(opts.concurrency).toBeNull();
    expect(opts.frameRange).toBeUndefined();
    expect(result.frames).toBe(900);
  });

  it('takes a frame range and a tab count for one call', async () => {
    const result = await renderVideo({ ...base, frameRange: [0, 299], concurrency: 4 });
    const opts = renderer.renderMedia.mock.calls.at(-1)![0] as any;
    expect(opts).toMatchObject({ concurrency: 4, frameRange: [0, 299] });
    expect(result.frames).toBe(300);
  });
});
