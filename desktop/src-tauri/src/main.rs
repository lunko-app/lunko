// No console window next to the app in a release build.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    lunko_desktop_lib::run()
}
