//! The JNI entry point: one JSON command in, one JSON answer out, both as UTF-8 byte arrays so
//! that no modified-UTF-8 conversion happens. Kotlin: `app.lunko.rings.RingsNative.call`.
//! The call blocks (network and proving), so Kotlin runs it off the main thread.

use jni_sys::{jbyte, jbyteArray, jclass, jsize, JNIEnv};
use zeroize::Zeroizing;

/// # Safety
/// Called by the JVM with a valid `env` and a byte array.
#[no_mangle]
pub unsafe extern "system" fn Java_app_lunko_rings_RingsNative_call(
    env: *mut JNIEnv,
    _class: jclass,
    request: jbyteArray,
) -> jbyteArray {
    let Some(functions) = env.as_ref().and_then(|table| table.as_ref()) else {
        return std::ptr::null_mut();
    };
    let (Some(length_of), Some(read), Some(new_array), Some(write)) = (
        functions.GetArrayLength,
        functions.GetByteArrayRegion,
        functions.NewByteArray,
        functions.SetByteArrayRegion,
    ) else {
        return std::ptr::null_mut();
    };
    let length = length_of(env, request);
    // The request may hold the practice key's seed: wipe our copy when done.
    let mut bytes = Zeroizing::new(vec![0u8; usize::try_from(length).unwrap_or(0)]);
    read(env, request, 0, length, bytes.as_mut_ptr().cast::<jbyte>());
    let answer = Zeroizing::new(crate::call(&bytes));
    let Ok(size) = jsize::try_from(answer.len()) else {
        return std::ptr::null_mut();
    };
    let array = new_array(env, size);
    if !array.is_null() {
        write(env, array, 0, size, answer.as_ptr().cast::<jbyte>());
    }
    array
}
