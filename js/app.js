import { startCamera, stopCamera, capture, cameraOn, setMeterListener, torchSupported, setTorch, isTorchOn } from './camera.js';
import { setProgressHandler, linesToText } from './ocr.js';
import { initEngine, recognizeAny, engineName, isAi } from './engine.js';
import {
  createSession, analyze, toPlain, addName, removeName, rejectCandidate, ignorePii, KIND_NAME,
  addOrg, removeOrg, rejectOrg, parseDictionary,
  addDept, removeDept, rejectDept,
} from './mask.js';
import { RULES_VERSION, RULES_DATE } from '../rules/version.js';
import { CHANGES } from '../rules/changes.js';
import { NER_ENABLED } from '../rules/ner.js';
import { initNer, findEntities, resetNer } from './ner.js';

const $ = (s) => document.querySelector(s);

// ---------- 상태(메모리에만 보관) ----------
const state = {
  mode: 'paper',
  pages: [],          // { id, blob, url, mode, lines }
  session: createSession(),
  edited: null,       // 직접 수정한 최종 텍스트
  result: null,
  pickText: '',
};
let pageSeq = 0;

// ---------- 내 단어장 (이 폰의 브라우저에만 보관) ----------
const DICT_KEY = 'scan.dictionary';
function loadDictText() { try { return localStorage.getItem(DICT_KEY) || ''; } catch { return ''; } }
function saveDictText(t) { try { if (t.trim()) localStorage.setItem(DICT_KEY, t); else localStorage.removeItem(DICT_KEY); return true; } catch { return false; } }
function newSession() {
  const s = createSession();
  s.dict = parseDictionary(loadDictText()).entries;
  return s;
}
state.session = newSession();

// ---------- 안드로이드 앱 ----------
// 앱 안에서 열리면 촬영·공유·복사를 앱 기능으로 처리 (고화질 카메라, 기본 공유창)
const NATIVE = window.MaskScanAndroid || null;
// 아이폰용 화면(ios.html): 브라우저 카메라 대신 아이폰 기본 카메라(최대 화질)로 찍음. 사진 앨범에는 저장되지 않음
const IOS = !!window.MASKSCAN_IOS;
const IS_IPHONE = /iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (!IOS && !NATIVE && IS_IPHONE) location.replace('ios.html');

// ---------- 화면 전환 ----------
function show(step) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.id === 's-' + step));
  document.querySelectorAll('.steps li').forEach((li) => li.classList.toggle('on', li.dataset.step === step));
  if (step === 'capture') openCamera(); else stopCamera();
  hidePop();
  $('#btn-pick').classList.add('hidden');
}

function toast(msg, ms = 1800) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add('hidden'), ms);
}

// 작은 선택창: buttons = [{label, cls, fn}]
function pop(text, buttons) {
  $('#pop-text').textContent = text;
  const box = $('#pop-btns');
  box.replaceChildren();
  for (const b of buttons) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'btn ' + (b.cls || '');
    el.textContent = b.label;
    el.addEventListener('click', () => { hidePop(); b.fn && b.fn(); });
    box.appendChild(el);
  }
  $('#pop').classList.remove('hidden');
}
function hidePop() { $('#pop').classList.add('hidden'); }

// ---------- ① 촬영 ----------
async function openCamera() {
  const msg = $('#cam-msg');
  if (IOS) {
    msg.classList.remove('hidden');
    $('#cam-msg-text').textContent = (state.pages.length ? `${state.pages.length}장 찍었어요.\n` : '')
      + '아래 버튼을 누르면 아이폰 카메라가 열려요.\n찍은 뒤 [사진 사용]을 누르면 이 화면으로 돌아와요.';
    $('#btn-cam').textContent = '아이폰 카메라로 찍기';
    return;
  }
  if (NATIVE) {
    msg.classList.remove('hidden');
    $('#cam-msg-text').textContent = state.pages.length
      ? `${state.pages.length}장 찍었어요. 더 찍으려면 아래 버튼이나 셔터를 누르세요.`
      : '종이 문서는 [스캔]이 가장자리를 찾아 반듯하게 펴 줘요.\n모니터·반사가 있는 문서는 [카메라]로 찍어 주세요.';
    $('#btn-cam').textContent = '카메라 (최대 해상도)';
    $('#btn-scan').classList.remove('hidden');
    return;
  }
  if (cameraOn()) return;
  msg.classList.remove('hidden');
  $('#cam-msg-text').textContent = '카메라를 켜는 중…';
  try {
    await startCamera($('#video'));
    msg.classList.add('hidden');
    updateTorchBtn();
  } catch (e) {
    $('#cam-msg-text').textContent = (e && e.name === 'NotAllowedError')
      ? '카메라 권한이 필요합니다. 브라우저 주소창의 권한 설정에서 카메라를 허용해 주세요.'
      : '카메라를 켜지 못했습니다. ' + (e?.message || '');
  }
}

const MODE_TIP = {
  paper: '종이: 그림자 없이 위에서 수직으로, 글자가 화면을 가득 채우게 찍어 주세요.',
  screen: '모니터: 정면보다 살짝 비스듬히, 한 뼘 정도 떨어져서 찍어 주세요. 화면 글자는 크게 확대해 두면 좋습니다.',
};

function setMode(m) {
  state.mode = m;
  document.querySelectorAll('.mode button').forEach((b) => {
    const on = b.dataset.mode === m;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on);
  });
  $('#mode-tip').textContent = MODE_TIP[m];
}

