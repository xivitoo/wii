/// <reference lib="webworker" />

export interface ConversionWorkerRequest {
  type: 'probe' | 'convert';
  taskId: string;
  wasmUrl: string;
}

export interface ConversionWorkerResponse {
  type: 'probe-result' | 'error';
  taskId: string;
  wasmLoaded?: boolean;
  multithreaded?: boolean;
  message?: string;
}

self.onmessage = async (event: MessageEvent<ConversionWorkerRequest>) => {
  const msg = event.data;
  const multithreaded =
    Boolean((globalThis as {crossOriginIsolated?: boolean}).crossOriginIsolated) &&
    typeof SharedArrayBuffer !== 'undefined';

  if (msg.type === 'probe') {
    try {
      const res = await fetch(msg.wasmUrl, {method: 'HEAD', cache: 'no-store'});
      const ct = res.headers.get('content-type') || '';
      const valid = res.ok && !ct.includes('text/html');
      self.postMessage({
        type: 'probe-result',
        taskId: msg.taskId,
        wasmLoaded: valid,
        multithreaded,
        message: valid
          ? undefined
          : 'El binario WebAssembly no está presente en este despliegue.',
      } satisfies ConversionWorkerResponse);
    } catch {
      self.postMessage({
        type: 'probe-result',
        taskId: msg.taskId,
        wasmLoaded: false,
        multithreaded,
        message: 'No se pudo comprobar la disponibilidad del módulo WASM.',
      } satisfies ConversionWorkerResponse);
    }
    return;
  }

  self.postMessage({
    type: 'error',
    taskId: msg.taskId,
    message:
      'La conversión por WebAssembly requiere compilar el crate Rust de wasm/ con wasm-pack y generar el paquete JS/WASM.',
  } satisfies ConversionWorkerResponse);
};
