"""금융 문서 문체의 가짜 예문 만들기 (개체명 학습용).

- 사람(PS)·회사(OG)·주소(AD)는 모두 무작위로 지어낸 가짜입니다.
- 이름처럼 보이지만 이름이 아닌 업무 용어(전단채, 서명란 등)를 많이 넣어 '틀리기 쉬운 문제'로 씁니다.
- 출력: JSONL, 한 줄에 {"text": ..., "spans": [[start, end, "PS"], ...]}
- 사용: python gen_finance.py 출력파일 개수 [seed] [test]
    test 를 주면 시험용 문장틀(TEST_FRAMES)로만 만듭니다(학습에 안 쓴 문장틀 → 처음 보는 문장에서의 실력 확인).
"""
import json, random, re, sys

# ---------------- 재료 ----------------
SURNAMES = ("김 이 박 최 정 강 조 윤 장 임 한 오 서 신 권 황 안 송 류 유 전 홍 고 문 양 손 배 백 허 남 심 노 하 곽 성 차 주 우 구 민 진 나 지 엄 채 원 천 방 공 현 함 변 염 여 추 도 소 석 선 설 마 길 연 위 표 명 기 반 라 왕 금 옥 육 인 맹 제 모 탁 국 어 은 편 용 예 경 봉 사 부 가 복 태 목 형 피 두 감 호 제갈 남궁 황보 선우 독고 사공").split()
GIVEN = ("민 서 지 현 수 영 준 우 진 하 윤 은 예 도 시 주 연 건 재 승 유 아 채 다 소 태 가 나 혜 원 정 희 경 성 호 석 훈 빈 율 린 온 솔 별 결 찬 혁 규 동 상 한 종 인 형 철 기 용 미 숙 순 자 옥 향 란 선 화 보 해 이 리 초 람 담 늘 슬 겸 완 환 섭 범 웅 욱 근 택 균 식 열 혼 휘 효 의 단 율 루 로 미 니").split()
TITLES = "과장 차장 부장 대리 사원 주임 팀장 실장 본부장 상무 전무 이사 대표 대표이사 부사장 사장 위원 책임 선임 수석 매니저 프로 지점장 센터장 PB 고객 님 씨 변호사 회계사 세무사 검사역 조사역 담당".split()
WORDS = ("한빛 누리 가온 새봄 다솜 미르 아라 솔빛 하늬 마루 너울 라온 온새 다온 여울 늘봄 해솔 이든 그루 한결 바른 참빛 새길 별하 단비 푸른 큰돌 늘품 해든 다올 소담 이음 청람 금빛 은하 백두 동녘 서해 남향 북극 대성 태평 우리 신화 동방 세움 하람 이룸 담솔 초록 빛가람 정림 도담 다래 모아 한울 길벗 둥지 은솔 너른").split()
LETTERS = "에이 비 씨 디 이 에프 지 에이치 아이 제이 케이 엘 엠 엔 오 피 큐 알 에스 티 유 브이 더블유 엑스 와이 제트".split()
ORDINAL = "제일 제이 제삼 제사 제오 제육 제칠 제팔 제구 제십".split()
SUFFIX = ("증권 자산운용 투자자문 캐피탈 저축은행 은행 생명 손해보험 파트너스 인베스트먼트 홀딩스 산업 건설 개발 에너지 제약 바이오 테크 전자 시스템즈 "
          "엔터테인먼트 유통 리츠 신탁 프라이빗에쿼티 벤처스 物産 상사 물산 화학 중공업 해운 항공 식품 미디어 네트웍스 정밀 디앤씨 에셋 모빌리티 로지스").split()
SUFFIX = [s for s in SUFFIX if s != '物産']
ENG_W = "Absolute Blue Crest North Star Union Harbor Summit Pine Silver Oak Delta Horizon Arc Nova Vista Prime Bright Stone River Atlas Zenith Meridian Coral".split()
ENG_S = ["Partners", "Capital", "Investment", "Holdings", "Asset Management", "Securities", "Co., Ltd.", "Advisors", "Ventures", "Global"]
SIDO = [("서울특별시", "강남 서초 종로 중 마포 영등포 송파 용산 성동 강서 노원 동작".split()),
        ("부산광역시", "해운대 수영 부산진 동래 남 연제".split()), ("대구광역시", "수성 중 달서 북".split()),
        ("인천광역시", "연수 남동 부평 서".split()), ("광주광역시", "서 북 광산".split()), ("대전광역시", "유성 서 중".split()),
        ("경기도 성남시", "분당 수정 중원".split()), ("경기도 수원시", "영통 팔달 장안".split()), ("경기도 고양시", "일산동 덕양".split()),
        ("경기도 용인시", "수지 기흥".split()), ("세종특별자치시", [""]), ("제주특별자치도 제주시", [""])]
