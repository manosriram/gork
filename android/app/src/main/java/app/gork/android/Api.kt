package app.gork.android

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class ApiError(message: String) : Exception(message)

/** gorkd's HTTP API: JSON requests and server-sent event streams. */
object Api {
    /** e.g. http://100.91.229.18:7777 (gorkd on the tailnet). */
    @Volatile var base = ""

    private fun open(path: String, method: String, body: JSONObject?, readTimeout: Int): HttpURLConnection {
        val c = URL("$base/$path").openConnection() as HttpURLConnection
        c.requestMethod = method
        c.connectTimeout = 8_000
        c.readTimeout = readTimeout
        if (body != null) {
            c.doOutput = true
            c.setRequestProperty("content-type", "application/json")
            c.outputStream.use { it.write(body.toString().toByteArray()) }
        }
        if (c.responseCode >= 400) {
            val text = c.errorStream?.use { it.bufferedReader().readText() }.orEmpty()
            val msg = runCatching { JSONObject(text).getString("error") }.getOrNull()
            throw ApiError(msg ?: "gorkd answered ${c.responseCode}")
        }
        return c
    }

    suspend fun text(path: String, method: String = "GET", body: JSONObject? = null): String = withContext(Dispatchers.IO) {
        val c = open(path, method, body, 20_000)
        // Closing inputStream (without c.disconnect()) returns the socket to Android's HTTP keep-alive pool.
        c.inputStream.use { it.bufferedReader().readText() }
    }

    suspend fun obj(path: String, method: String = "GET", body: JSONObject? = null) = JSONObject(text(path, method, body))
    suspend fun arr(path: String) = JSONArray(text(path))

    /** Uploads a file to attach to a chat message. PDFs go with their text, read on the phone, so the bot can read them. */
    suspend fun upload(ctx: android.content.Context, uri: android.net.Uri): FileRef = withContext(Dispatchers.IO) {
        val cr = ctx.contentResolver
        val name = cr.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "file"
        val mime = cr.getType(uri) ?: "application/octet-stream"
        val bytes = cr.openInputStream(uri)!!.use { it.readNBytes(21 * 1024 * 1024) }
        if (bytes.size > 20 * 1024 * 1024) throw ApiError("Files can be up to 20 MB")
        val text = if (mime == "application/pdf") runCatching { PhoneBridge.pdfText(ctx, uri, 30) }.getOrNull() else null
        val boundary = "gork-" + System.nanoTime()
        val c = URL("$base/api/files").openConnection() as HttpURLConnection
        c.requestMethod = "POST"; c.connectTimeout = 8_000; c.readTimeout = 120_000; c.doOutput = true
        c.setRequestProperty("content-type", "multipart/form-data; boundary=$boundary")
        c.outputStream.use { o ->
            fun part(header: String, data: ByteArray) { o.write("--$boundary\r\n$header\r\n\r\n".toByteArray()); o.write(data); o.write("\r\n".toByteArray()) }
            part("Content-Disposition: form-data; name=\"file\"; filename=\"${name.replace("\"", "")}\"\r\nContent-Type: $mime", bytes)
            if (!text.isNullOrBlank()) part("Content-Disposition: form-data; name=\"text\"", text.toByteArray())
            o.write("--$boundary--\r\n".toByteArray())
        }
        if (c.responseCode >= 400) {
            val errText = c.errorStream?.use { it.bufferedReader().readText() }.orEmpty()
            throw ApiError(runCatching { JSONObject(errText).getString("error") }.getOrNull() ?: "gorkd answered ${c.responseCode}")
        }
        FileRef.of(JSONObject(c.inputStream.use { it.bufferedReader().readText() }))
    }

    /** Reads a server-sent event stream, emitting each `data:` line as JSON. Ends when gorkd closes it. */
    fun stream(path: String, body: JSONObject? = null): Flow<JSONObject> = flow {
        val c = open(path, if (body == null) "GET" else "POST", body, 0) // no read timeout: gorkd pings every 15s
        try {
            c.inputStream.bufferedReader().useLines { lines ->
                for (line in lines) if (line.startsWith("data: ")) emit(JSONObject(line.removePrefix("data: ")))
            }
        } finally {
            c.disconnect() // long-lived SSE stream: close cleanly on cancellation
        }
    }.flowOn(Dispatchers.IO)
}

