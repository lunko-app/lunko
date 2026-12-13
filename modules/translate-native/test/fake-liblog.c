/*
 * A stand-in for Android's liblog.so on the machine that runs the tests: it keeps the logger the filter
 * installs and records every line that reaches the "default" logger. Built twice: as Android 11 and later
 * (with __android_log_set_logger) and, with -DOLD_ANDROID, as Android 10 (without it).
 */
#include <stddef.h>
#include <stdint.h>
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

static logger_function installed = NULL;
static int set_calls = 0;
static int reached = 0;
static const struct log_message *last = NULL;

#ifndef OLD_ANDROID
void __android_log_set_logger(logger_function logger) {
  installed = logger;
  set_calls++;
}

void __android_log_logd_logger(const struct log_message *message) {
  reached++;
  last = message;
}
#endif

/* For the test only. */
logger_function fake_installed_logger(void) { return installed; }
int fake_set_calls(void) { return set_calls; }
int fake_reached(void) { return reached; }
const struct log_message *fake_last(void) { return last; }
