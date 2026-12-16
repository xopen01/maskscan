package io.github.xopen01.maskscan

import android.app.ActivityManager
import android.content.Context
import android.net.ConnectivityManager
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * 금융 AI 파일을 처음 한 번 내려받아 앱 전용 폴더(files/models)에 보관.
 * - 받을 주소와 파일 지문(SHA-256)은 앱 안 fin_manifest.json 에 고정(빌드 때 만듦)
 * - 지문이 하나라도 다르면 버림. 인터넷은 이 내려받기에만 씀
 * - 문서·사진과는 상관없는 '도구' 파일
 */
object FinModel {
    data class Entry(val name: String, val url: String, val sha256: String, val size: Long)

    @Volatile var state = "idle"        // idle | downloading | ready | error
    @Volatile var pct = 0
    @Volatile var message = ""
    private var thread: Thread? = null
    /** 화면이 금융 AI를 불러오는 중인지 */
    @Volatile var loading = false

    /** 금융 AI는 화면 안에서 약 1.3GB 메모리를 씀 → 메모리 6GB 미만 폰과, 불러오다 화면이 죽었던 폰은 일반 AI로 */
    private const val MIN_RAM_WEB = 5_000_000_000L      // 화면 안에서 돌릴 때(약 1.3GB)
    private const val MIN_RAM_NATIVE = 2_500_000_000L   // 앱 본체에서 돌릴 때(약 0.4GB)
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("fin", Context.MODE_PRIVATE)
    fun markTooHeavy(ctx: Context) = prefs(ctx).edit().putBoolean("tooHeavy", true).apply()
    fun isTooHeavy(ctx: Context) = prefs(ctx).getBoolean("tooHeavy", false)
    fun totalRam(ctx: Context): Long = try {
        ActivityManager.MemoryInfo().also { ctx.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }.totalMem
    } catch (e: Exception) { 0L }
    fun deviceOk(ctx: Context) =
        if (isNative(ctx)) totalRam(ctx) >= MIN_RAM_NATIVE
        else !isTooHeavy(ctx) && totalRam(ctx) >= MIN_RAM_WEB

    fun dir(ctx: Context) = File(ctx.filesDir, "models")

    /** 받을 주소·지문: 자동 업데이트로 받은 묶음에 있으면 그것을(금융 AI가 바뀌면 여기로 새 안내서가 옴), 없으면 앱 안 화면의 것 */
    private fun manifestJson(ctx: Context): JSONObject? = try {
        val fromBundle = WebBundle.activeDir?.let { File(it, "models/fin_manifest.json") }?.takeIf { it.isFile }?.readText()
        JSONObject(fromBundle ?: ctx.assets.open("web/models/fin_manifest.json").bufferedReader().readText())
    } catch (e: Exception) { null }

    /** 이번 금융 AI에서 바뀐 점(안내서의 notes) */
    fun notes(ctx: Context): String = manifestJson(ctx)?.optString("notes", "") ?: ""

    /** 안내서에 앱 본체용 목록(native: fin.ort)이 있으면 앱 본체에서 돌림 */
    fun isNative(ctx: Context): Boolean = manifestJson(ctx)?.has("native") == true

    fun manifest(ctx: Context): List<Entry>? = try {
        val j = manifestJson(ctx)!!
        val arr = if (j.has("native")) j.getJSONArray("native") else j.getJSONArray("files")
        (0 until arr.length()).map {
            val o = arr.getJSONObject(it)
            Entry(o.getString("name"), o.getString("url"), o.getString("sha256"), o.getLong("size"))
        }
    } catch (e: Exception) { null }

    private fun marker(ctx: Context) = File(dir(ctx), "fin.ok")

    fun isReady(ctx: Context): Boolean {
        val m = manifest(ctx) ?: return false
        val mk = marker(ctx)
        if (!mk.exists() || mk.readText() != m.joinToString(",") { it.sha256 }) return false
        return m.all { File(dir(ctx), it.name).let { f -> f.exists() && f.length() == it.size } }
    }

    /** 새 버전을 받기 전까지 예전 금융 AI를 계속 쓸 수 있는지(예전 파일이 온전히 있음) */
    fun isUsable(ctx: Context): Boolean {
        if (!deviceOk(ctx)) return false
        if (isReady(ctx)) return true
        val m = manifest(ctx) ?: return false
        return marker(ctx).exists() && m.all { File(dir(ctx), it.name).exists() }
    }

