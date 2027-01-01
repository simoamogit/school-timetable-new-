# Build automatico APK Android nativo in Rust per Windows 10/11 (PowerShell).
# Esempi:
#   .\scripts\build-android-windows.ps1
#   .\scripts\build-android-windows.ps1 -AllAbis
#   .\scripts\build-android-windows.ps1 -Debug
#   .\scripts\build-android-windows.ps1 -Install

param(
    [switch]$Debug,
    [switch]$AllAbis,
    [switch]$Install
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectDir = Resolve-Path (Join-Path $ScriptDir "..")
$AndroidDir = Join-Path $ProjectDir "android"
$JniLibsDir = Join-Path $AndroidDir "app\src\main\jniLibs"

$BuildType = if ($Debug) { "debug" } else { "release" }
$Abis = if ($AllAbis) { "arm64-v8a,armeabi-v7a,x86_64" } else { "arm64-v8a" }

Write-Host "==> Verifica prerequisiti..." -ForegroundColor Cyan
foreach ($cmd in @("cargo", "rustup", "java", "cargo-ndk")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        throw "'$cmd' non trovato nel PATH. Segui android-rust/README.md (sezione Windows)."
    }
}

if (-not $env:ANDROID_HOME) {
    $DefaultSdk = Join-Path $env:LOCALAPPDATA "Android\Sdk"
    if (Test-Path $DefaultSdk) {
        $env:ANDROID_HOME = $DefaultSdk
    } else {
        throw "ANDROID_HOME non impostata e $DefaultSdk non esiste."
    }
}
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME

if (-not $env:ANDROID_NDK_HOME) {
    $NdkRoot = Join-Path $env:ANDROID_HOME "ndk"
    if (Test-Path $NdkRoot) {
        $LatestNdk = Get-ChildItem -Directory $NdkRoot | Sort-Object Name | Select-Object -Last 1
        if ($LatestNdk) {
            $env:ANDROID_NDK_HOME = $LatestNdk.FullName
        }
    }
}

if (-not $env:ANDROID_NDK_HOME -or -not (Test-Path $env:ANDROID_NDK_HOME)) {
    throw "ANDROID_NDK_HOME non trovato. Installa NDK r30 (30.0.16248370) da Android Studio -> SDK Manager -> SDK Tools."
}
$env:ANDROID_NDK_ROOT = $env:ANDROID_NDK_HOME

$NdkVersionName = Split-Path -Leaf $env:ANDROID_NDK_HOME
$NdkMajor = 0
if ([int]::TryParse(($NdkVersionName -split '\.')[0], [ref]$NdkMajor) -and $NdkMajor -lt 30 -and $env:FORCE_SKIA_BUILD -ne "1" -and $env:ALLOW_OLD_NDK -ne "1") {
    throw "Rilevato NDK $NdkVersionName (< r30). Slint 1.19 richiede NDK r30+ (30.0.16248370) per evitare crash immediati all'avvio con Skia precompilato. In alternativa imposta `$env:FORCE_SKIA_BUILD='1'."
}

$AndroidJarPath = Join-Path $env:ANDROID_HOME "platforms\android-35\android.jar"
if (-not (Test-Path $AndroidJarPath)) {
    $PlatformsDir = Join-Path $env:ANDROID_HOME "platforms"
    $FoundJar = if (Test-Path $PlatformsDir) {
        Get-ChildItem -Path $PlatformsDir -Filter "android.jar" -Recurse -Depth 2 -ErrorAction SilentlyContinue | Sort-Object FullName | Select-Object -Last 1
    } else { $null }
    if ($FoundJar) {
        $AndroidJarPath = $FoundJar.FullName
    } else {
        throw "Nessuna piattaforma Android (android.jar) trovata in $PlatformsDir. Installa Android 15 (API 35) da SDK Manager."
    }
}
$env:ANDROID_JAR = $AndroidJarPath

Write-Host "    ANDROID_HOME     = $env:ANDROID_HOME"
Write-Host "    ANDROID_NDK_HOME = $env:ANDROID_NDK_HOME ($NdkVersionName)"
Write-Host "    ANDROID_JAR      = $env:ANDROID_JAR"
Write-Host "    ABI              = $Abis"
Write-Host "    Modalita         = $BuildType"

$InstalledTargets = rustup target list --installed
$AbiList = $Abis.Split(",")
$CargoNdkArgs = @()
foreach ($abi in $AbiList) {
    $target = switch ($abi) {
        "arm64-v8a"   { "aarch64-linux-android" }
        "armeabi-v7a" { "armv7-linux-androideabi" }
        "x86_64"      { "x86_64-linux-android" }
        default       { throw "ABI non supportata: $abi" }
    }
    if (-not ($InstalledTargets -contains $target)) {
        Write-Host "==> Installo target Rust $target..." -ForegroundColor Cyan
        rustup target add $target
    }
    $CargoNdkArgs += @("-t", $abi)
}

Write-Host "==> Compilazione librerie native Rust (.so)..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $JniLibsDir | Out-Null

Push-Location $ProjectDir
try {
    $BuildArgs = @($CargoNdkArgs) + @(
        "--platform", "24",
        "-o", $JniLibsDir,
        "build",
        "--manifest-path", "Cargo.toml"
    )
    if ($BuildType -eq "release") {
        $BuildArgs += "--release"
    }
    $BuildArgs += @("--no-default-features", "--features", "android")
    & cargo ndk @BuildArgs
    if ($LASTEXITCODE -ne 0) { throw "cargo ndk fallito (exit $LASTEXITCODE)" }
} finally {
    Pop-Location
}

Write-Host "==> Generazione APK con Gradle..." -ForegroundColor Cyan
$GradleCmd = $null
if (Test-Path (Join-Path $AndroidDir "gradlew.bat")) {
    $GradleCmd = Join-Path $AndroidDir "gradlew.bat"
} elseif (Get-Command gradle -ErrorAction SilentlyContinue) {
    $GradleCmd = "gradle"
} else {
    throw "Ne gradlew.bat ne gradle trovati. Installa Gradle 8.10+ (es. winget install Gradle.Gradle)."
}

$GradleTask = if ($BuildType -eq "debug") { "assembleDebug" } else { "assembleRelease" }
$ApkPath = if ($BuildType -eq "debug") {
    Join-Path $AndroidDir "app\build\outputs\apk\debug\app-debug.apk"
} else {
    Join-Path $AndroidDir "app\build\outputs\apk\release\app-release.apk"
}

Push-Location $AndroidDir
try {
    & $GradleCmd $GradleTask `
        "-PskipCargoBuild=true" `
        "-PrustAbis=$Abis" `
        "-PndkVersion=$NdkVersionName" `
        --no-daemon
    if ($LASTEXITCODE -ne 0) { throw "Gradle fallito (exit $LASTEXITCODE)" }
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "==> FATTO! APK generato in: $ApkPath" -ForegroundColor Green

if ($Install) {
    if (-not (Get-Command adb -ErrorAction SilentlyContinue)) {
        throw "adb non trovato nel PATH (aggiungi %ANDROID_HOME%\platform-tools al PATH)."
    }
    Write-Host "==> Installazione sul telefono via USB..." -ForegroundColor Cyan
    & adb install -r $ApkPath
}
