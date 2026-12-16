package app.ochat.mobile

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class OchatMicrophoneArgs {
    lateinit var stopped: Channel
}

@InvokeArg
class OchatAudioRouteArgs {
    lateinit var owner: String
    lateinit var changed: Channel
    var speaker: Boolean = false
    var automatic: Boolean = false
    var release: Boolean = false
}

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")
    ]
)
class OchatAudioPlugin(private val activity: Activity) : Plugin(activity) {
    private var stopped: Channel? = null
    private var visible = true
    private val audio by lazy { activity.getSystemService(AudioManager::class.java)!! }
    private var routeOwner: String? = null
    private var feedback: Channel? = null
    private var selectedDevice: Int? = null
    private var selected = false
    private var managedMode = false
    private var priorSpeaker = false

    private fun external(device: AudioDeviceInfo): Boolean =
        device.isSink && when (device.type) {
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_HEARING_AID, AudioDeviceInfo.TYPE_BLE_HEADSET -> true
            else -> false
        }

    // AudioDeviceCallback includes devices present at registration. Do not
    // treat the initial inventory as a new user gesture.
    private var devices = emptySet<Int>()
    private val changes = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) {
            if (routeOwner == null) return
            if (added.any { it.id !in devices && external(it) }) {
                runCatching { feedback?.sendObject(selectRoute(false, true)) }
            }
            devices = devices + added.map { it.id }
        }
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
            devices = devices - removed.map { it.id }.toSet()
            if (routeOwner == null || removed.none { it.id == selectedDevice }) return
            if (routeOwner == "note") {
                feedback?.sendObject("disconnected")
                clearRoute()
            } else {
                // Prefer private listening after a headset is unplugged.
                val output = runCatching { selectRoute(false, true) }.getOrDefault("system")
                feedback?.sendObject(output)
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun selectRoute(speaker: Boolean, automatic: Boolean): String {
        // Plain media playback already follows wired and A2DP devices. A
        // default note should not narrow the Bluetooth stream to a call profile.
        if (routeOwner == "note" && automatic && !selected) {
            val accessory = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull(::external)
            selectedDevice = accessory?.id
            return if (accessory != null) "headset" else "speaker"
        }
        if (!managedMode && audio.mode == AudioManager.MODE_NORMAL) {
            audio.mode = AudioManager.MODE_IN_COMMUNICATION
            managedMode = true
        }
        val modern = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
        val available = if (modern) audio.availableCommunicationDevices
            else audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()
        val headset = available.firstOrNull(::external)
        val preferHeadset = headset != null && (!speaker || automatic)
        val target = when {
            preferHeadset -> headset
            speaker -> available.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            else -> available.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
        } ?: error("No compatible audio output")
        if (modern) {
            check(audio.setCommunicationDevice(target))
        } else {
            audio.isSpeakerphoneOn = target.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
        }
        selected = true
        selectedDevice = target.id
        return outputName(target)
    }

    private fun outputName(device: AudioDeviceInfo?): String = when (device?.type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "receiver"
        else -> if (device != null && external(device)) "headset" else "system"
    }

    // A reloaded WebView must never change the listener's chosen output.
    @Command
    @Suppress("DEPRECATION")
    fun currentAudioOutput(invoke: Invoke) {
        activity.runOnUiThread {
            val output = runCatching {
                when {
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> outputName(audio.communicationDevice)
                    audio.isSpeakerphoneOn -> "speaker"
                    else -> outputName(audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
                        .firstOrNull { it.id == selectedDevice })
                }
            }.getOrDefault("system")
            invoke.resolveObject(output)
        }
    }

    @Suppress("DEPRECATION")
    private fun clearRoute() {
        if (routeOwner == null) return
        routeOwner = null
        feedback = null
        selectedDevice = null
        runCatching { audio.unregisterAudioDeviceCallback(changes) }
        if (selected) runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice()
            else audio.isSpeakerphoneOn = priorSpeaker
        }
        selected = false
        if (managedMode) runCatching { audio.mode = AudioManager.MODE_NORMAL }
        managedMode = false
    }

    @Command
    fun releaseAudioRoute(invoke: Invoke) {
        activity.runOnUiThread {
            clearRoute()
            invoke.resolveObject(true)
        }
    }

    @Command
    @Suppress("DEPRECATION")
    fun setAudioRoute(invoke: Invoke) {
        val args = invoke.parseArgs(OchatAudioRouteArgs::class.java)
        activity.runOnUiThread {
            if (args.release) {
                if (args.owner == routeOwner) clearRoute()
                invoke.resolveObject("system")
                return@runOnUiThread
            }
            try {
                val ongoing = args.owner != "note" && OchatCallService.requested
                check((visible || ongoing) && !activity.isFinishing && !activity.isDestroyed)
                if (routeOwner != args.owner) {
                    clearRoute()
                    check(audio.mode != AudioManager.MODE_IN_CALL)
                    routeOwner = args.owner
                    feedback = args.changed
                    priorSpeaker = audio.isSpeakerphoneOn
                    devices = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).map { it.id }.toSet()
                    audio.registerAudioDeviceCallback(changes, Handler(Looper.getMainLooper()))
                }
                invoke.resolveObject(selectRoute(args.speaker, args.automatic))
            } catch (_: Exception) {
                if (!selected) clearRoute()
                invoke.reject("Audio output unavailable")
            }
        }
    }

    private fun granted(): Boolean =
        activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED

    private fun focused(): Boolean =
        visible && !activity.isFinishing && !activity.isDestroyed && activity.hasWindowFocus()

    @Command
    fun audioFocused(invoke: Invoke) {
        activity.runOnUiThread { invoke.resolveObject(focused() && granted()) }
    }

    @Command
    fun requestMicrophone(invoke: Invoke) {
        val args = invoke.parseArgs(OchatMicrophoneArgs::class.java)
        activity.runOnUiThread {
            if (!focused()) {
                invoke.resolveObject(false)
                return@runOnUiThread
            }
            stopped = args.stopped
            if (granted()) invoke.resolveObject(true)
            else requestPermissionForAlias("microphone", invoke, "onMicrophonePermission")
        }
    }

    @PermissionCallback
    private fun onMicrophonePermission(invoke: Invoke) {
        invoke.resolveObject(visible && stopped != null && granted())
    }

    override fun onResume(activity: AppCompatActivity) {
        visible = true
    }

    // Permission prompts also pause the activity. When it actually leaves the
    // screen only a native call has permission to continue using the microphone.
    override fun onStop(activity: AppCompatActivity) {
        visible = false
        OchatRinger.stop()
        val keepCall = OchatCallService.requested && granted()
        if (!keepCall || routeOwner == "note") clearRoute()
        val listener = stopped
        if (!keepCall) stopped = null
        listener?.sendObject(!keepCall)
    }

    override fun onDestroy(activity: AppCompatActivity) {
        clearRoute()
        OchatRinger.stop()
        stopped?.sendObject(true)
        stopped = null
    }
}

