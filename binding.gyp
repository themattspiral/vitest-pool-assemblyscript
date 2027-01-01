{
  "targets": [
    {
      "target_name": "wasm_binaryen_debug_instrumenter",
      "sources": [
        "src/instrumentation/native/addon.cpp"
      ],
      "include_dirs": [
        # node-addon-api C++ headers (N-API wrapper)
        "<!@(node -p \"require('node-addon-api').include\")",
        # Binaryen C++ API headers (downloaded by setup-binaryen.js)
        "third_party/binaryen/src"
      ],
      "defines": [
        # Use N-API error handling instead of C++ exceptions for addon API calls.
        # Our code still uses C++ exceptions internally (enabled per-platform below)
        # for Binaryen operations — those are caught and converted to N-API errors.
        "NAPI_DISABLE_CPP_EXCEPTIONS",
        # Disable C++ assert() in release builds (Binaryen headers use these)
        "NDEBUG"
      ],
      "conditions": [
        ["OS=='linux'", {
          "libraries": [
            "<(module_root_dir)/third_party/binaryen/lib/libbinaryen.a",
            # Required for std::thread usage in Binaryen
            "-lpthread"
          ],
          # Enable C++ exceptions (node-gyp disables them by default)
          "cflags_cc": ["-std=c++20", "-fexceptions", "-O3"],
          "cflags!": ["-fno-exceptions"],
          "cflags_cc!": ["-fno-exceptions"],
          "conditions": [
            ["target_arch=='x64'", {
              # Target the baseline x86-64 instruction set explicitly. Some toolchains
              # default to a newer level (e.g. x86-64-v3, which permits AVX2), and an addon
              # built that way dies with an illegal-instruction signal on CPUs lacking it.
              "cflags": ["-march=x86-64"]
            }]
          ]
        }],
        ["OS=='mac'", {
          "libraries": [
            "<(module_root_dir)/third_party/binaryen/lib/libbinaryen.a"
          ],
          "xcode_settings": {
            "GCC_ENABLE_CPP_EXCEPTIONS": "YES",
            "CLANG_CXX_LIBRARY": "libc++",
            # 10.15 is the floor for C++17 standard-library runtime support and C++20 code here
            # uses no deployment-target-gated library features to raise the minimum
            "MACOSX_DEPLOYMENT_TARGET": "10.15",
            "OTHER_CPLUSPLUSFLAGS": ["-std=c++20", "-fexceptions", "-O3"]
          }
        }],
        ["OS=='win'", {
          # Windows uses .lib static library format
          "libraries": [
            "<(module_root_dir)/third_party/binaryen/lib/binaryen.lib"
          ],
          "msvs_settings": {
            "VCCLCompilerTool": {
              # Enable C++ exception handling (/EHsc)
              "ExceptionHandling": 1,
              "AdditionalOptions": ["/std:c++20", "/permissive"]
            }
          }
        }]
      ]
    }
  ]
}
