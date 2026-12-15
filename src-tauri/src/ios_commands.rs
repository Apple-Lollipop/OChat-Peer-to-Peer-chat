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
        preview_call_sound,
        test_microphone,
        stop_microphone_test,
        hold_to_talk,
        voice_diagnostics,
        discord_webhook_status,
        save_discord_webhook,
        notify_discord_online,
        save_media_library,
        choose_photo_source,
        save_cropped_photo,
        set_room_illustration,
        remove_profile_photo,
        import_personal_emoji,
        edit_personal_emoji,
        import_emoji,
        edit_emoji,
        clear_backup_selection,
        import_backup,
        save_chat_media,
        #[cfg(target_os = "ios")]
        mobile_documents::send_file,
        #[cfg(target_os = "ios")]
        mobile_documents::receive_file,
        #[cfg(target_os = "ios")]
        mobile_documents::export_backup,
        #[cfg(target_os = "ios")]
        mobile_documents::choose_backup,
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
        start_voice,
        join_voice_channel,
        stop_voice,
        set_muted,
        set_deafened,
        set_peer_volume,
        mobile_audio::set_audio_route,
        start_voice_message,
        voice_message_status,
        finish_voice_message,
        cancel_voice_message,
        send_voice_message,
        audio_status,
        screen_capture_capabilities,
        system_audio_capabilities,
        prepare_capture,
        release_capture_permission,
        save_video_preferences,
        watch_visual,
        request_visual_keyframe,
        stop_visual,
        ios_visual::start_ios_camera,
        ios_visual::stop_ios_camera,
        ios_visual::acknowledge_camera_preview,
        start_linux_screen,
        confirm_linux_screen,
        stop_linux_screen,
        acknowledge_screen_preview,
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
        transfer_history,
        reject_file,
        cancel_transfer,
        chat_media_info,
        chat_media_chunk,
        receive_chat_media,
        activity_items,
        review_activity,
        spellcheck::spellcheck,
        personal_emojis,
        room_emojis,
        emoji_asset,
        media_library,
        begin_message_images,
        message_image,
        send_clipboard_image,
        favorite_chat_image,
        saved_image,
        send_saved_image,
        risibank_browse,
        risibank_image,
        favorite_risibank,
        send_risibank_image,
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
    fn phone_commands_include_picker_operations_but_no_desktop_paths() {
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
            "preview_call_sound",
            "test_microphone",
            "stop_microphone_test",
            "hold_to_talk",
            "voice_diagnostics",
            "discord_webhook_status",
            "save_discord_webhook",
            "notify_discord_online",
            "save_media_library",
            "choose_photo_source",
            "save_cropped_photo",
            "set_room_illustration",
            "remove_profile_photo",
            "import_personal_emoji",
            "edit_personal_emoji",
            "import_emoji",
            "edit_emoji",
            "clear_backup_selection",
            "import_backup",
            "save_chat_media",
            "send_file",
            "receive_file",
            "export_backup",
            "choose_backup",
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
            "start_voice",
            "join_voice_channel",
            "stop_voice",
            "set_muted",
            "set_deafened",
            "set_peer_volume",
            "set_audio_route",
            "start_voice_message",
            "voice_message_status",
            "finish_voice_message",
            "cancel_voice_message",
            "send_voice_message",
            "audio_status",
            "unread_counts",
            "retry_message",
            "transfer_history",
            "reject_file",
            "cancel_transfer",
            "chat_media_info",
            "chat_media_chunk",
            "receive_chat_media",
            "begin_message_images",
            "message_image",
            "send_clipboard_image",
            "favorite_chat_image",
            "saved_image",
            "send_saved_image",
            "risibank_browse",
            "risibank_image",
            "favorite_risibank",
            "send_risibank_image",
            "screen_capture_capabilities",
            "system_audio_capabilities",
            "prepare_capture",
            "release_capture_permission",
            "save_video_preferences",
            "watch_visual",
            "request_visual_keyframe",
            "stop_visual",
            "start_ios_camera",
            "stop_ios_camera",
            "acknowledge_camera_preview",
            "start_linux_screen",
            "confirm_linux_screen",
            "stop_linux_screen",
            "acknowledge_screen_preview",
        ] {
            assert!(names.contains(name), "{name}");
        }
        for name in [
            "audio_devices",
            "start_visual",
            "start_system_audio",
            "send_visual_packet",
            "send_dropped_files",
            "read_clipboard_image",
            "reveal_download",
            "resume_transfer",
            "android_connection_service",
        ] {
            assert!(!names.contains(name), "{name}");
        }
    }
}