// Keep incoming calls on the system ringtone route, separate from the
// full-duplex AAudio stream. Opening a ringtone never opens the microphone.
internal object OchatRinger {
    private val main = Handler(Looper.getMainLooper())
    private var current: String? = null
    private var player: MediaPlayer? = null
    private val timeout = Runnable { clear() }

    private fun clear() {
        main.removeCallbacks(timeout)
        current = null
        player?.release()
        player = null
    }

    fun stop() {
        if (Looper.myLooper() == main.looper) clear() else main.post { clear() }
    }

    fun start(activity: Activity, callId: String, volume: Double) {
        activity.runOnUiThread {
            if (current == callId) return@runOnUiThread
            clear()
            val audio = activity.getSystemService(AudioManager::class.java)
            if (volume <= 0 || !volume.isFinite() || activity.isFinishing || activity.isDestroyed ||
                !activity.hasWindowFocus() || audio?.ringerMode != AudioManager.RINGER_MODE_NORMAL
            ) return@runOnUiThread
            try {
                val sound = MediaPlayer()
                current = callId
                player = sound
                sound.setAudioAttributes(AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                sound.setDataSource(activity, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
                sound.setOnErrorListener { failed, _, _ ->
                    if (player === failed) clear()
                    true
                }
                sound.setOnPreparedListener { ready ->
                    if (player === ready) {
                        val gain = volume.coerceIn(0.0, 1.0).toFloat()
                        ready.setVolume(gain, gain)
                        ready.isLooping = true
                        ready.start()
                    }
                }
                sound.prepareAsync()
                main.postDelayed(timeout, 30_000)
            } catch (_: Exception) {
                // The selected ringtone may not be readable. Keep the call UI usable.
                clear()
            }
        }
    }
}
