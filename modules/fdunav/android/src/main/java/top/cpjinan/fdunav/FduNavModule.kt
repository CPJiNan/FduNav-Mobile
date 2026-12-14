package top.cpjinan.fdunav

import android.webkit.CookieManager
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

class FduNavModule : Module() {
    companion object {
        private val started = AtomicBoolean()
        init { System.loadLibrary("fdunav") }
    }

    private external fun boot(script: String, config: String, home: String, cache: String): Int

    override fun definition() = ModuleDefinition {
        Name("FduNav")
        AsyncFunction("start") { input: String ->
            val context = requireNotNull(appContext.reactContext)
            val home = File(context.noBackupFilesDir, "FduNav").apply { mkdirs() }
            val ready = File(home,"ready")
            if (started.compareAndSet(false,true)) {
                ready.delete()
                val script = File(home,"runtime.cjs")
                context.assets.open("runtime.cjs").use { src -> script.outputStream().use { src.copyTo(it) } }
                val config = File(home,"config")
                config.writeText(JSONObject(input).put("home",home.absolutePath).put("ready",ready.absolutePath).toString())
                Thread(null, Runnable {
                    boot(script.absolutePath,config.absolutePath,home.absolutePath,context.cacheDir.absolutePath)
                }, "FduNav", 8388608L).start()
            }
            var retries = 600
            while (!ready.exists() && retries-- > 0) Thread.sleep(50)
            ready.readText()
        }
        AsyncFunction("seed") { list: List<Map<String,String>>, promise: Promise ->
            Handler(Looper.getMainLooper()).post {
                val store = CookieManager.getInstance()
                store.removeAllCookies {
                    fun next(i: Int) {
                        if (i == list.size) { promise.resolve(true); return }
                        val item = list[i]
                        store.setCookie(item.getValue("url"),item.getValue("cookie")) { next(i+1) }
                    }
                    next(0)
                }
            }
        }
        AsyncFunction("readCookies") { urls: List<String> ->
            val store = CookieManager.getInstance()
            urls.flatMap { url ->
                store.getCookie(url).orEmpty().split("; ").mapNotNull {
                    val parts = it.split("=",limit=2)
                    if (parts.size != 2) null else mapOf("url" to url, "name" to parts[0],"value" to parts[1],"secure" to true)
                }
            }
        }
    }
}
