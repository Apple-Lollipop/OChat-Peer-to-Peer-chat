# Windows inventory only. No installation, adb server or virtual device startup.
# Keep this script compatible with Windows PowerShell 5.1 and PowerShell 7.
#Requires -Version 5.1

function Show-OchatAndroidPath([string]$Label, [string]$Path) {
    if ($Path -and (Test-Path -LiteralPath $Path)) {
        "[OK] $Label - $Path"
    } else {
        "[--] $Label - introuvable $Path"
    }
}

$studio = "$env:ProgramFiles\Android\Android Studio"
Show-OchatAndroidPath 'Android Studio (facultatif, emplacement standard)' "$studio\bin\studio64.exe"
if ($env:JAVA_HOME) {
    $javac = "$env:JAVA_HOME\bin\javac.exe"
} else {
    $javac = Get-Command javac.exe -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty Source
    if (-not $javac) { $javac = "$studio\jbr\bin\javac.exe" }
    '[i] JAVA_HOME absent. Recherche du JDK dans PATH puis Android Studio.'
}
Show-OchatAndroidPath 'JDK' $javac

$sdk = $env:ANDROID_HOME
if (-not $sdk) {
    $sdk = $env:ANDROID_SDK_ROOT
    if (-not $sdk) { $sdk = "$env:LOCALAPPDATA\Android\Sdk" }
    '[i] ANDROID_HOME absent. Verification du SDK de secours.'
}
Show-OchatAndroidPath 'Android SDK' $sdk
Show-OchatAndroidPath 'adb' "$sdk\platform-tools\adb.exe"
Show-OchatAndroidPath 'Android Emulator' "$sdk\emulator\emulator.exe"
foreach ($tool in 'platforms\android-*\android.jar', 'build-tools\*\aapt2.exe', 'cmdline-tools\*\bin\sdkmanager.bat') {
    $toolPath = Get-ChildItem -Path "$sdk\$tool" -File -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
    Show-OchatAndroidPath $tool $toolPath
}

$ndk = $env:NDK_HOME
if (-not $ndk) {
    '[i] NDK_HOME absent. Recherche du NDK dans le SDK.'
    $ndk = Get-ChildItem -LiteralPath "$sdk\ndk" -Directory -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if ($ndk) {
    Show-OchatAndroidPath 'NDK' "$ndk\toolchains\llvm\prebuilt\windows-x86_64\bin\clang.exe"
} else {
    '[--] NDK introuvable'
}

$rustup = Get-Command rustup.exe -CommandType Application -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty Source
Show-OchatAndroidPath 'rustup' $rustup
if ($rustup) {
    $targets = & $rustup target list --installed
    if ($LASTEXITCODE -eq 0) {
        foreach ($target in 'x86_64-linux-android', 'aarch64-linux-android') {
            if ($targets -contains $target) { "[OK] $target" }
            else { "[--] Cible Rust absente - $target" }
        }
    } else {
        '[?] Impossible de lire les cibles Rust installees'
    }
}

$whpx = Get-CimInstance Win32_OptionalFeature -Filter "Name='HypervisorPlatform'" -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty InstallState
switch ($whpx) {
    1       {
        $computer = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue
        if ($computer -and $computer.HypervisorPresent) {
            '[OK] WHPX active et hyperviseur charge'
        } else {
            '[?] WHPX active mais hyperviseur non detecte. Verifier emulator.exe -accel-check apres redemarrage.'
        }
    }
    2       { '[--] WHPX desactive dans Windows' }
    default { '[?] Etat de WHPX inconnu' }
}
