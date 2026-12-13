//! Source handles and window titles never leave the capture process outside
//! the trusted main WebView. A new opaque id is minted for each picker.
use super::*;
use std::collections::HashMap;
use std::sync::mpsc::{self, SyncSender};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

#[derive(Clone, Copy, PartialEq, Eq)]
struct Scope {
    room: Uuid,
    media: Uuid,
    lease: Uuid,
}
#[cfg(any(windows, target_os = "macos"))]
#[derive(Clone, Copy)]
struct Target {
    id: u64,
    owner: u32,
    display: bool,
}
// Portal capture has no native gallery handles.
#[cfg(not(any(windows, target_os = "macos")))]
#[derive(Clone, Copy)]
struct Target;
#[derive(Serialize)]
pub struct Source {
    id: Uuid,
    display: bool,
    name: String,
    width: u32,
    height: u32,
}
type Frame = Reply<Vec<u8>>;
type Ticket = (u32, oneshot::Sender<Frame>);
struct Picker {
    request: Uuid,
    scope: Scope,
    cancel: CancellationToken,
    thumbnails: CancellationToken,
    targets: HashMap<Uuid, Target>,
    frames: Option<SyncSender<Ticket>>,
}
impl Drop for Picker {
    fn drop(&mut self) {
        self.cancel.cancel();
    }
}

#[derive(Default)]
pub struct Screens {
    picker: SyncMutex<Option<Picker>>,
    thumbnail: Arc<tokio::sync::Mutex<()>>,
}
impl Screens {
    #[cfg(target_os = "macos")]
    pub fn excludes_app_windows(&self, request: Uuid) -> bool {
        self.picker
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|p| p.request == request && p.frames.is_some() && !p.cancel.is_cancelled())
    }
    pub fn clear(&self) {
        self.picker.lock().unwrap().take();
    }
    pub fn stop(&self, request: Uuid) {
        let mut slot = self.picker.lock().unwrap();
        if slot.as_ref().is_some_and(|p| p.request == request) {
            slot.take();
        }
    }
}

pub fn gallery_available() -> bool {
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn ochat_gallery_available() -> bool;
        }
        // The native probe only checks system version and weak-linked classes.
        unsafe { ochat_gallery_available() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        cfg!(windows)
    }
}

fn trusted(webview: &tauri::Webview) -> Reply<()> {
    if webview.label() == "main"
        && webview
            .url()
            .is_ok_and(|url| capture_permissions::trusted_url(&url))
    {
        Ok(())
    } else {
        Err("Screen capture is unavailable in this window".into())
    }
}
const EXPIRED: &str = "Reopen screen sharing settings to choose a source";
const ENDED: &str = "The selected screen or window is no longer available";

#[tauri::command]
pub async fn list_screen_sources(
    webview: tauri::Webview,
    state: State<'_, DesktopState>,
    room: Uuid,
    media: Uuid,
    lease: Uuid,
    request: Uuid,
) -> Reply<Vec<Source>> {
    trusted(&webview)?;
    let account = node(&state).await?;
    if !linux_screen::active(&account, room, media, lease)
        || !state
            .effects
            .capture_permissions
            .prepared_screen(room, media, lease)
    {
        return Err(EXPIRED.into());
    }
    let cancel = CancellationToken::new();
    let screens = &state.effects.screen_sources;
    let picker = Picker {
        request,
        scope: Scope { room, media, lease },
        cancel: cancel.clone(),
        thumbnails: cancel.child_token(),
        targets: HashMap::new(),
        frames: None,
    };
    screens.picker.lock().unwrap().replace(picker);
    let list = tokio::task::spawn_blocking(platform::list)
        .await
        .map_err(error)??;
    if cancel.is_cancelled()
        || !state
            .effects
            .capture_permissions
            .prepared_screen(room, media, lease)
        || !linux_screen::active(&account, room, media, lease)
    {
        return Err(EXPIRED.into());
    }
    let mut slot = screens.picker.lock().unwrap();
    let picker = slot
        .as_mut()
        .filter(|p| p.request == request)
        .ok_or(EXPIRED)?;
    Ok(list
        .into_iter()
        .map(|(source, target)| {
            picker.targets.insert(source.id, target);
            source
        })
        .collect())
}