// 조명 버튼: 지원하는 폰에서만 보임, 기본은 꺼짐
function updateTorchBtn() {
  const b = $('#btn-torch');
  b.classList.toggle('hidden', !torchSupported());
  b.classList.toggle('on', isTorchOn());
  b.setAttribute('aria-pressed', isTorchOn());
  b.textContent = isTorchOn() ? '조명 켜짐' : '조명';
}
async function toggleTorch() {
  const ok = await setTorch(!isTorchOn());
  if (!ok) toast('이 폰에서는 조명을 켤 수 없어요');
  updateTorchBtn();
}

// 연속 촬영: 누른 횟수만큼 순서대로 처리
let queue = 0, busy = false;
function shoot() {
  if (NATIVE) { NATIVE.openCamera(state.mode); return; }
  if (IOS) { $('#ios-file').click(); return; }
  queue++;
  const f = $('#flash');
  f.classList.add('go');
  requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('go')));
  navigator.vibrate?.(20);
  if (!busy) drain();
}
async function drain() {
  busy = true;
  $('#btn-to-ocr').disabled = true;
  while (queue > 0) {
    queue--;
    try {
      $('#viewer-hint').textContent = '초점 맞추는 중… 움직이지 마세요';
      const { blob, blurry } = await capture();
      state.pages.push({ id: ++pageSeq, blob, url: URL.createObjectURL(blob), mode: state.mode, lines: null, blurry });
      if (blurry) toast('흐리게 찍혔을 수 있어요. 썸네일을 확인해 주세요');
      renderThumbs();
    } catch (e) {
      toast(e.message || '촬영 실패');
    }
  }
  busy = false;
  $('#viewer-hint').textContent = '';
  renderThumbs();
}

// 앱 카메라에서 돌아옴: 메모리에 있는 사진을 한 장씩 받아 옴(받는 즉시 앱 쪽에서는 지워짐)
window.__nativeShots = async (ids) => {
  if (NER_ENABLED && !layerOn()) initNer().catch(() => {});   // 찍는 동안 AI를 미리 불러 둠
  for (const id of ids || []) {
    try {
      const r = await fetch('/capture/' + encodeURIComponent(id), { cache: 'no-store' });
      if (!r.ok) { toast('사진을 받아오지 못했어요'); continue; }
      const blob = await r.blob();
      state.pages.push({ id: ++pageSeq, blob, url: URL.createObjectURL(blob), mode: state.mode, lines: null, blurry: false });
    } catch { /* 건너뜀 */ }
  }
  renderThumbs();
  openCamera();
};

// ---------- 업데이트 가림막 (안드로이드 앱) ----------
// 앱을 열면 규칙·화면과 금융 AI를 확인하고, 새것이 있으면 화면 가운데 창에 바뀐 내용을 보여 주며
// 바로 받음. 다 받을 때까지 뒤 화면은 쓸 수 없음(뒤로 가기는 앱 닫기)
function layerEl() {
  let el = document.getElementById('ulayer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ulayer';
    el.className = 'ulayer hidden';
    el.innerHTML = '<div class="ucard" role="dialog" aria-modal="true"><h3 id="ul-title"></h3><ul id="ul-notes"></ul>'
      + '<div class="ubar" id="ul-bar"><div id="ul-fill"></div></div><p id="ul-msg"></p><div class="pop-btns" id="ul-btns"></div></div>';
    document.body.appendChild(el);
  }
  return el;
}
// pct: 숫자면 진행 막대, 'wait' 면 움직이는 막대, null 이면 막대 없음
function showLayer({ title, notes = [], pct = null, msg = '', buttons = [] }) {
  const el = layerEl();
  el.querySelector('#ul-title').textContent = title;
  const ul = el.querySelector('#ul-notes');
  ul.innerHTML = '';
  notes.filter(Boolean).forEach((t) => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
  ul.classList.toggle('hidden', !ul.children.length);
  const bar = el.querySelector('#ul-bar');
  bar.classList.toggle('hidden', pct === null);
  bar.classList.toggle('wait', pct === 'wait');
  el.querySelector('#ul-fill').style.width = typeof pct === 'number' ? `${Math.max(2, pct)}%` : '';
  el.querySelector('#ul-msg').textContent = msg;
  const bx = el.querySelector('#ul-btns');
  bx.innerHTML = '';
  buttons.forEach((b) => {
    const x = document.createElement('button');
    x.className = `btn ${b.cls || ''}`;
    x.textContent = b.label;
    x.addEventListener('click', b.fn);
    bx.appendChild(x);
  });
  el.classList.remove('hidden');
}
function hideLayer() { document.getElementById('ulayer')?.classList.add('hidden'); }
const layerOn = () => !!document.getElementById('ulayer') && !document.getElementById('ulayer').classList.contains('hidden');

function verNum(v) { return String(v).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0); }
function verNewer(a, b) {
  const x = verNum(a), y = verNum(b);
  for (let k = 0; k < Math.max(x.length, y.length); k++) { if ((x[k] || 0) !== (y[k] || 0)) return (x[k] || 0) > (y[k] || 0); }
  return false;
}

// 1) 방금 새 규칙·화면을 적용했으면 바뀐 내용을 보여 줌
function showChanges(from) {
  const items = CHANGES.filter((c) => verNewer(c.ver, from) && !verNewer(c.ver, RULES_VERSION)).flatMap((c) => c.items);
  return new Promise((res) => showLayer({
    title: `새 버전 ${RULES_VERSION} 적용됨`,
    notes: items.length ? items : ['규칙과 화면이 새 버전으로 바뀌었어요'],
    buttons: [{ label: '확인', cls: 'primary', fn: () => { hideLayer(); res(); } }],
  }));
}

