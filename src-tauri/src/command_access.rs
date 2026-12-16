//! Central native boundary, before command arguments are deserialized.
//! All application commands pass through this guard, including future additions.
pub fn allowed(label: &str, url: &tauri::Url, command: &str) -> bool {
    if cfg!(target_os = "ios") {
        return ios_main(label, url);
    }
    if cfg!(target_os = "android") {
        return android_main(label, url)
            && (command != "resume_mobile_session"
                || matches!(url.path(), "" | "/" | "/index.html"));
    }
    super::capture_permissions::trusted_url(url)
        && match label {
            "main" => true,
            "share-toolbar" => matches!(command, "share_toolbar_status" | "share_toolbar_action"),
            "visual-viewer" => {
                matches!(command, "visual_viewer_status" | "request_visual_keyframe")
            }
            _ => false,
        }
}

// WKWebView serves the bundled chat at tauri://localhost. Never expose a
// profile to a dev server or to the desktop viewer and toolbar assets.
fn ios_main(label: &str, url: &tauri::Url) -> bool {
    label == "main"
        && url.scheme() == "tauri"
        && url.host_str() == Some("localhost")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(url.path(), "" | "/" | "/index.html")
}

// The Android APK embeds its assets. Desktop auxiliary windows and HTTP
// development origins do not need access to the Android account.
fn android_main(label: &str, url: &tauri::Url) -> bool {
    label == "main"
        && url.scheme() == "https"
        && url.host_str() == Some("tauri.localhost")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

#[cfg(test)]
mod tests {
    use super::*;
    const ANDROID_ONLY: &str = "#[cfg(target_os = \"android\")]";

    #[test]
    fn ios_accepts_only_the_bundled_main_page() {
        for origin in [
            "tauri://localhost",
            "tauri://localhost/",
            "tauri://localhost/index.html",
        ] {
            let local = origin.parse().unwrap();
            assert!(ios_main("main", &local));
            assert!(!ios_main("visual-viewer", &local));
            assert!(!ios_main("share-toolbar", &local));
        }
        for origin in [
            "http://localhost:1430/",
            "https://tauri.localhost/",
            "tauri://localhost:444/",
            "tauri://user@localhost/",
            "tauri://localhost.example.org/",
            "tauri://localhost/viewer.html",
            "tauri://localhost/share-toolbar.html",
            "file:///index.html",
            "https://example.org/",
        ] {
            assert!(!ios_main("main", &origin.parse().unwrap()), "{origin}");
        }
    }

    #[test]
    fn ios_capability_is_local_and_limited_to_receiving_events() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.ios.conf.json")).unwrap();
        let acl: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/ios-main.json")).unwrap();
        assert_eq!(config["app"]["windows"].as_array().unwrap().len(), 1);
        assert_eq!(config["app"]["windows"][0]["label"], "main");
        assert_eq!(
            config["app"]["security"]["capabilities"],
            serde_json::json!(["ios-main"])
        );
        assert_eq!(acl["identifier"], "ios-main");
        assert_eq!(acl["platforms"], serde_json::json!(["iOS"]));
        assert_eq!(acl["windows"], serde_json::json!(["main"]));
        assert!(acl.get("remote").is_none());
        assert_eq!(
            acl["permissions"],
            serde_json::json!(["core:event:allow-listen", "core:event:allow-unlisten"])
        );
    }

    #[test]
    fn android_accepts_only_the_packaged_main_origin() {
        let local = "https://tauri.localhost/index.html".parse().unwrap();
        assert!(android_main("main", &local));
        assert!(!android_main("visual-viewer", &local));
        assert!(!android_main("share-toolbar", &local));
        for origin in [
            "http://tauri.localhost/",
            "https://tauri.localhost:9443/",
            "https://tauri.localhost.example.org/",
            "https://user@tauri.localhost/",
            "https://example.org/",
        ] {
            assert!(!android_main("main", &origin.parse().unwrap()));
        }
    }

    #[test]
    fn android_exposes_chat_but_no_desktop_devices_or_native_file_paths() {
        let commands = include_str!("lib.rs")
            .split_once("tauri::generate_handler![")
            .unwrap()
            .1
            .split_once("];")
            .unwrap()
            .0;
        let available: std::collections::HashSet<_> = commands
            .split(',')
            .map(str::trim)
            .filter(|s| !s.starts_with("#[cfg(desktop)]"))
            .map(|s| s.trim_start_matches(ANDROID_ONLY).trim())
            .map(|s| s.rsplit("::").next().unwrap())
            .collect();
        for name in [
            "local_network_access",
            "account_status",
            "resume_mobile_session",
            "storage_space",
            "storage_status",
            "set_storage_quota",
            "create_account",
            "unlock_account",
            "lock_account",
            "contact_id",
            "copy_text",
            "open_direct",
            "join_room",
            "history",
            "send_text",
            "start_voice",
            "start_voice_message",
            "join_voice_channel",
            "send_file",
            "receive_file",
            "export_backup",
            "choose_backup",
            "clear_backup_selection",
            "import_backup",
            "save_chat_media",
            "choose_photo_source",
            "test_notification",
            "android_notification_status",
            "android_connection_service",
            "import_personal_emoji",
            "import_emoji",
            "prepare_capture",
            "watch_visual",
        ] {
            assert!(available.contains(name), "{name}");
        }
        for name in [
            "send_dropped_files",
            "reveal_download",
            "pause_shortcuts",
            "open_visual_viewer",
            "open_screen_source",
        ] {
            assert!(!available.contains(name), "{name}");
        }
    }

    #[test]
    fn viewer_has_no_general_event_bus_access() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/viewer.json")).unwrap();
        let permissions = capability["permissions"].as_array().unwrap();
        assert!(
            permissions
                .iter()
                .all(|p| !p.as_str().unwrap().starts_with("core:event:"))
        );
    }
    #[cfg(desktop)]
    #[test]
    fn every_registered_command_is_confined_to_its_window_and_origin() {
        let source = include_str!("lib.rs");
        let commands = source
            .split("tauri::generate_handler![")
            .nth(1)
            .unwrap()
            .split("];")
            .next()
            .unwrap();
        let local: tauri::Url = "tauri://localhost/viewer.html".parse().unwrap();
        let remote: tauri::Url = "https://example.com/".parse().unwrap();
        let mut count = 0;
        for entry in commands.split(',').map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(command) = entry.strip_prefix(ANDROID_ONLY) {
                let name = command.trim().rsplit("::").next().unwrap();
                let origin = "https://tauri.localhost/".parse().unwrap();
                assert!(!name.is_empty());
                assert!(android_main("main", &origin));
                assert!(!android_main("main", &remote));
                assert!(!android_main("visual-viewer", &origin));
                continue;
            }
            let entry = entry.trim_start_matches("#[cfg(desktop)]").trim();
            let name = entry.rsplit("::").next().unwrap();
            count += 1;
            assert!(allowed("main", &local, name));
            assert_eq!(
                allowed("share-toolbar", &local, name),
                matches!(name, "share_toolbar_status" | "share_toolbar_action")
            );
            assert!(!allowed("share-toolbar", &remote, name));
            assert_eq!(
                allowed("visual-viewer", &local, name),
                matches!(name, "visual_viewer_status" | "request_visual_keyframe"),
                "{name}"
            );
            assert!(!allowed("visual-viewer", &remote, name));
            assert!(!allowed("main", &remote, name));
            assert!(!allowed("unrecognized-window", &local, name));
        }
        assert_eq!(count, 178);
        assert!(allowed("main", &local, "history_on_date"));
        assert!(!allowed("visual-viewer", &local, "history_on_date"));
        assert!(!allowed("share-toolbar", &local, "history_on_date"));
        assert!(!allowed("visual-viewer", &local, "preview_call_sound"));
        assert!(!allowed(
            "visual-viewer",
            &local,
            "future_sensitive_command"
        ));
    }
}
