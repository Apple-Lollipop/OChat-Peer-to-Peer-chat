//! One process-wide AVAudioSession, owned by the active duplex audio worker.
use anyhow::{Context, Result, anyhow, ensure};
use objc2::rc::autoreleasepool;
use objc2_avf_audio::{
    AVAudioSession, AVAudioSessionCategoryOptions, AVAudioSessionCategoryPlayAndRecord,
    AVAudioSessionModeVoiceChat, AVAudioSessionSetActiveOptions,
};
use std::sync::{
    Mutex, MutexGuard,
    atomic::{AtomicBool, Ordering},
};

// A remote hangup signals the worker to stop without waiting for it. Let
// the last streams drain before a rapid redial changes the shared session.
static SESSION: Mutex<()> = Mutex::new(());

pub(super) struct CallSession {
    _owner: MutexGuard<'static, ()>,
}

pub(super) fn activate(cancelled: &AtomicBool) -> Result<CallSession> {
    let owner = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    ensure!(!cancelled.load(Ordering::Acquire), "Audio start cancelled");
    // SAFETY: only this worker controls the duplex session. These APIs are
    // available on iOS 17+ and do not require the UIKit main queue.
    autoreleasepool(|_| unsafe {
        let session = AVAudioSession::sharedInstance();
        let category = AVAudioSessionCategoryPlayAndRecord.context("Duplex audio unavailable")?;
        let mode = AVAudioSessionModeVoiceChat.context("Voice chat unavailable")?;
        // Follow connected wired/Bluetooth call headsets. DefaultToSpeaker
        // applies only when there is no accessory, unlike a port override.
        session
            .setCategory_mode_options_error(
                category,
                mode,
                AVAudioSessionCategoryOptions::AllowBluetoothHFP
                    | AVAudioSessionCategoryOptions::DefaultToSpeaker,
            )
            .map_err(|_| anyhow!("Could not configure iPhone call audio"))?;
        // Bluetooth headsets may require lower rates. CPAL reads the actual
        // format after activation and the existing DSP resamples as needed.
        let _ = session.setPreferredSampleRate_error(f64::from(super::RATE));
        let _ = session.setPreferredIOBufferDuration_error(0.010);
        session.setActive_error(true).map_err(|_| {
            anyhow!("Could not activate call audio. Check for another active call.")
        })?;
        let guard = CallSession { _owner: owner };
        ensure!(
            session.isInputAvailable()
                && session.inputNumberOfChannels() > 0
                && session.outputNumberOfChannels() > 0,
            "iPhone microphone or audio output unavailable"
        );
        Ok(guard)
    })
}

impl Drop for CallSession {
    fn drop(&mut self) {
        // SAFETY: the owner lock is held through deactivation. The streams
        // have already been dropped, including on partial startup failures.
        autoreleasepool(|_| unsafe {
            let _ = AVAudioSession::sharedInstance().setActive_withOptions_error(
                false,
                AVAudioSessionSetActiveOptions::NotifyOthersOnDeactivation,
            );
        });
    }
}