// 2) 규칙·화면 확인 → 새것이면 받자마자 적용(화면을 다시 불러옴)
let bundleWait = null;
function bundleStep() {
  return new Promise((res) => { bundleWait = res; window.__bundleState(JSON.parse(NATIVE.bundleState())); });
}
window.__bundleState = (st) => {
  if (!bundleWait) return;
  if (st.state === 'checking' || st.state === 'idle') showLayer({ title: '업데이트 확인 중…', pct: 'wait' });
  else if (st.state === 'downloading') showLayer({ title: `새 버전 ${st.version} 받는 중`, pct: st.pct, msg: `${st.pct}% · 잠시만 기다려 주세요` });
  else if (st.state === 'ready') {
    showLayer({ title: `새 버전 ${st.version} 적용 중`, pct: 100 });
    bundleWait = null;
    NATIVE.applyBundle(RULES_VERSION);
  } else { hideLayer(); const r = bundleWait; bundleWait = null; r(); }   // none·error·applied: 지금 것 그대로
};

// 3) 금융 AI: 없거나 새 버전이면 바로 받음
function finStatus() {
  try { return JSON.parse(NATIVE.finStatus()); } catch { return { state: 'none' }; }
}
let finSt = null;
function finLayer(st) {
  const first = !st.update;
  const title = first ? `금융 AI 받는 중 (처음 한 번, 약 ${st.mb}MB)` : `금융 AI 새 버전 받는 중 (약 ${st.mb}MB)`;
  const notes = first
    ? ['이름·회사·주소를 더 정확히 찾는 AI예요', '받은 뒤에는 인터넷 없이 폰 안에서만 써요']
    : String(st.notes || '금융 AI 인식 성능을 개선했어요').split('\n');
  if (st.state === 'error') {
    showLayer({ title: '금융 AI 받기 실패', notes, msg: `${st.msg}\n인터넷 연결을 확인하고 다시 시도해 주세요.`,
      buttons: [
        // 회사망 등에서 계속 안 받아질 때 갇히지 않게: 이번에는 앱에 든 일반 AI로 쓰고 다음에 열 때 다시 받음
        { label: '일반 AI로 쓰기', fn: () => { finSt = null; hideLayer(); toast(st.update ? '지금 금융 AI로 계속해요. 다음에 열 때 다시 받아요' : '일반 AI로 써요. 다음에 열 때 다시 받아요', 3500); } },
        { label: '다시 시도', cls: 'primary', fn: () => { NATIVE.finDownload(); finLayer({ ...st, state: 'downloading', pct: 0 }); } },
      ] });
    return;
  }
  const warn = `${st.pct || 0}% · ` + (st.metered ? '모바일 데이터로 받는 중이에요. 데이터 요금이 나올 수 있어요.' : '다 받을 때까지 잠시만 기다려 주세요');
  showLayer({ title, notes, pct: st.pct || 0, msg: warn });
}
function finStep() {
  if (!NATIVE.finStatus) return;
  const st = finStatus();
  if (st.state === 'ready' || st.state === 'none') return;
  finSt = st;
  if (st.state !== 'downloading') { NATIVE.finDownload(); st.state = 'downloading'; st.pct = 0; }
  finLayer(st);
}
window.__finStatus = (st) => {
  if (!finSt) return;
  if (st.state === 'ready') {
    finSt = null;
    hideLayer();
    resetNer();
    toast('금융 AI 준비 완료', 2500);
    if (state.session) { state.session.aiText = null; if ($('#s-review').classList.contains('on')) renderReview(); }
  } else finLayer(st);
};

async function nativeUpdates() {
  const from = NATIVE.bundleAppliedFrom ? NATIVE.bundleAppliedFrom() : '';
  if (from) await showChanges(from);
  if (NATIVE.bundleState) await bundleStep();
  finStep();
}

// 뒤로 가기(앱): 창 닫기 → 앞 단계 → 나갈지 묻기. true 를 돌려주면 앱이 닫히지 않음
window.__androidBack = () => {
  if (layerOn()) return false;   // 업데이트 중에는 뒤로 가기 = 앱 닫기
  if (!$('#cdlg').classList.contains('hidden')) { closeCandDialog(); candJob = null; return true; }
  if (!$('#pop').classList.contains('hidden')) { hidePop(); return true; }
  if (!$('#dict').classList.contains('hidden')) { closeDict(); return true; }
  if (!$('#s-capture').classList.contains('on')) { closeEditorIfOpen(); show('capture'); return true; }
  if (state.pages.length) {
    pop('앱을 닫으면 찍은 사진과 결과가 모두 지워집니다.', [{ label: '취소' }, { label: '닫기', cls: 'danger', fn: () => NATIVE?.exit() }]);
    return true;
  }
  return false;
};

// 미리보기 테두리: 선명하면 초록, 흐리거나 흔들리면 노랑
setMeterListener((m) => {
  const f = $('.frame');
  f.classList.toggle('good', m.ok);
  f.classList.toggle('bad', !m.ok);
  if (!busy) $('#viewer-hint').textContent = m.ok ? '' : (!m.steady ? '흔들림' : '초점 확인 중');
});

