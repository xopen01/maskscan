# 마스크스캔

폰 카메라로 문서를 촬영해 글자를 추출하고, 개인정보를 기호로 바꾼 텍스트를 만드는 웹앱입니다.

- 촬영 이미지는 메모리에만 보관하며 기기 저장소·갤러리에 저장하지 않습니다.
- 글자 인식은 기기 안에서만 수행하며 외부로 전송하지 않습니다.
  - 기본: AI 인식(PaddleOCR PP-OCRv5 한국어 모델, onnxruntime-web)
  - 예비: Tesseract.js(한국어 + 영문 보완). AI 엔진을 불러오지 못하면 자동 전환, 주소 뒤에 `?basic`을 붙이면 예비 엔진만 사용
- 글자가 아닌 부분(테두리·쪽번호·손글씨 등)에서 나온 확신도 낮은 줄은 자동으로 빼고, 검토 화면에서 되살릴 수 있습니다.
- 페이지 보안 정책(CSP)으로 같은 사이트 외의 주소에는 접속할 수 없습니다.
- 치환 대상: 주민·외국인등록번호, 계좌번호, 카드번호, 전화번호, 성명, 회사명
- 회사·사람 이름은 규칙(호칭·법인 표시·업종 꼬리)과 AI 두 개를 함께 사용합니다(모두 기기 안에서 실행).
  - 일반 개체명 AI(KoELECTRA-small): 회사·사람
  - 개인정보 AI(KLUE-RoBERTa-small): 사람·주소. 주소는 번지가 있는 것만 `[주소1]`로 자동 치환합니다.
- 특정 회사·부서명은 앱의 [단어장]에 입력합니다. 단어장은 해당 기기의 브라우저에만 보관됩니다.
- 페이지를 닫으면 모든 데이터가 사라집니다.
- 바탕화면 앱으로 설치할 수 있습니다(크롬 ⋮ → 앱 설치 / 사파리 공유 → 홈 화면에 추가). 서비스 워커는 설치 조건용이며 아무것도 저장하지 않습니다.

## 구성

| 경로 | 내용 |
|---|---|
| `index.html`, `style.css` | 화면 |
| `manifest.webmanifest`, `sw.js`, `icons/` | 바탕화면 앱 설치(이름·아이콘·전체 화면) |
| `js/app.js` | 화면 흐름(촬영 → 인식 → 검토·보내기) |
| `js/camera.js` | 카메라 미리보기·촬영 |
| `js/engine.js` | 인식 엔진 선택(AI 우선, 실패 시 예비 엔진) |
| `js/paddle.js` | AI 인식(글자 위치 찾기 + 글자 읽기) |
| `js/ocr.js` | 예비 엔진(Tesseract) 인식 |
| `js/ner.js`, `js/wordpiece.js` | AI 회사·사람 이름 찾기 |
| `js/mask.js` | 치환 엔진(규칙 적용 처리) |
| `rules/numbers.js` | 번호 규칙(주민·카드·전화·계좌) |
| `rules/names.js` | 이름 규칙(성씨·호칭·조사·일반 단어 목록) |
| `rules/orgs.js` | 회사·부서 규칙(법인 표시·업종 꼬리·부서 단위) |
| `rules/tests.js` | 규칙 점검 예문(가짜 데이터) |
| `rules/ocr.js` | 글자 인식 조정값(AI 사용 여부, 잡음 제거 기준 등) |
| `rules/ner.js` | AI 이름 찾기 기준(자동/후보 확신도, 가리지 않을 기관명) |
| `rules/version.js` | 규칙 버전 |
| `check.html` | 규칙 점검 페이지(예문 통과/실패 표시) |
| `lib/` | tesseract.js 5.1.1, tesseract.js-core 5.1.1 (Apache-2.0), onnxruntime-web 1.31.1 (MIT) |
| `models/` | PP-OCRv5_mobile_det, korean_PP-OCRv5_mobile_rec (Apache-2.0, ONNX 변환본), KoELECTRA-small-v3-modu-ner (Leo97), klue-roberta-small-ner-identified (vitus9988) — 출처 고지 `models/README.txt` |
| `lang/kor.traineddata.gz`, `lang/eng.traineddata.gz` | 한국어·영어 인식 데이터(tessdata_best int, Apache-2.0) |

## 규칙 수정 방법

1. `rules/` 안의 해당 파일에서 단어를 추가·삭제합니다.
2. `rules/version.js`의 버전을 올립니다.
3. `check.html`을 열어 실패가 없는지 확인합니다.
4. 잘못 처리된 사례는 가짜 예문으로 만들어 `rules/tests.js`에 추가합니다.
