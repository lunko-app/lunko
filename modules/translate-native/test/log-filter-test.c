/*
 * Host test of ../android/src/main/cpp/log_filter.c, the filter that keeps ML Kit's "native" log lines (the
 * text being translated) out of the device log. liblog is the stand-in in fake-liblog.c, found by dlopen
 * the way the phone finds the real one.
 *
 *   log-filter-test android11   with __android_log_set_logger: lines tagged "native" are dropped, the rest
 *                               reach the default logger unchanged
 *   log-filter-test android10   without it: nothing is installed and nothing breaks
 */
#include <dlfcn.h>
#include <jni.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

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

JNIEXPORT jint JNI_OnLoad(JavaVM *vm, void *reserved);
JNIEXPORT jboolean JNICALL Java_app_lunko_translate_LogFilter_installed(JNIEnv *env, jclass type);

static int failures = 0;

static void expect(int ok, const char *what) {
  printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
  if (!ok) failures++;
}

static struct log_message line(const char *tag, const char *text) {
  struct log_message m = {sizeof(struct log_message), 0, 4, tag, "test.c", 1, text};
  return m;
}

int main(int argc, char **argv) {
  int android11 = argc == 2 && strcmp(argv[1], "android11") == 0;
  if (argc != 2 || (!android11 && strcmp(argv[1], "android10") != 0)) {
    fprintf(stderr, "usage: log-filter-test android11 | android10\n");
    return 64;
  }
  void *liblog = dlopen("liblog.so", RTLD_NOW);
  if (liblog == NULL) {
    fprintf(stderr, "no stand-in liblog.so on LD_LIBRARY_PATH\n");
    return 1;
  }
  logger_function (*installed)(void) = (logger_function(*)(void))dlsym(liblog, "fake_installed_logger");
  int (*set_calls)(void) = (int (*)(void))dlsym(liblog, "fake_set_calls");
  int (*reached)(void) = (int (*)(void))dlsym(liblog, "fake_reached");
  const struct log_message *(*last)(void) = (const struct log_message *(*)(void))dlsym(liblog, "fake_last");

  expect(JNI_OnLoad(NULL, NULL) == JNI_VERSION_1_6, "loading the library reports JNI 1.6");

  if (!android11) {
    expect(Java_app_lunko_translate_LogFilter_installed(NULL, NULL) == JNI_FALSE,
           "Android 10: the filter says it is not in place");
    expect(installed() == NULL && set_calls() == 0, "Android 10: no logger is installed");
  } else {
    expect(Java_app_lunko_translate_LogFilter_installed(NULL, NULL) == JNI_TRUE, "the filter says it is in place");
    logger_function filter = installed();
    expect(filter != NULL && set_calls() == 1, "the filter is installed as the process logger, once");
    if (filter != NULL) {
      struct log_message ml_kit = line("native", "Translation (before postprocess): a private message");
      filter(&ml_kit);
      expect(reached() == 0, "a line tagged \"native\" never reaches the device log");

      struct log_message app = line("ReactNativeJS", "an app line");
      filter(&app);
      expect(reached() == 1 && last() == &app, "any other line reaches the default logger, the same line");

      struct log_message crash = line("libc", "Fatal signal 11");
      crash.priority = 7;
      filter(&crash);
      expect(reached() == 2 && last() == &crash && last()->priority == 7, "crash reports pass, priority kept");

      struct log_message untagged = line(NULL, "no tag");
      filter(&untagged);
      expect(reached() == 3 && last() == &untagged, "a line without a tag passes");

      struct log_message near = line("native-bridge", "a system line");
      filter(&near);
      expect(reached() == 4 && last() == &near, "only the exact tag \"native\" is dropped");

      expect(JNI_OnLoad(NULL, NULL) == JNI_VERSION_1_6 && set_calls() == 1 && installed() == filter,
             "loading again does not wrap the filter twice");
    }
  }
  printf("RESULT: %s\n", failures == 0 ? "PASS" : "FAIL");
  return failures == 0 ? 0 : 1;
}
