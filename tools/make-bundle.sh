#!/usr/bin/env bash
# 규칙·화면 묶음 만들기 (안드로이드 앱이 재설치 없이 받아 쓰는 부분)
#  - 들어가는 것: 화면(index.html·style.css), 엔진(js/), 규칙(rules/), 점검 페이지, 아이콘
#  - 금융 AI 안내서(models/fin_manifest.json: 받을 주소·지문)도 넣음 → AI가 바뀌면 앱이 새로 받으라고 안내
#  - 안 들어가는 것: AI 모델 파일 자체(models/*.onnx)·인식 엔진(lib/, lang/) — 크고 거의 안 바뀜
#  - bundle.json: build(묶음 파일들의 마지막 수정 시각), version, nativeApi(필요한 앱 기능 수준), sha256, size
#  - bundle-api.txt: 화면 쪽이 앱의 새 기능(새 다리 함수)을 필요로 하면 숫자를 올림 → 옛 앱은 그 묶음을 받지 않음
set -euo pipefail
OUT=${1:-.web-bundle}
mkdir -p "$OUT"
FILES="index.html style.css check.html check.css js rules icons models/fin_manifest.json"
BUILD=$(git log -1 --format=%ct -- $FILES bundle-api.txt)
VER=$(grep -oE "'v[0-9]+\.[0-9]+'" rules/version.js | head -1 | tr -d "'")
API=$(tr -d '[:space:]' < bundle-api.txt)
rm -f "$OUT/bundle.zip"
zip -qr -X "$OUT/bundle.zip" $FILES
SHA=$(sha256sum "$OUT/bundle.zip" | cut -d' ' -f1)
SIZE=$(stat -c%s "$OUT/bundle.zip")
printf '{"build":%s,"version":"%s","nativeApi":%s,"sha256":"%s","size":%s}\n' "$BUILD" "$VER" "$API" "$SHA" "$SIZE" > "$OUT/bundle.json"
cat "$OUT/bundle.json"
