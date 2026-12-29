// src/lib/darkroomWorker.ts
// Off-thread Web Worker running processAstroImage using transferable RGBA buffers.
import { processAstroImage, type DarkroomSettings } from './astroProcessing.ts';

export interface DarkroomWorkerRequest {
  id: number;
  width: number;
  height: number;
  buffer: ArrayBuffer;
  settings: DarkroomSettings;
}

export interface DarkroomWorkerResponse {
  id: number;
  width?: number;
  height?: number;
  buffer?: ArrayBuffer;
  histogram?: { r: number[]; g: number[]; b: number[]; l: number[] };
  clippedLowPct?: number;
  clippedHighPct?: number;
  error?: string;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<DarkroomWorkerRequest>) => void) | null;
  postMessage: (message: DarkroomWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (ev: MessageEvent<DarkroomWorkerRequest>) => {
  const { id, width, height, buffer, settings } = ev.data;
  try {
    const source = new ImageData(new Uint8ClampedArray(buffer), width, height);
    const result = processAstroImage(source, settings);
    const outBuffer = result.imageData.data.buffer;
    workerScope.postMessage(
      {
        id,
        width: result.imageData.width,
        height: result.imageData.height,
        buffer: outBuffer,
        histogram: result.histogram,
        clippedLowPct: result.clippedLowPct,
        clippedHighPct: result.clippedHighPct,
      },
      [outBuffer],
    );
  } catch (err) {
    workerScope.postMessage({
      id,
      error: err instanceof Error ? err.message : 'Darkroom worker processing failed.',
    });
  }
};
