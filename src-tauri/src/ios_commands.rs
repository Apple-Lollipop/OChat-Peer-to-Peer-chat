//! Deliberately separate registration for the iPhone client. New
//! desktop or Android commands are never exported to WKWebView implicitly.
use super::*;

pub(super) fn check_network(settings: &Settings) -> Reply<()> {
    if settings.tor_enabled {
        return Err("Tor is unavailable on this iPhone build. No connection was made.".into());
    }
    Ok(())
}

pub(super) fn handle(invoke: tauri::ipc::Invoke<tauri::Wry>) -> bool {
    let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        #[cfg(target_abi = "sim")]
        ios_smoke::ios_smoke,
        app_version,
        account_status,
        create_account,
        unlock_account,
        lock_account,
        reveal_key,
        recover_local_password,
        change_password,
        prepare_account_reset,
        reset_local_account,
        copy_text,
        snapshot,
        get_settings,
        save_settings,
        save_workspace,
        set_availability,
        save_profile_bio,
        photo_detail,
        get_conversation_layout,
        save_conversation_layout,
        storage_space,
        storage_status,
        set_storage_quota,
        privacy_dashboard,
        network_privacy_status,
        block_peer,
        peer_verification,
        verify_identity,
        list_friends,
        add_friend,
        contact_id,
        send_friend_request,
        retry_friend_request,
        respond_friend,
        open_direct,
        room_snapshots,
        room_participants,
        create_room,
        join_room,
        reopen_room,
        select_room,
        leave_room,
        list_rooms,
        delete_room,
        forget_room,
        room_management,
        save_room_roles,
        get_invitation,
        inspect_invitation,
        copy_legacy_invitation,
        create_controlled_invitation,
        revoke_invitation,
        list_channels,
        channel_view,
        select_text_channel,
        create_channel,
        edit_channel,
        chat_view,
        history,
        history_on_date,
        search_history,
        thread_history,
        delete_history,
        message_by_id,
        send_text,
        call_peer,
        accept_call,
        end_call,
        set_muted,
        audio_status,
        set_typing,
        message_updates,
        update_message,
        message_deliveries,
        retry_message,
        cancel_pending_message,
        read_marker,
        mark_read,
        unread_counts,
        shared_items,
        activity_items,
        review_activity,
        spellcheck::spellcheck,
        personal_emojis,
        room_emojis,
        emoji_asset,
        media_library,
        record_recent_emoji,
        favorite_unicode_emoji,
        link_preview,
        open_link
    ];
    handler(invoke)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unavailable_tor_never_downgrades_to_another_transport() {
        let mut settings = Settings::default();
        assert!(check_network(&settings).is_ok());
        settings.relay_only = true;
        assert!(check_network(&settings).is_ok());
        settings.tor_enabled = true;
        assert!(check_network(&settings).is_err());
        settings.relay_only = false;
        assert!(check_network(&settings).is_err());
    }

    #[test]
    fn phone_commands_include_chat_but_no_capture_files_or_webhooks() {
        // Type-check the same generated handler on host test builds.
        let _: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = handle;
        let commands = include_str!("ios_commands.rs")
            .split_once("tauri::generate_handler![")
            .unwrap()
            .1
            .split_once("];")
            .unwrap()
            .0;
        let names: std::collections::HashSet<_> = commands
            .split(',')
            .map(|entry| entry.trim().rsplit("::").next().unwrap())
            .collect();
        for name in [
            "account_status",
            "create_account",
            "unlock_account",
            "lock_account",
            "contact_id",
            "open_direct",
            "join_room",
            "select_text_channel",
            "history",
            "send_text",
            "call_peer",
            "accept_call",
            "end_call",
            "set_muted",
            "audio_status",
            "unread_counts",
            "retry_message",
        ] {
            assert!(names.contains(name), "{name}");
        }
        for name in [
            "start_voice",
            "start_voice_message",
            "join_voice_channel",
            "audio_devices",
            "test_microphone",
            "prepare_capture",
            "start_visual",
            "start_linux_screen",
            "send_dropped_files",
            "receive_file",
            "send_file",
            "save_chat_media",
            "export_backup",
            "choose_backup",
            "import_backup",
            "choose_photo_source",
            "import_emoji",
            "save_discord_webhook",
            "android_connection_service",
        ] {
            assert!(!names.contains(name), "{name}");
        }
    }
}
