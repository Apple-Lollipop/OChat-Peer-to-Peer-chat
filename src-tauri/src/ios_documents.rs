//! Native document dialogs. Neither filenames nor web content select a path.
//! Only private scratch paths created by mobile_documents cross the bridge.
use super::{Reply, error};
use std::ffi::{CStr, CString, c_char, c_void};
use std::path::Path;
use tokio::sync::oneshot;

type ResultChannel = oneshot::Sender<Reply<Option<String>>>;

unsafe extern "C" {
    fn ochat_document(
        operation: i32,
        value: *const c_char,
        limit: u64,
        context: *mut c_void,
        reply: extern "C" fn(*mut c_void, i32, *const c_char),
    );
}

extern "C" fn complete(context: *mut c_void, status: i32, name: *const c_char) {
    // SAFETY: UIKit owns this sender until exactly one terminal callback.
    let sender = unsafe { Box::from_raw(context.cast::<ResultChannel>()) };
    let result = match status {
        0 => Ok(None),
        1 if !name.is_null() => {
            // SAFETY: the UTF-8 string remains alive through this call.
            unsafe { CStr::from_ptr(name) }
                .to_str()
                .map(|s| Some(s.to_owned()))
                .map_err(error)
        }
        1 => Ok(Some(String::new())),
        -2 => Err("Invalid document or file too large".into()),
        _ => Err("Cannot open this document. Check storage and try again.".into()),
    };
    let _ = sender.send(result);
}

async fn present(
    app: &tauri::AppHandle,
    operation: i32,
    value: &str,
    limit: u64,
) -> Reply<Option<String>> {
    let value = CString::new(value).map_err(error)?;
    let (send, receive) = oneshot::channel::<Reply<Option<String>>>();
    app.run_on_main_thread(move || {
        let context = Box::into_raw(Box::new(send)).cast();
        // SAFETY: the main queue copies value into an NSString before returning.
        unsafe { ochat_document(operation, value.as_ptr(), limit, context, complete) };
    })
    .map_err(error)?;
    receive.await.map_err(error)?
}

pub(super) async fn pick(
    app: &tauri::AppHandle,
    target: &Path,
    image: bool,
    limit: Option<u64>,
) -> Reply<Option<String>> {
    present(
        app,
        i32::from(image),
        target.to_str().ok_or("Invalid scratch path")?,
        limit.unwrap_or(u64::MAX),
    )
    .await
}

pub(super) async fn save(app: &tauri::AppHandle, source: &Path) -> Reply<bool> {
    Ok(
        present(app, 2, source.to_str().ok_or("Invalid scratch path")?, 0)
            .await?
            .is_some(),
    )
}

pub(super) async fn confirm(app: &tauri::AppHandle, message: &str, french: bool) -> Reply<bool> {
    Ok(present(app, if french { 4 } else { 3 }, message, 0)
        .await?
        .is_some())
}
