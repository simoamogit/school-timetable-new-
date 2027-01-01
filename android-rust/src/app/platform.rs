/// Copies plain text to the device clipboard (native Android ClipboardManager via JNI).
#[cfg(target_os = "android")]
static ANDROID_CTX: once_cell::sync::OnceCell<(usize, usize)> = once_cell::sync::OnceCell::new();

#[cfg(target_os = "android")]
pub fn set_android_context(vm: *mut std::ffi::c_void, activity: *mut std::ffi::c_void) {
    let _ = ANDROID_CTX.set((vm as usize, activity as usize));
}

#[cfg(target_os = "android")]
pub fn copy_to_clipboard(text: &str) -> Result<(), String> {
    use jni::objects::{JObject, JValue};
    use jni::JavaVM;

    let &(vm_ptr, activity_ptr) = ANDROID_CTX
        .get()
        .ok_or_else(|| "Contesto Android non inizializzato".to_string())?;
    let vm = unsafe { JavaVM::from_raw(vm_ptr as *mut jni::sys::JavaVM) }
        .map_err(|e| e.to_string())?;
    let mut env = vm.attach_current_thread().map_err(|e| e.to_string())?;
    let activity = unsafe { JObject::from_raw(activity_ptr as jni::sys::jobject) };

    let service_name = env.new_string("clipboard").map_err(|e| e.to_string())?;
    let clipboard_mgr = env
        .call_method(
            &activity,
            "getSystemService",
            "(Ljava/lang/String;)Ljava/lang/Object;",
            &[JValue::Object(&service_name)],
        )
        .map_err(|e| e.to_string())?
        .l()
        .map_err(|e| e.to_string())?;

    let label = env.new_string("Orario Scolastico").map_err(|e| e.to_string())?;
    let content = env.new_string(text).map_err(|e| e.to_string())?;
    let clip_data_cls = env
        .find_class("android/content/ClipData")
        .map_err(|e| e.to_string())?;
    let clip = env
        .call_static_method(
            clip_data_cls,
            "newPlainText",
            "(Ljava/lang/CharSequence;Ljava/lang/CharSequence;)Landroid/content/ClipData;",
            &[JValue::Object(&label), JValue::Object(&content)],
        )
        .map_err(|e| e.to_string())?
        .l()
        .map_err(|e| e.to_string())?;

    env.call_method(
        &clipboard_mgr,
        "setPrimaryClip",
        "(Landroid/content/ClipData;)V",
        &[JValue::Object(&clip)],
    )
    .map_err(|e| e.to_string())?;

    Ok(())
}

#[cfg(not(target_os = "android"))]
pub fn copy_to_clipboard(text: &str) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let candidates = [
        ("wl-copy", &[][..]),
        ("xclip", &["-selection", "clipboard"][..]),
    ];
    for (bin, args) in candidates {
        if let Ok(mut child) = Command::new(bin).args(args).stdin(Stdio::piped()).spawn() {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(text.as_bytes());
            }
            if child.wait().map(|s| s.success()).unwrap_or(false) {
                return Ok(());
            }
        }
    }
    Ok(())
}
