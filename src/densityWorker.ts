/**
 * Worker of the density pool (density.ts): plays the same source as the job on the main
 * thread, with its own random numbers, and sends back histogram increments.
 */
import type { DensityJob } from './density';
import { makeDensityJob } from './densityJobs';

let job: DensityJob | null = null;
let jobId = 0;

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'start') {
    job = makeDensityJob(m.params, 0, m.w, m.h);
    job.unbounded();
    jobId = m.id;
  } else if (m.type === 'run') {
    if (!job || m.id !== jobId) {
      // Nothing to play for this id: answer anyway, so the slot becomes free.
      self.postMessage({ id: m.id, idx: new Uint32Array(0), hits: new Uint32Array(0), tsum: new Uint32Array(0), steps: 0, inView: 0 });
      return;
    }
    const d = job.runSlice(jobId, m.ms);
    self.postMessage(d, { transfer: [d.idx.buffer, d.hits.buffer, d.tsum.buffer] });
  }
};
