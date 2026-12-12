package app.gork.android

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.CalendarContract
import android.provider.ContactsContract
import android.provider.Telephony
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.telephony.SmsManager
import org.json.JSONArray
import org.json.JSONObject

/** Answers gorkd's phone_request events: texts, notifications, contacts, calendars, sending SMS, OTPs. */
object PhoneBridge {
    fun handle(c: Context, op: String, a: JSONObject): Any = when (op) {
        "messages" -> messages(c, a.optLong("since"), a.optString("query"), a.optString("from"), a.optInt("limit", 30))
        "notifications" -> notifications(c, a.optLong("since"), a.optString("app"))
        "contacts" -> contacts(c, a.optString("query"))
        "calendar" -> calendar(c, a.optLong("from"), a.optLong("to"))
        "send_sms" -> sendSms(c, a.getString("to"), a.getString("text"))
        "otp" -> otp(c, a.optLong("since"), a.optString("from"))
        else -> throw IllegalArgumentException("The phone app doesn't know \"$op\" yet; update Gork on the phone.")
    }

    private fun need(c: Context, perm: String, what: String) {
        if (c.checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) throw SecurityException("Gork can't read $what on the phone yet. Turn it on in the Gork app › Settings › Phone access.")
    }

    private val names = HashMap<String, String>() // only hits are cached, so a contact added later is found
    private fun contactName(c: Context, number: String): String? {
        names[number]?.let { return it }
        if (c.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED || number.isBlank()) return null
        return runCatching {
            c.contentResolver.query(Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number)), arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0) else null }
        }.getOrNull()?.also { names[number] = it }
    }

    private data class Sms(val from: String, val body: String, val at: Long, val sent: Boolean)

    private fun sms(c: Context, since: Long, max: Int = 2000): List<Sms> {
        need(c, Manifest.permission.READ_SMS, "your texts")
        val out = ArrayList<Sms>()
        c.contentResolver.query(Telephony.Sms.CONTENT_URI, arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.TYPE),
            "${Telephony.Sms.DATE} > ?", arrayOf(since.toString()), "${Telephony.Sms.DATE} DESC")?.use {
            while (it.moveToNext() && out.size < max) {
                val addr = it.getString(0).orEmpty()
                out += Sms(contactName(c, addr) ?: addr, it.getString(1).orEmpty(), it.getLong(2), it.getInt(3) == Telephony.Sms.MESSAGE_TYPE_SENT)
            }
        }
        return out
    }

    private fun messages(c: Context, since: Long, query: String, from: String, limit: Int) = JSONArray().apply {
        sms(c, since).asSequence()
            .filter { from.isBlank() || it.from.contains(from, true) }
            .filter { query.isBlank() || it.body.contains(query, true) }
            .take(limit)
            .forEach { put(JSONObject().put("from", it.from).put("body", it.body).put("at", it.at).put("sent", it.sent)) }
    }

    private fun notifications(c: Context, since: Long, app: String): JSONArray {
        if (!NotifyListener.enabled(c)) throw SecurityException("Gork can't see notifications yet. Turn on notification access in the Gork app › Settings › Phone access.")
        return JSONArray().apply {
            NotifyListener.recent().filter { it.at > since && (app.isBlank() || it.app.contains(app, true)) }
                .forEach { put(JSONObject().put("app", it.app).put("title", it.title).put("text", it.text).put("at", it.at)) }
        }
    }

    private fun contacts(c: Context, query: String): JSONArray {
        need(c, Manifest.permission.READ_CONTACTS, "your contacts")
        val people = LinkedHashMap<Long, Triple<String, MutableSet<String>, MutableSet<String>>>()
        val like = "%$query%"
        c.contentResolver.query(ContactsContract.Data.CONTENT_URI,
            arrayOf(ContactsContract.Data.CONTACT_ID, ContactsContract.Data.DISPLAY_NAME, ContactsContract.Data.MIMETYPE, ContactsContract.Data.DATA1),
            "${ContactsContract.Data.MIMETYPE} IN (?, ?) AND (${ContactsContract.Data.DISPLAY_NAME} LIKE ? OR ${ContactsContract.Data.DATA1} LIKE ?)",
            arrayOf(ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE, ContactsContract.CommonDataKinds.Email.CONTENT_ITEM_TYPE, like, like),
            ContactsContract.Data.DISPLAY_NAME)?.use {
            while (it.moveToNext() && people.size < 25) {
                val p = people.getOrPut(it.getLong(0)) { Triple(it.getString(1).orEmpty(), mutableSetOf(), mutableSetOf()) }
                val v = it.getString(3) ?: continue
                if (it.getString(2) == ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE) p.second += v.filterNot(Char::isWhitespace) else p.third += v
            }
        }
        return JSONArray().apply { people.values.forEach { (n, ph, em) -> put(JSONObject().put("name", n).put("phones", JSONArray(ph.toList())).put("emails", JSONArray(em.toList()))) } }
    }

    private fun calendar(c: Context, from: Long, to: Long): JSONArray {
        need(c, Manifest.permission.READ_CALENDAR, "your calendars")
        return JSONArray().apply {
            CalendarContract.Instances.query(c.contentResolver,
                arrayOf(CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN, CalendarContract.Instances.END, CalendarContract.Instances.ALL_DAY, CalendarContract.Instances.CALENDAR_DISPLAY_NAME, CalendarContract.Instances.EVENT_LOCATION),
                from, to)?.use {
                val rows = ArrayList<JSONObject>()
                while (it.moveToNext()) rows += JSONObject().put("title", it.getString(0) ?: "(no title)").put("start", it.getLong(1)).put("end", it.getLong(2))
                    .put("allDay", it.getInt(3) == 1).put("calendar", it.getString(4).orEmpty()).put("location", it.getString(5).orEmpty())
                rows.sortedBy { r -> r.getLong("start") }.take(200).forEach(::put)
            }
        }
    }

    private fun sendSms(c: Context, to: String, text: String): String {
        need(c, Manifest.permission.SEND_SMS, "or send texts")
        val number = if (to.any(Char::isDigit) && to.none(Char::isLetter)) to else {
            val hit = contacts(c, to).let { a -> (0 until a.length()).map(a::getJSONObject) }.firstOrNull { it.getString("name").equals(to, true) }
                ?: throw IllegalArgumentException("No contact named \"$to\". Use a phone number or the contact's exact name.")
            hit.getJSONArray("phones").optString(0).ifEmpty { throw IllegalArgumentException("$to has no phone number.") }
        }
        val sm = c.getSystemService(SmsManager::class.java)
        sm.sendMultipartTextMessage(number, null, sm.divideMessage(text), null, null)
        return if (number == to) to else "$to ($number)"
    }

    private val OTP_HINT = Regex("otp|code|verif|passcode|password|pin|one.?time|2fa|login", RegexOption.IGNORE_CASE)
    private val OTP = Regex("(?<![\\d₹$€£.,])\\d{4,8}(?!\\d|[.,]\\d|%)") // not amounts like ₹4,500.00 or 12.5%

    /** One-time codes that arrived since `since`, newest first; ones mentioning `from` come first when there are any. */
    private fun otp(c: Context, since: Long, from: String): JSONArray {
        val seen = ArrayList<Triple<String, String, Long>>() // code, from, at
        if (c.checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED)
            for (m in sms(c, since, 50)) if (!m.sent && OTP_HINT.containsMatchIn(m.body)) OTP.find(m.body)?.let { seen += Triple(it.value, m.from, m.at) }
        for (n in NotifyListener.recent()) if (n.at > since) "${n.title} ${n.text}".let { t -> if (OTP_HINT.containsMatchIn(t)) OTP.find(t)?.let { seen += Triple(it.value, n.app, n.at) } }
        if (seen.isEmpty() && c.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED && !NotifyListener.enabled(c))
            throw SecurityException("Gork can't read texts or notifications on the phone. Turn one on in the Gork app › Settings › Phone access.")
        val sorted = seen.distinctBy { it.first }.sortedByDescending { it.third }
        val picked = if (from.isBlank()) sorted else sorted.filter { it.second.contains(from, true) }.ifEmpty { sorted }
        return JSONArray().apply { picked.forEach { put(JSONObject().put("code", it.first).put("from", it.second).put("at", it.third)) } }
    }
}

/**
 * Keeps the last few hundred notifications so bots can read them (WhatsApp, bank alerts, OTPs).
 * ponytail: in memory only; a restart forgets them, which is fine for "what came in recently".
 */
class NotifyListener : NotificationListenerService() {
    data class Item(val app: String, val title: String, val text: String, val at: Long)

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (sbn.packageName == packageName || sbn.isOngoing) return
        val e = sbn.notification.extras
        val text = (e.getCharSequence("android.bigText") ?: e.getCharSequence("android.text"))?.toString().orEmpty()
        val title = e.getCharSequence("android.title")?.toString().orEmpty()
        if (text.isBlank() && title.isBlank()) return
        val app = runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(sbn.packageName, 0)).toString() }.getOrDefault(sbn.packageName)
        synchronized(items) {
            items.addFirst(Item(app, title, text, sbn.postTime))
            while (items.size > 300) items.removeLast()
        }
    }

    companion object {
        private val items = ArrayDeque<Item>()
        fun recent(): List<Item> = synchronized(items) { items.toList() }
        fun enabled(c: Context): Boolean = c.getSystemService(android.app.NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(c, NotifyListener::class.java))
    }
}
