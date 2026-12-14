package app.ochat.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

// Tauri has one activity-result callback for the entire app. Keep ownership
// until Android replies, even if the initiating Rust future was cancelled.
internal object OchatActivityResult {
    private val pending = AtomicReference<Invoke?>(null)

    fun begin(invoke: Invoke): Boolean {
        if (pending.compareAndSet(null, invoke)) return true
        invoke.reject("Finish the open Android dialog first")
        return false
    }

    fun finish(invoke: Invoke): Boolean = pending.compareAndSet(invoke, null)
}

// Only the internal Rust plugin handle can call these commands. Android grants
// access to one document at a time. No persistent URI grant is retained.
@TauriPlugin
class OchatDocumentsPlugin(private val activity: Activity) : Plugin(activity) {
    // The operating system may alias a user's app directory (e.g. /data/user/0).
    // Resolve that root once. Reject links below it when opening a staged file.
    private val cache = File(activity.cacheDir.canonicalFile, "ochat-documents")
    private val resolver get() = activity.contentResolver
    private val backupRead = AtomicReference<String?>(null)

    companion object {
        private val session = Regex("[A-Za-z0-9]{16}")
        private val started = AtomicBoolean()
        private const val MAX_BYTES = 2L * 1024 * 1024 * 1024
        private const val BLOCK = 64 * 1024
        private const val NO_SPACE = "Not enough free space for this backup. Free up space and try again."
    }

    init {
        // A killed process cannot run Rust's TempDir destructors.
        if (started.compareAndSet(false, true)) {
            cache.listFiles()?.filter { it.name.matches(session) && it.canonicalFile == it.absoluteFile }
                ?.forEach { it.deleteRecursively() }
        }
    }

    private fun stage(invoke: Invoke): File {
        val token = invoke.getArgs().getString("token")
        require(token.matches(session))
        val dir = File(cache, token)
        require(dir.isDirectory && dir.canonicalFile == dir.absoluteFile)
        val item = File(dir, "item")
        require(item.canonicalFile == item.absoluteFile)
        return item
    }

    private fun launch(invoke: Invoke, intent: Intent, callback: String) {
        activity.runOnUiThread {
            if (!OchatActivityResult.begin(invoke)) return@runOnUiThread
            try {
                check(!activity.isFinishing && !activity.isDestroyed)
                startActivityForResult(invoke, intent.addCategory(Intent.CATEGORY_OPENABLE), callback)
            } catch (_: Exception) {
                OchatActivityResult.finish(invoke)
                invoke.reject("Could not open the Android document picker")
            }
        }
    }

    @Command
    fun pickDocument(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
        val args = invoke.getArgs()
        intent.type = args.getString("mime")
        if (args.getBoolean("backup")) backupRead.set(args.getString("revision"))
        launch(invoke, intent, "picked")
    }

    @Command
    fun cancelBackupRead(invoke: Invoke) {
        val current = backupRead.get()
        if (current == invoke.getArgs().getString("revision")) backupRead.compareAndSet(current, null)
        invoke.resolve()
    }

    private fun selected(invoke: Invoke, result: ActivityResult): Uri? {
        if (!OchatActivityResult.finish(invoke)) return null
        val uri = result.data?.data
        when {
            result.resultCode == Activity.RESULT_CANCELED -> invoke.resolve()
            result.resultCode != Activity.RESULT_OK || uri?.scheme != ContentResolver.SCHEME_CONTENT ->
                invoke.reject("Choose an Android document provider")
            else -> return uri
        }
        return null
    }

    private class TooLarge : IOException()
    private class DiskFull : IOException()
    private class Cancelled : IOException()

    // Providers may return a pipe instead of a regular file. Only compare
    // capacity against the filesystem actually backing a local destination.
    private fun checkSpace(output: OutputStream, bytes: Long) {
        if (bytes <= 0 || output !is FileOutputStream) return
        val stats = try {
            if (!OsConstants.S_ISREG(Os.fstat(output.fd).st_mode)) return
            Os.fstatvfs(output.fd)
        } catch (_: ErrnoException) {
            return
        }
        val unit = stats.f_frsize
        if (unit > 0 && stats.f_bavail < (bytes - 1) / unit + 1) throw DiskFull()
    }

    private fun storageError(e: Exception, fallback: String): String {
        val full = generateSequence<Throwable>(e) { it.cause }.take(8).any {
            it is DiskFull || it is ErrnoException &&
                (it.errno == OsConstants.ENOSPC || it.errno == OsConstants.EDQUOT)
        }
        return if (full) NO_SPACE else fallback
    }

