fn main() {
    println!("cargo:rerun-if-env-changed=CANVAS_SUPABASE_URL");
    println!("cargo:rerun-if-env-changed=CANVAS_GOOGLE_LOGIN");
    tauri_build::build()
}
