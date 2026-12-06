//! Runs JSON commands of the private-rings layer in one process, as the app would, and prints
//! each answer on its own line. For device checks over `adb shell`:
//!
//!     rings-cli '{"cmd":"open",...}' '{"cmd":"status","account":"a"}'
//!
//! A command that fails stops the run.

fn main() {
    let commands: Vec<String> = std::env::args().skip(1).collect();
    if commands.is_empty() {
        eprintln!("usage: rings-cli '<json command>' ['<json command>' ...]");
        std::process::exit(2);
    }
    for command in commands {
        let answer = lunko_rings::call(command.as_bytes());
        let text = String::from_utf8_lossy(&answer).into_owned();
        println!("{text}");
        if !text.starts_with(r#"{"ok":true"#) && !text.contains(r#""ok":true"#) {
            std::process::exit(1);
        }
    }
}
