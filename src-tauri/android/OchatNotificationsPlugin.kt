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
import android.os.SystemClock
import android.provider.Settings
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke

private const val MESSAGES = "ochat.messages"
private const val SILENT = "ochat.silent"
private const val CONNECTION = "ochat.connection"
private const val CALLS = "ochat.calls"
private const val MESSAGE_ID = 410
private const val TEST_ID = 411
private const val CONNECTION_ID = 412
private const val CALL_ID = 413
private const val FRIEND_ID = 414
private const val BACKGROUND = "background"
private const val STOP = "app.ochat.mobile.STOP_CONNECTION_SERVICE"

private fun Context.manager() = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

internal fun Context.base(channel: String): Notification.Builder {
    val launch = Intent(this, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return Notification.Builder(this, channel)
        .setSmallIcon(android.R.drawable.stat_notify_chat)
        .setLocalOnly(true)
        .setVisibility(Notification.VISIBILITY_SECRET)
        .setContentIntent(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE))
}

private fun NotificationManager.channel(id: String, name: String, silent: Boolean) {
    val importance = when {
        silent -> NotificationManager.IMPORTANCE_LOW
        id == CALLS -> NotificationManager.IMPORTANCE_HIGH
        else -> NotificationManager.IMPORTANCE_DEFAULT
    }
    val channel = NotificationChannel(id, name, importance)
    if (silent) {
        channel.setSound(null, null)
        channel.enableVibration(false)
    }
    if (id == CONNECTION) channel.setShowBadge(false)
    createNotificationChannel(channel)
}

// Only after explicit opt-in and while an unlocked activity is available.
// No account credentials, network identifiers or message contents are passed
// to it. It keeps the existing Rust process running while Android allows it.
class OchatConnectionService : Service() {
    companion object {
        @Volatile var requested = false
    }

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null || intent.action == STOP || !requested) {
            if (intent?.action == STOP) {
                getSharedPreferences("ochat-alerts", Context.MODE_PRIVATE).edit()
                    .putBoolean(BACKGROUND, false).apply()
            }
            requested = false
            stopSelf()
            return START_NOT_STICKY
        }
        val french = intent.getBooleanExtra("french", false)
        val stop = Intent(this, OchatConnectionService::class.java).setAction(STOP)
        val action = Notification.Action.Builder(
            null, if (french) "Arrêter" else "Stop",
            PendingIntent.getService(this, 1, stop, PendingIntent.FLAG_IMMUTABLE)
        ).build()
        val notification = base(CONNECTION)
            .setContentTitle("Ochat")
            .setContentText(if (french) "Connexion en arrière-plan active" else "Background connection active")
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .addAction(action)
            .apply {
                if (Build.VERSION.SDK_INT >= 31) {
                    setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                }
            }
            .build()
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(CONNECTION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(CONNECTION_ID, notification)
            }
        } catch (_: RuntimeException) {
            requested = false
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        requested = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
}

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")
    ]
)
class OchatNotificationsPlugin(private val activity: Activity) : app.tauri.plugin.Plugin(activity) {
    private var token: String? = null
    private var visible = true
    private var french = false
    private data class Call(val id: String, val volume: Double, val alert: Boolean, val french: Boolean, val expires: Long)
    private var incoming: Call? = null
    private val manager get() = activity.manager()
    private val preferences get() = activity.getSharedPreferences("ochat-alerts", Context.MODE_PRIVATE)
    private val remembered get() = preferences.getBoolean(BACKGROUND, false)

    private fun allowed(): Boolean {
        val granted = if (Build.VERSION.SDK_INT >= 33) {
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            // Older versions have no system prompt, still require a deliberate opt-in.
            preferences.getBoolean("allowed", false)
        }
        return granted && manager.areNotificationsEnabled()
    }

    private fun active(invoke: Invoke): Boolean {
        if (token != null && token == invoke.getArgs().getString("token")) return true
        invoke.reject("Unlock your account first")
        return false
    }

    private fun channelAvailable(channel: String) =
        manager.getNotificationChannel(channel)?.importance != NotificationManager.IMPORTANCE_NONE

