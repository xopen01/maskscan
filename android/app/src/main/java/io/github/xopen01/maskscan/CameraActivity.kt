package io.github.xopen01.maskscan

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import java.io.ByteArrayOutputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * 고화질 촬영 화면 (안드로이드 카메라 직접 사용)
 * - 센서 최대 해상도, 화질 우선 모드, 셔터 누르면 초점·밝기 다시 맞춘 뒤 촬영
 * - 화면 누르면 그 자리에 초점, 두 손가락으로 확대, 조명 버튼
 * - 사진은 메모리(CaptureStore)에만 둠. 파일·갤러리 저장 없음
 */
class CameraActivity : ComponentActivity() {
    companion object {
        const val EXTRA_IDS = "ids"
        const val EXTRA_MODE = "mode"
    }

    private lateinit var preview: PreviewView
    private lateinit var shutter: View
    private lateinit var doneBtn: Button
    private lateinit var torchBtn: Button
    private lateinit var hint: TextView
    private lateinit var thumb: ImageView
    private lateinit var flash: View
    private lateinit var focusRing: View

    private var camera: Camera? = null
    private var capture: ImageCapture? = null
    private val ids = ArrayList<String>()
    private var busy = false
    private var tapX = -1f
    private var tapY = -1f
    private val main = Handler(Looper.getMainLooper())
    private lateinit var worker: ExecutorService