function renderThumbs() {
  const ul = $('#thumbs');
  ul.replaceChildren();
  state.pages.forEach((p, i) => {
    const li = document.createElement('li');
    const img = document.createElement('img');
    img.src = p.url; img.alt = `${i + 1}쪽`;
    const n = document.createElement('span');
    n.className = 'n'; n.textContent = `${i + 1}${p.lines ? ' ✓' : ''}`;
    if (p.blurry) { const bz = document.createElement('span'); bz.className = 'blur'; bz.textContent = '흐림'; li.appendChild(bz); }
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'del'; del.textContent = '×';
    del.setAttribute('aria-label', `${i + 1}쪽 삭제`);
    del.addEventListener('click', () => deletePage(p.id));
    li.append(img, n, del);
    ul.appendChild(li);
  });
  ul.scrollLeft = ul.scrollWidth;
  const todo = state.pages.filter((p) => !p.lines).length;
  $('#shot-count').textContent = state.pages.length;
  $('#btn-to-ocr').disabled = state.pages.length === 0 || busy;
  $('#btn-to-ocr').firstChild.textContent = todo && todo < state.pages.length ? '추가 인식 ' : '인식 ';
}

function deletePage(id) {
  const i = state.pages.findIndex((p) => p.id === id);
  if (i < 0) return;
  URL.revokeObjectURL(state.pages[i].url);
  state.pages.splice(i, 1);
  state.edited = null;
  renderThumbs();
}

// ---------- ② 인식 ----------
async function runOcr() {
  const todo = state.pages.filter((p) => !p.lines);
  if (!todo.length) { goReview(); return; }
  show('ocr');
  const list = $('#ocr-list');
  list.replaceChildren();
  const bar = $('#ocr-bar');
  const status = $('#ocr-status');
  const items = todo.map((p) => {
    const li = document.createElement('li');
    li.textContent = `${state.pages.indexOf(p) + 1}쪽 — 대기`;
    list.appendChild(li);
    return li;
  });

  status.textContent = isAi() ? 'AI 인식 엔진을 불러오는 중… (처음 한 번, 약 30MB)' : '글자 인식 엔진을 불러오는 중… (처음 한 번, 수 초)';
  setProgressHandler((m) => {
    if (m.status && m.status.includes('load')) bar.style.width = Math.round((m.progress || 0) * 100) + '%';
  });
  try {
    await initEngine();
  } catch (e) {
    status.textContent = '인식 엔진을 불러오지 못했습니다: ' + (e?.message || e);
    return;
  }

  for (let k = 0; k < todo.length; k++) {
    const p = todo[k];
    if (!state.pages.includes(p)) continue; // 그 사이 삭제됨
    status.textContent = `${engineName()} 중 ${k + 1} / ${todo.length}`;
    items[k].textContent = `${state.pages.indexOf(p) + 1}쪽 — 인식 중…`;
    const t0 = performance.now();
    try {
      const res = await recognizeAny(p.blob, p.mode, (m) => {
        if (m.status === 'recognizing text') {
          bar.style.width = Math.round(((k + (m.progress || 0)) / todo.length) * 100) + '%';
        }
      });
      p.lines = res.lines;
      const rm = res.lines.filter((l) => !l.keep).length;
      items[k].textContent = `${state.pages.indexOf(p) + 1}쪽 — 완료 (${((performance.now() - t0) / 1000).toFixed(1)}초${rm ? `, 잡음 ${rm}줄 제거` : ''})`;
    } catch (e) {
      p.lines = [];
      items[k].textContent = `${state.pages.indexOf(p) + 1}쪽 — 실패: ${e?.message || e}`;
    }
  }
  bar.style.width = '100%';
  state.edited = null;
  goReview();
}

// ---------- ③ 검토 ----------
function fullText() {
  const pages = state.pages.filter((p) => p.lines);
  if (pages.length === 1) return linesToText(pages[0].lines);
  return pages.map((p) => `--- ${state.pages.indexOf(p) + 1}쪽 ---\n${linesToText(p.lines)}`).join('\n\n');
}

function goReview() {
  show('review');
  renderReview();
}

function renderReview() {
  const text = fullText();
  const r = analyze(text, state.session);
  state.result = r;
  const box = $('#rv-text');
  box.replaceChildren();

  const editing = state.edited !== null;
  $('#edited-note').classList.toggle('hidden', !editing);
  if (editing) {
    box.textContent = state.edited;
  } else {
    const frag = document.createDocumentFragment();
    for (const g of r.segments) {
      if (g.t === 'text') {
        frag.appendChild(document.createTextNode(g.s));
      } else {
        const sp = document.createElement('span');
        sp.dataset.t = g.t;
        if (g.t === 'cand' || g.t === 'ocand' || g.t === 'dcand') {
          sp.className = 'cand' + (g.t === 'ocand' ? ' org' : g.t === 'dcand' ? ' dept' : '');
          sp.textContent = g.orig;
          sp.dataset.name = g.name;
        } else {
          sp.className = 'tag ' + ({ name: 'name', org: 'org', fixed: 'fixed', dept: 'dept' }[g.t] || 'pii');
          sp.textContent = g.label;
          sp.dataset.orig = g.orig;
          if (g.t === 'name' || g.t === 'org' || g.t === 'dept') sp.dataset.name = g.name;
          if (g.t === 'pii') { sp.dataset.key = g.key; sp.dataset.kind = g.kind; }
        }
        frag.appendChild(sp);
      }
    }
    box.appendChild(frag);
  }
  if (!text.trim()) box.textContent = '인식된 글자가 없습니다. [+ 추가 촬영]으로 다시 찍어 주세요.';

  const nc = r.candidates.length, oc = r.orgCandidates.length, dc = r.deptCandidates.length;
  const parts = [];
  if (nc) parts.push(`이름 후보 ${nc}`);
  if (oc) parts.push(`회사 후보 ${oc}`);
  if (dc) parts.push(`부서 후보 ${dc}`);
  $('#cand-info').textContent = editing ? '' : (state.nerBusy ? 'AI가 회사·이름·주소 찾는 중… ' : '') + (parts.length ? parts.join(' · ') : '후보 없음');
  const nc2 = nc + oc + dc;
  $('#btn-cand-all').classList.toggle('hidden', editing || !nc2);
  const removed = removedLines();
  $('#btn-removed').textContent = `제거된 줄 ${removed.length}`;
  $('#btn-removed').classList.toggle('hidden', editing || !removed.length);
  $('#btn-edit').textContent = '직접 수정';

  // 치환표
  const tb = $('#map-table tbody');
  tb.replaceChildren();
  for (const m of r.mapping) {
    const tr = document.createElement('tr');
    const a = document.createElement('td'); a.textContent = m.label;
    const b = document.createElement('td'); b.textContent = m.orig;
    const c = document.createElement('td'); c.className = 'src';
    c.textContent = m.source === 'dict' ? '단어장' : (m.kind === 'name' || m.kind === 'org')
      ? `${KIND_NAME[m.kind]}·${{ auto: '자동', tap: '확정', manual: '직접', ai: 'AI' }[m.source] || ''}` : m.kind === 'dept' ? '부서·확정' : KIND_NAME[m.kind];
    tr.append(a, b, c);
    tb.appendChild(tr);
  }
  $('#map-count').textContent = r.mapping.length ? `${r.mapping.length}건` : '없음';
  if (!editing) ensureNer(text);
}

