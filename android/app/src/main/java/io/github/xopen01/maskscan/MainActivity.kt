package io.github.xopen01.maskscan

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import java.io.File
import org.json.JSONArray
import java.io.ByteArrayInputStream

/**
 * 앱 본체: 저장소의 웹앱(assets/web)을 그대로 띄움.
 * - 화면·규칙·AI 모델은 모두 앱 안의 파일에서 읽음(인터넷 사용 안 함)
 * - 촬영만 CameraActivity(고화질 카메라)로 넘김
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView

    private val cameraLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val ids = if (res.resultCode == Activity.RESULT_OK) res.data?.getStringArrayExtra(CameraActivity.EXTRA_IDS) else null
        deliver(ids?.toList() ?: emptyList())
    }

    // ---------- 구글 문서 스캐너 ----------
    // 스캐너는 결과를 앱 전용 임시 폴더에 파일로 줌 → 메모리로 읽고 곧바로 지움.
    // 스캔 전후로 임시 폴더를 비교해 새로 생긴 파일은 모두 지움(스캐너가 남긴 중간 파일 포함).
    private var beforeScan: Set<String> = emptySet()
    private val scannerLauncher = registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { res ->
        val ids = ArrayList<String>()
        try {
            val result = if (res.resultCode == Activity.RESULT_OK) GmsDocumentScanningResult.fromActivityResultIntent(res.data) else null
            result?.pages?.forEach { page ->
                val uri = page.imageUri
                try {
                    contentResolver.openInputStream(uri)?.use { ids.add(CaptureStore.put(it.readBytes())) }
                } finally {
                    deleteUri(uri)
                }
            }
        } catch (e: Exception) {
            android.widget.Toast.makeText(this, "스캔 결과를 읽지 못했습니다", android.widget.Toast.LENGTH_SHORT).show()
        } finally {
            TempFiles.deleteNewSince(cacheDir, beforeScan)
            TempFiles.deleteNewSince(filesDir, beforeScanFiles)
        }
        deliver(ids)
    }
    private var beforeScanFiles: Set<String> = emptySet()

    private fun deleteUri(uri: android.net.Uri) {
        try {
            if (uri.scheme == "file") uri.path?.let { File(it).delete() }
            else contentResolver.delete(uri, null, null)
        } catch (_: Exception) { }
    }

    private fun startScanner() {
        val opts = GmsDocumentScannerOptions.Builder()
            .setGalleryImportAllowed(false)
            .setPageLimit(30)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .build()
        beforeScan = TempFiles.snapshot(cacheDir)
        beforeScanFiles = TempFiles.snapshot(filesDir)
        GmsDocumentScanning.getClient(opts).getStartScanIntent(this)
            .addOnSuccessListener { sender -> scannerLauncher.launch(IntentSenderRequest.Builder(sender).build()) }
            .addOnFailureListener { e ->
                android.widget.Toast.makeText(this, "스캐너를 열지 못했습니다: ${e.message}", android.widget.Toast.LENGTH_LONG).show()
            }
    }

    private fun deliver(ids: List<String>) {
        val arr = JSONArray()
        ids.forEach { arr.put(it) }
        web.evaluateJavascript("window.__nativeShots && window.__nativeShots($arr)", null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 지난번에 남았을 수 있는 임시 파일 정리(화면 준비 전이라 안전하게 전부 지움)
        TempFiles.clearAll(cacheDir)
        window.statusBarColor = Color.parseColor("#111111")
        window.navigationBarColor = Color.parseColor("#111111")

        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#111111"))
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true            // 단어장 보관용
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_NO_CACHE
            setSupportZoom(false)
            textZoom = 100
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse =
                LocalServer.handle(this@MainActivity, req.url)

            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean =
                req.url.host != LocalServer.HOST   // 앱 밖 주소로는 이동하지 않음
        }
        web.addJavascriptInterface(Bridge(), "MaskScanAndroid")
        setContentView(web)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // 웹 화면이 처리(앞 단계로 돌아가기·창 닫기)하지 않으면 앱 종료
                web.evaluateJavascript("(window.__androidBack && window.__androidBack()) ? 'y' : 'n'") { r ->
                    if (r?.contains("y") != true) finish()
                }
            }
        })

        WebBundle.init(this)
        web.loadUrl("https://${LocalServer.HOST}/web/index.html")
        // 새 규칙·화면 묶음 확인. 화면은 확인이 끝날 때까지 가림막을 띄우고, 받으면 바로 적용함
        WebBundle.check(this) {
            val js = WebBundle.stateJson()
            runOnUiThread { if (!isDestroyed) web.evaluateJavascript("window.__bundleState && window.__bundleState($js)", null) }
        }
    }

    override fun onDestroy() {
        CaptureStore.clear()
        TempFiles.deleteNewSince(cacheDir, emptySet())   // 브라우저 엔진 파일 빼고 모두
        web.destroy()
        super.onDestroy()
    }

    /** 웹 화면에서 부르는 기능 */
    inner class Bridge {
        @JavascriptInterface
        fun openCamera(mode: String?) {
            runOnUiThread {
                cameraLauncher.launch(Intent(this@MainActivity, CameraActivity::class.java).putExtra(CameraActivity.EXTRA_MODE, mode ?: "paper"))
            }
        }

        @JavascriptInterface
        fun openScanner() {
            runOnUiThread { startScanner() }
        }

        @JavascriptInterface
        fun share(text: String) {
            runOnUiThread {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
                startActivity(Intent.createChooser(send, "보내기"))
            }
        }

        @JavascriptInterface
        fun copy(text: String) {
            runOnUiThread {
                val cm = getSystemService(ClipboardManager::class.java)
                val clip = ClipData.newPlainText("maskscan", text)
                // 안드로이드 13+: 복사 미리보기 알림에 내용을 띄우지 않음
                if (Build.VERSION.SDK_INT >= 33) {
                    clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
                }
                cm.setPrimaryClip(clip)
            }
        }

        @JavascriptInterface
        fun exit() {
            runOnUiThread { finish() }
        }

        /** 금융 AI 상태: {"state":"ready|missing|downloading|error|none","pct":..,"mb":..,"metered":..} */
        @JavascriptInterface
        fun finStatus(): String = FinModel.statusJson(this@MainActivity)

        /** 금융 AI 내려받기 시작. 진행 상황은 window.__finStatus(json) 으로 알림 */
        @JavascriptInterface
        fun finDownload() {
            FinModel.start(this@MainActivity) {
                val js = FinModel.statusJson(this@MainActivity)
                runOnUiThread { if (!isDestroyed) web.evaluateJavascript("window.__finStatus && window.__finStatus($js)", null) }
            }
        }

        /** 규칙·화면 확인 상태: {"state":"checking|downloading|ready|none|error|applied","pct":..,"version":..} */
        @JavascriptInterface
        fun bundleState(): String = WebBundle.stateJson()

        /** 방금 적용한 경우 적용 전 규칙 버전(한 번만 돌려줌), 아니면 "" */
        @JavascriptInterface
        fun bundleAppliedFrom(): String = (WebBundle.appliedFrom ?: "").also { WebBundle.appliedFrom = null }

        /** 받아 둔 새 규칙·화면을 적용하고 화면을 다시 불러옴(지금 작업은 지워짐). from: 지금 규칙 버전 */
        @JavascriptInterface
        fun applyBundle(from: String) {
            runOnUiThread {
                CaptureStore.clear()
                WebBundle.apply(this@MainActivity, from)
                web.loadUrl("https://${LocalServer.HOST}/web/index.html")
            }
        }

        @JavascriptInterface
        fun nativeApi(): Int = WebBundle.NATIVE_API

        @JavascriptInterface
        fun appVersion(): String = packageManager.getPackageInfo(packageName, 0).versionName ?: ""
    }
}

