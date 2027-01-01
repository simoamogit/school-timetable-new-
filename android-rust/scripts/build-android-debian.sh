#!/usr/bin/env bash
set -euo pipefail

# Build automatico APK Android nativo in Rust (Slint + Tokio + reqwest/rustls) per Debian / Ubuntu.
# Uso:
#   ./scripts/build-android-debian.sh                # APK Release per arm64-v8a (telefoni moderni)
#   ./scripts/build-android-debian.sh --all-abis     # APK Release universale (arm64-v8a + armeabi-v7a + x86_64)
#   ./scripts/build-android-debian.sh --debug        # APK Debug
#   ./scripts/build-android-debian.sh --install      # Build + installa subito via adb su telefono collegato

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ANDROID_DIR="${PROJECT_DIR}/android"
JNILIBS_DIR="${ANDROID_DIR}/app/src/main/jniLibs"

BUILD_TYPE="release"
ABIS="arm64-v8a"
DO_INSTALL=false

for arg in "$@"; do
    case "$arg" in
        --debug)     BUILD_TYPE="debug" ;;
        --release)   BUILD_TYPE="release" ;;
        --all-abis)  ABIS="arm64-v8a,armeabi-v7a,x86_64" ;;
        --arm64)     ABIS="arm64-v8a" ;;
        --install)   DO_INSTALL=true ;;
        -h|--help)
            echo "Uso: $0 [--release|--debug] [--arm64|--all-abis] [--install]"
            exit 0
            ;;
        *)
            echo "Opzione sconosciuta: $arg" >&2
            exit 1
            ;;
    esac
done

echo "==> Verifica prerequisiti..."
export PATH="$HOME/.cargo/bin:$PATH"

for cmd in cargo rustup java; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "ERRORE: '$cmd' non trovato nel PATH. Segui android-rust/README.md per installarlo." >&2
        exit 1
    fi
done

if ! command -v cargo-ndk >/dev/null 2>&1; then
    echo "ERRORE: 'cargo-ndk' non trovato. Installalo con: cargo install cargo-ndk --locked" >&2
    exit 1
fi

if [[ -z "${ANDROID_HOME:-}" ]]; then
    if [[ -d "$HOME/Android/Sdk" ]]; then
        export ANDROID_HOME="$HOME/Android/Sdk"
    else
        echo "ERRORE: ANDROID_HOME non impostata e ~/Android/Sdk non esiste." >&2
        exit 1
    fi
fi
export ANDROID_SDK_ROOT="${ANDROID_HOME}"

if [[ -z "${ANDROID_NDK_HOME:-}" ]]; then
    if [[ -d "${ANDROID_HOME}/ndk" ]]; then
        LATEST_NDK="$(ls -1 "${ANDROID_HOME}/ndk" | sort -V | tail -n 1)"
        if [[ -n "$LATEST_NDK" ]]; then
            export ANDROID_NDK_HOME="${ANDROID_HOME}/ndk/${LATEST_NDK}"
        fi
    fi
fi

if [[ -z "${ANDROID_NDK_HOME:-}" || ! -d "${ANDROID_NDK_HOME}" ]]; then
    echo "ERRORE: ANDROID_NDK_HOME non trovato. Installa NDK con sdkmanager (es. ndk;27.2.12479018)." >&2
    exit 1
fi

NDK_VERSION_NAME="$(basename "${ANDROID_NDK_HOME}")"
echo "    ANDROID_HOME     = ${ANDROID_HOME}"
echo "    ANDROID_NDK_HOME = ${ANDROID_NDK_HOME} (versione ${NDK_VERSION_NAME})"
echo "    ABI              = ${ABIS}"
echo "    Modalità         = ${BUILD_TYPE}"

IFS=',' read -ra ABI_ARRAY <<< "$ABIS"
CARGO_NDK_ARGS=()
for abi in "${ABI_ARRAY[@]}"; do
    case "$abi" in
        arm64-v8a)   target="aarch64-linux-android" ;;
        armeabi-v7a) target="armv7-linux-androideabi" ;;
        x86_64)      target="x86_64-linux-android" ;;
        *)
            echo "ERRORE: ABI non supportata: $abi" >&2
            exit 1
            ;;
    esac
    if ! rustup target list --installed | grep -qx "$target"; then
        echo "==> Installo target Rust $target..."
        rustup target add "$target"
    fi
    CARGO_NDK_ARGS+=("-t" "$abi")
done

echo "==> Compilazione librerie native Rust (.so)..."
mkdir -p "${JNILIBS_DIR}"
CARGO_PROFILE_FLAG="--release"
if [[ "$BUILD_TYPE" == "debug" ]]; then
    CARGO_PROFILE_FLAG=""
fi

(
    cd "${PROJECT_DIR}"
    cargo ndk \
        "${CARGO_NDK_ARGS[@]}" \
        --platform 24 \
        -o "${JNILIBS_DIR}" \
        build \
        --manifest-path Cargo.toml \
        ${CARGO_PROFILE_FLAG} \
        --no-default-features \
        --features android
)

echo "==> Generazione APK con Gradle..."
cd "${ANDROID_DIR}"

if [[ -x "./gradlew" ]]; then
    GRADLE_CMD="./gradlew"
elif command -v gradle >/dev/null 2>&1; then
    GRADLE_CMD="gradle"
else
    echo "ERRORE: né './gradlew' né 'gradle' trovati. Installa Gradle 8.10+ (vedi README.md)." >&2
    exit 1
fi

GRADLE_TASK="assembleRelease"
APK_PATH="${ANDROID_DIR}/app/build/outputs/apk/release/app-release.apk"
if [[ "$BUILD_TYPE" == "debug" ]]; then
    GRADLE_TASK="assembleDebug"
    APK_PATH="${ANDROID_DIR}/app/build/outputs/apk/debug/app-debug.apk"
fi

"$GRADLE_CMD" "$GRADLE_TASK" \
    -PskipCargoBuild=true \
    -PrustAbis="${ABIS}" \
    -PndkVersion="${NDK_VERSION_NAME}" \
    --no-daemon

echo ""
echo "==> FATTO! APK generato in:"
echo "    ${APK_PATH}"
ls -lh "${APK_PATH}"

if [[ "$DO_INSTALL" == true ]]; then
    if ! command -v adb >/dev/null 2>&1; then
        echo "ERRORE: adb non trovato. Installalo con: sudo apt install adb" >&2
        exit 1
    fi
    echo "==> Installazione sul telefono collegato via USB..."
    adb install -r "${APK_PATH}"
    echo "==> App installata! Puoi aprirla dal launcher ('Orario Scolastico')."
fi
