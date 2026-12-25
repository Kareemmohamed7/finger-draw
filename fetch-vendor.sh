#!/usr/bin/env bash
# بينزّل ملفات MediaPipe Tasks Vision (wasm + موديل اليد) في site/vendor
set -euo pipefail
cd "$(dirname "$0")/site/vendor"
BASE="https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0"
echo "downloading tasks-vision bundle + wasm ..."
curl -fL --retry 3 -o vision_bundle.mjs "$BASE/vision_bundle.mjs"
curl -fL --retry 3 -o vision_wasm_internal.js "$BASE/wasm/vision_wasm_internal.js"
curl -fL --retry 3 -o vision_wasm_internal.wasm "$BASE/wasm/vision_wasm_internal.wasm"
echo "downloading hand landmarker model (~7.8 MB) ..."
curl -fL --retry 3 -o hand_landmarker.task \
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
echo "done: $(du -sh . | cut -f1)"