/** 임시 파일 정리 */
object TempFiles {
    // 웹 화면(브라우저 엔진)이 쓰는 폴더는 실행 중에 건드리지 않음
    private fun isEngine(rel: String) = rel.startsWith("WebView") || rel.startsWith("org.chromium") || rel.startsWith("app_webview") || rel.startsWith("models") || rel.startsWith("webbundle")   // models = 금융 AI, webbundle = 규칙·화면 묶음

    fun snapshot(root: File): Set<String> =
        root.walkTopDown().filter { it.isFile }.map { it.relativeTo(root).path }.toSet()

    fun deleteNewSince(root: File, before: Set<String>) {
        root.walkTopDown().filter { it.isFile }.forEach { f ->
            val rel = f.relativeTo(root).path
            if (!isEngine(rel) && rel !in before) f.delete()
        }
        // 비게 된 폴더 정리
        root.walkBottomUp().filter { it.isDirectory && it != root && !isEngine(it.relativeTo(root).path) && (it.list()?.isEmpty() == true) }.forEach { it.delete() }
    }

    fun clearAll(root: File) {
        root.listFiles()?.forEach { it.deleteRecursively() }
    }
}

/** 앱 안 파일을 https://appassets.androidplatform.net/ 주소로 내주는 작은 서버(실제 네트워크 아님) */
object LocalServer {
    const val HOST = "appassets.androidplatform.net"
    private val MIME = mapOf(
        "html" to "text/html", "js" to "text/javascript", "mjs" to "text/javascript", "css" to "text/css",
        "json" to "application/json", "webmanifest" to "application/manifest+json", "wasm" to "application/wasm",
        "png" to "image/png", "svg" to "image/svg+xml", "txt" to "text/plain", "onnx" to "application/octet-stream",
        "traineddata" to "application/octet-stream", "gz" to "application/octet-stream",
    )

