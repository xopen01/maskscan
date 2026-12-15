package io.github.xopen01.maskscan

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * 찍은 사진(JPEG)을 메모리에만 잠깐 보관하는 곳.
 * - 파일·갤러리에 저장하지 않습니다.
 * - 웹 화면이 한 번 가져가면 바로 지웁니다(take).
 * - 앱이 닫히면 clear() 로 모두 지웁니다.
 */
object CaptureStore {
    private val shots = ConcurrentHashMap<String, ByteArray>()
    private val seq = AtomicInteger(0)

    fun put(jpeg: ByteArray): String {
        val id = "s" + seq.incrementAndGet() + "_" + System.nanoTime().toString(36)
        shots[id] = jpeg
        return id
    }

    fun take(id: String): ByteArray? = shots.remove(id)

    fun clear() {
        shots.clear()
    }
}