// ---- What the app shows, read from gorkd's JSON ----

data class Bot(val id: String, val name: String, val isMaster: Boolean, val skills: List<String> = emptyList(),
               val persona: String = "", val autonomy: String = "auto", val color: String = "", val icon: String = "",
               val useFor: String = "", val enabled: Boolean = true) {
    companion object {
        fun of(j: JSONObject) = Bot(j.getString("id"), j.getString("name"), j.optInt("is_master") == 1,
            j.optJSONArray("skills")?.let { a -> List(a.length()) { a.getString(it) } }.orEmpty(), j.optString("persona"), j.optString("autonomy", "auto"), j.optString("color"), j.optString("icon"),
            j.optString("use_for"), j.optBoolean("enabled", true))
    }
}

/** [lastAt]: when its latest message came (only in the list of every bot's chats). */
/** [helpers]: the chats Gork handed work to from this one (recent chats only).
 *  [state] and [note]: how it stands (waiting, working, done, failed) and one line on it, for the Jobs list; "done" and none from a gorkd that doesn't say. */
data class Conversation(val id: Int, val title: String, val createdAt: String, val botId: String = "", val lastAt: Long? = null, val helpers: List<Helper> = emptyList(),
                        val state: String = "done", val note: String = "") {
    companion object {
        fun of(j: JSONObject) = Conversation(j.getInt("id"), j.optString("title", "New chat"), j.optString("created_at"), j.optString("bot_id"), utc(j.optString("last_at").ifEmpty { j.optString("created_at") }),
            j.optJSONArray("helpers").list(Helper::of), j.optString("state", "done"), j.optString("note"))
    }
}

data class Helper(val id: Int, val botId: String, val title: String) {
    companion object {
        fun of(j: JSONObject) = Helper(j.getInt("id"), j.getString("bot_id"), j.optString("title"))
    }
}

data class Step(val id: String, val label: String, val status: String, val detail: String?) {
    companion object {
        fun of(j: JSONObject) = Step(j.getString("id"), j.getString("label"), j.getString("status"), j.optString("detail").ifEmpty { null })
    }
}

/** One line of a bot's checklist for a long job (update_plan): pending, doing or done. */
data class PlanStep(val title: String, val status: String) {
    companion object { fun of(j: JSONObject) = PlanStep(j.optString("title"), j.optString("status", "pending")) }
}

/** A command a bot ran, or something it did or paid for: [kind] is null for a command. */
data class ShellCard(val command: String, val status: String, val kind: String?) {
    companion object { fun of(j: JSONObject) = ShellCard(j.optString("command"), j.optString("status"), j.optString("kind").ifEmpty { null }) }
}

/** A file attached to a chat message, stored on gorkd at [url] (/api/files/…). */
data class FileRef(val name: String, val url: String, val size: Long) {
    fun json() = JSONObject().put("name", name).put("url", url).put("size", size)
    companion object { fun of(j: JSONObject) = FileRef(j.getString("name"), j.getString("url"), j.optLong("size")) }
}

/** Gork handing a task to another bot: which bot, the task, and the bot's own chat for it. */
data class Delegation(val id: String, val bot: String, val task: String, val conversation: Int) {
    companion object { fun of(j: JSONObject) = Delegation(j.getString("id"), j.getString("bot"), j.optString("task"), j.optInt("conversation_id")) }
}

/** gorkd stores SQLite's datetime('now'): UTC, "2026-12-14 07:18:53". */
private fun utc(s: String) = runCatching { java.time.LocalDateTime.parse(s.replace(' ', 'T')).toInstant(java.time.ZoneOffset.UTC).toEpochMilli() }.getOrNull()