ROAD_END = ["로", "길", "대로", "로", "길"]

# 이름처럼 보이지만 이름·회사가 아닌 업무 용어 (O)
TERMS = ("전단채 전자단기사채 특정금전신탁 집합투자규약 운용지시서 준법감시인 내부통제기준 서명란 날인란 비고란 투자설명서 적합성평가 수익증권 유동화증권 "
         "기업어음 장외파생상품 성과보수 위탁자 수탁자 운용역 리스크관리위원회 이사회 경영유의 조치의견서 소명서 확인서 녹취록 매매주문 한도초과 손실한도 "
         "결재란 금정호 차익거래 선물옵션 매도청구 환매조건부채권 신탁계약 담보대출 대주주 계열사 특수관계인 유가증권 회사채 사모펀드 공모펀드 수탁고 "
         "기준가격 평가손익 자전거래 불건전영업 고객확인의무 의심거래보고 고액현금거래 실명확인 명의대여 차명계좌 일임매매 임의매매 손실보전 이익보장 "
         "정보교류차단 이해상충 내부자거래 시세조종 미공개정보 보고서 별첨 붙임 원본대조필 사본 진술서 문답서 대리인 위임장 인감증명서 사업자등록증").split()
# 회사 안 부서 (O로 둠: 부서는 단어장으로 따로 처리)
DEPTS = "리스크관리팀 운용지원부 상품기획부 준법지원팀 자금부 리서치센터 IB본부 채권운용부 WM본부 법무팀 인사팀 총무부 정보보호팀 결제업무팀 신탁부 영업부 디지털본부".split()
# 기관 (OG로 표시: 앱에서 '가리지 않을 기관'으로 따로 거름)
PUBLIC = "금융감독원 금융위원회 한국거래소 한국예탁결제원 국세청 공정거래위원회 금융정보분석원 한국은행 증권선물위원회 서울중앙지방법원 금융투자협회".split()

r = random.Random(1)


def person():
    s = r.choice(SURNAMES)
    n = r.choice([1, 2, 2, 2, 2, 2, 2]) if len(s) == 1 else r.choice([1, 2, 2])
    return s + ''.join(r.choice(GIVEN) for _ in range(n))


def company():
    k = r.random()
    if k < 0.12:
        return r.choice(ENG_W) + ' ' + r.choice(ENG_S)
    if k < 0.2:   # 유동화회사
        base = r.choice(WORDS + [''.join(r.choice(LETTERS) for _ in range(2))])
        return base + r.choice(ORDINAL) + '차' + r.choice(['', '', ' 유동화전문유한회사', '(주)'])
    base = r.choice(WORDS) + r.choice(['', '', r.choice(WORDS)])
    if r.random() < 0.25:
        base = ''.join(r.choice(LETTERS) for _ in range(r.choice([2, 3])))
    name = base + r.choice(SUFFIX)
    m = r.random()
    if m < 0.15: return '(주)' + name
    if m < 0.3: return name + '(주)'
    if m < 0.38: return '주식회사 ' + name
    if m < 0.42: return '㈜' + name
    if m < 0.46: return name + ' 주식회사'
    return name


