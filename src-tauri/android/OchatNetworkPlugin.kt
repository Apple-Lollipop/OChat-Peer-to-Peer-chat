package app.ochat.mobile

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.ACCESS_LOCAL_NETWORK], alias = "lan")
    ]
)
class OchatNetworkPlugin(private val activity: Activity) : Plugin(activity) {
    private fun available(): Boolean =
        Build.VERSION.SDK_INT < 37 ||
            activity.checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) ==
                PackageManager.PERMISSION_GRANTED

    @Command
    fun localStatus(invoke: Invoke) {
        invoke.resolveObject(available())
    }

    @Command
    fun requestLocalAccess(invoke: Invoke) {
        if (available()) localStatus(invoke)
        else requestPermissionForAlias("lan", invoke, "onLocalPermission")
    }

    @PermissionCallback
    private fun onLocalPermission(invoke: Invoke) {
        localStatus(invoke)
    }
}
