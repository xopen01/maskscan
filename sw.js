// 앱 설치용 서비스 워커.
// 아무것도 저장하지 않습니다(사진·글자·모델 모두). 요청은 그대로 네트워크/브라우저로 넘깁니다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
