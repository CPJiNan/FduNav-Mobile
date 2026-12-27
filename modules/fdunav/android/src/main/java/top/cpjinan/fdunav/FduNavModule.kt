package top.cpjinan.fdunav

import android.app.AlertDialog
import android.net.Uri
import android.provider.DocumentsContract
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.widget.EditText
import java.io.File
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
        AsyncFunction("saveName") { data: Map<String, String>, promise: Promise ->
            val activity = requireNotNull(appContext.currentActivity)
            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) {
                    promise.resolve(null)
                    return@runOnUiThread
                }
                val input = EditText(activity).apply {
                    setSingleLine()
                    val name = data.getValue("suggestedName")
                    setText(name)
                    setSelection(0, name.lastIndexOf('.').coerceAtLeast(0))
                }
                AlertDialog.Builder(activity)
                    .setTitle(data.getValue("title"))
                    .setMessage(data.getValue("message"))
                    .setView(input)
                    .setNegativeButton(android.R.string.cancel) { _, _ -> promise.resolve(null) }
                    .setOnCancelListener { promise.resolve(null) }
                    .setPositiveButton(data.getValue("buttonLabel")) { _, _ -> promise.resolve(input.text.toString()) }
                    .show()
            }
        }
        AsyncFunction("saveFile") { data: Map<String, String> ->
            val resolver = requireNotNull(appContext.reactContext).contentResolver
            val tree = Uri.parse(data.getValue("folder"))
            val id = DocumentsContract.getTreeDocumentId(tree)
            val parent = DocumentsContract.buildDocumentUriUsingTree(tree, id)
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, id)
            val name = data.getValue("name")
            val column = arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val exists = requireNotNull(resolver.query(children, column, null, null, null)).use { cursor ->
                var found = false
                while (!found && cursor.moveToNext()) found = cursor.getString(0) == name
                found
            }
            if (exists) return@AsyncFunction false
            val target = requireNotNull(DocumentsContract.createDocument(resolver, parent, data.getValue("type"), name))
            var complete = false
            try {
                val matches = requireNotNull(resolver.query(target, column, null, null, null)).use {
                    it.moveToFirst() && it.getString(0) == name
                }
                if (!matches) return@AsyncFunction false
                File(data.getValue("path")).inputStream().use { source ->
                    requireNotNull(resolver.openOutputStream(target)).use { output -> source.copyTo(output) }
                }
                complete = true
                true
            } finally {
                if (!complete) DocumentsContract.deleteDocument(resolver, target)
            }
        }
        AsyncFunction("seed") { list: List<Map<String,String>>, origins: List<String>, promise: Promise ->
            Handler(Looper.getMainLooper()).post {
                origins.forEach { WebStorage.getInstance().deleteOrigin(it) }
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
