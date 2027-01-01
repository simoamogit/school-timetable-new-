# Orario Scolastico — App Android nativa in Rust

Copia nativa per Android della webapp **Orario Scolastico**, scritta in **Rust** con priorità assoluta a velocità, reattività e supporto offline:

- **UI nativa GPU-accelerated**: [Slint](https://slint.dev/) `1.19.1` (renderer OpenGL ES `femtovg` su Android, palette Material 3 Lilac Dark & Light identiche alla webapp).
- **Rete asincrona veloce**: `tokio` + `reqwest 0.12` + `rustls` (TLS puro Rust con Mozilla WebPKI CA — zero OpenSSL, zero CMake).
- **Offline-first reale**: cache atomica su disco (`session.json` e `bundle_<user>.json`), avvio istantaneo dai dati salvati e sincronizzazione in background.
- **Ottimizzazioni release**: `opt-level = 3`, `lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`, `panic = "abort"`.

> La webapp esistente (`frontend/`, `backend/`, `worker/`) **non è stata modificata**: l'app Android si collega allo stesso Cloudflare Worker (`/api/*`) e condivide lo stesso account e database.

---

## Indice

1. [Parità funzionalità rispetto alla webapp](#1-parità-funzionalità-rispetto-alla-webapp)
2. [Opzione più rapida: build automatica su GitHub Actions (zero installazioni)](#2-opzione-più-rapida-build-automatica-su-github-actions)
3. [Guida completa su Debian / Ubuntu (consigliata)](#3-guida-completa-su-debian--ubuntu-consigliata)
4. [Guida completa su Windows 10 / 11](#4-guida-completa-su-windows-10--11)
5. [Firma APK Release con keystore personale](#5-firma-apk-release-con-keystore-personale)
6. [Installazione sul telefono Android (USB e senza USB)](#6-installazione-sul-telefono-android)
7. [Prima configurazione nell'app (URL Worker e login)](#7-prima-configurazione-nellapp)
8. [Test rapido su PC prima di buildare l'APK (consigliato)](#8-test-rapido-su-pc-prima-di-buildare-lapk)
9. [Risoluzione problemi](#9-risoluzione-problemi)

---

## 1. Parità funzionalità rispetto alla webapp

| Funzionalità | Stato nell'app Rust |
| --- | --- |
| Login / Registrazione con email e password | ✅ Completa |
| Configurazione URL backend Cloudflare Worker | ✅ Schermata login + Impostazioni |
| Cache offline istantanea + sincronizzazione in background | ✅ Completa |
| **Oggi**: campanella live al secondo, lezioni, sostituzioni, compiti/verifiche del giorno | ✅ Completa |
| **Orario**: giorni scolastici, aggiunta/modifica/eliminazione slot, colori WCAG | ✅ Completa |
| **Compiti**: filtri, urgenza, spunta ottimistica, crea/modifica/elimina | ✅ Completa |
| **Rinvio e ricorrenza compiti** (`Mai`, `Ogni lezione`, `Settimanale`) | ✅ Completa |
| **Copia compiti per LLM** (selezione multipla, per data/materia, clipboard Android nativa via JNI) | ✅ Completa |
| **Zaino**: checklist materiali, diff "Cosa cambio", gestione materiali | ✅ Completa |
| **Voti e Assenze**: filtro periodo automatico (1°/2° periodo), media pesata, voto necessario, verifica→voto, giustificazioni | ✅ Completa |
| **Assistente AI** (`/api/ai/chat` + annulla ultima modifica `/api/ai/undo`) | ✅ Completa |
| **Tema Chiaro / Scuro** | ✅ Completa |
| **Accesso Google OAuth** | ⚠️ Non incluso nel client nativo (usa email/password sul tuo account collegato) |
| **Anteprima inline DOCX/PPTX/XLSX/PDF** | ⚠️ I nomi allegati sono mostrati e inclusi nell'export LLM; il viewer documenti completo resta nella webapp |

---

## 2. Opzione più rapida: build automatica su GitHub Actions

Se non vuoi installare Android SDK, NDK, JDK e Gradle sul tuo PC:

1. Fai push del repository su GitHub (con `android-rust/` e `.github/workflows/build-android-rust.yml`).
2. Vai su **Actions → Build Android Rust APK → Run workflow**.
3. Lascia `all_abis = false` per avere subito l'APK `arm64-v8a` (tutti i telefoni Android moderni). Usa `true` solo per telefoni 32-bit o emulatori `x86_64`.
4. Scarica l'artifact **`OrarioScolastico-Rust-APK`** e passa al [punto 6](#6-installazione-sul-telefono-android).

---

## 3. Guida completa su Debian / Ubuntu (consigliata)

Pensata per **Debian 12 (Bookworm)**, **Debian 13 (Trixie)** e **Ubuntu 22.04/24.04**.

### 3.1. Installa i pacchetti di sistema

```bash
sudo apt update
sudo apt install -y \
  build-essential \
  curl \
  git \
  unzip \
  pkg-config \
  openjdk-17-jdk \
  adb
```

Verifica Java 17:

```bash
java -version
```

### 3.2. Installa Rust, target Android e `cargo-ndk`

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"

rustup default stable
rustup target add \
  aarch64-linux-android \
  armv7-linux-androideabi \
  x86_64-linux-android

cargo install cargo-ndk --locked
```

> Se compili solo per smartphone moderni a 64-bit ARM, basta `aarch64-linux-android`.

### 3.3. Installa Android SDK + NDK (senza Android Studio)

```bash
mkdir -p "$HOME/Android/Sdk/cmdline-tools"
cd /tmp
curl -fLO https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q commandlinetools-linux-11076708_latest.zip -d "$HOME/Android/Sdk/cmdline-tools"
mv "$HOME/Android/Sdk/cmdline-tools/cmdline-tools" "$HOME/Android/Sdk/cmdline-tools/latest"
rm -f commandlinetools-linux-11076708_latest.zip
```

Aggiungi le variabili d'ambiente al tuo `~/.bashrc` (o `~/.zshrc`):

```bash
cat <<'EOF' >> ~/.bashrc

# Android SDK / NDK per build Rust
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/30.0.16248370"
export ANDROID_NDK_ROOT="$ANDROID_NDK_HOME"
export PATH="$HOME/.cargo/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
EOF

source ~/.bashrc
```

Accetta le licenze e installa SDK 35, Build Tools 35.0.0 e NDK r30 (`30.0.16248370`, richiesto da Slint 1.19 per i binari Skia precompilati):

```bash
yes | sdkmanager --licenses
sdkmanager \
  "platform-tools" \
  "platforms;android-35" \
  "build-tools;35.0.0" \
  "ndk;30.0.16248370"
```

### 3.4. Installa Gradle 8.10.2

```bash
cd /tmp
curl -fLO https://services.gradle.org/distributions/gradle-8.10.2-bin.zip
sudo unzip -q gradle-8.10.2-bin.zip -d /opt
sudo ln -sf /opt/gradle-8.10.2/bin/gradle /usr/local/bin/gradle
rm -f gradle-8.10.2-bin.zip
gradle -v
```

### 3.5. Compila l'APK

Dalla radice del repository:

```bash
chmod +x android-rust/scripts/build-android-debian.sh
./android-rust/scripts/build-android-debian.sh
```

Varianti utili:

```bash
# Solo arm64-v8a (default, più veloce e leggero)
./android-rust/scripts/build-android-debian.sh --arm64

# Universale (arm64-v8a + armeabi-v7a + x86_64)
./android-rust/scripts/build-android-debian.sh --all-abis

# Modalità Debug
./android-rust/scripts/build-android-debian.sh --debug

# Compila e installa subito sul telefono via USB
./android-rust/scripts/build-android-debian.sh --install
```

L'APK pronto si trova in:

```
android-rust/android/app/build/outputs/apk/release/app-release.apk
```

---

## 4. Guida completa su Windows 10 / 11

In **PowerShell**:

```powershell
winget install --id EclipseAdoptium.Temurin.17.JDK -e
winget install --id Gradle.Gradle -e
winget install --id Google.AndroidStudio -e
winget install --id Rustlang.Rustup -e
```

1. Apri **Android Studio → More Actions → SDK Manager** e installa:
   - **SDK Platforms**: `Android 15.0 (API 35)`
   - **SDK Tools**: `Android SDK Build-Tools 35`, `NDK (Side by side) 30.0.16248370`, `Android SDK Platform-Tools`
2. Riavvia PowerShell e installa i target Rust + `cargo-ndk`:

```powershell
rustup default stable
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
cargo install cargo-ndk --locked
```

3. Imposta le variabili d'ambiente (sessione corrente o di sistema) e compila:

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_NDK_HOME = "$env:ANDROID_HOME\ndk\30.0.16248370"
$env:ANDROID_NDK_ROOT = $env:ANDROID_NDK_HOME
$env:PATH = "$env:ANDROID_HOME\platform-tools;$env:PATH"

cd android-rust
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\build-android-windows.ps1
```

Opzioni disponibili: `-AllAbis`, `-Debug`, `-Install`.

---

## 5. Firma APK Release con keystore personale

Di default `build.gradle.kts` firma la release con la chiave debug locale (comoda per installazione personale). Per una firma release tua:

```bash
cd android-rust/android
keytool -genkeypair -v \
  -keystore orario-release.jks \
  -alias orario \
  -keyalg RSA -keysize 2048 -validity 10000
```

Crea `android-rust/android/keystore.properties` (già escluso da git):

```properties
storeFile=orario-release.jks
storePassword=LA_TUA_PASSWORD
keyAlias=orario
keyPassword=LA_TUA_PASSWORD
```

Poi riesegui `./scripts/build-android-debian.sh`.

---

## 6. Installazione sul telefono Android

### Metodo A — Via cavo USB con `adb`

1. Sul telefono apri **Impostazioni → Informazioni sul telefono**.
2. Tocca **7 volte** **Numero build** per attivare le Opzioni sviluppatore.
3. Vai in **Impostazioni → Sistema → Opzioni sviluppatore** e attiva **Debug USB**.
4. Collega il telefono via USB e accetta *"Consenti debug USB"*.
5. Verifica e installa:

```bash
adb devices
adb install -r android-rust/android/app/build/outputs/apk/release/app-release.apk
```

### Metodo B — Senza USB

1. Trasferisci `app-release.apk` sul telefono (Drive, Telegram Salvati, email, cavo MTP).
2. Apri il file `.apk` dal file manager.
3. Consenti **"Installa app sconosciute"** se richiesto e premi **Installa**.

---

## 7. Prima configurazione nell'app

1. Apri **Orario Scolastico** sul telefono.
2. Nel campo **URL Server API (Cloudflare Worker)** inserisci l'URL reale del tuo Worker (senza `/api` finale), ad esempio:

```
https://school-timetable-api.<tuo-subdominio>.workers.dev
```

3. Accedi con **email** e **password** (puoi registrare anche un nuovo account).
4. Al primo accesso l'app scarica tutto e lo salva nella cache privata locale (`/data/data/it.orarioscolastico.app/files`): ai prossimi avvii l'interfaccia è immediata anche offline.

---

## 8. Test rapido su PC prima di buildare l'APK

Sì: puoi aprire **la stessa identica app Rust** direttamente sul PC in una finestra formato smartphone (`412×840`), **senza** Android SDK, NDK, Gradle né emulatore. È il modo più semplice e leggero perché usa il renderer software di Slint (`renderer-software`, già attivo di default).

### Su Debian / Ubuntu

1. Installa una sola volta le librerie minime per la finestra desktop:

```bash
sudo apt update
sudo apt install -y \
  build-essential \
  pkg-config \
  libxkbcommon-dev \
  libwayland-dev \
  libx11-dev \
  libxcb1-dev \
  libfontconfig1-dev
```

2. Avvia l'app direttamente dal PC:

```bash
cd android-rust
cargo run
```

> Suggerimento: per testare con dati puliti senza toccare la cache normale, usa una cartella temporanea:
> ```bash
> ORARIO_DATA_DIR=/tmp/orario-test cargo run
> ```

### Su Windows 10 / 11

Non servono librerie grafiche extra (basta Rust installato con `rustup`):

```powershell
cd android-rust
cargo run
```

### Controlli rapidi durante le modifiche

- Verifica veloce di sintassi/tipi (senza aprire la finestra):
  ```bash
  cargo check --manifest-path android-rust/Cargo.toml
  ```
- Test unitari Rust (senza X11/Wayland):
  ```bash
  RUST_FONTCONFIG_DLOPEN=1 cargo test --manifest-path android-rust/Cargo.toml --no-default-features --features headless-test
  ```

> **Nota**: il test sul PC verifica subito UI, login, API, cache, voti, compiti, zaino e assistente AI. Non può però individuare problemi esclusivi di Android (driver OpenGL ES del telefono, ABI errata o `UnsatisfiedLinkError`), per cui resta utile controllare `adb logcat` (vedi sotto) se l'APK si chiude sul telefono.

---

## 9. Risoluzione problemi

### L'app si apre e si chiude immediatamente sul telefono

Collega il telefono via USB (con Debug USB attivo), pulisci il log, apri l'app sul telefono e lancia:

```bash
adb logcat -c
adb logcat -s OrarioScolastico:* AndroidRuntime:E DEBUG:F libc:F
```

L'app scrive ora log di avvio ed eventuali `PANIC:` sotto il tag `OrarioScolastico`. Cause più frequenti:

- **`couldn't find "liborario_scolastico_android.so"` / `UnsatisfiedLinkError`** → L'APK non contiene l'ABI del tuo telefono (es. hai un telefono 32-bit o emulatore `x86_64`). Ricompila con `--all-abis`.
- **`PANIC:` nel log** → Riporta esattamente file e riga del panic Rust da correggere.
- **Crash durante `Avvio UI...` / `EGL` / `OpenGL`** → Problema del renderer OpenGL ES (`femtovg`) con i driver GPU del telefono.
- **ROM hardening (es. GrapheneOS)** → Verifica che non sia bloccato il *Dynamic Code Loading via memory* (usato da Slint per la tastiera virtuale Android).

### Altri problemi comuni

- **`adb: unauthorized`** → Revoca autorizzazioni debug USB sul telefono, scollega/ricollega il cavo e conferma il popup a schermo sbloccato.
- **`INSTALL_FAILED_UPDATE_INCOMPATIBLE`** → Disinstalla l'eventuale versione precedente con firma diversa prima di installare il nuovo APK.
- **`No Android platforms found`** → Installa la piattaforma Android con `sdkmanager "platforms;android-35" "build-tools;35.0.0"` e verifica che esista `$ANDROID_HOME/platforms/android-35/android.jar`.
- **Crash immediato all'avvio con NDK 27/28/29** → Slint 1.19 scarica binari Skia precompilati per **NDK r30+**. Installa `ndk;30.0.16248370` e aggiorna `ANDROID_NDK_HOME` (oppure usa `FORCE_SKIA_BUILD=1`, molto più lento).
- **`ANDROID_NDK_HOME non trovato`** → Verifica che `$ANDROID_HOME/ndk/30.0.16248370` esista (o esporta la versione NDK installata).
- **`cargo-ndk` non trova il linker** → Controlla `rustup target list --installed` e che `ANDROID_NDK_HOME` punti alla cartella radice dell'NDK.
- **Errore di rete dal telefono** → Apri `https://<tuo-worker>/api/health` dal browser del telefono per verificare che il Worker risponda; in release HTTP in chiaro è bloccato (usa `https://`).
- **Backend locale HTTP in LAN (solo sviluppo)** → Aggiungi l'IP locale in `android-rust/android/app/src/main/res/xml/network_security_config.xml`.
