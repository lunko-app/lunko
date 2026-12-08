# translate-native

On-device translation and language identification with Google ML Kit, for the reader's own phone:
models are downloaded only when the reader asks, and every call reports how long it took.

ML Kit's translation engine writes the text it translates to the device log under the tag `native`.
A small native library (`android/src/main/cpp/log_filter.c`) drops every log line with that tag before
it reaches logcat; all other lines go to the system logger unchanged.

Limit: the filter needs Android 11 (API 30) or later; below that ML Kit's `native` lines stay in logcat.
