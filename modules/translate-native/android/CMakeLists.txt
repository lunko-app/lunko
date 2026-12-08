cmake_minimum_required(VERSION 3.13)
project(lunko_log_filter C)

# Drops ML Kit's "native" log lines, which carry the text being translated (src/main/cpp/log_filter.c).
add_library(lunko_log_filter SHARED src/main/cpp/log_filter.c)
target_link_libraries(lunko_log_filter dl)
# Native libraries on 16 KB pages, as the rest of the app.
target_link_options(lunko_log_filter PRIVATE "-Wl,-z,max-page-size=16384")
