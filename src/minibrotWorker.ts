/** Runs the minibrot search (minibrot.ts) off the main thread: deep searches take seconds. */
import { findMinibrot, type MinibrotRequest } from './minibrot';

self.onmessage = (e: MessageEvent<MinibrotRequest>) => {
  try {
    postMessage(findMinibrot(e.data));
  } catch (err) {
    postMessage({ ok: false, reason: 'error', message: String(err) });
  }
};
