fn main() {
    println!("cargo:rerun-if-changed=native");
    match std::env::var("CARGO_CFG_TARGET_OS").as_deref() {
        Ok("windows") => {
            cc::Build::new()
                .cpp(true)
                .flag_if_supported("/std:c++20")
                .flag_if_supported("/EHsc")
                .flag_if_supported("/bigobj")
                .file("native/windows_capture.cpp")
                .compile("ochat_screen");
            for lib in [
                "windowsapp",
                "d3d11",
                "windowscodecs",
                "dwmapi",
                "ole32",
                "user32",
            ] {
                println!("cargo:rustc-link-lib={lib}");
            }
        }
        Ok("macos") => {
            cc::Build::new()
                .flag("-fobjc-arc")
                .flag("-fblocks")
                .file("native/macos_capture.m")
                .compile("ochat_screen");
            println!("cargo:rustc-link-lib=objc");
            for name in [
                "Foundation",
                "CoreGraphics",
                "CoreMedia",
                "CoreVideo",
                "CoreImage",
                "ImageIO",
            ] {
                println!("cargo:rustc-link-lib=framework={name}");
            }
            // ScreenCaptureKit first shipped in 12.3. Keep the WebView picker
            // usable on the older supported versions of macOS.
            println!("cargo:rustc-link-arg=-Wl,-weak_framework,ScreenCaptureKit");
        }
        _ => {}
    }
    tauri_build::build()
}
