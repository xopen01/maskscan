plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 앱 버전: 웹 규칙 버전(rules/version.js)에서 가져옴
val webVersion = Regex("'v(\\d+)\\.(\\d+)'").find(rootProject.file("../rules/version.js").readText())
val vMajor = webVersion?.groupValues?.get(1)?.toInt() ?: 1
val vMinor = webVersion?.groupValues?.get(2)?.toInt() ?: 0

android {
    namespace = "io.github.xopen01.maskscan"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.github.xopen01.maskscan"
        minSdk = 26
        targetSdk = 35
        versionCode = System.getenv("BUILD_NUMBER")?.toIntOrNull() ?: (vMajor * 1000 + vMinor)
        versionName = "v$vMajor.$vMinor"
        // 요즘 폰(64비트 ARM)용만 넣어 앱 크기를 줄임(금융 AI 엔진이 칩 종류마다 따로 있음)
        ndk { abiFilters += listOf("arm64-v8a") }
    }

    signingConfigs {
        create("release") {
            val ks = System.getenv("ANDROID_KEYSTORE")
            if (ks != null && file(ks).exists()) {
                storeFile = file(ks)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: "maskscan"
                keyPassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            } else {
                // 서명키가 없으면 디버그 키로 서명(업데이트 시 지우고 다시 설치해야 함)
                initWith(getByName("debug"))
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    lint { checkReleaseBuilds = false; abortOnError = false }

    // 이미 압축된 모델·엔진 파일은 다시 압축하지 않음(읽기 속도)
    androidResources { noCompress += listOf("onnx", "wasm", "traineddata") }

    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/webassets"))
}

// 웹앱 파일(저장소 맨 위)을 앱 안 assets/web 으로 복사 — 화면·규칙·AI 모델을 한 곳에서 관리
// 금융 AI는 앱에 넣지 않고 처음 실행 때 내려받음(앱 크기·업데이트 용량을 줄이려고).
// 받을 주소·파일 지문은 models/fin_manifest.json (규칙·화면 묶음에도 들어가 자동 업데이트됨).
// 개인정보 AI(pii)는 앱에서 뺌(금융 AI가 대신함).
val copyWeb by tasks.registering(Sync::class) {
    from(rootProject.file("..")) {
        include("index.html", "style.css", "check.html", "check.css")
        include("js/**", "rules/**", "lib/**", "lang/**", "models/**", "icons/**")
        exclude("models/pii.onnx", "models/pii_vocab.txt", "models/pii_labels.json")
    }
    // 앱 안 화면의 묶음 번호(자동 업데이트 때 새것인지 비교)
    from(rootProject.file("../.web-bundle")) { include("bundle.json") }
    into(layout.buildDirectory.dir("generated/webassets/web"))
}
tasks.named("preBuild") { dependsOn(copyWeb) }

dependencies {
    val camerax = "1.4.1"
    implementation("androidx.camera:camera-core:$camerax")
    implementation("androidx.camera:camera-camera2:$camerax")
    implementation("androidx.camera:camera-lifecycle:$camerax")
    implementation("androidx.camera:camera-view:$camerax")
    implementation("androidx.webkit:webkit:1.12.1")
    // 구글 문서 스캐너(가장자리 찾기·반듯하게 펴기). 화면·모델은 구글 플레이 서비스가 제공, 폰 안에서 처리
    implementation("com.google.android.gms:play-services-mlkit-document-scanner:16.0.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    // 금융 AI를 앱 본체에서 돌리는 엔진(fin.ort 는 같은 버전으로 변환: .github/workflows/fin-model.yml)
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.28.0")
}
