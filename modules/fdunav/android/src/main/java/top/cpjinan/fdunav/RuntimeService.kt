package top.cpjinan.fdunav

import android.app.Service
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.Process
import android.util.Log
import java.io.File
import org.json.JSONObject

class RuntimeService : Service() {
    private external fun boot(script: String, config: String, home: String, cache: String): Int

    private val main = Handler(Looper.getMainLooper())
    private var client: Messenger? = null
    private var started = false
    private val binder = Messenger(Handler(Looper.getMainLooper()) { request ->
        val input = request.data.getString("input")
        if (request.sendingUid == Process.myUid() && request.arg1 != Process.myPid() && input != null && !started) {
            started = true
            client = request.replyTo
            launch(input)
        }
        true
    })

    override fun onBind(intent: Intent): IBinder = binder.binder

    private fun launch(input: String) {
        val home = File(noBackupFilesDir, "FduNav")
        val ready = File(home, "ready")
        val config = File(home, "config")
        Thread(null, Runnable {
            try {
                System.loadLibrary("node")
                System.loadLibrary("fdunav")
                home.mkdirs()
                if (ready.exists()) check(ready.delete())
                val script = File(home, "runtime.cjs")
                val payload = File(home, "runtime.bin")
                val bootstrap = assets.open("runtime.cjs").use { it.readBytes() }
                if (!payload.isFile || script.length() != bootstrap.size.toLong() ||
                    !script.readBytes().contentEquals(bootstrap)) {
                    if (script.exists()) check(script.delete())
                    assets.open("runtime.bin").use { src -> payload.outputStream().use { src.copyTo(it) } }
                    script.writeBytes(bootstrap)
                }
                config.writeText(JSONObject(input).put("home", home.absolutePath).put("ready", ready.absolutePath).toString())
                main.post { checkReady(ready) }
                val status = boot(script.absolutePath, config.absolutePath, home.absolutePath, cacheDir.absolutePath)
                main.post {
                    if (ready.isFile) checkReady(ready)
                    else finish("failure", "exit-$status")
                }
            } catch (error: Throwable) {
                Log.e("FduNav", "Runtime startup failed", error)
                main.post { finish("failure", error.javaClass.simpleName) }
            } finally {
                config.delete()
            }
        }, "FduNav", 8388608L).start()
    }

    private fun checkReady(ready: File) {
        if (client == null) return
        if (!ready.isFile) {
            main.postDelayed({ checkReady(ready) }, 50)
            return
        }
        try {
            val value = ready.readText()
            val status = JSONObject(value)
            if (status.has("failure")) {
                finish("failure", status.getString("failure"))
                return
            }
            status.getString("origin")
            finish("ready", value)
        } catch (error: Exception) {
            finish("failure", error.javaClass.simpleName)
        }
    }

    private fun finish(key: String, value: String) {
        val receiver = client ?: return
        client = null
        val result = Message.obtain()
        result.data = Bundle().apply { putString(key, value) }
        runCatching { receiver.send(result) }
    }

    override fun onDestroy() {
        super.onDestroy()
        if (started) Process.killProcess(Process.myPid())
    }
}
