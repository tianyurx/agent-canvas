fn main() {
    println!("cargo:rerun-if-env-changed=CANVAS_SUPABASE_URL");
    println!("cargo:rerun-if-env-changed=CANVAS_GOOGLE_LOGIN");
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let file = "src/artifact/browser.m";
        println!("cargo:rerun-if-changed={file}");
        cc::Build::new()
            .file(file)
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("canvas_web_preview");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=WebKit");
    }
    tauri_build::build()
}