    @ActivityCallback
    private fun picked(invoke: Invoke, result: ActivityResult) {
        val uri = selected(invoke, result) ?: return
        Thread {
            val args = invoke.getArgs()
            val backup = args.getBoolean("backup")
            val revision = args.getString("revision")
            try {
                val limit = if (backup) null else args.getLong("limit").also { require(it in 1L..MAX_BYTES) }
                var announced = -1L
                var name = "document"
                val fields = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
                resolver.query(uri, fields, null, null, null)?.use { rows ->
                    if (rows.moveToFirst()) {
                        val display = rows.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        val size = rows.getColumnIndex(OpenableColumns.SIZE)
                        if (display >= 0 && !rows.isNull(display)) name = rows.getString(display)
                        if (size >= 0 && !rows.isNull(size)) announced = rows.getLong(size)
                        if (limit != null && announced > limit) throw TooLarge()
                    }
                }
                // A provider can omit or misreport SIZE. Check the actual stream.
                val item = stage(invoke)
                check(item.createNewFile())
                requireNotNull(resolver.openInputStream(uri)).use { input ->
                    item.outputStream().use { output ->
                        if (backup) checkSpace(output, announced)
                        val buffer = ByteArray(BLOCK)
                        var total = 0L
                        var nextCheck = 0L
                        while (true) {
                            if (backup && revision != backupRead.get()) throw Cancelled()
                            val n = input.read(buffer)
                            if (n < 0) break
                            if (n == 0) throw IOException()
                            if (limit != null && n > limit - total) throw TooLarge()
                            if (backup && total >= nextCheck) {
                                checkSpace(output, n.toLong())
                                nextCheck = total + 4L * 1024 * 1024
                            }
                            total += n
                            output.write(buffer, 0, n)
                        }
                        if (backup) output.fd.sync()
                    }
                }
                // The provider's display name is never used as a path here.
                invoke.resolveObject(name.take(256))
            } catch (_: Cancelled) {
                invoke.resolve()
            } catch (_: TooLarge) {
                invoke.reject("The selected document is too large")
            } catch (e: Exception) {
                invoke.reject(if (backup) storageError(e, "Could not read the backup. Check access and free space.")
                    else "Could not read the selected document. Check access and free space.")
            } finally {
                val current = backupRead.get()
                if (backup && current == revision) backupRead.compareAndSet(current, null)
            }
        }.start()
    }

    @Command
    fun confirmSend(invoke: Invoke) {
        val args = invoke.getArgs()
        val french = args.getBoolean("french")
        activity.runOnUiThread {
            try {
                check(!activity.isFinishing && !activity.isDestroyed)
                AlertDialog.Builder(activity)
                    .setTitle(if (french) "Envoyer un fichier" else "Send a file")
                    .setMessage(args.getString("message"))
                    .setPositiveButton(if (french) "Envoyer" else "Send") { _, _ -> invoke.resolveObject(true) }
                    .setNegativeButton(android.R.string.cancel) { _, _ -> invoke.resolveObject(false) }
                    .setOnCancelListener { invoke.resolveObject(false) }
                    .show()
            } catch (_: Exception) {
                invoke.reject("Could not confirm the document")
            }
        }
    }

    @Command
    fun createDocument(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
        intent.type = "application/octet-stream"
        intent.putExtra(Intent.EXTRA_TITLE, invoke.getArgs().getString("name"))
        launch(invoke, intent, "created")
    }

    @ActivityCallback
    private fun created(invoke: Invoke, result: ActivityResult) {
        val uri = selected(invoke, result) ?: return
        invoke.resolveObject(uri.toString())
    }

    @Command
    fun writeDocument(invoke: Invoke) {
        Thread {
            val backup = invoke.getArgs().getBoolean("backup")
            try {
                val uri = Uri.parse(invoke.getArgs().getString("uri"))
                require(uri.scheme == ContentResolver.SCHEME_CONTENT)
                val source = stage(invoke)
                val bytes = source.length()
                check(source.isFile && (if (backup) bytes > 0 else bytes <= MAX_BYTES))
                // CREATE_DOCUMENT is a new document. Reject a provider returning
                // an existing, non-empty one rather than truncating it.
                resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { rows ->
                    val size = rows.getColumnIndex(OpenableColumns.SIZE)
                    if (rows.moveToFirst() && size >= 0 && !rows.isNull(size)) check(rows.getLong(size) <= 0)
                }
                source.inputStream().use { input ->
                    requireNotNull(resolver.openOutputStream(uri, "w")).use { output ->
                        if (backup) checkSpace(output, bytes)
                        check(input.copyTo(output, BLOCK) == bytes)
                    }
                }
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject(if (backup) storageError(e, "Could not save the backup. Check access and free space.")
                    else "Could not save the document. Check access and free space.")
            }
        }.start()
    }
}
