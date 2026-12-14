package app.ochat.mobile

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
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

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")
    ]
)
class OchatAudioPlugin(private val activity: Activity) : Plugin(activity) {
    private var stopped: Channel? = null
    private var visible = true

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

    // Permission prompts also pause the activity. onStop indicates that the
    // app has actually left the screen, even if its WebView timers are frozen.
    override fun onStop(activity: AppCompatActivity) {
        visible = false
        OchatRinger.stop()
        val listener = stopped
        stopped = null
        listener?.sendObject(true)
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
