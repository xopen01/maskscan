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
import androidx.activity.result.contract.ActivityResultContracts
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
        val arr = JSONArray()
        ids?.forEach { arr.put(it) }
        web.evaluateJavascript("window.__nativeShots && window.__nativeShots($arr)", null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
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

        web.loadUrl("https://${LocalServer.HOST}/web/index.html")
    }

    override fun onDestroy() {
        CaptureStore.clear()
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

        @JavascriptInterface
        fun appVersion(): String = packageManager.getPackageInfo(packageName, 0).versionName ?: ""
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
