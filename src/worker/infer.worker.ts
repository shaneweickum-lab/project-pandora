/// <reference lib="webworker" />
import { LocalLlm, toMessages } from '../models/engine';

// Model inference lives in its own worker: the UI never blocks, and terminating this worker
// is how a download/load is cancelled and how memory is released.
let llm: LocalLlm | null = null;
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      llm = await LocalLlm.load({ ...m.opts, onProgress: p => post({ type: 'progress', p }) });
      post({ type: 'loaded', loadMs: llm.loadMs });
    } else if (m.type === 'generate') {
      if (!llm) throw new Error('no model loaded');
      post({ type: 'result', id: m.id, r: await llm.generate(toMessages(m.prompt), m.g) });
    } else if (m.type === 'dispose') { await llm?.dispose(); llm = null; post({ type: 'disposed' }); }
  } catch (err) { post({ type: 'error', id: m.id, message: (err as Error).message }); }
};