    fun handle(act: Activity, url: android.net.Uri): WebResourceResponse {
        if (url.host != HOST) return deny()          // 바깥 주소는 모두 막음
        val path = url.path?.trimStart('/') ?: return deny()
        // 찍은 사진: /capture/<id> (웹 화면 기준 상대 주소 /web/capture/<id> 도 받음)
        val cap = path.removePrefix("web/")
        if (cap.startsWith("capture/")) {
            val jpeg = CaptureStore.take(cap.removePrefix("capture/")) ?: return deny(404)
            return ok("image/jpeg", ByteArrayInputStream(jpeg))
        }
        if (!path.startsWith("web/") || path.contains("..")) return deny(404)
        // 받아 둔 규칙·화면 묶음에 있는 파일이면 그것을(없으면 앱 안 파일)
        WebBundle.activeDir?.let { d ->
            val f = java.io.File(d, path.removePrefix("web/"))
            if (f.isFile) {
                val ext = path.substringAfterLast('.', "").lowercase()
                return ok(MIME[ext] ?: "application/octet-stream", f.inputStream())
            }
        }
        // 금융 AI: 내려받아 둔 앱 전용 폴더에서
        if (path.startsWith("web/models/fin")) {
            val f = java.io.File(FinModel.dir(act), path.removePrefix("web/models/"))
            if (!f.exists() || !FinModel.isUsable(act)) return deny(404)
            val ext = path.substringAfterLast('.', "").lowercase()
            return ok(MIME[ext] ?: "application/octet-stream", f.inputStream())
        }
        return try {
            val ext = path.substringAfterLast('.', "").lowercase()
            val type = MIME[ext] ?: "application/octet-stream"
            ok(type, act.assets.open(path))
        } catch (e: Exception) {
            deny(404)
        }
    }

    private fun ok(type: String, body: java.io.InputStream) =
        WebResourceResponse(type, if (type.startsWith("text/") || type.endsWith("json")) "utf-8" else null, 200, "OK",
            mapOf("Cache-Control" to "no-store", "Access-Control-Allow-Origin" to "https://$HOST"), body)

    private fun deny(code: Int = 403) =
        WebResourceResponse("text/plain", "utf-8", code, if (code == 404) "Not Found" else "Forbidden", mapOf(), ByteArrayInputStream(ByteArray(0)))
}
