package io.github.xopen01.maskscan

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import java.io.File
import java.nio.LongBuffer
import java.util.concurrent.Executors

/**
 * 금융 AI를 앱 본체(ONNX Runtime 안드로이드)에서 돌림.
 * - 화면(웹) 안에서 돌리면 파일을 여러 번 복사해 메모리를 약 1.3GB 씀 → 앱 본체는 약 0.4GB
 * - 화면은 글자를 낱말 조각 번호로 바꿔 넘기고, 여기서 계산한 결과(점수)만 돌려줌
 * - 모델 파일: 미리 최적화해 둔 fin.ort (models 폴더, FinModel 이 받아 둠)
 */
object FinNative {
    private val exec = Executors.newSingleThreadExecutor { r -> Thread(r, "fin-ai").apply { isDaemon = true } }
    private var env: OrtEnvironment? = null
    private var sess: OrtSession? = null

    fun modelFile(ctx: Context) = File(FinModel.dir(ctx), "fin.ort")

    @Synchronized
    private fun session(ctx: Context): OrtSession {
        sess?.let { return it }
        val e = env ?: OrtEnvironment.getEnvironment().also { env = it }
        val opts = OrtSession.SessionOptions().apply {
            setIntraOpNumThreads(4)
            setMemoryPatternOptimization(false)
        }
        return e.createSession(modelFile(ctx).absolutePath, opts).also { sess = it }
    }

    /** 미리 불러 두기(첫 판단을 빠르게). 끝나면 done(오류 문구 또는 null) */
    fun load(ctx: Context, done: (String?) -> Unit) {
        val app = ctx.applicationContext
        exec.execute {
            val err = try { session(app); null } catch (t: Throwable) { t.message ?: "불러오기 실패" }
            done(err)
        }
    }

    /** ids: [CLS] ... [SEP] 포함 낱말 조각 번호. 결과: 조각마다 종류별 점수(float, 길이 n*종류 수) */
    fun run(ctx: Context, ids: LongArray, done: (FloatArray?, String?) -> Unit) {
        val app = ctx.applicationContext
        exec.execute {
            try {
                val s = session(app)
                val e = env!!
                val n = ids.size.toLong()
                val shape = longArrayOf(1, n)
                val feeds = HashMap<String, OnnxTensor>()
                feeds["input_ids"] = OnnxTensor.createTensor(e, LongBuffer.wrap(ids), shape)
                feeds["attention_mask"] = OnnxTensor.createTensor(e, LongBuffer.wrap(LongArray(ids.size) { 1L }), shape)
                if (s.inputNames.contains("token_type_ids"))
                    feeds["token_type_ids"] = OnnxTensor.createTensor(e, LongBuffer.wrap(LongArray(ids.size)), shape)
                try {
                    s.run(feeds).use { r ->
                        val t = r.get(0) as OnnxTensor
                        val fb = t.floatBuffer
                        val out = FloatArray(fb.remaining()); fb.get(out)
                        done(out, null)
                    }
                } finally { feeds.values.forEach { it.close() } }
            } catch (t: Throwable) {
                done(null, t.message ?: "계산 실패")
            }
        }
    }

    /** 모델 파일을 바꾸기 전에 닫음 */
    @Synchronized
    fun close() {
        try { sess?.close() } catch (_: Throwable) { }
        sess = null
    }
}