def address():
    sido, gus = r.choice(SIDO)
    gu = r.choice(gus)
    sido_s = sido if r.random() < 0.7 else sido.replace('특별시', '시').replace('광역시', '시')
    parts = [sido_s] + ([gu + '구'] if gu else [])
    if r.random() < 0.75:
        road = r.choice(WORDS) + r.choice(ROAD_END)
        if r.random() < 0.3: road += f' {r.randint(1, 120)}번길'
        parts.append(f'{road} {r.randint(1, 999)}' + (f'-{r.randint(1, 30)}' if r.random() < 0.2 else ''))
    else:
        parts.append(r.choice(WORDS) + '동 ' + f'{r.randint(1, 1500)}-{r.randint(1, 40)}')
    tail = r.random()
    if tail < 0.25: parts[-1] += f', {r.randint(2, 30)}층'
    elif tail < 0.45: parts[-1] += f', {r.randint(1, 20)}{r.randint(1, 9):02d}호'
    elif tail < 0.55: parts[-1] += f' {r.choice(WORDS)}빌딩'
    return ' '.join(parts)


def phone():
    return r.choice([f'010-{r.randint(1000, 9999)}-{r.randint(1000, 9999)}', f'02-{r.randint(200, 999)}-{r.randint(1000, 9999)}'])


def num(): return f'{r.randint(1, 999):,}'
def date(): return f'20{r.randint(18, 26)}.{r.randint(1, 12)}.{r.randint(1, 28)}'
def title(): return r.choice(TITLES)
def term(): return r.choice(TERMS)
def dept(): return r.choice(DEPTS)
def pub(): return r.choice(PUBLIC)


# ---------------- 문장틀 ----------------
# {P}=사람 {O}=회사 {A}=주소 {PUB}=기관(OG) / {T}=업무용어 {D}=부서 {TT}=직급 {PH}=전화 {N}=숫자 {DT}=날짜 (모두 O)
FRAMES = """
{P} {TT}은 {DT} {O}와 {T} 매입 약정을 체결하였다.
본 건 {T}은 {O}가 발행하고 {O}가 인수하였다.
{D} 소속 {P} {TT}이 운용지시서 없이 주문을 집행한 사실이 확인되었다.
위탁자 {O}의 지정에 따라 {O} 발행 {T}을 편입하였다.
작성자: {P} / 검토자: {P} {TT}
{P}({TT}) 진술에 따르면 {T} 관련 사전 보고는 없었다고 한다.
면담 대상: {P} {TT}, {P} {TT} ({D})
수신: {O} 대표이사 귀하
발신: {D} {P}
({P})드림
상기 내용은 사실과 다름이 없음을 확인합니다. 확인자 {P} (인)
고객 {P}님은 {DT} 지점을 방문하여 {T} 해지를 요청하였다.
{P} 고객의 주소는 {A}이며 연락처는 {PH}이다.
주소: {A}
본점 소재지 {A}
{O}(이하 "회사"라 한다)와 {O}(이하 "상대방"이라 한다)는 다음과 같이 계약을 체결한다.
매수인 {O}는 매도인 {O}에게 매매대금 {N}억원을 지급한다.
{O}의 최대주주는 {O}이며, 대표이사는 {P}이다.
{PUB}은 {DT} {O}에 대한 {T} 관련 검사 결과를 통보하였다.
{PUB} 조치의견서에 대하여 {DT}까지 소명서를 제출할 예정이다.
{P} {TT}가 {P}에게 메신저로 매매를 지시한 정황이 있다.
{P}이 {T}을 근거로 한도를 증액하였다.
{P}는 {O} 재직 당시 {T} 업무를 담당하였다.
담당 운용역 {P}, 승인권자 {P} {TT}
{O} 명의 계좌에서 {N}백만원이 출금되었다.
{P} 명의의 계좌로 {N}만원이 입금되었다.
{T} 및 {T} 미비 사항이 확인되어 보완을 요청하였다.
{D}는 {T} 점검 결과를 {DT}까지 보고하여야 한다.
{T} 위반 여부에 대해서는 {D}의 추가 검토가 필요하다.
{O}는 {O}의 계열사로서 {T}에 해당한다.
신청인 성명 {P} 생년월일 {DT} 연락처 {PH}
대리인 {P} (관계: 배우자)
{P} 外 {N}명
참석자: {P}, {P}, {P}
결재: {P} → {P} → {P}
{O} 담당자 {P} {TT}({PH})에게 연락 바랍니다.
송금인 {P} / 수취인 {O}
{O}가 운용하는 펀드에 {O}가 {N}억원을 출자하였다.
GP인 {O}는 핵심운용인력을 {P}에서 {P}로 변경하였다.
Co-GP {O}와 {O}가 공동으로 업무집행조합원 역할을 수행한다.
{T} 편입 시 {D}의 사전 승인을 받지 않았다.
{DT} {P} {TT}과의 통화 녹취를 확인하였다.
{P} {TT}은 해당 거래가 {T}에 해당하지 않는다고 주장하였다.
위 사람은 {A}에 거주하고 있음을 확인함.
{P}의 자택({A})으로 서류를 발송하였다.
{O} 본사({A}) 방문 일정: {DT}
상호: {O} / 대표자: {P} / 소재지: {A}
법인명 {O} 대표자 {P}
{O}와 {O} 간 합병 비율은 1:{N}이다.
{O}가 발행한 {T}의 신용등급은 A2-이다.
매도 상대방 {O}, 매수 상대방 {O}
{T} 계약서상 서명란에 {P}의 날인이 누락되어 있다.
{P}은 {DT}부터 {D}장으로 근무하였다.
{D} {P} {TT}을 통해 자료를 제출받았다.
{O} 측 {P} 상무는 추가 자료 제출을 거부하였다.
문의: {D} {P} ({PH})
{P}님, 요청하신 {T} 사본을 첨부합니다.
{P}이 작성한 {T}에는 {O}의 확인 서명이 없다.
{O}에 대한 {T} 한도는 {N}억원이다.
{T} 및 {T}의 정의는 {T} 제{N}조를 따른다.
{T}에 대한 {D}의 의견은 별첨과 같다.
{D}는 {T}의 적정성을 재검토할 예정이다.
본 {T}은 {D}에서 관리한다.
{P}과 {P}이 동석한 자리에서 계약 내용을 설명하였다.
{O}·{O}·{O} 3개사가 컨소시엄을 구성하였다.
{O}({T}) 및 {O}(수탁자)
{P}(위탁자)와 {O}(수탁자)는 신탁계약을 체결하였다.
{O}의 {T}은 {O}가 주관하였다.
이 건은 {P}이 단독으로 처리했다.
주문은 모두 {P} 명의 계좌에서 나갔다.
손익은 {P}에게 귀속된다고 주장하였다.
녹취상 고객 {P}은 위험을 인지하고 있었다.
어제 {P} 씨와 통화함
{P}은 {DT} 입사 후 {D}에 근무하였다.
{P}가 {P}에게 메신저로 지시하였다.
{P} 고객 민원 접수({DT})
""".strip().split('\n')

