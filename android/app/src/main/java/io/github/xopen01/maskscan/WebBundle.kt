package io.github.xopen01.maskscan

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Signature
import java.security.cert.CertificateFactory
import java.util.zip.ZipInputStream

/**
 * 규칙·화면 자동 업데이트.
 * - GitHub 배포 주소의 bundle.json·bundle.sig·bundle.zip(수백 KB)을 받음
 * - bundle.json 의 서명을 '이 앱 자신의 서명 인증서'로 대조 → 같은 서명키로 만든 것만 받아들임
 * - bundle.zip 은 bundle.json 의 지문(SHA-256)과 대조
 * - 앱에 들어 있는 화면보다 새것이고, 이 앱이 가진 기능 수준(NATIVE_API)으로 돌아가는 묶음만 적용
 * - AI 모델·인식 엔진은 묶음에 없음(앱 안 파일을 그대로 씀)
 */
object WebBundle {
    /** 화면 쪽이 쓸 수 있는 앱 기능 수준. 다리 함수(MaskScanAndroid)를 새로 추가하면 올리고 bundle-api.txt 도 같이 올림 */
    const val NATIVE_API = 1
    private const val BASE = "https://github.com/xopen01/maskscan/releases/download/web-bundle/"

    /** 지금 화면을 이 폴더에서 내줌(null 이면 앱 안 화면) */
    @Volatile var activeDir: File? = null
    @Volatile var pendingVersion: String? = null
    /** 확인 상태: idle | checking | downloading | ready(받아 둠, 적용 대기) | none(새것 없음) | error */
    @Volatile var state = "idle"
    @Volatile var pct = 0
    /** 방금 적용했으면 적용 전 규칙 버전(화면이 '바뀐 내용'을 보여 주려고 한 번 읽어 감) */
    @Volatile var appliedFrom: String? = null

    fun stateJson(): String = JSONObject().put("state", state).put("pct", pct).put("version", pendingVersion ?: "").toString()

    fun dir(ctx: Context) = File(ctx.filesDir, "webbundle")

    private fun buildOf(json: String?): Long = try { JSONObject(json ?: "").getLong("build") } catch (e: Exception) { 0L }
    fun builtinBuild(ctx: Context): Long = try { buildOf(ctx.assets.open("web/bundle.json").bufferedReader().readText()) } catch (e: Exception) { 0L }
    fun installedBuild(ctx: Context): Long = File(dir(ctx), "bundle.json").let { if (it.exists()) buildOf(it.readText()) else 0L }
    fun installedVersion(ctx: Context): String = try { JSONObject(File(dir(ctx), "bundle.json").readText()).getString("version") } catch (e: Exception) { "" }

    /** 앱 시작 때: 받아 둔 묶음이 앱 안 화면보다 새것이면 그것을 씀 */
    fun init(ctx: Context) {
        // 지난번에 받아 두고 적용 못 한 묶음이 있으면 지금(화면 불러오기 전) 바꿔 끼움
        val next = File(ctx.filesDir, "webbundle.next")
        if (next.exists()) { dir(ctx).deleteRecursively(); next.renameTo(dir(ctx)) }
        activeDir = if (installedBuild(ctx) > builtinBuild(ctx)) dir(ctx) else null
        pendingVersion = null
    }