    fun totalMb(ctx: Context) = ((manifest(ctx)?.sumOf { it.size } ?: 0L) / 1_000_000L).toInt()

    fun isMetered(ctx: Context) = try {
        ctx.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered
    } catch (e: Exception) { false }

    fun statusJson(ctx: Context): String {
        if (!deviceOk(ctx)) {
            // 이 폰에서는 금융 AI를 쓰지 않음(받지도 않음) → 화면은 앱에 든 일반 AI로
            return JSONObject().put("state", "none").put("usable", false).put("lowRam", true)
                .put("ramGb", totalRam(ctx) / 1_000_000_000.0).toString()
        }
        val st = when {
            state == "downloading" -> "downloading"
            manifest(ctx) == null -> "none"
            isReady(ctx) -> "ready"
            state == "error" -> "error"
            else -> "missing"
        }
        val hasOld = File(dir(ctx), "fin.onnx").exists() && st == "missing"
        return JSONObject().put("state", st).put("pct", pct).put("mb", totalMb(ctx)).put("update", hasOld).put("usable", isUsable(ctx))
            .put("metered", isMetered(ctx)).put("msg", message).put("notes", notes(ctx)).put("native", isNative(ctx)).toString()
    }

    /** 내려받기 시작(이미 받는 중이면 무시). 진행 상황은 onUpdate 로 알림 */
    @Synchronized
    fun start(ctx: Context, onUpdate: () -> Unit) {
        if (state == "downloading") return
        val m = manifest(ctx) ?: return
        state = "downloading"; pct = 0; message = ""
        FinNative.close()
        val app = ctx.applicationContext
        thread = Thread {
            try {
                val d = dir(app).apply { mkdirs() }
                marker(app).delete()
                // 예전 버전 파일 정리
                d.listFiles()?.filter { f -> m.none { it.name == f.name } }?.forEach { it.delete() }
                val total = m.sumOf { it.size }.coerceAtLeast(1)
                var done = 0L
                var lastPct = -1
                for (e in m) {
                    val out = File(d, e.name)
                    if (out.exists() && out.length() == e.size && sha256(out) == e.sha256) { done += e.size; continue }
                    val tmp = File(d, e.name + ".part")
                    val md = MessageDigest.getInstance("SHA-256")
                    var conn = URL(e.url).openConnection() as HttpURLConnection
                    var hops = 0
                    // 다른 주소로 넘겨주는 경우(파일 보관 서버) 따라가되 https 만
                    while (conn.responseCode in 300..399 && hops < 5) {
                        val loc = conn.getHeaderField("Location") ?: break
                        conn.disconnect()
                        val next = URL(URL(e.url), loc)
                        if (next.protocol != "https") throw Exception("https 가 아닌 주소")
                        conn = next.openConnection() as HttpURLConnection
                        hops++
                    }
                    if (conn.responseCode != 200) throw Exception("서버 응답 ${conn.responseCode}")
                    conn.inputStream.use { input ->
                        tmp.outputStream().use { output ->
                            val buf = ByteArray(256 * 1024)
                            while (true) {
                                val n = input.read(buf)
                                if (n < 0) break
                                output.write(buf, 0, n); md.update(buf, 0, n)
                                done += n
                                val p = (done * 100 / total).toInt()
                                if (p != lastPct) { lastPct = p; pct = p; onUpdate() }
                            }
                        }
                    }
                    conn.disconnect()
                    val got = md.digest().joinToString("") { "%02x".format(it) }
                    if (got != e.sha256 || tmp.length() != e.size) {
                        tmp.delete()
                        throw Exception("파일 지문이 맞지 않아 버렸습니다")
                    }
                    out.delete(); tmp.renameTo(out)
                }
                marker(app).writeText(m.joinToString(",") { it.sha256 })
                state = "ready"; pct = 100
            } catch (e: Exception) {
                state = "error"; message = e.message ?: "내려받기 실패"
                dir(app).listFiles()?.filter { it.name.endsWith(".part") }?.forEach { it.delete() }
            }
            onUpdate()
        }.apply { isDaemon = true; start() }
    }

    private fun sha256(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { s -> val b = ByteArray(256 * 1024); while (true) { val n = s.read(b); if (n < 0) break; md.update(b, 0, n) } }
        return md.digest().joinToString("") { "%02x".format(it) }
    }
}
