// 인식 엔진 선택: AI(PaddleOCR) 우선, 불러오지 못하면 기본 엔진(Tesseract)으로 자동 전환
// 주소 뒤에 ?basic 을 붙이면 기본 엔진만 사용(비교·점검용)

import { AI_ENABLED, OCR_OPTIONS } from '../rules/ocr.js';

// 워드·한글 메뉴 글자가 한 줄에 3번 이상 나오면 → 잡음
const UI_WORDS = OCR_OPTIONS.uiNoiseWords.split('|').map((x) => x.trim()).filter(Boolean);
function markUiNoise(res) {
  for (const l of res.lines || []) {
    if (!l.keep) continue;
    let hits = 0;   // 메뉴 글자가 나온 횟수(같은 글자 반복 포함)
    for (const w of UI_WORDS) hits += l.text.split(w).length - 1;
    if (hits >= 3) l.keep = false;
  }
  return res;
}
import { initOcr, recognize as recognizeBasic } from './ocr.js';
import { initAi, recognizeAi } from './paddle.js';

let mode = AI_ENABLED && !new URLSearchParams(location.search).has('basic') ? 'ai' : 'basic';

export const engineName = () => (mode === 'ai' ? 'AI 인식' : '기본 인식');
export const isAi = () => mode === 'ai';

export async function initEngine() {
  if (mode === 'ai') {
    try { await initAi(); return mode; } catch (e) { console.error(e); mode = 'basic'; }
  }
  await initOcr();
  return mode;
}

export async function recognizeAny(blob, pageMode, onProgress) {
  if (mode === 'ai') {
    try { return markUiNoise(await recognizeAi(blob, pageMode, onProgress)); } catch (e) { console.error(e); mode = 'basic'; }
  }
  return markUiNoise(await recognizeBasic(blob, pageMode, onProgress));
}