data class Msg(val role: String, val content: String, val steps: List<Step> = emptyList(), val stopped: Boolean = false, val files: List<FileRef> = emptyList(), val id: Int = 0, val at: Long? = null,
               val delegations: List<Delegation> = emptyList(), val plan: List<PlanStep> = emptyList(), val shell: List<ShellCard> = emptyList()) {
    /** What a scheduled run was told, when this message is that (gorkd's runPrompt writes both lines matched here). */
    val runPrompt: String? get() = if (role == "user" && (content.startsWith("Scheduled task \"") || content.startsWith("Watch task \"")))
        content.substringBefore("\n\nNo one is watching this run", "").ifEmpty { null } else null

    /** When it was sent, beside its name: "3:42 PM" today, with the day before it otherwise. */
    fun time(c: android.content.Context): String? = at?.let {
        if (android.text.format.DateUtils.isToday(it)) android.text.format.DateFormat.getTimeFormat(c).format(java.util.Date(it))
        else android.text.format.DateUtils.formatDateTime(c, it, android.text.format.DateUtils.FORMAT_SHOW_DATE or android.text.format.DateUtils.FORMAT_SHOW_TIME or android.text.format.DateUtils.FORMAT_ABBREV_ALL)
    }
    companion object {
        fun of(j: JSONObject) = Msg(j.getString("role"), j.getString("content"), j.optJSONArray("steps").list(Step::of), j.optBoolean("stopped"), j.optJSONArray("files").list(FileRef::of), j.optInt("id"), utc(j.optString("created_at")), j.optJSONArray("delegations").list(Delegation::of), j.optJSONArray("plan").list(PlanStep::of), j.optJSONArray("shell").list(ShellCard::of))
    }
}

/** A bot waiting on the user: a yes/no, or (kind "question", from ask_user) a choice between `options`. */
data class Approval(val id: String, val botName: String, val command: String, val reason: String, val kind: String?, val conversationId: Int,
                    val options: List<String> = emptyList(), val allowOther: Boolean = false, val botId: String = "") {
    companion object {
        fun of(j: JSONObject) = Approval(j.getString("id"), j.getString("bot_name"), j.getString("command"), j.optString("reason"), j.optString("kind").ifEmpty { null }, j.optInt("conversation_id"),
            j.optJSONArray("options")?.let { o -> List(o.length()) { o.getString(it) } } ?: emptyList(), j.optBoolean("allow_other"), j.optString("bot_id"))
    }
}

data class TaskItem(
    val id: Int, val title: String, val botId: String, val whenText: String, val enabled: Boolean, val remind: Boolean,
    val prompt: String, val nextRunAt: Long?, val running: Boolean, val lastStatus: String?, val lastSummary: String?, val lastAt: Long?,
    val repeats: Boolean, val recent: List<String> = emptyList(), // how its last runs went, oldest first
) {
    /** A one-time task that has already fired. */
    val finished get() = !repeats && nextRunAt == null && lastStatus != null

    companion object {
        fun of(j: JSONObject): TaskItem {
            val last = j.optJSONObject("last")
            return TaskItem(j.getInt("id"), j.getString("title"), j.getString("bot_id"), j.optString("when"), j.optInt("enabled") == 1, j.optString("action") == "remind",
                j.optString("prompt"), j.optLong("next_run_at").takeIf { it > 0 }, j.optBoolean("running"),
                last?.optString("status"), last?.optString("summary")?.ifBlank { null }, last?.optLong("started_at")?.takeIf { it > 0 }, !j.isNull("cron"),
                j.optJSONArray("recent")?.let { a -> List(a.length()) { a.getString(it) } }.orEmpty())
        }
    }
}

/** A task run that ended today, for Today's Done list. */
data class DoneRun(val id: Int, val title: String, val botId: String, val ok: Boolean, val at: Long, val conversation: Int) {
    companion object {
        fun of(j: JSONObject) = DoneRun(j.getInt("id"), j.optString("title"), j.optString("bot_id"), j.optString("status") == "ok", j.optLong("finished_at").takeIf { it > 0 } ?: j.optLong("started_at"), j.optInt("conversation_id"))
    }
}

fun <T> JSONArray?.list(f: (JSONObject) -> T): List<T> = if (this == null) emptyList() else List(length()) { f(getJSONObject(it)) }
