package app.ochat.mobile

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.*
import android.util.Base64
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicReference

// Neither the projection token nor any capture file is exposed to the WebView.
// The Rust call owns one request and pulls at most one frame at a time.
@TauriPlugin
class OchatProjectionPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun chooseProjection(invoke: Invoke) {
        val request = invoke.getArgs().getString("request")
        activity.runOnUiThread {
            if (!OchatActivityResult.begin(invoke)) return@runOnUiThread
            if (!OchatProjectionService.pending.compareAndSet(null, request)) {
                OchatActivityResult.finish(invoke)
                invoke.reject("Screen chooser already open")
                return@runOnUiThread
            }
            try {
                val dialog = activity.getSystemService(MediaProjectionManager::class.java)
                    .createScreenCaptureIntent()
                startActivityForResult(invoke, dialog, "selected")
            } catch (_: Exception) {
                OchatActivityResult.finish(invoke)
                OchatProjectionService.clear(request)
                invoke.reject("Screen chooser unavailable")
            }
        }
    }

    @ActivityCallback
    private fun selected(invoke: Invoke, result: ActivityResult) {
        if (!OchatActivityResult.finish(invoke)) return
        val request = invoke.getArgs().getString("request")
        if (result.resultCode != Activity.RESULT_OK || result.data == null ||
            OchatProjectionService.pending.get() != request) {
            OchatProjectionService.clear(request)
            invoke.reject("Screen sharing cancelled")
            return
        }
        try {
            val intent = Intent(activity, OchatProjectionService::class.java)
                .putExtra("request", request)
                .putExtra("height", invoke.getArgs().getInt("height"))
                .putExtra("quality", invoke.getArgs().getString("quality"))
                .putExtra("grant", result.data)
            activity.startForegroundService(intent)
            invoke.resolve()
        } catch (_: Exception) {
            OchatProjectionService.clear(request)
            invoke.reject("Screen sharing unavailable")
        }
    }

    @Command
    fun projectionFrame(invoke: Invoke) {
        val request = invoke.getArgs().getString("request")
        val service = OchatProjectionService.running
        when {
            OchatProjectionService.pending.get() != request -> invoke.reject("Screen sharing ended")
            service == null -> invoke.resolve()
            else -> service.frame(invoke, request)
        }
    }

    @Command
    fun stopProjection(invoke: Invoke) {
        val request = invoke.getArgs().getString("request")
        activity.runOnUiThread {
            OchatProjectionService.clear(request)
            OchatProjectionService.running?.stop(request)
            invoke.resolve()
        }
    }
}

class OchatProjectionService : Service() {
    companion object {
        val pending = AtomicReference<String?>(null)
        @Volatile var running: OchatProjectionService? = null
        fun clear(request: String) {
            val value = pending.get()
            if (value == request) pending.compareAndSet(value, null)
        }
    }

    private var request = ""
    private var quality = 62
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private val worker = HandlerThread("OchatProjection").apply { start() }
    private val frames = Handler(worker.looper)
    private val main = Handler(Looper.getMainLooper())
    private val callback = object : MediaProjection.Callback() {
        override fun onStop() = stop(request)
    }

    override fun onBind(intent: Intent?) = null

    @Suppress("DEPRECATION")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") {
            stop(intent.getStringExtra("request") ?: "")
            return START_NOT_STICKY
        }
        val id = intent?.getStringExtra("request")
        if (id == null || pending.get() != id || projection != null) {
            if (projection == null) stopSelf()
            return START_NOT_STICKY
        }
        request = id
        quality = when (intent.getStringExtra("quality")) {
            "economy" -> 42
            "detail" -> 80
            else -> 62
        }
        try {
            val french = resources.configuration.locales[0].language == "fr"
            val title = if (french) "Partage d’écran Ochat" else "Ochat screen sharing"
            val channel = "ochat.projection"
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(channel, title, NotificationManager.IMPORTANCE_LOW))
            val stop = Intent(this, OchatProjectionService::class.java)
                .setAction("stop").putExtra("request", id)
            val action = PendingIntent.getService(this, 0, stop,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val notification = Notification.Builder(this, channel).setSmallIcon(applicationInfo.icon)
                .setContentTitle(title).setOngoing(true)
                .addAction(android.R.drawable.ic_media_pause, if (french) "Arrêter" else "Stop", action)
                .build()
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(7812, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
            } else startForeground(7812, notification)
            val grant = requireNotNull(intent.getParcelableExtra<Intent>("grant"))
            val capture = requireNotNull(getSystemService(MediaProjectionManager::class.java)
                .getMediaProjection(Activity.RESULT_OK, grant))
            projection = capture
            capture.registerCallback(callback, main)
            val metrics = resources.displayMetrics
            val height = intent.getIntExtra("height", 540).coerceIn(360, 720)
            val width = (metrics.widthPixels.toLong() * height / metrics.heightPixels.coerceAtLeast(1))
                .toInt().coerceIn(2, 1280) / 2 * 2
            val images = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
            reader = images
            display = requireNotNull(capture.createVirtualDisplay("Ochat", width, height,
                metrics.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                images.surface, null, main))
            running = this
        } catch (_: Exception) {
            stop(id)
        }
        return START_NOT_STICKY
    }

    fun frame(invoke: Invoke, id: String) {
        if (!frames.post {
            try {
                check(request == id && pending.get() == id)
                val image = reader?.acquireLatestImage()
                if (image == null) {
                    invoke.resolve()
                    return@post
                }
                image.use {
                    val plane = it.planes[0]
                    val stride = plane.rowStride / plane.pixelStride
                    val padded = Bitmap.createBitmap(stride, it.height, Bitmap.Config.ARGB_8888)
                    padded.copyPixelsFromBuffer(plane.buffer)
                    val bitmap = Bitmap.createBitmap(padded, 0, 0, it.width, it.height)
                    if (bitmap !== padded) padded.recycle()
                    val bytes = ByteArrayOutputStream()
                    try {
                        var q = quality
                        do {
                            bytes.reset()
                            check(bitmap.compress(Bitmap.CompressFormat.JPEG, q, bytes))
                            q -= 12
                        } while (bytes.size() > 512 * 1024 && q > 12)
                    } finally {
                        bitmap.recycle()
                    }
                    check(pending.get() == id && bytes.size() <= 512 * 1024)
                    invoke.resolve(JSObject().apply {
                        put("width", it.width)
                        put("height", it.height)
                        put("data", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP))
                    })
                }
            } catch (_: Exception) {
                invoke.reject("Screen capture stopped")
            }
        }) invoke.reject("Screen capture stopped")
    }

    fun stop(id: String) {
        if (id != request) return
        clear(id)
        if (running === this) running = null
        display?.release()
        display = null
        projection?.unregisterCallback(callback)
        projection?.stop()
        projection = null
        val previous = reader
        reader = null
        frames.post { previous?.close() }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        stop(request)
        worker.quitSafely()
        super.onDestroy()
    }
}