TEST_FRAMES = """
{O} 소속 {P} {TT}이 {T} 매매를 대리하였다는 제보가 접수되었다.
{P}는 {A} 소재 사무실에서 {O} 관계자를 만났다.
{T} 편입 결정은 {P} {TT}의 구두 지시로 이루어졌다.
피신청인 {O}(대표 {P})는 {DT}까지 답변서를 제출하여야 한다.
{O}와의 거래는 {D} {P}이 전담하였다.
{P} 및 {P}의 진술이 서로 일치하지 않는다.
등기부상 주소는 {A}로 되어 있다.
{PUB}에 제출한 {T}에는 {O}의 확인이 누락되어 있다.
{O} 앞으로 {T} {N}억원이 발행되었다.
위 사실을 증명하기 위하여 {P}이 서명 날인함.
연락처 {PH} 주소 {A} 성명 {P}
{D}의 {T} 업무는 {DT}부터 {P} {TT}이 맡는다.
""".strip().split('\n')

SLOT = re.compile(r'\{(P|O|A|PUB|T|D|TT|PH|N|DT)\}')
FILL = {'P': (person, 'PS'), 'O': (company, 'OG'), 'A': (address, 'AD'), 'PUB': (pub, 'OG'),
        'T': (term, None), 'D': (dept, None), 'TT': (title, None), 'PH': (phone, None), 'N': (num, None), 'DT': (date, None)}


def render(frame):
    out, spans, pos = '', [], 0
    for m in SLOT.finditer(frame):
        out += frame[pos:m.start()]
        fn, lab = FILL[m.group(1)]
        val = fn()
        if lab: spans.append([len(out), len(out) + len(val), lab])
        out += val
        pos = m.end()
    out += frame[pos:]
    return out, spans