    private fun current(invoke: Invoke) {
        if (!active(invoke)) return
        invoke.resolveObject(mapOf(
            "allowed" to allowed(),
            "active" to OchatConnectionService.requested,
            "remembered" to remembered,
            "calls" to channelAvailable(CALLS),
            "messages" to channelAvailable(MESSAGES),
            "silent" to channelAvailable(SILENT),
            "connection" to channelAvailable(CONNECTION)
        ))
    }

    private fun stopConnection() {
        OchatConnectionService.requested = false
        activity.stopService(Intent(activity, OchatConnectionService::class.java))
    }

    private fun startConnection(): Boolean {
        if (token == null || !visible || activity.isFinishing || activity.isDestroyed ||
            !allowed() || !channelAvailable(CONNECTION)
        ) return false
        if (OchatConnectionService.requested) return true
        manager.channel(CONNECTION, if (french) "Connexion" else "Connection", true)
        val service = Intent(activity, OchatConnectionService::class.java).putExtra("french", french)
        return try {
            OchatConnectionService.requested = true
            activity.startForegroundService(service)
            true
        } catch (_: RuntimeException) {
            OchatConnectionService.requested = false
            false
        }
    }

    private fun clearMessages() {
        manager.cancel(MESSAGE_ID)
        manager.cancel(TEST_ID)
        manager.cancel(FRIEND_ID)
    }

    private fun clearSession() {
        token = null
        OchatCallService.stop(activity)
        stopConnection()
        clearMessages()
        incoming = null
        OchatRinger.stop()
        manager.cancel(CALL_ID)
    }

    override fun load(webView: WebView) {
        // A killed process may leave a previous notification behind.
        clearMessages()
        manager.cancel(CALL_ID)
    }

    override fun onDestroy(activity: AppCompatActivity) {
        clearSession()
    }

    override fun onResume(activity: AppCompatActivity) {
        visible = true
        // Resume reconciles unread counts and friend requests from the vault.
        // Leave the active conversation service and call controls intact.
        clearMessages()
        if (!allowed() || !channelAvailable(CONNECTION)) stopConnection()
        else if (remembered) startConnection()
        if (incoming != null) syncRing()
    }

    override fun onStop(activity: AppCompatActivity) {
        visible = false
        if (incoming != null) syncRing()
    }

    @Command
    fun beginSession(invoke: Invoke) {
        clearSession()
        token = invoke.getArgs().getString("token")
        french = invoke.getArgs().getBoolean("french")
        if (remembered) startConnection()
        invoke.resolveObject(true)
    }

    @Command
    fun endSession(invoke: Invoke) {
        clearSession()
        invoke.resolveObject(true)
    }

    @Command
    fun dismissMessages(invoke: Invoke) {
        clearMessages()
        invoke.resolveObject(true)
    }

    @Command
    fun ring(invoke: Invoke) {
        if (!active(invoke)) return
        val args = invoke.getArgs()
        incoming = if (args.isNull("call")) null else Call(
            args.getString("call"), args.getDouble("volume"), args.getBoolean("alert"),
            args.getBoolean("french"), SystemClock.elapsedRealtime() + 30_000L
        )
        syncRing()
        invoke.resolveObject(true)
    }

    @Command
    fun voiceSession(invoke: Invoke) {
        val args = invoke.parseArgs(OchatCallArgs::class.java)
        activity.runOnUiThread {
            if (!active(invoke)) return@runOnUiThread
            val id = args.session
            if (id == null) {
                OchatCallService.stop(activity)
                invoke.resolveObject(true)
            } else {
                invoke.resolveObject(visible && OchatCallService.start(activity, id, args))
            }
        }
    }

