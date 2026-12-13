//! LUNKO for the computer: the app's own web build in a system web view (WebView2 on Windows).
//!
//! The window loads only the files built into this program; it runs no code from the network. It can
//! call four commands of this process — its store of small secrets — reach Lunko Edge through the
//! HTTP plugin, whose scope names Edge alone, and hand an https page to the system's browser through
//! the opener plugin (capabilities/main.json). The computer holds no money key and no seed phrase:
//! money is prepared and shown here and signed on the phone.

mod secure_kv;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        // Opens only what the window asks for; no script of the plugin's own watches the page's links.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            secure_kv::secure_kv_get,
            secure_kv::secure_kv_set,
            secure_kv::secure_kv_delete,
            secure_kv::secure_kv_clear
        ])
        .run(tauri::generate_context!())
        .expect("LUNKO could not start");
}