    private val askPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) startCamera() else {
            Toast.makeText(this, "카메라 권한이 필요합니다", Toast.LENGTH_LONG).show(); finishWithResult()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        worker = Executors.newSingleThreadExecutor()
        buildUi()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = finishWithResult()
        })
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera()
        else askPermission.launch(Manifest.permission.CAMERA)
    }

    override fun onDestroy() {
        worker.shutdown()
        super.onDestroy()
    }

    // ---------------- 화면 ----------------
    private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics).toInt()

    private fun pill(text: String, bg: Int, fg: Int) = Button(this).apply {
        this.text = text
        setTextColor(fg)
        textSize = 16f
        isAllCaps = false
        background = GradientDrawable().apply { cornerRadius = dp(22f).toFloat(); setColor(bg) }
        setPadding(dp(18f), 0, dp(18f), 0)
        minHeight = dp(44f); minimumHeight = dp(44f)
        stateListAnimator = null
    }

    private fun buildUi() {
        window.statusBarColor = Color.BLACK
        window.navigationBarColor = Color.BLACK
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        preview = PreviewView(this).apply {
            scaleType = PreviewView.ScaleType.FIT_CENTER     // 찍히는 범위 그대로 보이게
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        }
        root.addView(preview, FrameLayout.LayoutParams(-1, -1))

        focusRing = View(this).apply {
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setStroke(dp(2f), Color.parseColor("#F5D547")) }
            visibility = View.GONE
        }
        root.addView(focusRing, FrameLayout.LayoutParams(dp(70f), dp(70f)))

        flash = View(this).apply { setBackgroundColor(Color.WHITE); alpha = 0f }
        root.addView(flash, FrameLayout.LayoutParams(-1, -1))

        // 위: 안내 + 조명
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14f), dp(14f), dp(14f), dp(8f))
            setBackgroundColor(Color.parseColor("#88000000"))
        }
        hint = TextView(this).apply {
            setTextColor(Color.WHITE); textSize = 14f
            text = "화면을 눌러 초점 · 두 손가락으로 확대"
        }
        top.addView(hint, LinearLayout.LayoutParams(0, -2, 1f))
        torchBtn = pill("조명", Color.parseColor("#444444"), Color.WHITE).apply { visibility = View.GONE; setOnClickListener { toggleTorch() } }
        top.addView(torchBtn)
        root.addView(top, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))

        // 아래: 썸네일 · 셔터 · 완료
        val bottom = FrameLayout(this).apply {
            setPadding(dp(18f), dp(16f), dp(18f), dp(26f))
            setBackgroundColor(Color.parseColor("#88000000"))
        }
        thumb = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = GradientDrawable().apply { cornerRadius = dp(6f).toFloat(); setStroke(dp(1f), Color.WHITE); setColor(Color.parseColor("#222222")) }
            clipToOutline = true
        }
        bottom.addView(thumb, FrameLayout.LayoutParams(dp(54f), dp(54f), Gravity.START or Gravity.CENTER_VERTICAL))
        shutter = View(this).apply {
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.WHITE); setStroke(dp(5f), Color.parseColor("#999999")) }
            setOnClickListener { shoot() }
            contentDescription = "촬영"
        }
        bottom.addView(shutter, FrameLayout.LayoutParams(dp(76f), dp(76f), Gravity.CENTER))
        doneBtn = pill("완료", Color.parseColor("#F5D547"), Color.BLACK).apply { setOnClickListener { finishWithResult() } }
        bottom.addView(doneBtn, FrameLayout.LayoutParams(-2, -2, Gravity.END or Gravity.CENTER_VERTICAL))
        root.addView(bottom, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))

        setContentView(root)
        setupGestures()
    }

    // ---------------- 카메라 ----------------
    private fun startCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            val provider = future.get()
            val ratio43 = AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY
            val pv = Preview.Builder()
                .setResolutionSelector(ResolutionSelector.Builder().setAspectRatioStrategy(ratio43).build())
                .build().also { it.setSurfaceProvider(preview.surfaceProvider) }
            val ic = ImageCapture.Builder()
                .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
                .setResolutionSelector(
                    ResolutionSelector.Builder()
                        .setAspectRatioStrategy(ratio43)
                        .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY)
                        .build()
                )
                .setJpegQuality(95)
                .setFlashMode(ImageCapture.FLASH_MODE_OFF)
                .build()
            try {
                provider.unbindAll()
                camera = provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, pv, ic)
                capture = ic
                torchBtn.visibility = if (camera?.cameraInfo?.hasFlashUnit() == true) View.VISIBLE else View.GONE
            } catch (e: Exception) {
                Toast.makeText(this, "카메라를 켜지 못했습니다: ${e.message}", Toast.LENGTH_LONG).show()
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private var torchOn = false
    private fun toggleTorch() {
        torchOn = !torchOn
        camera?.cameraControl?.enableTorch(torchOn)
        torchBtn.text = if (torchOn) "조명 켜짐" else "조명"
        (torchBtn.background as GradientDrawable).setColor(Color.parseColor(if (torchOn) "#F5D547" else "#444444"))
        torchBtn.setTextColor(if (torchOn) Color.BLACK else Color.WHITE)
    }

    private fun setupGestures() {
        val scale = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(d: ScaleGestureDetector): Boolean {
                val cam = camera ?: return false
                val z = cam.cameraInfo.zoomState.value ?: return false
                cam.cameraControl.setZoomRatio((z.zoomRatio * d.scaleFactor).coerceIn(z.minZoomRatio, z.maxZoomRatio))
                return true
            }
        })
        preview.setOnTouchListener { v, ev ->
            scale.onTouchEvent(ev)
            if (ev.actionMasked == MotionEvent.ACTION_UP && !scale.isInProgress && ev.pointerCount == 1) {
                tapX = ev.x; tapY = ev.y
                focusAt(tapX, tapY, showRing = true)
                v.performClick()
            }
            true
        }
    }

    private fun focusAt(x: Float, y: Float, showRing: Boolean): com.google.common.util.concurrent.ListenableFuture<*>? {
        val cam = camera ?: return null
        val pt = preview.meteringPointFactory.createPoint(x, y)
        val action = FocusMeteringAction.Builder(pt, FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE)
            .setAutoCancelDuration(4, TimeUnit.SECONDS).build()
        if (showRing) {
            val lp = focusRing.layoutParams as FrameLayout.LayoutParams
            lp.leftMargin = (x - dp(35f)).toInt(); lp.topMargin = (y - dp(35f)).toInt()
            focusRing.layoutParams = lp
            focusRing.visibility = View.VISIBLE
            main.removeCallbacks(hideRing); main.postDelayed(hideRing, 1200)
        }
        return cam.cameraControl.startFocusAndMetering(action)
    }

    private val hideRing = Runnable { focusRing.visibility = View.GONE }

    // ---------------- 촬영 ----------------
    private fun shoot() {
        val ic = capture ?: return
        if (busy) return
        busy = true
        shutter.alpha = 0.4f
        hint.text = "초점 맞추는 중… 움직이지 마세요"
        shutter.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)

        // 셔터 직전에 초점·밝기 다시 맞춤(누른 자리가 있으면 그곳, 없으면 가운데)
        val x = if (tapX >= 0) tapX else preview.width / 2f
        val y = if (tapY >= 0) tapY else preview.height / 2f
        var fired = false
        val fire = Runnable { if (!fired) { fired = true; take(ic) } }
        val f = focusAt(x, y, showRing = false)
        if (f == null) fire.run() else {
            f.addListener(fire, ContextCompat.getMainExecutor(this))
            main.postDelayed(fire, 1500)   // 초점이 늦으면 그냥 찍음
        }
    }

    private fun take(ic: ImageCapture) {
        flash.animate().cancel(); flash.alpha = 0.7f; flash.animate().alpha(0f).setDuration(250).start()
        ic.takePicture(worker, object : ImageCapture.OnImageCapturedCallback() {
            override fun onCaptureSuccess(image: ImageProxy) {
                val rot = image.imageInfo.rotationDegrees
                val buf = image.planes[0].buffer
                val raw = ByteArray(buf.remaining()).also { buf.get(it) }
                image.close()
                val (jpeg, w, h) = upright(raw, rot)
                val id = CaptureStore.put(jpeg)
                val small = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, BitmapFactory.Options().apply { inSampleSize = 16 })
                runOnUiThread {
                    ids.add(id)
                    thumb.setImageBitmap(small)
                    doneBtn.text = "완료 (${ids.size}장)"
                    hint.text = "${ids.size}장 찍음 · ${w}×${h}"
                    shutter.alpha = 1f; busy = false
                }
            }

            override fun onError(e: ImageCaptureException) {
                runOnUiThread {
                    Toast.makeText(this@CameraActivity, "촬영 실패: ${e.message}", Toast.LENGTH_SHORT).show()
                    hint.text = "다시 찍어 주세요"
                    shutter.alpha = 1f; busy = false
                }
            }
        })
    }

    /** 사진 방향을 바로 세워 JPEG로 (웹 화면이 방향 정보를 따로 읽지 않아도 되게) */
    private fun upright(raw: ByteArray, rot: Int): Triple<ByteArray, Int, Int> {
        if (rot == 0) {
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(raw, 0, raw.size, o)
            return Triple(raw, o.outWidth, o.outHeight)
        }
        val src = BitmapFactory.decodeByteArray(raw, 0, raw.size)
        val m = Matrix().apply { postRotate(rot.toFloat()) }
        val out = Bitmap.createBitmap(src, 0, 0, src.width, src.height, m, true)
        src.recycle()
        val bos = ByteArrayOutputStream(raw.size)
        out.compress(Bitmap.CompressFormat.JPEG, 95, bos)
        val w = out.width; val h = out.height
        out.recycle()
        return Triple(bos.toByteArray(), w, h)
    }

    private fun finishWithResult() {
        setResult(Activity.RESULT_OK, Intent().putExtra(EXTRA_IDS, ids.toTypedArray()))
        finish()
    }
}
