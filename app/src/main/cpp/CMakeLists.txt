cmake_minimum_required(VERSION 3.22.1)
project(botduta_android_runtime LANGUAGES C CXX)

# Node.js 24 / V8 headers require C++20 ("C++20 or later required" in
# v8config.h). C++17 fails to compile node.h with clang from NDK 27.
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The workflow stages Node.js Mobile headers under libnode/include/node/.
set(NODE_INCLUDE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/libnode/include/node")
if(NOT EXISTS "${NODE_INCLUDE_DIR}/node.h")
    message(FATAL_ERROR "Node.js header not found: ${NODE_INCLUDE_DIR}/node.h. Check the Node.js Mobile staging step in GitHub Actions.")
endif()

set(NODE_LIBRARY "${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libnode.so")
if(NOT EXISTS "${NODE_LIBRARY}")
    message(FATAL_ERROR "Node.js library not found: ${NODE_LIBRARY}. Check the Node.js Mobile staging step in GitHub Actions.")
endif()

add_library(libnode SHARED IMPORTED GLOBAL)
set_target_properties(libnode PROPERTIES IMPORTED_LOCATION "${NODE_LIBRARY}")

add_library(native-lib SHARED native-lib.cpp)
target_compile_features(native-lib PRIVATE cxx_std_20)
target_include_directories(native-lib PRIVATE "${NODE_INCLUDE_DIR}")
find_library(ANDROID_LOG_LIBRARY log)
target_link_libraries(native-lib PRIVATE libnode "${ANDROID_LOG_LIBRARY}")
