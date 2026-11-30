// 카메라: 화면 안 미리보기 + 촬영. 촬영 결과는 메모리의 Blob으로만 돌려줌.

let stream = null;
let imageCapture = null;
let video = null;

export async function startCamera(videoEl) {
  video = videoEl;
  if (stream) return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('이 브라우저는 카메라를 지원하지 않습니다.');
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 3840 },
      height: { ideal: 2160 },
    },
  });
  video.srcObject = stream;
  await video.play().catch(() => {});
  const track = stream.getVideoTracks()[0];
  // 연속 초점이 가능하면 켬
  try {
    const caps = track.getCapabilities?.() || {};
    if (caps.focusMode?.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
  } catch { /* 무시 */ }
  imageCapture = ('ImageCapture' in window) ? new window.ImageCapture(track) : null;
}

export function stopCamera() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  imageCapture = null;
  if (video) video.srcObject = null;
}

export const cameraOn = () => !!stream;

// 미리보기 프레임을 캔버스로 떠서 Blob(JPEG)으로
function grabFrame() {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) throw new Error('카메라 화면이 아직 준비되지 않았습니다.');
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(video, 0, 0, w, h);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('촬영 실패'))), 'image/jpeg', 0.95));
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

let photoOpts = null;
async function photoSettings() {
  if (photoOpts) return photoOpts;
  photoOpts = {};
  try {
    const caps = await withTimeout(imageCapture.getPhotoCapabilities(), 1500);
    if (caps.fillLightMode?.includes('off')) photoOpts.fillLightMode = 'off';
    if (caps.imageWidth?.max) photoOpts.imageWidth = caps.imageWidth.max;
  } catch { /* 기본값 사용 */ }
  return photoOpts;
}

// 미리보기 해상도가 충분하면(긴 변 3000px 이상) 즉시 프레임 사용,
// 아니면 고해상도 사진(takePhoto), 실패 시 프레임
export async function capture() {
  if (!stream) throw new Error('카메라가 꺼져 있습니다.');
  if (Math.max(video.videoWidth, video.videoHeight) >= 3000 || !imageCapture) return grabFrame();
  try {
    const b = await withTimeout(imageCapture.takePhoto(await photoSettings()), 4000);
    if (b && b.size > 0) return b;
  } catch {
    imageCapture = null; // 이후로는 프레임 방식
  }
  return grabFrame();
}