#[tauri::command]
pub async fn open_screen_source(
    webview: tauri::Webview,
    state: State<'_, DesktopState>,
    request: Uuid,
    source: Uuid,
) -> Reply<()> {
    trusted(&webview)?;
    let account = node(&state).await?;
    let (send, recv) = mpsc::sync_channel::<Ticket>(1);
    let (target, scope, cancel) = {
        let mut slot = state.effects.screen_sources.picker.lock().unwrap();
        let picker = slot
            .as_mut()
            .filter(|p| p.request == request && p.frames.is_none())
            .ok_or(EXPIRED)?;
        let target = *picker.targets.get(&source).ok_or(ENDED)?;
        let scope = picker.scope;
        if !state
            .effects
            .capture_permissions
            .consume("screen", |room, media, lease| {
                scope == Scope { room, media, lease }
                    && linux_screen::active(&account, room, media, lease)
            })
        {
            return Err(EXPIRED.into());
        }
        picker.thumbnails.cancel();
        picker.targets.clear();
        picker.frames = Some(send);
        (target, scope, picker.cancel.clone())
    };
    let (ready, opened) = oneshot::channel::<Reply<()>>();
    // Capture and release on a single OS thread (COM apartment on Windows).
    // Only one frame can be requested at a time. No unbounded frame/event queue.
    std::thread::Builder::new()
        .name("screen-source".into())
        .spawn(move || {
            if cancel.is_cancelled()
                || !linux_screen::active(&account, scope.room, scope.media, scope.lease)
            {
                let _ = ready.send(Err(EXPIRED.into()));
                return;
            }
            let mut engine = match platform::Engine::open(target, 1080, 60) {
                Ok(engine) => engine,
                Err(e) => {
                    let _ = ready.send(Err(e));
                    return;
                }
            };
            if ready.send(Ok(())).is_err() {
                return;
            }
            let mut last_request = std::time::Instant::now();
            while !cancel.is_cancelled() && last_request.elapsed() < Duration::from_secs(10) {
                let (height, ticket) = match recv.recv_timeout(Duration::from_millis(100)) {
                    Ok(ticket) => ticket,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                };
                if !linux_screen::active(&account, scope.room, scope.media, scope.lease) {
                    break;
                }
                last_request = std::time::Instant::now();
                let frame = engine.read(height);
                if cancel.is_cancelled() {
                    break;
                }
                let ended = frame.is_err();
                if ticket.send(frame).is_err() || ended {
                    break;
                }
            }
            cancel.cancel();
        })
        .map_err(error)?;
    opened.await.map_err(|_| ENDED)?
}

