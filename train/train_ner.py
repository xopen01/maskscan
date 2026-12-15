"""금융 말뭉치 언어모델(KF-DeBERTa)에 사람·회사·주소 찾기를 가르치는 학습 스크립트.

교재: KLUE 개체명(공개, CC BY-SA 4.0) + gen_finance.py 가짜 금융 예문
결과: out/ 에 ONNX(int8)·어휘·태그·성적표
GitHub Actions(.github/workflows/train-ner.yml)에서 실행합니다.
"""
import json, os, sys, time, random
import numpy as np, torch
from datasets import load_dataset
from transformers import (AutoTokenizer, AutoModelForTokenClassification, Trainer, TrainingArguments,
                          DataCollatorForTokenClassification, TrainerCallback)

BASE = os.environ.get('BASE_MODEL', 'kakaobank/kf-deberta-base')
OUT = os.environ.get('OUT_DIR', 'out')
MINUTES = float(os.environ.get('TRAIN_MINUTES', '240'))   # 이 시간이 지나면 학습을 멈추고 저장
EPOCHS = float(os.environ.get('EPOCHS', '3'))
MAXLEN = 192
SMOKE = os.environ.get('SMOKE') == '1'   # 빠른 사전 점검(소량으로 끝까지 한 번)
TYPES = ['PS', 'OG', 'LC', 'AD']   # LC(지명)는 주소와 구별하려고 같이 배우되 앱에서는 안 씀
LABELS = ['O'] + [f'{p}-{t}' for t in TYPES for p in 'BI']
L2I = {l: i for i, l in enumerate(LABELS)}
torch.set_num_threads(os.cpu_count() or 4)
os.makedirs(OUT, exist_ok=True)
random.seed(0)


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


# ---------- 교재 읽기: 모두 (글, [[시작, 끝, 종류]]) 로 ----------
def klue_split(split):
    ds = load_dataset('klue/klue', 'ner', split=split, trust_remote_code=True)
    names = ds.features['ner_tags'].feature.names
    rows = []
    for ex in ds:
        chars = [c.replace('\xa0', ' ') for c in ex['tokens']]
        text = ''.join(chars)
        spans, cur = [], None
        for i, tg in enumerate(ex['ner_tags']):
            lab = names[tg]
            if lab == 'O' or lab[2:] not in ('PS', 'OG', 'LC'):
                if cur: spans.append(cur); cur = None
                continue
            if lab.startswith('B-') or not cur or cur[2] != lab[2:]:
                if cur: spans.append(cur)
                cur = [i, i + 1, lab[2:]]
            else:
                cur[1] = i + 1
        if cur: spans.append(cur)
        rows.append((text, spans))
    return rows


def jsonl(path):
    return [(d['text'], d['spans']) for d in map(json.loads, open(path, encoding='utf-8'))]


tok = AutoTokenizer.from_pretrained(BASE)
assert tok.is_fast, '오프셋 계산에 fast 토크나이저가 필요합니다'


def encode(rows):
    feats = []
    for text, spans in rows:
        enc = tok(text, truncation=True, max_length=MAXLEN, return_offsets_mapping=True)
        char_lab = ['O'] * len(text)
        for s, e, t in spans:
            for i in range(s, e):
                char_lab[i] = ('B-' if i == s else 'I-') + t
        labels, prev = [], None
        for (a, b), tid in zip(enc['offset_mapping'], enc['input_ids']):
            if a == b:   # 특수 토큰
                labels.append(-100); prev = None; continue
            # 토큰 앞의 공백은 건너뛰고 첫 글자 기준
            while a < b and text[a] == ' ': a += 1
            cl = char_lab[a] if a < len(text) else 'O'
            if cl.startswith('I-') and (prev is None or prev[2:] != cl[2:]):
                cl = 'B-' + cl[2:]
            labels.append(L2I[cl]); prev = cl if cl != 'O' else None
        feats.append({'input_ids': enc['input_ids'], 'attention_mask': enc['attention_mask'], 'labels': labels})
    return feats


log('교재 준비')
klue_train, klue_val = klue_split('train'), klue_split('validation')
syn_train, syn_test = jsonl('data/syn_train.jsonl'), jsonl('data/syn_test.jsonl')
train_rows = klue_train + syn_train
random.shuffle(train_rows)
if SMOKE:
    train_rows, klue_val, syn_test = train_rows[:200], klue_val[:50], syn_test[:30]
log(f'KLUE {len(klue_train)} + 금융 예문 {len(syn_train)} = {len(train_rows)}')
train_ds = encode(train_rows)

model = AutoModelForTokenClassification.from_pretrained(
    BASE, num_labels=len(LABELS), id2label=dict(enumerate(LABELS)), label2id=L2I, ignore_mismatched_sizes=True)


class TimeLimit(TrainerCallback):
    def __init__(self): self.t0 = time.time()
    def on_step_end(self, args, state, control, **kw):
        if time.time() - self.t0 > MINUTES * 60:
            log(f'시간 제한({MINUTES}분) 도달 → 학습 종료, step {state.global_step}')
            control.should_training_stop = True
        if state.global_step % 200 == 0:
            log(f'step {state.global_step}/{state.max_steps}')


