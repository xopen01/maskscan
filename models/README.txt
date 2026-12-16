PP-OCRv5_mobile_det, korean_PP-OCRv5_mobile_rec — PaddlePaddle/PaddleOCR, Apache License 2.0.
Paddle 추론 모델을 paddle2onnx 2.0.1(opset 14)로 변환. rec_dict.txt 는 inference.yml 의 character_dict.
ner.onnx — KoELECTRA-small-v3-modu-ner (제작: Leo97, https://huggingface.co/Leo97/KoELECTRA-small-v3-modu-ner)
  기반 모델 monologg/koelectra-small-v3-discriminator, 학습 데이터 국립국어원 모두의 말뭉치(개체명 분석 말뭉치 2021).
  제작자 안내에 따라 출처를 고지하여 사용. safetensors 가중치를 ONNX(opset 14)로 변환 후 int8 동적 양자화.
ner_vocab.txt, ner_labels.json — 위 모델의 어휘 사전과 태그 목록.
pii.onnx — klue-roberta-small-ner-identified (제작: vitus9988, https://huggingface.co/vitus9988/klue-roberta-small-ner-identified)
  개인정보(사람 이름·주소·번호 등) 인식용으로 학습된 KLUE-RoBERTa 모델. 출처를 고지하여 사용.
  safetensors 가중치를 ONNX(opset 14)로 변환 후 int8 동적 양자화. 앱에서는 사람 이름(PS)·주소(AD)만 사용.
pii_vocab.txt, pii_labels.json — 위 모델의 어휘 사전과 태그 목록.
fin.onnx (안드로이드 앱에만 포함) — KF-DeBERTa base(카카오뱅크, MIT, https://huggingface.co/kakaobank/kf-deberta-base)를
  KLUE 개체명 데이터(CC BY-SA 4.0, https://klue-benchmark.com)와 가짜 금융 예문(train/gen_finance.py)으로 추가 학습한 모델.
  사람(PS)·회사(OG)·주소(AD) 찾기에 사용. 학습 방법은 train/ 폴더, 결과는 model-fin 브랜치.
