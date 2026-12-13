fn main() {
    // The app's own commands are listed here, so each one needs a permission in a capability: the
    // window may call exactly what capabilities/main.json allows and nothing else.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "secure_kv_get",
            "secure_kv_set",
            "secure_kv_delete",
            "secure_kv_clear",
        ]),
    ))
    .expect("tauri-build failed");
}