def ocr_noise(text, spans):
    """OCR처럼 띄어쓰기 일부가 사라지거나 줄이 붙는 경우를 흉내 (구간 위치 보정)."""
    if r.random() > 0.25: return text, spans
    keep = []
    for i, ch in enumerate(text):
        if ch == ' ' and r.random() < 0.3: continue
        keep.append(i)
    idx = {o: n for n, o in enumerate(keep)}
    new = ''.join(text[i] for i in keep)
    ns = []
    for s, e, l in spans:
        a = next(idx[i] for i in range(s, e) if i in idx)
        b = max(idx[i] for i in range(s, e) if i in idx) + 1
        ns.append([a, b, l])
    return new, ns


# ---------------- 깨진 글자·화면 글자 (모두 '아님') ----------------
# 흐린 사진에서 나오는 글자 조각이나 화면 메뉴 글자를 이름·회사로 보지 않도록 연습
UI_WORDS = ("복사 공유 공유(Claude로) 직접 수정 후보 없음 전체 삭제 촬영 인식 검토·보내기 추가 촬영 치환표 단어장 "
            "노란 글자 탭해서 확정 제거된 줄 화면에만 표시 보내지 않음 파일 편집 보기 삽입 서식 도구 표 창 도움말 "
            "홈 레이아웃 참조 검토 머리글 바닥글 쪽 번호 맑은 고딕 바탕 굴림 확대 축소 저장 인쇄 미리 보기").split()
JAMO = 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎㅏㅓㅗㅜㅡㅣ'
COMMON = list(set(''.join(SURNAMES + GIVEN + WORDS) + '예청타노오이는수시지에르면아하여제대로것으로'))
SYMS = "∠/+-~%'\".,:;|_=<>()[]·…"


def garble():
    k = r.random()
    if k < 0.25:
        return r.choice(UI_WORDS) + (' ' + r.choice(UI_WORDS) if r.random() < 0.5 else '')
    if k < 0.35:
        return r.choice(['SKT', 'KT', 'LG U+']) + f' {r.randint(1, 12)}:{r.randint(0, 59):02d}'
    out = ''
    for _ in range(r.randint(2, 10)):
        c = r.random()
        if c < 0.35: out += r.choice(COMMON)                      # 흔한 한글 글자(이름처럼 보이는 조각)
        elif c < 0.55: out += chr(r.randint(0xAC00, 0xD7A3))    # 아무 한글 글자
        elif c < 0.7: out += r.choice(JAMO)
        elif c < 0.8: out += str(r.randint(0, 9))
        elif c < 0.9: out += r.choice('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ')
        else: out += r.choice(SYMS)
        if r.random() < 0.15: out += ' '
    return out.strip() or '가나'


def add_noise(text, spans):
    """문장 앞뒤에 깨진 글자 조각을 붙임(구간 위치 보정)"""
    pre = garble() + ' ' if r.random() < 0.6 else ''
    post = ' ' + garble() if r.random() < 0.6 or not pre else ''
    return pre + text + post, [[s + len(pre), e + len(pre), l] for s, e, l in spans]


def make(n, frames, seed):
    global r
    r = random.Random(seed)
    for _ in range(n):
        k = r.choice([1, 1, 1, 2, 2, 3])   # 여러 문장을 이어 문단처럼
        text, spans = '', []
        for j in range(k):
            t, sp = render(r.choice(frames))
            off = len(text) + (1 if text else 0)
            text = (text + ' ' if text else '') + t
            spans += [[s + off, e + off, l] for s, e, l in sp]
        if NOISE and r.random() < 0.3:
            if r.random() < 0.12:
                yield ' '.join(garble() for _ in range(r.randint(1, 4))), []   # 깨진 글자만 있는 줄
                continue
            text, spans = add_noise(text, spans)
        yield ocr_noise(text, spans)


NOISE = True

if __name__ == '__main__':
    path, n = sys.argv[1], int(sys.argv[2])
    seed = int(sys.argv[3]) if len(sys.argv) > 3 else 1
    test = len(sys.argv) > 4 and sys.argv[4] == 'test'
    frames = TEST_FRAMES if test else FRAMES
    with open(path, 'w', encoding='utf-8') as f:
        for text, spans in make(n, frames, seed):
            f.write(json.dumps({'text': text, 'spans': spans}, ensure_ascii=False) + '\n')
