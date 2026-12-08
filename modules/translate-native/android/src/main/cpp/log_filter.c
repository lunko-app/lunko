// Google ML Kit's translation engine writes the text it translates to the device log under the
// tag "native" ("Translation (before postprocess): ..."). A private message must never reach
// logcat, so once this library is loaded every log line with that tag is dropped; all others go
// to the system's default logger unchanged, crash reports included.
//
// Android 11 (API 30) and later only: there liblog lets a process choose its logger. Below that
// the functions are missing, nothing is installed and ML Kit's lines stay (see this module's README).
#include <dlfcn.h>
#include <jni.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

// liblog's __android_log_message, declared here so the library also builds for older API levels.
struct log_message {
  size_t struct_size;
  int32_t buffer_id;
  int32_t priority;
  const char *tag;
  const char *file;
  uint32_t line;
  const char *message;
};

typedef void (*logger_function)(const struct log_message *message);
typedef void (*set_logger_function)(logger_function logger);

static logger_function default_logger = NULL;

static void without_ml_kit_text(const struct log_message *message) {
  if (message != NULL && message->tag != NULL && strcmp(message->tag, "native") == 0) return;
  default_logger(message);
}

JNIEXPORT jint JNI_OnLoad(JavaVM *vm, void *reserved) {
  (void)vm;
  (void)reserved;
  void *liblog = dlopen("liblog.so", RTLD_NOW);
  if (liblog != NULL && default_logger == NULL) {
    set_logger_function set_logger = (set_logger_function)dlsym(liblog, "__android_log_set_logger");
    logger_function logd_logger = (logger_function)dlsym(liblog, "__android_log_logd_logger");
    if (set_logger != NULL && logd_logger != NULL) {
      default_logger = logd_logger;
      set_logger(without_ml_kit_text);
    }
  }
  return JNI_VERSION_1_6;
}

// Whether the filter is in place: for the module's device checks.
JNIEXPORT jboolean JNICALL Java_app_lunko_translate_LogFilter_installed(JNIEnv *env, jclass type) {
  (void)env;
  (void)type;
  return default_logger != NULL ? JNI_TRUE : JNI_FALSE;
}
