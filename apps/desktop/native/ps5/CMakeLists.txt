cmake_minimum_required(VERSION 3.24)
project(noxus_ps5_native LANGUAGES C CXX)

set(LIBCHIAKING_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LIBCHIAKING_CLOUD OFF CACHE BOOL "" FORCE)
set(LIBCHIAKING_MEDIA_OPUS OFF CACHE BOOL "" FORCE)
set(LIBCHIAKING_MINIUPNPC OFF CACHE BOOL "" FORCE)
set(LIBCHIAKING_UNITY_BUILD ON CACHE BOOL "" FORCE)

add_subdirectory("${CMAKE_CURRENT_LIST_DIR}/../../../../tools/chiaki-ng-core-main"
                 "${CMAKE_CURRENT_BINARY_DIR}/libchiaking")

add_library(noxus_ps5_native SHARED bridge.cpp)
target_compile_features(noxus_ps5_native PRIVATE cxx_std_23)
target_compile_definitions(noxus_ps5_native PRIVATE NOXUS_PS5_NATIVE_EXPORTS)
target_link_libraries(noxus_ps5_native PRIVATE
  libchiaking_chiaki_ng
  libchiaking_default_platform
)
set_target_properties(noxus_ps5_native PROPERTIES
  OUTPUT_NAME "noxus-ps5-lan"
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/bin"
  LIBRARY_OUTPUT_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/bin"
)

add_custom_command(TARGET noxus_ps5_native POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E copy_if_different
          $<TARGET_RUNTIME_DLLS:noxus_ps5_native>
          $<TARGET_FILE_DIR:noxus_ps5_native>
  COMMAND_EXPAND_LISTS
)

if(CMAKE_PREFIX_PATH)
  list(GET CMAKE_PREFIX_PATH 0 NOXUS_PS5_DEPS_PREFIX)
  foreach(runtime_dll IN ITEMS
      z.dll
      libcurl.dll
      libssl-3-x64.dll
      libcrypto-3-x64.dll)
    if(EXISTS "${NOXUS_PS5_DEPS_PREFIX}/bin/${runtime_dll}")
      add_custom_command(TARGET noxus_ps5_native POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
                "${NOXUS_PS5_DEPS_PREFIX}/bin/${runtime_dll}"
                $<TARGET_FILE_DIR:noxus_ps5_native>
      )
    endif()
  endforeach()
endif()