// AI 회사·사람 이름 찾기 (인식 글자가 바뀔 때마다 한 번)
let nerJob = null;
function ensureNer(text) {
  if (!NER_ENABLED || !text.trim()) return;
  if (state.session.aiText === text || (nerJob && nerJob.text === text)) return;
  const job = { text };
  nerJob = job;
  state.nerBusy = true;
  $('#cand-info').textContent = 'AI가 회사·이름·주소 찾는 중… ' + $('#cand-info').textContent;
  findEntities(text)
    .then((ents) => { if (nerJob === job) { state.session.ai = ents; state.session.aiText = text; } })
    .catch((e) => { console.error(e); if (nerJob === job) state.session.aiText = text; })
    .finally(() => {
      if (nerJob !== job) return;
      nerJob = null;
      state.nerBusy = false;
      if ($('#s-review').classList.contains('on') && state.edited === null && $('#rv-edit').classList.contains('hidden')) renderReview();
    });
}

function outputText() {
  return state.edited !== null ? state.edited : toPlain(state.result.segments);
}

// 검토 화면 탭 처리
function onReviewTap(e) {
  if (state.edited !== null) return;
  const el = e.target.closest('.cand, .tag');
  if (!el) return;
  if (window.getSelection()?.toString()) return;
  const t = el.dataset.t, n = el.dataset.name;
  if (t === 'cand') {
    pop(`"${n}" — 이름이 맞나요?\n맞으면 문서 전체의 "${n}"을(를) 같은 기호로 바꿉니다.`, [
      { label: '아님', fn: () => { rejectCandidate(state.session, n); renderReview(); } },
      { label: '이름 맞음', cls: 'primary', fn: () => { addName(state.session, n, 'tap'); renderReview(); } },
    ]);
  } else if (t === 'ocand') {
    pop(`"${n}" — 회사 이름이 맞나요?\n맞으면 문서 전체의 "${n}"을(를) [회사] 기호로 바꿉니다.`, [
      { label: '아님', fn: () => { rejectOrg(state.session, n); renderReview(); } },
      { label: '회사 맞음', cls: 'primary', fn: () => { addOrg(state.session, n, 'tap'); renderReview(); } },
    ]);
  } else if (t === 'dcand') {
    pop(`"${n}" — 부서 이름이 맞나요?\n맞으면 문서 전체의 "${n}"을(를) 앞부분만 가려 바꿉니다. (예: XX팀)`, [
      { label: '아님', fn: () => { rejectDept(state.session, n); renderReview(); } },
      { label: '부서 맞음', cls: 'primary', fn: () => { addDept(state.session, n); renderReview(); } },
    ]);
  } else if (t === 'dept') {
    pop(`${el.textContent} = "${n}"\n잘못 바뀌었으면 치환을 해제하세요.`, [
      { label: '닫기' },
      { label: '치환 해제', cls: 'danger', fn: () => { removeDept(state.session, n); renderReview(); } },
    ]);
  } else if (t === 'name' || t === 'org') {
    pop(`${el.textContent} = "${n}"\n잘못 바뀌었으면 치환을 해제하세요.`, [
      { label: '닫기' },
      { label: '치환 해제', cls: 'danger', fn: () => { (t === 'name' ? removeName : removeOrg)(state.session, n); renderReview(); } },
    ]);
  } else if (t === 'fixed') {
    pop(`${el.textContent} = ${el.dataset.orig}\n(단어장으로 바뀐 글자입니다. 바꾸지 않으려면 단어장에서 지우세요.)`, [{ label: '닫기' }]);
  } else {
    const { key, kind, orig } = el.dataset;
    pop(`${el.textContent} = ${orig}\n(${KIND_NAME[kind]})`, [
      { label: '닫기' },
      { label: '치환 해제', cls: 'danger', fn: () => { ignorePii(state.session, key); renderReview(); } },
    ]);
  }
}

// 글자 선택 → 이름 지정
function onSelection() {
  const pick = $('#btn-pick');
  if (!$('#s-review').classList.contains('on') || state.edited !== null) { pick.classList.add('hidden'); return; }
  const sel = window.getSelection();
  const box = $('#rv-text');
  if (!sel || sel.isCollapsed || !box.contains(sel.anchorNode) || !box.contains(sel.focusNode)) {
    pick.classList.add('hidden'); return;
  }
  const t = sel.toString().trim();
  if (t.length >= 2 && t.length <= 12 && !/[[\]\n]/.test(t)) {
    state.pickText = t;
    pick.textContent = `"${t}" 을(를) 이름으로 지정`;
    pick.classList.remove('hidden');
  } else {
    pick.classList.add('hidden');
  }
}

