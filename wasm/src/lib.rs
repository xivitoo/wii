use serde::Serialize;
use wasm_bindgen::prelude::*;

const WII_MAGIC: u32 = 0x5D1C_9EA3;
const GC_MAGIC: u32 = 0xC233_9F3D;

#[derive(Serialize)]
pub struct WasmHeaderReport {
    pub format: String,
    pub game_id: String,
    pub disc_number: u8,
    pub valid: bool,
    pub magic_hex: String,
}

fn read_u32_be(bytes: &[u8], offset: usize) -> Option<u32> {
    let slice = bytes.get(offset..offset + 4)?;
    Some(u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn read_game_id(bytes: &[u8], offset: usize) -> String {
    bytes
        .get(offset..offset + 6)
        .map(|s| {
            s.iter()
                .map(|&b| if (0x20..=0x7E).contains(&b) { b as char } else { '\0' })
                .filter(|&c| c != '\0')
                .collect()
        })
        .unwrap_or_default()
}

/// Inspecciona las cabeceras de discos Wii ISO, GameCube ISO, WBFS, RVZ o WIA desde bytes en memoria.
#[wasm_bindgen]
pub fn inspect_disc_header(header_bytes: &[u8]) -> Result<JsValue, JsValue> {
    if header_bytes.len() < 0x20 {
        return Err(JsValue::from_str("Cabecera demasiado corta (< 32 bytes)."));
    }

    let report = if header_bytes.starts_with(b"WBFS") {
        let hd_shift = header_bytes[0x08] as usize;
        let disc_off = 1usize.checked_shl(hd_shift as u32).unwrap_or(0x200);
        let magic = read_u32_be(header_bytes, disc_off + 0x18).unwrap_or(0);
        WasmHeaderReport {
            format: "wbfs".to_string(),
            game_id: read_game_id(header_bytes, disc_off),
            disc_number: *header_bytes.get(disc_off + 0x06).unwrap_or(&0),
            valid: magic == WII_MAGIC,
            magic_hex: format!("0x{:08X}", magic),
        }
    } else if header_bytes.starts_with(b"RVZ\x01") {
        WasmHeaderReport {
            format: "rvz".to_string(),
            game_id: read_game_id(header_bytes, 0x58),
            disc_number: *header_bytes.get(0x5E).unwrap_or(&0),
            valid: true,
            magic_hex: "0x52565A01".to_string(),
        }
    } else if header_bytes.starts_with(b"WIA\x01") {
        WasmHeaderReport {
            format: "wia".to_string(),
            game_id: read_game_id(header_bytes, 0x58),
            disc_number: *header_bytes.get(0x5E).unwrap_or(&0),
            valid: true,
            magic_hex: "0x57494101".to_string(),
        }
    } else if read_u32_be(header_bytes, 0x18) == Some(WII_MAGIC) {
        WasmHeaderReport {
            format: "wii-iso".to_string(),
            game_id: read_game_id(header_bytes, 0x00),
            disc_number: header_bytes[0x06],
            valid: true,
            magic_hex: format!("0x{:08X}", WII_MAGIC),
        }
    } else if read_u32_be(header_bytes, 0x1C) == Some(GC_MAGIC) {
        WasmHeaderReport {
            format: "gc-iso".to_string(),
            game_id: read_game_id(header_bytes, 0x00),
            disc_number: header_bytes[0x06],
            valid: true,
            magic_hex: format!("0x{:08X}", GC_MAGIC),
        }
    } else {
        WasmHeaderReport {
            format: "unknown".to_string(),
            game_id: String::new(),
            disc_number: 0,
            valid: false,
            magic_hex: format!("0x{:08X}", read_u32_be(header_bytes, 0x18).unwrap_or(0)),
        }
    };

    serde_wasm_bindgen::to_value(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Punto de entrada preparado para la conversión real en streaming (ISO/RVZ/WIA -> WBFS)
/// apoyándose en el crate `nod`. Devuelve error explícito mientras no se enlace el pipeline completo.
#[wasm_bindgen]
pub fn convert_to_wbfs_stream(_format: &str) -> Result<(), JsValue> {
    Err(JsValue::from_str(
        "El pipeline de conversión streaming con el crate `nod` (descompresión Zstd/LZMA/Bzip2 y scrubbing WBFS) debe enlazarse antes de habilitar esta operación."
    ))
}

/// Versión del módulo WASM de WiiConverter by XivIoT.
#[wasm_bindgen]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
