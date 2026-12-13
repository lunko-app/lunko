//! The window's store of small secrets (SecureKV).
//!
//! Each value is sealed with Windows DPAPI (`CryptProtectData`) for the signed-in Windows account
//! and kept as one file in the app's own local data folder. The window sends a key and a value and
//! gets the value back; it never sees the sealed bytes, the folder or a system error text. The
//! computer keeps no money key and no seed phrase here: these are the keys of the
//! window's local store.

use std::fs;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, Runtime};

/// The largest value: secrets are small.
const MAX_VALUE_BYTES: usize = 64 * 1024;
/// Keys as in expo-secure-store: letters, digits, `.`, `-` and `_`.
const MAX_KEY_BYTES: usize = 128;
/// Ties every sealed value to LUNKO, so another program's DPAPI blob is never taken for ours.
const ENTROPY: &[u8] = b"LUNKO desktop secure store v1";
const FOLDER: &str = "secure";

/// What the window learns when a call fails: one word, never a path or a system message.
const UNAVAILABLE: &str = "unavailable";
const INVALID: &str = "invalid";

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= MAX_KEY_BYTES
        && key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'.' || byte == b'-' || byte == b'_')
}

/// The file of a key. Windows file names ignore case and reserve names such as `CON`, so the name
/// is the SHA-256 of the key, never the key itself.
fn slot_path(folder: &Path, key: &str) -> PathBuf {
    let digest = Sha256::digest(key.as_bytes());
    let name: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    folder.join(format!("{name}.dpapi"))
}

fn folder<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| UNAVAILABLE.to_string())?
        .join(FOLDER);
    fs::create_dir_all(&dir).map_err(|_| UNAVAILABLE.to_string())?;
    Ok(dir)
}

fn wipe(bytes: &mut [u8]) {
    for byte in bytes.iter_mut() {
        // A volatile write is not optimised away: the plain value does not linger in this buffer.
        unsafe { std::ptr::write_volatile(byte, 0) };
    }
}

#[tauri::command]
pub async fn secure_kv_get<R: Runtime>(app: AppHandle<R>, key: String) -> Result<Option<String>, String> {
    if !valid_key(&key) {
        return Err(INVALID.to_string());
    }
    let path = slot_path(&folder(&app)?, &key);
    let sealed = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(UNAVAILABLE.to_string()),
    };
    let mut plain = dpapi::unprotect(&sealed, ENTROPY).map_err(|_| UNAVAILABLE.to_string())?;
    let value = String::from_utf8(plain.clone()).map_err(|_| UNAVAILABLE.to_string());
    wipe(&mut plain);
    value.map(Some)
}

#[tauri::command]
pub async fn secure_kv_set<R: Runtime>(app: AppHandle<R>, key: String, value: String) -> Result<(), String> {
    if !valid_key(&key) || value.len() > MAX_VALUE_BYTES {
        return Err(INVALID.to_string());
    }
    let dir = folder(&app)?;
    let path = slot_path(&dir, &key);
    let mut plain = value.into_bytes();
    let sealed = dpapi::protect(&plain, ENTROPY);
    wipe(&mut plain);
    let sealed = sealed.map_err(|_| UNAVAILABLE.to_string())?;
    // Written next to its place and moved over it: a crash never leaves half a value.
    let temporary = path.with_extension("dpapi.tmp");
    fs::write(&temporary, &sealed).map_err(|_| UNAVAILABLE.to_string())?;
    fs::rename(&temporary, &path).map_err(|_| {
        let _ = fs::remove_file(&temporary);
        UNAVAILABLE.to_string()
    })
}

#[tauri::command]
pub async fn secure_kv_delete<R: Runtime>(app: AppHandle<R>, key: String) -> Result<(), String> {
    if !valid_key(&key) {
        return Err(INVALID.to_string());
    }
    let path = slot_path(&folder(&app)?, &key);
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(UNAVAILABLE.to_string()),
    }
}

#[cfg(windows)]
mod dpapi {
    use std::ptr;

    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    fn input(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
    }

    fn take(output: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        if output.pbData.is_null() {
            return Vec::new();
        }
        let bytes = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
        unsafe {
            // DPAPI allocates the output with LocalAlloc: zero it before it goes back.
            ptr::write_bytes(output.pbData, 0, output.cbData as usize);
            LocalFree(output.pbData as _);
        }
        bytes
    }

    /// Seals `plain` for the signed-in Windows account; no prompt is ever shown.
    pub fn protect(plain: &[u8], entropy: &[u8]) -> Result<Vec<u8>, ()> {
        let data = input(plain);
        let extra = input(entropy);
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: ptr::null_mut() };
        let ok = unsafe {
            CryptProtectData(
                &data,
                ptr::null(),
                &extra,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(());
        }
        Ok(take(output))
    }

    /// Opens a value sealed by `protect` for the same Windows account and the same entropy.
    pub fn unprotect(sealed: &[u8], entropy: &[u8]) -> Result<Vec<u8>, ()> {
        let data = input(sealed);
        let extra = input(entropy);
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: ptr::null_mut() };
        let ok = unsafe {
            CryptUnprotectData(
                &data,
                ptr::null_mut(),
                &extra,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(());
        }
        Ok(take(output))
    }
}

#[cfg(not(windows))]
mod dpapi {
    // The Mac gets its Keychain here; until then there is no store without the system's protection.
    pub fn protect(_plain: &[u8], _entropy: &[u8]) -> Result<Vec<u8>, ()> {
        Err(())
    }

    pub fn unprotect(_sealed: &[u8], _entropy: &[u8]) -> Result<Vec<u8>, ()> {
        Err(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_follow_the_secure_store_rule() {
        assert!(valid_key("saved.seed.v1"));
        assert!(valid_key("lunko.local-store.key.v1"));
        assert!(!valid_key(""));
        assert!(!valid_key("../escape"));
        assert!(!valid_key("a/b"));
        assert!(!valid_key("a\\b"));
        assert!(!valid_key(&"k".repeat(MAX_KEY_BYTES + 1)));
    }

    #[test]
    fn file_names_never_carry_the_key() {
        let folder = Path::new("store");
        let name = slot_path(folder, "CON").file_name().unwrap().to_string_lossy().to_string();
        assert_eq!(name.len(), 64 + ".dpapi".len());
        assert!(!name.contains("CON"));
        assert_ne!(slot_path(folder, "Foo"), slot_path(folder, "foo"));
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_round_trip_and_entropy() {
        let sealed = dpapi::protect(b"secret value", ENTROPY).expect("protect");
        assert!(!sealed.windows(b"secret value".len()).any(|window| window == b"secret value"));
        assert_eq!(dpapi::unprotect(&sealed, ENTROPY).expect("unprotect"), b"secret value");
        assert!(dpapi::unprotect(&sealed, b"another program").is_err());
    }
}