function pickName() {
  const t = state.pickText;
  if (!t) return;
  addName(state.session, t, 'manual');
  window.getSelection()?.removeAllRanges();
  $('#btn-pick').classList.add('hidden');
  state.pickText = '';
  renderReview();
  toast(`"${t}" → 이름으로 지정`);
}

// 잡음으로 제거된 줄
function removedLines() {
  const out = [];
  state.pages.forEach((p, i) => (p.lines || []).forEach((l) => { if (!l.keep) out.push({ page: i + 1, l }); }));
  return out;
}
function showRemoved() {
  const r = removedLines();
  const list = r.slice(0, 30).map((x) => `(${x.page}쪽, 확신도 ${x.l.conf}) ${x.l.text}`).join('\n');
  pop(`글자가 아닌 부분(테두리·쪽번호·손글씨 등)으로 보고 뺀 줄입니다.\n\n${list}${r.length > 30 ? `\n… 외 ${r.length - 30}줄` : ''}`, [
    { label: '닫기' },
    { label: '모두 되살리기', fn: () => { r.forEach((x) => { x.l.keep = true; }); renderReview(); toast(`${r.length}줄을 되살렸습니다`); } },
  ]);
}

// 직접 수정
function toggleEdit() {
  const ta = $('#rv-edit');
  const editing = !ta.classList.contains('hidden');
  if (!editing) {
    ta.value = outputText();
    ta.classList.remove('hidden');
    $('#rv-text').classList.add('hidden');
    $('#btn-edit').textContent = '수정 완료';
    ['#btn-cand-all', '#btn-more', '#btn-removed'].forEach((s) => $(s).classList.add('hidden'));
    $('#cand-info').textContent = '';
    ta.focus();
  } else {
    state.edited = ta.value;
    ta.classList.add('hidden');
    $('#rv-text').classList.remove('hidden');
    $('#btn-more').classList.remove('hidden');
    renderReview();
  }
}

function undoEdit() {
  pop('직접 수정한 내용을 버리고 자동 치환 결과로 돌아갈까요?', [
    { label: '취소' },
    { label: '되돌리기', cls: 'danger', fn: () => { state.edited = null; renderReview(); } },
  ]);
}

function closeEditorIfOpen() {
  const ta = $('#rv-edit');
  if (!ta.classList.contains('hidden')) toggleEdit();
}

// ---------- ④ 내보내기 ----------
function confirmIfCandidates(next) {
  closeEditorIfOpen();
  if (state.nerBusy) { pop('AI가 아직 회사·이름·주소를 찾는 중입니다.\n잠시 후 다시 눌러 주세요.', [{ label: '확인', cls: 'primary' }]); return; }
  const n = state.edited === null ? state.result.candidates.length + state.result.orgCandidates.length + state.result.deptCandidates.length : 0;
  if (!n) { next(); return; }
  openCandDialog(next);
}

// ---------- 노란 후보 정리창 ----------
// 후보마다 [치환]/[그대로]를 고르고, 맨 위 버튼으로 한꺼번에 바꿈.
// 처음 선택: 이름·부서는 치환, 회사는 그대로(회사명은 남기는 경우가 많아서)
let candJob = null;
function openCandDialog(next) {
  const plain = toPlain(state.result.segments);
  const items = [
    ...state.result.candidates.map((name) => ({ name, org: false, sub: true })),
    ...state.result.orgCandidates.map((name) => ({ name, org: true, sub: false })),
    ...state.result.deptCandidates.map((name) => ({ name, dept: true, sub: true })),
  ];
  candJob = { items, next };
  $('#cdlg-title').textContent = `노란 후보 ${items.length}개가 남아 있습니다.\n하나씩 고르거나 위 버튼으로 한꺼번에 정하세요.`;
  const list = $('#cdlg-list');
  list.replaceChildren();
  for (const it of items) {
    const li = document.createElement('li');
    const w = document.createElement('div');
    w.className = 'cdlg-word';
    const b = document.createElement('b');
    b.textContent = it.name;
    if (it.org) b.className = 'org';
    if (it.dept) b.className = 'dept';
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = it.org ? '회사' : it.dept ? '부서 (앞부분만 XX)' : '이름';
    const ctx = document.createElement('span');
    ctx.className = 'ctx';
    ctx.textContent = contextOf(plain, it.name);
    w.append(b, kind, ctx);
    const seg = document.createElement('div');
    seg.className = 'cdlg-seg';
    const bOn = document.createElement('button');
    bOn.type = 'button'; bOn.textContent = '치환';
    const bOff = document.createElement('button');
    bOff.type = 'button'; bOff.textContent = '그대로';
    it.paint = () => { bOn.className = it.sub ? 'on sub' : ''; bOff.className = it.sub ? '' : 'on keep'; };
    bOn.addEventListener('click', () => { it.sub = true; it.paint(); });
    bOff.addEventListener('click', () => { it.sub = false; it.paint(); });
    it.paint();
    seg.append(bOn, bOff);
    li.append(w, seg);
    list.appendChild(li);
  }
  $('#cdlg').classList.remove('hidden');
}
// 후보가 처음 나온 자리 앞뒤 글자
function contextOf(text, name) {
  const t = text.replace(/\s+/g, ' ');
  const j = t.indexOf(name);
  if (j < 0) return '';
  const a = Math.max(0, j - 14), z = Math.min(t.length, j + name.length + 14);
  return (a > 0 ? '…' : '') + t.slice(a, z) + (z < t.length ? '…' : '');
}
function closeCandDialog() { $('#cdlg').classList.add('hidden'); }
function applyCandDialog() {
  if (!candJob) return;
  for (const it of candJob.items) {
    if (it.org) (it.sub ? addOrg(state.session, it.name, 'tap') : rejectOrg(state.session, it.name));
    else if (it.dept) (it.sub ? addDept(state.session, it.name) : rejectDept(state.session, it.name));
    else (it.sub ? addName(state.session, it.name, 'tap') : rejectCandidate(state.session, it.name));
  }
  closeCandDialog();
  renderReview();
}
$('#cdlg-all-on').addEventListener('click', () => { for (const it of candJob?.items || []) { it.sub = true; it.paint(); } });
$('#cdlg-all-off').addEventListener('click', () => { for (const it of candJob?.items || []) { it.sub = false; it.paint(); } });
$('#cdlg-close').addEventListener('click', () => { closeCandDialog(); candJob = null; });
$('#cdlg-send').addEventListener('click', () => { const nx = candJob?.next; applyCandDialog(); candJob = null; nx && nx(); });

