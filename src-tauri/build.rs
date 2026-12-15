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
        Ok("ios") => {
            cc::Build::new()
                .flag("-fobjc-arc")
                .flag("-fblocks")
                .file("native/ios_privacy.m")
                .file("native/ios_notifications.m")
                .file("native/ios_documents.m")
                .file("native/ios_screen.m")
                .file("native/ios_display.m")
                .file("native/ios_audio.m")
                .file("native/ios_camera.m")
                .file("native/ios_ring.m")
                .compile("ochat_ios");
            // Tauri asks Cargo to link the cdylib as well as a staticlib for
            // Xcode. Both linkers need a weak reference to the iOS 27 SDK.
            if std::env::var("CARGO_CFG_TARGET_ABI").as_deref() != Ok("sim")
                && std::process::Command::new("xcrun")
                    .args(["--sdk", "iphoneos", "--show-sdk-version"])
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .and_then(|o| String::from_utf8(o.stdout).ok())
                    .and_then(|v| v.trim().split('.').next()?.parse::<u32>().ok())
                    .is_some_and(|major| major >= 27)
            {
                println!("cargo:rustc-link-arg=-Wl,-weak_framework,ScreenCaptureKit");
            }
            println!("cargo:rustc-link-lib=framework=AVFAudio");
            for name in [
                "AVFoundation",
                "UserNotifications",
                "CoreMedia",
                "CoreVideo",
                "VideoToolbox",
                "CoreImage",
                "CoreGraphics",
                "ImageIO",
            ] {
                println!("cargo:rustc-link-lib=framework={name}");
            }
            println!("cargo:rustc-link-lib=framework=Network");
            println!("cargo:rustc-link-lib=framework=UIKit");
            println!("cargo:rustc-link-lib=framework=UniformTypeIdentifiers");
            println!("cargo:rustc-link-lib=framework=ReplayKit");
            println!("cargo:rustc-link-lib=framework=Foundation");
        }
        Ok("macos") => {
            let mut capture = cc::Build::new();
            capture
                .flag("-fobjc-arc")
                .flag("-fblocks")
                .file("native/macos_capture.m")
                .compile("ochat_screen");
            // Rust links with -nodefaultlibs. Objective-C @available checks
            // still need Clang's __isPlatformVersionAtLeast implementation.
            // Use the runtime of the compiler that built the capture bridge.
            let resource = capture
                .get_compiler()
                .to_command()
                .arg("-print-resource-dir")
                .output()
                .expect("Could not locate the macOS Clang resource directory");
            assert!(resource.status.success(), "Clang resource lookup failed");
            let resource = String::from_utf8(resource.stdout).expect("Invalid Clang path");
            let runtime =
                std::path::Path::new(resource.trim()).join("lib/darwin/libclang_rt.osx.a");
            assert!(
                runtime.is_file(),
                "Missing macOS runtime {}",
                runtime.display()
            );
            println!("cargo:rustc-link-arg={}", runtime.display());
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
