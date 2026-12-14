package top.cpjinan.fdunav

import android.webkit.CookieManager
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise

class FduNavModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("FduNav")
        AsyncFunction("start") { input: String, promise: Promise ->
            val context = requireNotNull(appContext.reactContext).applicationContext
            RuntimeConnection.start(context, input, promise)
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