#[tauri::command]
pub async fn read_screen_source(
    webview: tauri::Webview,
    state: State<'_, DesktopState>,
    request: Uuid,
    source: Option<Uuid>,
    height: Option<u32>,
) -> Reply<tauri::ipc::Response> {
    trusted(&webview)?;
    let screens = &state.effects.screen_sources;
    let (scope, cancel, thumbnail, frames) = {
        let slot = screens.picker.lock().unwrap();
        let picker = slot
            .as_ref()
            .filter(|p| p.request == request && !p.cancel.is_cancelled())
            .ok_or(ENDED)?;
        let target = source
            .map(|id| picker.targets.get(&id).copied().ok_or(ENDED))
            .transpose()?;
        (
            picker.scope,
            if target.is_some() {
                picker.thumbnails.clone()
            } else {
                picker.cancel.clone()
            },
            target,
            picker.frames.clone(),
        )
    };
    let bytes = if let Some(target) = thumbnail {
        // A previous picker may still be shutting down its capture session.
        // Wait for that one thumbnail instead of failing every visible tile.
        let permit = tokio::select! {
            _ = cancel.cancelled() => return Err(ENDED.into()),
            lock = screens.thumbnail.clone().lock_owned() => lock,
        };
        let account = node(&state).await?;
        if frames.is_some()
            || !state.effects.capture_permissions.prepared_screen(
                scope.room,
                scope.media,
                scope.lease,
            )
            || !linux_screen::active(&account, scope.room, scope.media, scope.lease)
        {
            return Err(EXPIRED.into());
        }
        let stop = cancel.clone();
        let result = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            if stop.is_cancelled() {
                Err(ENDED.into())
            } else {
                platform::thumbnail(target, &stop)
            }
        })
        .await
        .map_err(error)??;
        if !state
            .effects
            .capture_permissions
            .prepared_screen(scope.room, scope.media, scope.lease)
            || !linux_screen::active(&account, scope.room, scope.media, scope.lease)
        {
            return Err(EXPIRED.into());
        }
        result
    } else {
        let (ticket, answer) = oneshot::channel();
        let height = height.unwrap_or(1080).clamp(240, 1080);
        frames
            .ok_or(ENDED)?
            .try_send((height, ticket))
            .map_err(|_| ENDED)?;
        answer.await.map_err(|_| ENDED)??
    };
    if cancel.is_cancelled() {
        return Err(ENDED.into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(any(windows, target_os = "macos"))]
mod platform {
    use super::*;
    use std::ffi::{CStr, c_char, c_void};
    use std::ptr::NonNull;
    type SourceCallback =
        unsafe extern "C" fn(*mut c_void, u64, u32, bool, *const c_char, u32, u32);
    type FrameCallback = unsafe extern "C" fn(*mut c_void, *const u8, usize);
    unsafe extern "C" {
        fn ochat_sources(context: *mut c_void, source: SourceCallback) -> bool;
        fn ochat_open(id: u64, owner: u32, display: bool, height: u32, fps: u32) -> *mut c_void;
        #[cfg(windows)]
        fn ochat_open_error() -> u32;
        fn ochat_read(
            engine: *mut c_void,
            context: *mut c_void,
            frame: FrameCallback,
            height: u32,
        ) -> i32;
        fn ochat_close(engine: *mut c_void);
    }
    unsafe extern "C" fn collect(
        context: *mut c_void,
        id: u64,
        owner: u32,
        display: bool,
        name: *const c_char,
        width: u32,
        height: u32,
    ) {
        // Native callbacks are synchronous and borrow both pointers for this call only.
        let list = unsafe { &mut *context.cast::<Vec<(Source, Target)>>() };
        if list.len() >= 256 || name.is_null() {
            return;
        }
        let name = unsafe { CStr::from_ptr(name) }
            .to_string_lossy()
            .chars()
            .take(256)
            .collect();
        list.push((
            Source {
                id: Uuid::new_v4(),
                display,
                name,
                width,
                height,
            },
            Target { id, owner, display },
        ));
    }
    unsafe extern "C" fn copy_frame(context: *mut c_void, bytes: *const u8, size: usize) {
        if bytes.is_null() || size == 0 || size > 8 * 1024 * 1024 {
            return;
        }
        let out = unsafe { &mut *context.cast::<Vec<u8>>() };
        out.extend_from_slice(unsafe { std::slice::from_raw_parts(bytes, size) });
    }
    pub fn list() -> Reply<Vec<(Source, Target)>> {
        let mut items = Vec::new();
        if !unsafe { ochat_sources(std::ptr::from_mut(&mut items).cast(), collect) } {
            return Err("The native source picker is unavailable. Try the system picker.".into());
        }
        Ok(items)
    }
    #[cfg(all(windows, test))]
    #[test]
    fn synthetic_texture_is_scaled_and_encoded_without_capturing_the_desktop() {
        unsafe extern "C" {
            fn ochat_test_texture(
                context: *mut c_void,
                frame: FrameCallback,
                change_size: bool,
            ) -> bool;
        }
        let mut frame = Vec::<u8>::new();
        assert!(unsafe {
            ochat_test_texture(std::ptr::from_mut(&mut frame).cast(), copy_frame, false)
        });
        assert!(frame.starts_with(&[0xff, 0xd8]));
        assert!(frame.ends_with(&[0xff, 0xd9]));
        let sof = frame
            .windows(2)
            .position(|bytes| bytes == [0xff, 0xc0])
            .unwrap();
        assert_eq!(&frame[sof + 5..sof + 9], &[0, 144, 1, 0]);
        // A single, non-shader-bound input texture must permit both increasing
        // and reducing quality without restarting or retaining the old size.
        unsafe extern "C" fn dimensions(context: *mut c_void, bytes: *const u8, size: usize) {
            let result = unsafe { &mut *context.cast::<Vec<(u16, u16)>>() };
            let jpeg = unsafe { std::slice::from_raw_parts(bytes, size) };
            if let Some(header) = jpeg.windows(9).find(|p| p[0..2] == [0xff, 0xc0]) {
                let width = u16::from_be_bytes([header[7], header[8]]);
                let height = u16::from_be_bytes([header[5], header[6]]);
                result.push((width, height));
            }
        }
        let mut sizes = Vec::<(u16, u16)>::new();
        assert!(unsafe {
            ochat_test_texture(std::ptr::from_mut(&mut sizes).cast(), dimensions, true)
        });
        assert_eq!(sizes, [(960, 540), (1920, 1080), (1280, 720)]);
    }
    #[cfg(all(windows, test))]
    #[test]
    #[ignore = "manual WARP synthetic capture benchmark"]
    // On Windows with the development toolchain, run from the workspace:
    // $env:CARGO_PROFILE_TEST_DEBUG='0'
    // cargo test --offline --locked -p ochat -- benchmark_native_screen_frames --ignored --nocapture
    // Each run warms up on six frames. Compare the median of the three p95
    // values per resolution. This covers WARP, JPEG and the Rust frame copy,
    // excluding the desktop, WebView IPC, network and the recipient's decoder.
    fn benchmark_native_screen_frames() {
        unsafe extern "C" {
            fn ochat_bench_texture(
                context: *mut c_void,
                frame: FrameCallback,
                width: u32,
                height: u32,
                max_height: u32,
                samples: *mut f64,
                count: u32,
            ) -> bool;
        }
        unsafe extern "C" fn receive(context: *mut c_void, bytes: *const u8, size: usize) {
            unsafe {
                *context.cast::<Vec<u8>>() = Vec::new();
                copy_frame(context, bytes, size);
            }
        }
        for (height, max_height) in [(1080, 1080), (1080, 720), (1440, 720), (2160, 1080)] {
            for run in 1..=3 {
                let mut data = Vec::<u8>::new();
                let mut elapsed = [0.0_f64; 40];
                assert!(unsafe {
                    ochat_bench_texture(
                        std::ptr::from_mut(&mut data).cast(),
                        receive,
                        height * 16 / 9,
                        height,
                        max_height,
                        elapsed.as_mut_ptr(),
                        elapsed.len() as u32,
                    )
                });
                assert!(data.starts_with(&[0xff, 0xd8]) && data.ends_with(&[0xff, 0xd9]));
                let sof = data.windows(2).position(|p| p == [0xff, 0xc0]).unwrap();
                assert_eq!(&data[sof + 5..sof + 7], &(max_height as u16).to_be_bytes());
                elapsed.sort_unstable_by(f64::total_cmp);
                let avg = elapsed.iter().sum::<f64>() / elapsed.len() as f64;
                let p95 = elapsed[elapsed.len() * 95 / 100 - 1];
                println!(
                    "warp {height}p->{max_height}p run={run} n=40 avg_ms={avg:.3} p95_ms={p95:.3} bytes={}",
                    data.len()
                );
            }
        }
    }
    pub struct Engine(NonNull<c_void>);
    fn open_error() -> String {
        // Read immediately on the same thread. Neither the HWND nor the
        // original OS exception (which can include a title) crosses IPC.
        #[cfg(windows)]
        match unsafe { ochat_open_error() } {
            0x8007_0005 => return "Windows denied access to this source.".into(),
            0x8000_4001 | 0x8000_4002 | 0x8004_0154 | 0x8007_0032 | 0x887a_0004 => {
                return "Windows capture is unavailable. Try the system picker.".into();
            }
            _ => {}
        }
        ENDED.to_owned()
    }
    impl Engine {
        pub fn open(target: Target, height: u32, fps: u32) -> Reply<Self> {
            NonNull::new(unsafe {
                ochat_open(target.id, target.owner, target.display, height, fps)
            })
            .map(Self)
            .ok_or_else(open_error)
        }
        pub fn read(&mut self, height: u32) -> Frame {
            let mut out = Vec::new();
            let code = unsafe {
                ochat_read(
                    self.0.as_ptr(),
                    std::ptr::from_mut(&mut out).cast(),
                    copy_frame,
                    height,
                )
            };
            if code < 0 || (code > 0 && out.is_empty()) {
                return Err(ENDED.into());
            }
            Ok(out)
        }
    }
    impl Drop for Engine {
        fn drop(&mut self) {
            unsafe { ochat_close(self.0.as_ptr()) }
        }
    }
    pub fn thumbnail(target: Target, cancel: &CancellationToken) -> Frame {
        let mut engine = Engine::open(target, 144, 6)?;
        // WGC can take more than a second to deliver its first frame on a
        // cold GPU. Stop promptly if the picker is closed or a source opens.
        for _ in 0..80 {
            if cancel.is_cancelled() {
                break;
            }
            let frame = engine.read(144)?;
            if !frame.is_empty() {
                return Ok(frame);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        Err(ENDED.into())
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    use super::*;
    pub fn list() -> Reply<Vec<(Source, Target)>> {
        Err(ENDED.into())
    }
    pub struct Engine;
    impl Engine {
        pub fn open(_: Target, _: u32, _: u32) -> Reply<Self> {
            Err(ENDED.into())
        }
        pub fn read(&mut self, _: u32) -> Frame {
            Err(ENDED.into())
        }
    }
    pub fn thumbnail(_: Target, _: &CancellationToken) -> Frame {
        Err(ENDED.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn closing_a_stale_picker_cannot_stop_a_new_source() {
        let screens = Screens::default();
        let request = Uuid::new_v4();
        let cancel = CancellationToken::new();
        screens.picker.lock().unwrap().replace(Picker {
            request,
            scope: Scope {
                room: Uuid::new_v4(),
                media: Uuid::new_v4(),
                lease: Uuid::new_v4(),
            },
            cancel: cancel.clone(),
            thumbnails: cancel.child_token(),
            targets: HashMap::new(),
            frames: None,
        });
        screens.stop(Uuid::new_v4());
        assert!(!cancel.is_cancelled());
        screens.stop(request);
        assert!(cancel.is_cancelled());
        assert!(screens.picker.lock().unwrap().is_none());
    }

    #[test]
    fn a_source_card_never_serializes_native_ids_or_process_handles() {
        let source = Source {
            id: Uuid::new_v4(),
            display: false,
            name: "Window".into(),
            width: 800,
            height: 600,
        };
        let value = serde_json::to_value(&source).unwrap();
        assert_eq!(value.as_object().unwrap().len(), 5);
        assert_eq!(value["id"], source.id.to_string());
        assert!(value.get("owner").is_none());
        assert!(value.get("handle").is_none());
    }
}
