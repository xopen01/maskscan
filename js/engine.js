// 인식 엔진 선택: AI(PaddleOCR) 우선, 불러오지 못하면 기본 엔진(Tesseract)으로 자동 전환
// 주소 뒤에 ?basic 을 붙이면 기본 엔진만 사용(비교·점검용)

import { AI_ENABLED } from '../rules/ocr.js';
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
    try { return await recognizeAi(blob, pageMode, onProgress); } catch (e) { console.error(e); mode = 'basic'; }
  }
  return recognizeBasic(blob, pageMode, onProgress);
}
