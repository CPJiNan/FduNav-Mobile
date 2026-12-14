package top.cpjinan.fdunav

import android.app.ActivityManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.Process
import android.util.Log
import expo.modules.kotlin.Promise

internal class RuntimeConnection private constructor(private val context: Context, private var input: String) : ServiceConnection {
    companion object {
        private val main = Handler(Looper.getMainLooper())
        private var current: RuntimeConnection? = null

        fun start(context: Context, input: String, promise: Promise) {
            main.post {
                val active = current
                if (active != null) {
                    val ready = active.ready
                    if (ready == null) active.waiting.add(promise) else promise.resolve(ready)
                } else {
                    val connection = RuntimeConnection(context, input)
                    current = connection
                    connection.waiting.add(promise)
                    connection.bind()
                }
            }
        }
    }

    private val waiting = mutableListOf<Promise>()
    private var ready: String? = null
    private val timeout = Runnable { fail("timeout") }
    private val reply = Messenger(Handler(Looper.getMainLooper()) { message ->
        if (current === this) {
            val result = message.data.getString("ready")
            if (result == null) {
                fail(message.data.getString("failure") ?: "startup")
            } else {
                main.removeCallbacks(timeout)
                ready = result
                waiting.forEach { it.resolve(result) }
                waiting.clear()
            }
        }
        true
    })

    private fun bind() {
        main.postDelayed(timeout, 45000)
        try {
            if (!context.bindService(Intent(context, RuntimeService::class.java), this, Context.BIND_AUTO_CREATE)) {
                fail("bind")
            }
        } catch (error: Exception) {
            fail(error.javaClass.simpleName)
        }
    }

    override fun onServiceConnected(name: ComponentName, service: IBinder) {
        if (current !== this) return
        try {
            val request = Message.obtain()
            request.arg1 = Process.myPid()
            request.replyTo = reply
            request.data = Bundle().apply { putString("input", input) }
            Messenger(service).send(request)
            input = ""
        } catch (error: Exception) {
            fail(error.javaClass.simpleName)
        }
    }

    override fun onServiceDisconnected(name: ComponentName) {
        val exit = if (Build.VERSION.SDK_INT >= 30) runCatching {
            context.getSystemService(ActivityManager::class.java)
                ?.getHistoricalProcessExitReasons(context.packageName, 0, 8)
                ?.firstOrNull { it.processName == context.packageName + ":fdunav_runtime" }
                ?.let { "exit-${it.reason}-${it.status}" }
        }.getOrNull() else null
        fail(exit ?: "disconnected")
    }
    override fun onBindingDied(name: ComponentName) = fail("binding-died")
    override fun onNullBinding(name: ComponentName) = fail("null-binding")

    private fun fail(reason: String) {
        if (current !== this) return
        current = null
        input = ""
        main.removeCallbacks(timeout)
        runCatching { context.unbindService(this) }
        Log.e("FduNav", "Runtime: $reason")
        waiting.forEach { it.reject("ERR_FDUNAV_RUNTIME_$reason", reason, null) }
        waiting.clear()
    }
}