async function copyOut() {
  const t = outputText();
  if (NATIVE) { NATIVE.copy(t); toast('복사했습니다'); return; }
  try {
    await navigator.clipboard.writeText(t);
    toast('복사했습니다');
  } catch {
    // 예비 방법
    const ta = document.createElement('textarea');
    ta.value = t; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('복사했습니다'); } catch { toast('복사 실패'); }
    ta.remove();
  }
}

// 지금 열린 브라우저 이름(공유 안 될 때 안내용)
function browserName() {
  const ua = navigator.userAgent;
  if (/KAKAOTALK/i.test(ua)) return { name: '카카오톡 안 브라우저', inApp: true };
  if (/NAVER\(inapp|NAVER/i.test(ua)) return { name: '네이버 앱 안 브라우저', inApp: true };
  if (/Instagram|FBAN|FBAV|Line\//i.test(ua)) return { name: '앱 안 브라우저', inApp: true };
  if (/; wv\)/.test(ua)) return { name: '앱 안 브라우저', inApp: true };
  if (/SamsungBrowser/i.test(ua)) return { name: '삼성 인터넷', inApp: false };
  if (/Firefox/i.test(ua)) return { name: 'Firefox', inApp: false };
  if (/Chrome/i.test(ua)) return { name: 'Chrome', inApp: false };
  return { name: '이 브라우저', inApp: false };
}

async function shareOut() {
  const t = outputText();
  if (NATIVE) { NATIVE.share(t); return; }
  if (!navigator.share) {
    await copyOut();
    const b = browserName();
    pop(b.inApp
      ? `${b.name}에서는 공유 기능을 쓸 수 없어요.\n내용은 복사해 두었어요.\n\n다음부터는 화면 오른쪽 위(또는 아래) 메뉴에서 "다른 브라우저로 열기" → Chrome 으로 열어 주세요.`
      : `${b.name}에서 공유 기능을 찾지 못했어요.\n내용은 복사해 두었어요. Claude 앱에서 붙여넣기 해 주세요.`,
    [{ label: '확인', cls: 'primary' }]);
    return;
  }
  try {
    await navigator.share({ text: t });
  } catch (e) {
    if (e?.name === 'AbortError') return;
    await copyOut();
    pop(`공유 창을 열지 못했어요(${e?.name || '오류'}).\n내용은 복사해 두었어요. Claude 앱에서 붙여넣기 해 주세요.`, [{ label: '확인', cls: 'primary' }]);
  }
}

function candAll() {
  for (const n of state.result.candidates) addName(state.session, n, 'tap');
  for (const n of state.result.orgCandidates) addOrg(state.session, n, 'tap');
  for (const n of state.result.deptCandidates) addDept(state.session, n);
  renderReview();
}

// ---------- 전체 삭제 ----------
function wipe() {
  closeCandDialog(); candJob = null;
  for (const p of state.pages) URL.revokeObjectURL(p.url);
  state.pages.length = 0;
  state.session = newSession();
  nerJob = null;
  state.nerBusy = false;
  state.edited = null;
  state.result = null;
  state.pickText = '';
  $('#rv-text').replaceChildren();
  $('#rv-edit').value = '';
  $('#map-table tbody').replaceChildren();
  $('#rv-edit').classList.add('hidden');
  $('#rv-text').classList.remove('hidden');
  renderThumbs();
}

// ---------- 새로고침(최신 버전 받기) ----------
const APP_FILES = [
  './', 'index.html', 'ios.html', 'style.css', 'check.html', 'check.css', 'manifest.webmanifest', 'manifest-ios.webmanifest', 'sw.js', 'js/ios-flag.js',
  'js/app.js', 'js/camera.js', 'js/ocr.js', 'js/paddle.js', 'js/engine.js', 'js/mask.js', 'js/ner.js', 'js/wordpiece.js', 'js/check.js',
  'rules/names.js', 'rules/numbers.js', 'rules/orgs.js', 'rules/ocr.js', 'rules/ner.js', 'rules/version.js', 'rules/tests.js',
  'lib/tesseract.min.js', 'lib/ort/ort.wasm.min.js',
];
async function hardReload() {
  toast('최신 버전 받는 중…', 4000);
  // 브라우저에 저장된 옛 파일을 새로 받아 덮어씀(문서 데이터와 무관)
  await Promise.all(APP_FILES.map((f) => fetch(new URL(f, document.baseURI), { cache: 'reload' }).catch(() => {})));
  location.reload();
}
function askReload() {
  if (!state.pages.length) { hardReload(); return; }
  pop('최신 버전으로 새로고침합니다.\n찍은 사진과 인식한 글자는 모두 지워집니다.\n(단어장은 그대로 남습니다)', [
    { label: '취소' },
    { label: '새로고침', cls: 'primary', fn: hardReload },
  ]);
}

function askWipe() {
  pop('찍은 사진, 인식한 글자, 치환표를 모두 지웁니다.\n(단어장은 그대로 남습니다)', [
    { label: '취소' },
    { label: '모두 삭제', cls: 'danger', fn: () => { wipe(); show('capture'); toast('모두 삭제했습니다'); } },
  ]);
}

// ---------- 단어장 화면 ----------
function openDict() {
  hidePop();
  $('#dict-text').value = loadDictText();
  $('#dict-msg').textContent = '';
  $('#dict').classList.remove('hidden');
}
function closeDict() { $('#dict').classList.add('hidden'); }
function saveDict() {
  const t = $('#dict-text').value;
  const { entries, errors } = parseDictionary(t);
  if (errors.length) { $('#dict-msg').textContent = errors.join('\n'); return; }
  if (!saveDictText(t)) { $('#dict-msg').textContent = '이 브라우저에서는 저장할 수 없습니다(사생활 보호 모드 등).'; return; }
  state.session.dict = entries;
  closeDict();
  toast(`단어장 저장: ${entries.length}개`);
  if ($('#s-review').classList.contains('on') && state.edited === null) renderReview();
}
async function exportDict() {
  const t = $('#dict-text').value;
  if (NATIVE) { NATIVE.copy(t); toast('단어장을 복사했습니다'); return; }
  try { await navigator.clipboard.writeText(t); toast('단어장을 복사했습니다'); } catch { toast('복사 실패'); }
}
function clearDict() {
  pop('단어장을 이 폰에서 지웁니다.', [
    { label: '취소' },
    { label: '지우기', cls: 'danger', fn: () => { saveDictText(''); $('#dict-text').value = ''; state.session.dict = []; toast('단어장을 지웠습니다'); } },
  ]);
}

// ---------- 연결 ----------
document.querySelectorAll('.mode button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
$('#btn-shutter').addEventListener('click', shoot);
$('#btn-cam').addEventListener('click', () => (NATIVE ? NATIVE.openCamera(state.mode) : IOS ? $('#ios-file').click() : openCamera()));
$('#ios-file').addEventListener('change', (e) => {
  const files = [...(e.target.files || [])];
  for (const f of files) {
    state.pages.push({ id: ++pageSeq, blob: f, url: URL.createObjectURL(f), mode: state.mode, lines: null, blurry: false });
  }
  e.target.value = '';   // 같은 입력을 다시 쓸 수 있게 비움
  renderThumbs();
  openCamera();
});
$('#btn-scan').addEventListener('click', () => NATIVE?.openScanner());
$('#btn-torch').addEventListener('click', toggleTorch);
$('#btn-to-ocr').addEventListener('click', runOcr);
$('#btn-more').addEventListener('click', () => { closeEditorIfOpen(); show('capture'); });
$('#btn-edit').addEventListener('click', toggleEdit);
$('#btn-edit-undo').addEventListener('click', undoEdit);
$('#btn-cand-all').addEventListener('click', candAll);
$('#btn-removed').addEventListener('click', showRemoved);
$('#btn-copy').addEventListener('click', () => confirmIfCandidates(copyOut));
$('#btn-share').addEventListener('click', () => confirmIfCandidates(shareOut));
$('#btn-wipe').addEventListener('click', askWipe);
$('#btn-dict').addEventListener('click', openDict);
$('#btn-reload').addEventListener('click', askReload);
$('#dict-save').addEventListener('click', saveDict);
$('#dict-close').addEventListener('click', closeDict);
$('#dict-export').addEventListener('click', exportDict);
$('#dict-clear').addEventListener('click', clearDict);
document.querySelectorAll('.ver').forEach((el) => { el.textContent = `규칙 ${RULES_VERSION} (${RULES_DATE}) · ${engineName()}${NATIVE ? ' · 앱' : IOS ? ' · 아이폰' : ''}`; });
if (IOS) document.body.classList.add('native', 'ios');   // 브라우저 미리보기 숨김(앱 화면과 같은 배치)
if (NATIVE) {
  document.body.classList.add('native');
  nativeUpdates();
  $('#btn-reload').classList.add('hidden');   // 앱은 새 버전을 앱 파일로 받음
}
$('#rv-text').addEventListener('click', onReviewTap);
$('#btn-pick').addEventListener('pointerdown', (e) => e.preventDefault());
$('#btn-pick').addEventListener('click', pickName);
document.addEventListener('selectionchange', onSelection);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hidePop(); });

// 탭·앱 종료 시 메모리 비움
window.addEventListener('pagehide', () => { wipe(); stopCamera(); });

setMode('paper');
renderThumbs();
show('capture');
// 인식 엔진은 미리 불러 둠(대기 시간 단축)
// 앱: 금융 AI(메모리 약 1.3GB)는 여는 순간이 아니라 첫 사진을 찍은 뒤 미리 불러옴(앱 시작을 가볍게)
setTimeout(() => initEngine().catch(() => {}).finally(() => { if (NER_ENABLED && !NATIVE) initNer().catch(() => {}); }), 500);

// ---------- 바탕화면 앱 설치 ----------
// 서비스 워커는 설치 조건용(아무것도 저장하지 않음)
if (!NATIVE && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
