package app.gork.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import android.content.pm.ServiceInfo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Keeps the server's /api/events stream open while the app is closed and turns approvals and finished tasks into notifications.
 * ponytail: one long-lived connection over Tailscale, no FCM; if Doze or Tailscale cut it, it reconnects with backoff.
 */
class EventService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val bots = mutableMapOf<String, String>() // bot id → name

    override fun onBind(intent: Intent?) = null

    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannels(listOf(
            NotificationChannel(CH_ALERTS, "Needs you", NotificationManager.IMPORTANCE_HIGH),
            NotificationChannel(CH_TASKS, "Tasks", NotificationManager.IMPORTANCE_DEFAULT),
            NotificationChannel(CH_URGENT, "Urgent from your bots", NotificationManager.IMPORTANCE_HIGH), // heads-up
            NotificationChannel(CH_LINK, "Connection", NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false) },
        ))
        startForeground(ID_LINK, build(CH_LINK, "Gork is on the clock", "").setOngoing(true).build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        val base = server(this) ?: return stopSelf()
        Api.base = base
        scope.launch {
            var wait = 1_000L
            while (true) {
                runCatching {
                    runCatching { Api.arr("api/bots").list(Bot::of).forEach { bots[it.id] = it.name } }
                    Api.stream("api/events?client=phone").collect { wait = 1_000L; handle(it) }
                }
                delay(wait)
                wait = minOf(wait * 2, 60_000L)
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY

    // Swiping Gork away from recents closes its incognito chats.
    override fun onTaskRemoved(rootIntent: Intent?) { Incognito.eraseAll(); super.onTaskRemoved(rootIntent) }

    override fun onDestroy() { scope.cancel(); super.onDestroy() }

    private fun handle(e: JSONObject) {
        val nm = getSystemService(NotificationManager::class.java)
        if (e.optString("type") in setOf("approval", "approval_done", "task_run", "tasks_changed")) GorkWidgets.refresh(this)
        when (e.optString("type")) {
            "phone_request" -> scope.launch {
                val id = e.getString("id")
                val reply = runCatching { PhoneBridge.handle(this@EventService, e.getString("op"), e.optJSONObject("args") ?: JSONObject()) }
                    .fold({ JSONObject().put("result", it) }, { JSONObject().put("error", it.message ?: it.javaClass.simpleName) })
                runCatching { Api.obj("api/phone/$id", "POST", reply) }
            }
            "approval" -> {
                if (MainActivity.visible) return // the card is already on screen
                val a = Approval.of(e.getJSONObject("approval"))
                val chat = "gork://chat/${e.getJSONObject("approval").optString("bot_id")}" // tapping it shows the ask, whatever page Gork was left on
                if (a.kind == "question") {
                    // The choices become notification actions (Android shows up to three); more, or own words, open the app.
                    val n = build(CH_ALERTS, "${a.botName} asks", plain(a.command), chat)
                    if (a.options.size <= 3) a.options.forEachIndexed { i, o ->
                        val pi = PendingIntent.getBroadcast(this, (a.id + i).hashCode(), Intent(this, AnswerReceiver::class.java).putExtra("id", a.id).putExtra("answer", o), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                        n.addAction(Notification.Action.Builder(null, o, pi).build())
                    }
                    nm.notify(a.id.hashCode(), n.build())
                } else nm.notify(a.id.hashCode(), build(CH_ALERTS, "${a.botName} needs your OK", a.reason.ifBlank { a.command }, chat).build())
            }
            "approval_done" -> nm.cancel(e.optString("id").hashCode())
            // A Swiggy order paid by UPI: tapping opens the UPI app (GPay, PhonePe…) on the payment. While Gork is open, it opens straight away.
            "upi_pay" -> {
                val pay = Intent(Intent.ACTION_VIEW, Uri.parse(e.getString("url"))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                val pi = PendingIntent.getActivity(this, e.getString("id").hashCode(), pay, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                nm.notify(e.getString("id").hashCode(), build(CH_ALERTS, "Pay ${e.optString("amount")} by UPI", "Tap to pay in your UPI app. Swiggy places the order once it's paid.").setContentIntent(pi).build())
                if (MainActivity.visible) runCatching { startActivity(pay) }
            }
            "upi_done" -> nm.cancel(e.optString("id").hashCode())
            "notify" -> {
                val urgent = e.optBoolean("urgent")
                nm.notify(System.nanoTime().toInt(), build(if (urgent) CH_URGENT else CH_TASKS, e.optString("title"), plain(e.optString("body")))
                    .apply { if (urgent) setCategory(Notification.CATEGORY_REMINDER) }.build())
            }
            "task_run" -> {
                val task = e.getJSONObject("task"); val run = e.getJSONObject("run")
                val status = run.optString("status")
                if (status == "running" || run.optInt("quiet") == 1) return // a watch check with nothing new
                val bot = bots[task.optString("bot_id")] ?: "Gork"
                val title = if (status == "error") "${task.optString("title")} failed" else task.optString("title")
                val body = if (task.optString("action") == "remind") "Reminder" else "$bot: ${plain(run.optString("summary"))}"
                nm.notify(run.optInt("id").hashCode() + 1, build(CH_TASKS, title, body).build())
            }
        }
    }

    private fun build(channel: String, title: String, text: String, link: String? = null): Notification.Builder {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).setData(link?.let(Uri::parse)).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, channel).setSmallIcon(R.drawable.ic_notify).setContentTitle(title).setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text)).setContentIntent(open).setAutoCancel(true)
    }

    companion object {
        private const val CH_ALERTS = "alerts"
        private const val CH_TASKS = "tasks"
        private const val CH_URGENT = "urgent"
        private const val CH_LINK = "link"
        private const val ID_LINK = 1

        fun server(c: Context) = c.getSharedPreferences("gork", Context.MODE_PRIVATE).getString("server", null)?.ifEmpty { null }
        fun start(c: Context) { if (server(c) != null) c.startForegroundService(Intent(c, EventService::class.java)) }
        fun stop(c: Context) { c.stopService(Intent(c, EventService::class.java)) }
    }
}

/** A choice tapped on a question's notification: sends it to the server. */
class AnswerReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val id = i.getStringExtra("id") ?: return
        val answer = i.getStringExtra("answer") ?: return
        Api.base = EventService.server(c) ?: return
        val done = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            // Keep the question up if the answer didn't get through. An ApiError means the server replied: it was already answered.
            val failed = runCatching { Api.obj("api/approvals/$id", "POST", JSONObject().put("answer", answer)) }.exceptionOrNull()
            if (failed == null || failed is ApiError) c.getSystemService(NotificationManager::class.java).cancel(id.hashCode())
            else withContext(Dispatchers.Main) { Toast.makeText(c, "Couldn't send your answer. Try again.", Toast.LENGTH_LONG).show() }
            done.finish()
        }
    }
}

/** Starts listening again after the phone restarts or the app updates. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) { EventService.start(c); Places.restore(c) }
}
