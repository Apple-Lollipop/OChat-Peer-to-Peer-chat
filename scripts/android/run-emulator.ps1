#Requires -Version 5.1
# Install only the debug APK on a running, explicitly selected test emulator.
# This never wipes an AVD or clears an existing test profile.
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^emulator-[0-9]+$')]
    [string]$Serial
)
$ErrorActionPreference = 'Stop'
$sdk = $env:ANDROID_HOME
if (-not $sdk) { $sdk = $env:ANDROID_SDK_ROOT }
if (-not $sdk) { $sdk = "$env:LOCALAPPDATA\Android\Sdk" }
$adb = Join-Path $sdk 'platform-tools\adb.exe'
if (-not (Test-Path -LiteralPath $adb)) { throw 'Android SDK Platform-Tools missing.' }

$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$outputs = Join-Path $root 'src-tauri\gen\android\app\build\outputs\apk'
$debug = Get-Item -LiteralPath (Join-Path $outputs 'x86_64\debug\app-x86_64-debug.apk') -ErrorAction SilentlyContinue
if (-not $debug) { throw 'Build the test APK with npm run android:apk first.' }

function Invoke-OchatTestDevice {
    $result = & $adb -s $Serial @args
    if ($LASTEXITCODE -ne 0) { throw "ADB failed on $Serial. Check the emulator and adb devices." }
    return ($result -join "`n").Trim()
}
if ((Invoke-OchatTestDevice shell getprop sys.boot_completed) -ne '1') {
    throw 'Wait for Android to finish starting before installing the APK.'
}
if ((Invoke-OchatTestDevice shell getprop ro.product.cpu.abilist) -notmatch '(^|,)x86_64(,|$)') {
    throw 'An emulator with the x86_64 architecture is required.'
}
$package = 'app.ochat.mobile.debug'
Invoke-OchatTestDevice install -r -t $debug.FullName
$launch = Invoke-OchatTestDevice shell am start -W -n "$package/app.ochat.mobile.MainActivity"
if ($launch -match 'Status: timeout') {
    # Software emulation can take longer than ActivityManager's startup timer.
    # Require the actual foreground window, not just a still-live process.
    $deadline = (Get-Date).AddSeconds(90)
    do {
        Start-Sleep -Seconds 4
        $windows = Invoke-OchatTestDevice shell dumpsys window displays
        $focused = $windows -match 'mCurrentFocus=.*app\.ochat\.mobile\.debug/app\.ochat\.mobile\.MainActivity'
    } until ($focused -or (Get-Date) -ge $deadline)
    if (-not $focused) { throw "Ochat never reached the foreground. $launch" }
} elseif ($launch -notmatch 'Status: ok') {
    throw "Android did not confirm activity startup. $launch"
}
Start-Sleep -Seconds 3
$processId = Invoke-OchatTestDevice shell pidof $package
if (-not $processId) { throw 'Ochat stopped during startup.' }
"Ochat started on $Serial (PID $processId). Check the account screen in the emulator."
