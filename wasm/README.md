# Motor WebAssembly (`wasm/`)

Este crate de Rust (`wasm-bindgen`) aloja el motor de conversión de formatos para **WiiConverter by XivIoT** (`.iso` de Wii, `.rvz` y `.wia` hacia `.wbfs`).

## Compilación con `wasm-pack`

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
cd wasm
wasm-pack build --target web --release --out-dir ../public/wasm
```

## Multihilo (`SharedArrayBuffer`)

- En **Cloudflare Pages / Netlify**, el archivo `public/_headers` habilita `Cross-Origin-Opener-Policy: same-origin` y `Cross-Origin-Embedder-Policy: require-corp`.
- En **GitHub Pages** (`xiviot.com/wii`), al no permitirse cabeceras HTTP personalizadas, la aplicación detecta automáticamente la ausencia de `crossOriginIsolated` y opera en modo monohilo seguro.

## Política de honestidad técnica

Mientras el binario `public/wasm/wiiconverter_wasm_bg.wasm` no esté compilado y presente en el despliegue, la interfaz web deshabilita explícitamente la conversión de `.iso` (Wii), `.rvz`, `.wia` y `.gcz`, manteniendo completamente operativo el modo nativo de inspección, verificación CRC32/SHA-1, copia en streaming, división FAT32 (`4 GiB - 32 KiB`) y gestión de `.wbfs` y GameCube `.iso`/`.gcm`.
