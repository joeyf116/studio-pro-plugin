cmake_minimum_required(VERSION 3.24)

# Release builds pass -DSPT_VERSION=x.y.z (taken from the v* tag).
set(SPT_VERSION "1.11.0" CACHE STRING "Version of the plugin, app and installer")
project(StudioProTab VERSION ${SPT_VERSION} LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# ---------------------------------------------------------------------------
# JUCE (fetched at configure time). Set JUCE_DIR_OVERRIDE to use a local copy.
# ---------------------------------------------------------------------------
set(JUCE_DIR_OVERRIDE "" CACHE PATH "Optional path to a local JUCE checkout")

if(JUCE_DIR_OVERRIDE)
    add_subdirectory("${JUCE_DIR_OVERRIDE}" JUCE)
else()
    include(FetchContent)
    FetchContent_Declare(JUCE
        GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
        GIT_TAG        9.0.7
        GIT_SHALLOW    TRUE)
    FetchContent_MakeAvailable(JUCE)
endif()

# ---------------------------------------------------------------------------
# Signalsmith Stretch (MIT): pitch-preserving time-stretch for the practice player
# ---------------------------------------------------------------------------
include(FetchContent)
FetchContent_Declare(signalsmith-stretch
    GIT_REPOSITORY https://github.com/Signalsmith-Audio/signalsmith-stretch.git
    GIT_TAG        1.4.0
    GIT_SHALLOW    TRUE)
FetchContent_MakeAvailable(signalsmith-stretch)

# TinySoundFont (MIT): plays the tab's own MIDI through a General MIDI sound bank,
# so a Guitar Pro file can be heard without a backing track.
FetchContent_Declare(tinysoundfont
    GIT_REPOSITORY https://github.com/schellingb/TinySoundFont.git
    GIT_TAG        a3621a19c6504885cd9583e6e26c35bc954fc8ec)
FetchContent_MakeAvailable(tinysoundfont)

# ---------------------------------------------------------------------------
# Web UI (alphaTab). Built with npm, zipped, and embedded as binary data.
# ---------------------------------------------------------------------------
set(UI_DIR "${CMAKE_CURRENT_SOURCE_DIR}/ui")
set(UI_ZIP "${CMAKE_CURRENT_BINARY_DIR}/ui.zip")

find_program(NPM_EXECUTABLE NAMES npm.cmd npm REQUIRED)

if(WIN32)
    # npm is a .cmd script; run it through cmd so the remaining build steps still run.
    set(NPM_COMMAND cmd /c "${NPM_EXECUTABLE}")
else()
    set(NPM_COMMAND "${NPM_EXECUTABLE}")
endif()

file(GLOB_RECURSE UI_SOURCES CONFIGURE_DEPENDS
    "${UI_DIR}/src/*"
    "${UI_DIR}/scripts/*"
    "${UI_DIR}/index.html"
    "${UI_DIR}/package.json"
    "${UI_DIR}/package-lock.json"
    "${UI_DIR}/vite.config.ts"
    "${UI_DIR}/tsconfig.json")

# Keep local installs intact. Clean CI runners can use the locked dependency
# tree and the npm download cache restored by setup-node.
set(UI_INSTALL install)
if(DEFINED ENV{GITHUB_ACTIONS})
    set(UI_INSTALL ci --prefer-offline)
endif()

add_custom_command(
    OUTPUT "${UI_ZIP}"
    COMMAND ${NPM_COMMAND} ${UI_INSTALL} --no-audit --no-fund
    COMMAND ${NPM_COMMAND} run build
    COMMAND "${CMAKE_COMMAND}" -E rm -f "${UI_ZIP}"
    COMMAND "${CMAKE_COMMAND}" -E chdir "${UI_DIR}/dist"
            "${CMAKE_COMMAND}" -E tar cf "${UI_ZIP}" --format=zip index.html assets font
    WORKING_DIRECTORY "${UI_DIR}"
    DEPENDS ${UI_SOURCES}
    COMMENT "Building alphaTab web UI"
    VERBATIM)

add_custom_target(StudioProTabUI DEPENDS "${UI_ZIP}")

juce_add_binary_data(StudioProTabAssets SOURCES "${UI_ZIP}" "${CMAKE_CURRENT_SOURCE_DIR}/core/soundfont/sonivox.sf2")
add_dependencies(StudioProTabAssets StudioProTabUI)

# ---------------------------------------------------------------------------
# Shared core: processor, practice player and the WebView tab UI. An INTERFACE
# library, so each target compiles these sources with its own JUCE modules.
# ---------------------------------------------------------------------------
# Two independent binaries may link concurrently on the four-worker CI runner.
# Keep full LTO, but give GCC two partitions at a time per link.
set(SPT_LTO_TARGET juce::juce_recommended_lto_flags)
if(DEFINED ENV{GITHUB_ACTIONS} AND CMAKE_CXX_COMPILER_ID STREQUAL "GNU")
    add_library(StudioProTabLTO INTERFACE)
    target_compile_options(StudioProTabLTO INTERFACE $<$<CONFIG:Release>:-flto>)
    target_link_options(StudioProTabLTO INTERFACE $<$<CONFIG:Release>:-flto=2>)
    set(SPT_LTO_TARGET StudioProTabLTO)
endif()

add_library(StudioProTabCore INTERFACE)

target_sources(StudioProTabCore INTERFACE
    "${CMAKE_CURRENT_SOURCE_DIR}/core/PluginProcessor.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/core/PluginEditor.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/core/PracticePlayer.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/core/TabSynth.cpp")

target_include_directories(StudioProTabCore INTERFACE "${CMAKE_CURRENT_SOURCE_DIR}/core")
# Third-party header diagnostics should not drown out warnings in our audio code.
target_include_directories(StudioProTabCore SYSTEM INTERFACE
    "${tinysoundfont_SOURCE_DIR}"
    "$<TARGET_PROPERTY:signalsmith-stretch,INTERFACE_INCLUDE_DIRECTORIES>"
    "$<TARGET_PROPERTY:signalsmith-linear,INTERFACE_INCLUDE_DIRECTORIES>")

target_compile_definitions(StudioProTabCore INTERFACE
    JUCE_USE_CURL=0
    JUCE_USE_MP3AUDIOFORMAT=1
    JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1)

target_link_libraries(StudioProTabCore INTERFACE
    StudioProTabAssets
    signalsmith-stretch
    juce::juce_audio_utils
    juce::juce_gui_extra)

# ---------------------------------------------------------------------------
# VST3 plugin (for Studio Pro)
# ---------------------------------------------------------------------------
juce_add_plugin(StudioProTab
    COMPANY_NAME                 "StudioProTab"
    PLUGIN_MANUFACTURER_CODE     Sptb
    PLUGIN_CODE                  SpTb
    FORMATS                      VST3 Standalone
    PRODUCT_NAME                 "StudioProTab"
    IS_SYNTH                     FALSE
    NEEDS_MIDI_INPUT             FALSE
    NEEDS_MIDI_OUTPUT            FALSE
    IS_MIDI_EFFECT               FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS  TRUE
    COPY_PLUGIN_AFTER_BUILD      FALSE
    NEEDS_WEB_BROWSER            TRUE
    NEEDS_WEBVIEW2               TRUE
    VST3_CATEGORIES              Fx Tools
    ICON_BIG                     "${CMAKE_CURRENT_SOURCE_DIR}/branding/icon-1024.png")

target_sources(StudioProTab PRIVATE plugin/PluginEntry.cpp)

target_compile_definitions(StudioProTab PUBLIC
    JUCE_VST3_CAN_REPLACE_VST2=0)

target_link_libraries(StudioProTab
    PRIVATE
        StudioProTabCore
    PUBLIC
        juce::juce_recommended_config_flags
        ${SPT_LTO_TARGET}
        juce::juce_recommended_warning_flags)

# ---------------------------------------------------------------------------
# Standalone practice app: hosts a VST3 amp sim (e.g. Archetype) on the live
# guitar input over ASIO, in front of the same tab UI and practice player.
# ---------------------------------------------------------------------------
juce_add_gui_app(StudioProTabPractice
    PRODUCT_NAME          "StudioProTab Practice"
    COMPANY_NAME          "StudioProTab"
    ICON_BIG              "${CMAKE_CURRENT_SOURCE_DIR}/branding/icon-1024.png"
    NEEDS_WEB_BROWSER     TRUE
    NEEDS_WEBVIEW2        TRUE)

target_sources(StudioProTabPractice PRIVATE
    app/Main.cpp
    app/AppEngine.cpp
    app/MainComponent.cpp)

if(WIN32)
    target_sources(StudioProTabPractice PRIVATE app/AppUpdater.cpp)
    target_link_libraries(StudioProTabPractice PRIVATE juce::juce_cryptography)
endif()

target_compile_definitions(StudioProTabPractice PRIVATE
    JUCE_APPLICATION_NAME_STRING="$<TARGET_PROPERTY:StudioProTabPractice,JUCE_PRODUCT_NAME>"
    JUCE_APPLICATION_VERSION_STRING="$<TARGET_PROPERTY:StudioProTabPractice,JUCE_VERSION>"
    JUCE_PLUGINHOST_VST3=1
    $<$<PLATFORM_ID:Windows>:JUCE_ASIO=1>
    JUCE_WEB_BROWSER=1)

target_link_libraries(StudioProTabPractice
    PRIVATE
        StudioProTabCore
        juce::juce_audio_processors
    PUBLIC
        juce::juce_recommended_config_flags
        ${SPT_LTO_TARGET}
        juce::juce_recommended_warning_flags)
