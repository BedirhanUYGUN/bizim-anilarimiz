const fs = require("fs");
const path = require("path");

const cmakePath = path.join(
  __dirname,
  "..",
  "node_modules",
  "react-native-keyboard-controller",
  "android",
  "src",
  "main",
  "jni",
  "CMakeLists.txt",
);

if (!fs.existsSync(cmakePath)) {
  console.warn("[patch-rnkc-cmake] react-native-keyboard-controller CMakeLists.txt not found; skipping.");
  process.exit(0);
}

let source = fs.readFileSync(cmakePath, "utf8");

if (source.includes("LIB_CODEGEN_BUILD_DIR")) {
  console.log("[patch-rnkc-cmake] react-native-keyboard-controller CMakeLists.txt already patched.");
  process.exit(0);
}

const replacements = [
  [
    "set(LIB_ANDROID_GENERATED_COMPONENTS_DIR ${LIB_ANDROID_GENERATED_JNI_DIR}/react/renderer/components/${LIB_LITERAL})",
    [
      "set(LIB_ANDROID_GENERATED_COMPONENTS_DIR ${LIB_ANDROID_GENERATED_JNI_DIR}/react/renderer/components/${LIB_LITERAL})",
      "set(LIB_COMMON_COMPONENTS_BUILD_DIR ${CMAKE_CURRENT_BINARY_DIR}/rnkc)",
      "set(LIB_CODEGEN_BUILD_DIR ${CMAKE_CURRENT_BINARY_DIR}/rnkg)",
    ].join("\n"),
  ],
  [
    "file(GLOB LIB_CUSTOM_SRCS CONFIGURE_DEPENDS *.cpp ${LIB_COMMON_COMPONENTS_DIR}/*.cpp)\nfile(GLOB LIB_CODEGEN_SRCS CONFIGURE_DEPENDS ${LIB_ANDROID_GENERATED_JNI_DIR}/*.cpp ${LIB_ANDROID_GENERATED_COMPONENTS_DIR}/*.cpp)",
    [
      "file(GLOB LIB_LOCAL_SRCS CONFIGURE_DEPENDS *.cpp)",
      "file(GLOB LIB_COMMON_COMPONENTS_SRCS CONFIGURE_DEPENDS ${LIB_COMMON_COMPONENTS_DIR}/*.cpp)",
      "file(GLOB LIB_CODEGEN_SRCS CONFIGURE_DEPENDS ${LIB_ANDROID_GENERATED_JNI_DIR}/*.cpp ${LIB_ANDROID_GENERATED_COMPONENTS_DIR}/*.cpp)",
      "",
      "file(MAKE_DIRECTORY ${LIB_COMMON_COMPONENTS_BUILD_DIR})",
      "foreach(src ${LIB_COMMON_COMPONENTS_SRCS})",
      "  get_filename_component(src_name ${src} NAME)",
      "  set(dst ${LIB_COMMON_COMPONENTS_BUILD_DIR}/${src_name})",
      "  configure_file(${src} ${dst} COPYONLY)",
      "  list(APPEND LIB_COMMON_COMPONENTS_BUILD_SRCS ${dst})",
      "endforeach()",
      "",
      "file(MAKE_DIRECTORY ${LIB_CODEGEN_BUILD_DIR})",
      "file(GLOB LIB_CODEGEN_HEADERS CONFIGURE_DEPENDS ${LIB_ANDROID_GENERATED_JNI_DIR}/*.h)",
      "foreach(src ${LIB_CODEGEN_HEADERS})",
      "  get_filename_component(src_name ${src} NAME)",
      "  configure_file(${src} ${LIB_CODEGEN_BUILD_DIR}/${src_name} COPYONLY)",
      "endforeach()",
      "",
      "foreach(src ${LIB_CODEGEN_SRCS})",
      "  get_filename_component(src_name ${src} NAME)",
      "  set(dst ${LIB_CODEGEN_BUILD_DIR}/${src_name})",
      "  configure_file(${src} ${dst} COPYONLY)",
      "  list(APPEND LIB_CODEGEN_BUILD_SRCS ${dst})",
      "endforeach()",
    ].join("\n"),
  ],
  [
    "  ${LIB_CUSTOM_SRCS}\n  ${LIB_CODEGEN_SRCS}",
    "  ${LIB_LOCAL_SRCS}\n  ${LIB_COMMON_COMPONENTS_BUILD_SRCS}\n  ${LIB_CODEGEN_BUILD_SRCS}",
  ],
  [
    "  ${LIB_COMMON_DIR}\n  ${LIB_ANDROID_GENERATED_JNI_DIR}",
    "  ${LIB_COMMON_DIR}\n  ${LIB_COMMON_COMPONENTS_DIR}\n  ${LIB_ANDROID_GENERATED_JNI_DIR}",
  ],
];

for (const [needle, replacement] of replacements) {
  if (!source.includes(needle)) {
    console.error(`[patch-rnkc-cmake] Expected CMake fragment not found:\n${needle}`);
    process.exit(1);
  }
  source = source.replace(needle, replacement);
}

fs.writeFileSync(cmakePath, source);
console.log("[patch-rnkc-cmake] Patched react-native-keyboard-controller CMake object paths for Windows.");
