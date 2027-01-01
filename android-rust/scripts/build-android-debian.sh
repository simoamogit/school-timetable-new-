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
    echo "ERRORE: ANDROID_NDK_HOME non trovato. Installa NDK r30 con: sdkmanager --install \"ndk;30.0.16248370\"" >&2
    exit 1
fi
export ANDROID_NDK_ROOT="${ANDROID_NDK_HOME}"

NDK_VERSION_NAME="$(basename "${ANDROID_NDK_HOME}")"
NDK_MAJOR="${NDK_VERSION_NAME%%.*}"
if [[ "${NDK_MAJOR}" =~ ^[0-9]+$ ]] && (( NDK_MAJOR < 30 )) && [[ "${FORCE_SKIA_BUILD:-0}" != "1" ]] && [[ "${ALLOW_OLD_NDK:-0}" != "1" ]]; then
    echo "ERRORE: Rilevato NDK ${NDK_VERSION_NAME} (< r30)." >&2
    echo "        Slint 1.19 usa binari Skia precompilati per NDK r30+: con NDK ${NDK_MAJOR} l'APK compila ma crasha subito all'avvio." >&2
    echo "        Soluzione consigliata:" >&2
    echo "          sdkmanager --install \"ndk;30.0.16248370\"" >&2
    echo "          export ANDROID_NDK_HOME=\"${ANDROID_HOME}/ndk/30.0.16248370\"" >&2
    echo "        (E aggiorna anche ANDROID_NDK_HOME nel tuo ~/.bashrc se punta ancora a 27.2.12479018.)" >&2
    echo "        Alternativa lenta con NDK vecchio: FORCE_SKIA_BUILD=1 ./android-rust/scripts/build-android-debian.sh" >&2
    exit 1
fi

ANDROID_JAR_PATH=""
if [[ -f "${ANDROID_HOME}/platforms/android-35/android.jar" ]]; then
    ANDROID_JAR_PATH="${ANDROID_HOME}/platforms/android-35/android.jar"
elif [[ -d "${ANDROID_HOME}/platforms" ]]; then
    ANDROID_JAR_PATH="$(find "${ANDROID_HOME}/platforms" -maxdepth 2 -name android.jar | sort -V | tail -n 1 || true)"
fi
if [[ -z "${ANDROID_JAR_PATH}" ]]; then
    echo "ERRORE: Nessuna piattaforma Android (android.jar) trovata in ${ANDROID_HOME}/platforms." >&2
    echo "        Installala con: sdkmanager \"platforms;android-35\" \"build-tools;35.0.0\"" >&2
    exit 1
fi
export ANDROID_JAR="${ANDROID_JAR_PATH}"

echo "    ANDROID_HOME     = ${ANDROID_HOME}"
echo "    ANDROID_NDK_HOME = ${ANDROID_NDK_HOME} (versione ${NDK_VERSION_NAME})"
echo "    ANDROID_JAR      = ${ANDROID_JAR}"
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