args = TrainingArguments(
    output_dir='ckpt', per_device_train_batch_size=16, learning_rate=3e-5, num_train_epochs=EPOCHS,
    warmup_ratio=0.06, weight_decay=0.01, lr_scheduler_type='linear', logging_steps=100,
    save_strategy='no', report_to=[], group_by_length=True, dataloader_num_workers=0, use_cpu=True)
trainer = Trainer(model=model, args=args, train_dataset=train_ds,
                  data_collator=DataCollatorForTokenClassification(tok), callbacks=[TimeLimit()])
log('학습 시작')
trainer.train()
model.eval()
model.save_pretrained('model_fp32'); tok.save_pretrained('model_fp32')


# ---------- 성적 매기기 (개체 단위 정답률) ----------
def predict_spans(text, m):
    enc = tok(text, truncation=True, max_length=512, return_offsets_mapping=True, return_tensors='pt')
    off = enc.pop('offset_mapping')[0].tolist()
    with torch.no_grad():
        pr = m(**enc).logits[0].argmax(-1).tolist()
    spans, cur = [], None
    for (a, b), p in zip(off, pr):
        if a == b: continue
        while a < b and text[a] == ' ': a += 1
        lab = LABELS[p]
        if lab == 'O':
            if cur: spans.append(cur); cur = None
            continue
        t = lab[2:]
        if cur and cur[2] == t and (lab.startswith('I-') or a == cur[1]):
            cur[1] = b
        else:
            if cur: spans.append(cur)
            cur = [a, b, t]
    if cur: spans.append(cur)
    return spans


def score(rows, m, limit=None):
    rows = rows[:limit] if limit else rows
    st = {t: [0, 0, 0] for t in TYPES}   # 맞춤, 예측, 정답
    for text, gold in rows:
        g = {(s, e, t) for s, e, t in gold}
        p = {(s, e, t) for s, e, t in predict_spans(text, m)}
        for t in TYPES:
            gt = {x for x in g if x[2] == t}; pt = {x for x in p if x[2] == t}
            st[t][0] += len(gt & pt); st[t][1] += len(pt); st[t][2] += len(gt)
    res = {}
    for t, (c, pn, gn) in st.items():
        if not gn and not pn: continue
        pr = c / pn if pn else 0; rc = c / gn if gn else 0
        res[t] = {'정밀도': round(pr, 4), '재현율': round(rc, 4), 'F1': round(2 * pr * rc / (pr + rc), 4) if pr + rc else 0, '정답수': gn}
    return res


log('평가')
report = {'base': BASE, 'steps': trainer.state.global_step, 'epochs_done': round(trainer.state.epoch or 0, 2),
          'klue_val': score(klue_val, model, 3000), 'finance_test(처음 보는 문장틀)': score(syn_test, model)}
log(json.dumps(report, ensure_ascii=False, indent=1))

# ---------- ONNX 변환 + int8 압축 ----------
from onnxruntime.quantization import quantize_dynamic, QuantType
import onnxruntime as ort


class W(torch.nn.Module):
    def __init__(self, m): super().__init__(); self.m = m
    def forward(self, input_ids, attention_mask):
        return self.m(input_ids=input_ids, attention_mask=attention_mask).logits


ex = tok('가나다 과장이 한빛증권과 계약하였다.', return_tensors='pt')
torch.onnx.export(W(model), (ex['input_ids'], ex['attention_mask']), 'fp32.onnx',
                  input_names=['input_ids', 'attention_mask'], output_names=['logits'],
                  dynamic_axes={k: {0: 'b', 1: 's'} for k in ['input_ids', 'attention_mask', 'logits']},
                  opset_version=14, dynamo=False)
quantize_dynamic('fp32.onnx', f'{OUT}/ner_fin.onnx', weight_type=QuantType.QInt8)

# 압축본도 같은 답을 내는지 확인
sess = ort.InferenceSession(f'{OUT}/ner_fin.onnx')
agree = tot = 0
for text, _ in syn_test[:200]:
    e = tok(text, return_tensors='np', truncation=True, max_length=512)
    o = sess.run(None, {'input_ids': e['input_ids'].astype(np.int64), 'attention_mask': e['attention_mask'].astype(np.int64)})[0][0].argmax(-1)
    with torch.no_grad():
        t = model(input_ids=torch.tensor(e['input_ids']), attention_mask=torch.tensor(e['attention_mask'])).logits[0].argmax(-1).numpy()
    agree += int((o == t).sum()); tot += len(t)
report['int8_토큰일치율'] = round(agree / tot, 4)
report['onnx_MB'] = round(os.path.getsize(f'{OUT}/ner_fin.onnx') / 1e6, 1)

json.dump(LABELS, open(f'{OUT}/ner_fin_labels.json', 'w'), ensure_ascii=False)
for f in os.listdir('model_fp32'):
    if f.startswith(('vocab', 'tokenizer', 'special_tokens', 'config')):
        os.replace(f'model_fp32/{f}', f'{OUT}/tok_{f}')
json.dump(report, open(f'{OUT}/report.json', 'w'), ensure_ascii=False, indent=1)
log('끝', json.dumps(report, ensure_ascii=False))
