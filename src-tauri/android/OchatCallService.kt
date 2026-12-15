package app.ochat.mobile

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Channel
import java.util.UUID

@InvokeArg
class OchatCallArgs {
    lateinit var token: String
    var session: String? = null
    var french: Boolean = false
    lateinit var hangup: Channel
}

// Keep microphone use separate from idle P2P connectivity. The user starts
// a call while the activity is visible and the Rust engine owns the audio.
// The Android notification and intent contain no account, peer or room ID.
class OchatCallService : Service() {
    private class Lease(val session: String, val hangup: Channel, val french: Boolean) {
        val action = "app.ochat.mobile.HANG_UP." + UUID.randomUUID()
    }

    companion object {
        private const val CHANNEL = "ochat.voice"
        private const val NOTIFICATION = 415
        @Volatile private var lease: Lease? = null
        val requested: Boolean get() = lease != null

        fun start(activity: Activity, session: String, args: OchatCallArgs): Boolean {
            if (lease?.session == session) return true
            if (activity.isFinishing || activity.isDestroyed ||
                activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
            ) return false
            lease = Lease(session, args.hangup, args.french)
            return try {
                activity.startForegroundService(Intent(activity, OchatCallService::class.java))
                true
            } catch (_: RuntimeException) {
                stop(activity)
                false
            }
        }

        fun stop(context: Context) {
            lease = null
            context.stopService(Intent(context, OchatCallService::class.java))
        }
    }

    private var running: Lease? = null

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val current = lease
        if (intent == null || current == null) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (intent.action != null) {
            // A stale button from a previous call cannot end a newer one.
            if (intent.action == current.action) {
                stop(this)
                current.hangup.sendObject(current.session)
            }
            return START_NOT_STICKY
        }
        running = current
        try {
            val label = if (current.french) "Appel vocal en cours" else "Voice call in progress"
            val channel = NotificationChannel(CHANNEL, label, NotificationManager.IMPORTANCE_LOW)
            channel.setShowBadge(false)
            channel.setSound(null, null)
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
            val end = Intent(this, OchatCallService::class.java).setAction(current.action)
            val button = Notification.Action.Builder(
                null, if (current.french) "Raccrocher" else "Hang up",
                PendingIntent.getService(this, 0, end, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT)
            ).build()
            val notice = base(CHANNEL)
                .setContentTitle("Ochat")
                .setContentText(label)
                .setOngoing(true)
                .setCategory(Notification.CATEGORY_CALL)
                .addAction(button)
                .apply {
                    if (Build.VERSION.SDK_INT >= 31) {
                        setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                    }
                }.build()
            if (Build.VERSION.SDK_INT >= 30) {
                startForeground(NOTIFICATION, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTIFICATION, notice)
            }
        } catch (_: RuntimeException) {
            // Android can revoke the grant between the request and promotion.
            stopSelf(startId)
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        val current = running
        if (current != null && lease === current) {
            lease = null
            current.hangup.sendObject(current.session)
        }
        running = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
}
