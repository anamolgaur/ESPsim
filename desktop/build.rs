// tauri-build reads tauri.conf.json, embeds the app icon and Windows manifest,
// and generates the permission (capability) schema for the commands.
fn main() {
    tauri_build::build()
}