    private fun syncRing() {
        val call = incoming
        manager.cancel(CALL_ID)
        if (call == null || call.expires <= SystemClock.elapsedRealtime()) {
            incoming = null
            OchatRinger.stop()
            return
        }
        if (visible) {
            if (call.volume > 0) OchatRinger.start(activity, call.id, call.volume)
            else OchatRinger.stop()
            return
        }
        OchatRinger.stop()
        if (!call.alert || !allowed()) return
        val channel = if (call.volume > 0) CALLS else SILENT
        if (!channelAvailable(channel)) return
        val title = if (channel == CALLS) {
            if (call.french) "Appels" else "Calls"
        } else if (call.french) "Messages silencieux" else "Silent messages"
        manager.channel(channel, title, channel == SILENT)
        val notice = activity.base(channel)
            .setContentTitle("Ochat")
            .setContentText(if (call.french) "Appel entrant" else "Incoming call")
            .setCategory(Notification.CATEGORY_CALL)
            .setAutoCancel(true)
            .setTimeoutAfter((call.expires - SystemClock.elapsedRealtime()).coerceAtLeast(1L))
            .build()
        try {
            manager.notify(CALL_ID, notice)
        } catch (_: SecurityException) {
            // Permission may have been revoked while the app was backgrounded.
        }
    }

    @Command
    fun status(invoke: Invoke) = current(invoke)

    @Command
    fun requestAccess(invoke: Invoke) {
        if (!active(invoke)) return
        if (Build.VERSION.SDK_INT < 33) {
            preferences.edit().putBoolean("allowed", true).apply()
            current(invoke)
        } else if (allowed()) {
            current(invoke)
        } else {
            requestPermissionForAlias("notifications", invoke, "onNotificationPermission")
        }
    }

    @PermissionCallback
    private fun onNotificationPermission(invoke: Invoke) = current(invoke)

    @Command
    fun openSettings(invoke: Invoke) {
        if (!active(invoke)) return
        activity.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName))
        current(invoke)
    }

    @Command
    fun connection(invoke: Invoke) {
        if (!active(invoke)) return
        val args = invoke.getArgs()
        french = args.getBoolean("french")
        val enabled = args.getBoolean("enabled")
        if (!enabled) {
            stopConnection()
        } else if (!activity.hasWindowFocus() || !startConnection()) {
            invoke.reject("Background connection unavailable")
            return
        }
        preferences.edit().putBoolean(BACKGROUND, enabled).apply()
        current(invoke)
    }

    @Command
    fun test(invoke: Invoke) {
        if (!active(invoke)) return
        val french = invoke.getArgs().getBoolean("french")
        invoke.resolveObject(post(TEST_ID, "Ochat",
            if (french) "Ceci est une notification de test." else "This is a test notification.",
            true, french))
    }

    @Command
    fun message(invoke: Invoke) {
        if (!active(invoke)) return
        val args = invoke.getArgs()
        // WebView timers can freeze with a stale reading flag on backgrounding.
        if (visible && args.getBoolean("reading") && activity.hasWindowFocus()) {
            invoke.resolveObject(false)
            return
        }
        invoke.resolveObject(post(MESSAGE_ID, args.getString("title"), args.getString("body"),
            args.getBoolean("sound"), args.getBoolean("french")))
    }

    @Command
    fun friendRequest(invoke: Invoke) {
        if (!active(invoke)) return
        val args = invoke.getArgs()
        val fr = args.getBoolean("french")
        invoke.resolveObject(post(FRIEND_ID, "Ochat",
            if (fr) "Nouvelle demande d’ami" else "New friend request",
            args.getBoolean("sound"), fr))
    }

    private fun post(id: Int, title: String, body: String, sound: Boolean, french: Boolean): Boolean {
        val channel = if (sound) MESSAGES else SILENT
        if (!allowed() || !channelAvailable(channel)) return false
        val name = if (sound) "Messages" else if (french) "Messages silencieux" else "Silent messages"
        manager.channel(channel, name, !sound)
        val notification = activity.base(channel)
            .setContentTitle(title)
            .setContentText(body)
            .setCategory(if (id == FRIEND_ID) Notification.CATEGORY_SOCIAL else Notification.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setTimeoutAfter(5 * 60_000L)
            .build()
        return try {
            manager.notify(id, notification)
            true
        } catch (_: SecurityException) {
            false
        }
    }
}
