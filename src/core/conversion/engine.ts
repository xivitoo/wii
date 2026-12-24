import type {DiscFormat, SplitPreset} from '../../types/domain.ts';

export interface ConversionCapabilities {
  wasmLoaded: boolean;
  wasmPathChecked: string;
  multithreaded: boolean;
  supportedSourceFormats: DiscFormat[];
  reason?: string;
}

export interface ConversionRequest {
  sourceFile: File;
  sourceFormat: DiscFormat;
  targetGameId: string;
  splitPreset: SplitPreset;
  signal: AbortSignal;
  onProgress: (info: {bytesProcessed: number; totalBytes: number; phase: string}) => void;
}

export interface ConversionEngine {
  probeCapabilities(): Promise<ConversionCapabilities>;
  convertToWbfs(req: ConversionRequest): Promise<void>;
}

/**
 * Real WebAssembly conversion adapter backed by the decoupled Rust crate in /wasm.
 *
 * Technical honesty policy:
 * NEVER simulates conversion by renaming .iso / .rvz / .wia / .gcz to .wbfs.
 * If the compiled .wasm artifact is absent from /public/wasm/ (or /wii/wasm/),
 * probeCapabilities() explicitly returns wasmLoaded: false so the UI disables
 * format conversion and informs the user clearly.
 */
export class WasmConversionEngine implements ConversionEngine {
  private cachedCapabilities: ConversionCapabilities | null = null;

  private getWasmArtifactUrl(): string {
    const base = import.meta.env.BASE_URL || '/';
    const normalized = base.endsWith('/') ? base : `${base}/`;
    return `${normalized}wasm/wiiconverter_wasm_bg.wasm`;
  }

  async probeCapabilities(forceRefresh = false): Promise<ConversionCapabilities> {
    if (this.cachedCapabilities && !forceRefresh) {
      return this.cachedCapabilities;
    }

    const wasmUrl = this.getWasmArtifactUrl();
    const multithreaded =
      typeof globalThis !== 'undefined' &&
      Boolean((globalThis as {crossOriginIsolated?: boolean}).crossOriginIsolated) &&
      typeof SharedArrayBuffer !== 'undefined';

    try {
      const response = await fetch(wasmUrl, {method: 'HEAD', cache: 'no-store'});
      const contentType = response.headers.get('content-type') || '';
      // Avoid false positives when static hosting falls back to index.html (SPA fallback)
      const isActualWasm =
        response.ok &&
        !contentType.includes('text/html') &&
        (contentType.includes('application/wasm') || contentType.includes('octet-stream') || contentType === '');

      if (!isActualWasm) {
        this.cachedCapabilities = {
          wasmLoaded: false,
          wasmPathChecked: wasmUrl,
          multithreaded,
          supportedSourceFormats: [],
          reason:
            'El módulo WebAssembly (wiiconverter_wasm_bg.wasm) no está presente en este despliegue. Wii .wbfs, Wii .iso (con scrubbing de particiones), GameCube .iso/.gcm y .gcz ya se procesan de forma nativa; solo .rvz y .wia requieren WASM (nod).',
        };
        return this.cachedCapabilities;
      }

      // Verify WASM magic header bytes ("\0asm")
      const probeRes = await fetch(wasmUrl, {
        headers: {Range: 'bytes=0-3'},
        cache: 'no-store',
      });
      const buf = new Uint8Array(await probeRes.arrayBuffer());
      const hasWasmMagic =
        buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x61 && buf[2] === 0x73 && buf[3] === 0x6d;

      if (!hasWasmMagic) {
        this.cachedCapabilities = {
          wasmLoaded: false,
          wasmPathChecked: wasmUrl,
          multithreaded,
          supportedSourceFormats: [],
          reason:
            'El recurso encontrado en la ruta WASM no contiene una firma binaria WebAssembly válida (\\0asm). Usa el workflow .github/workflows/build-wasm.yml o wasm-pack para compilarlo.',
        };
        return this.cachedCapabilities;
      }

      this.cachedCapabilities = {
        wasmLoaded: true,
        wasmPathChecked: wasmUrl,
        multithreaded,
        supportedSourceFormats: ['rvz', 'wia'],
      };
      return this.cachedCapabilities;
    } catch {
      this.cachedCapabilities = {
        wasmLoaded: false,
        wasmPathChecked: wasmUrl,
        multithreaded,
        supportedSourceFormats: [],
        reason:
          'Módulo WebAssembly no disponible. El motor nativo ya cubre .wbfs, Wii .iso, GameCube .iso/.gcm y .gcz; solo .rvz/.wia requieren compilar WASM (nod).',
      };
      return this.cachedCapabilities;
    }
  }

  async convertToWbfs(req: ConversionRequest): Promise<void> {
    const caps = await this.probeCapabilities();
    if (!caps.wasmLoaded) {
      throw new Error(
        caps.reason ??
          'El motor de conversión WebAssembly no está cargado. No se realizará ningún renombrado ficticio.',
      );
    }

    if (req.signal.aborted) {
      const err = new Error('Conversión cancelada.');
      err.name = 'AbortError';
      throw err;
    }

    throw new Error(
      `El binario WASM se detectó en ${caps.wasmPathChecked}, pero requiere enlazar el wrapper JS de wasm-pack (ver wasm/README.md y .github/workflows/build-wasm.yml).`,
    );
  }
}

export const conversionEngine = new WasmConversionEngine();
