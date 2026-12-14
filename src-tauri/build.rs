fn main() {
    println!("cargo:rerun-if-env-changed=CANVAS_SUPABASE_URL");
    println!("cargo:rerun-if-env-changed=CANVAS_GOOGLE_LOGIN");
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let file = "src/artifact/browser.m";
        println!("cargo:rerun-if-changed={file}");
        println!("cargo:rerun-if-changed=src/conductor_send.m");
        println!("cargo:rustc-link-lib=framework=ApplicationServices");
        println!("cargo:rustc-link-lib=framework=Security");
        cc::Build::new()
            .file("src/conductor_send.m")
            .file(file)
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("canvas_web_preview");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=WebKit");
    }
    tauri_build::build()
}
