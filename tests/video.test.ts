import { describe, expect, it } from 'vitest';
import { createDefaultParams } from '../src/params';
import { videoKeyframes, videoSize } from '../src/video';

describe('video size', () => {
  it('keeps a small view as it is', () => {
    expect(videoSize(1280, 720)).toEqual([1280, 720]);
  });

  it('caps the longest side at 1920', () => {
    expect(videoSize(3840, 2160)).toEqual([1920, 1080]);
    expect(videoSize(1000, 4000)).toEqual([480, 1920]);
  });

  it('always returns even sides of at least 2', () => {
    for (const [w, h] of [
      [1, 1],
      [101, 51],
      [3, 4000],
    ]) {
      const [vw, vh] = videoSize(w, h);
      expect(vw % 2).toBe(0);
      expect(vh % 2).toBe(0);
      expect(vw).toBeGreaterThanOrEqual(2);
      expect(vh).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('video keyframes', () => {
  it('needs at least one keyframe at the default view', () => {
    expect(videoKeyframes(createDefaultParams())).toBe(1);
  });

  it('adds one keyframe per zoom doubling', () => {
    const p = createDefaultParams();
    const base = p.scale;
    p.scale = base / 4;
    expect(videoKeyframes(p)).toBe(2);
    p.scale = base / 8;
    expect(videoKeyframes(p)).toBe(3);
  });

  it('never goes below one when the view is zoomed out', () => {
    const p = createDefaultParams();
    p.scale *= 10;
    expect(videoKeyframes(p)).toBe(1);
  });
});