    /** 새 묶음이 있으면 받아서 설치(다음 적용 때 사용). 끝나면 onReady(버전) */
    fun check(ctx: Context, onUpdate: () -> Unit) {
        val app = ctx.applicationContext
        state = "checking"; pct = 0
        Thread {
            fun done(st: String) { state = st; onUpdate() }
            try {
                val jsonBytes = get(BASE + "bundle.json")
                val sig = get(BASE + "bundle.sig")
                if (!verify(app, jsonBytes, sig)) { done("error"); return@Thread }
                val j = JSONObject(String(jsonBytes, Charsets.UTF_8))
                val build = j.getLong("build")
                if (build <= maxOf(installedBuild(app), builtinBuild(app))) { done("none"); return@Thread }
                if (j.getInt("nativeApi") > NATIVE_API) { done("none"); return@Thread }   // 새 앱이 필요한 묶음
                pendingVersion = j.getString("version")
                done("downloading")
                val zip = get(BASE + "bundle.zip") { p -> if (p != pct) { pct = p; onUpdate() } }
                val sha = MessageDigest.getInstance("SHA-256").digest(zip).joinToString("") { "%02x".format(it) }
                if (sha != j.getString("sha256")) { done("error"); return@Thread }
                // 새 폴더에 풀고 바꿔 끼움
                val tmp = File(app.filesDir, "webbundle.new").apply { deleteRecursively(); mkdirs() }
                ZipInputStream(ByteArrayInputStream(zip)).use { zin ->
                    while (true) {
                        val e = zin.nextEntry ?: break
                        val out = File(tmp, e.name)
                        if (!out.canonicalPath.startsWith(tmp.canonicalPath + File.separator)) continue   // 폴더 밖으로 나가는 이름 차단
                        if (e.isDirectory) out.mkdirs() else { out.parentFile?.mkdirs(); out.outputStream().use { zin.copyTo(it) } }
                    }
                }
                File(tmp, "bundle.json").writeBytes(jsonBytes)
                val d = dir(app)
                val wasActive = activeDir != null
                if (!wasActive) { d.deleteRecursively(); tmp.renameTo(d) }
                else {
                    // 지금 화면이 쓰는 중이면 적용할 때 바꿈
                    File(app.filesDir, "webbundle.next").deleteRecursively(); tmp.renameTo(File(app.filesDir, "webbundle.next"))
                }
                pct = 100
                done("ready")
            } catch (e: Exception) {
                // 인터넷이 없거나 실패하면 지금 화면을 계속 씀
                done("error")
            }
        }.apply { isDaemon = true; start() }
    }

    /** 받아 둔 새 묶음을 지금 화면에 적용(화면을 다시 불러오기 전에 부름) */
    fun apply(ctx: Context, from: String) { init(ctx); appliedFrom = from; state = "applied" }

    private fun get(url: String, onPct: ((Int) -> Unit)? = null): ByteArray {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 10000; c.readTimeout = 20000
        c.instanceFollowRedirects = true
        try {
            if (c.responseCode != 200) throw Exception("응답 ${c.responseCode}")
            val total = c.contentLengthLong
            val out = java.io.ByteArrayOutputStream()
            c.inputStream.use { input ->
                val buf = ByteArray(64 * 1024); var got = 0L
                while (true) {
                    val n = input.read(buf); if (n < 0) break
                    out.write(buf, 0, n); got += n
                    if (onPct != null && total > 0) onPct((got * 100 / total).toInt())
                }
            }
            return out.toByteArray()
        } finally { c.disconnect() }
    }

    @Suppress("DEPRECATION")
    private fun signerKeys(ctx: Context): List<PublicKey> {
        val pm = ctx.packageManager
        val raw = if (Build.VERSION.SDK_INT >= 28) {
            val info = pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo
            (if (info == null) emptyArray() else if (info.hasMultipleSigners()) info.apkContentsSigners else info.signingCertificateHistory)
                .map { it.toByteArray() }
        } else {
            pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNATURES).signatures?.map { it.toByteArray() } ?: emptyList()
        }
        val cf = CertificateFactory.getInstance("X.509")
        return raw.map { cf.generateCertificate(ByteArrayInputStream(it)).publicKey }
    }

    private fun verify(ctx: Context, data: ByteArray, sig: ByteArray): Boolean = try {
        signerKeys(ctx).any { key ->
            Signature.getInstance("SHA256withRSA").run { initVerify(key); update(data); verify(sig) }
        }
    } catch (e: Exception) { false }
}
