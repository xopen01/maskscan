# 금융 말뭉치 AI 학습

- 바탕 모델: KF-DeBERTa base (카카오뱅크, MIT) — 일반 + 금융 말뭉치로 사전학습된 한국어 모델
- 교재
  - KLUE 개체명(NER) 데이터 (CC BY-SA 4.0): 사람(PS)·기관(OG)·지명(LC)만 사용
  - `gen_finance.py`: 금융 문서 문체의 가짜 예문(사람·회사·주소). 이름처럼 보이는 업무 용어는 '아님'으로 표시
- 실행: GitHub Actions `train-ner` (train/ 수정 후 main에 올리면 자동 실행)
- 결과: `model-fin` 브랜치 (ONNX int8을 90MB 조각으로 나눠 저장, `report.json` 성적표)
