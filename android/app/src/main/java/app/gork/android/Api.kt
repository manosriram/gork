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
            val text = c.errorStream?.bufferedReader()?.readText().orEmpty()
            val msg = runCatching { JSONObject(text).getString("error") }.getOrNull()
            c.disconnect()
            throw ApiError(msg ?: "gorkd answered ${c.responseCode}")
        }
        return c
    }

    suspend fun text(path: String, method: String = "GET", body: JSONObject? = null): String = withContext(Dispatchers.IO) {
        val c = open(path, method, body, 20_000)
        try { c.inputStream.bufferedReader().readText() } finally { c.disconnect() }
    }

    suspend fun obj(path: String, method: String = "GET", body: JSONObject? = null) = JSONObject(text(path, method, body))
    suspend fun arr(path: String) = JSONArray(text(path))

    /** Reads a server-sent event stream, emitting each `data:` line as JSON. Ends when gorkd closes it. */
    fun stream(path: String, body: JSONObject? = null): Flow<JSONObject> = flow {
        val c = open(path, if (body == null) "GET" else "POST", body, 0) // no read timeout: gorkd pings every 15s
        try {
            c.inputStream.bufferedReader().useLines { lines ->
                for (line in lines) if (line.startsWith("data: ")) emit(JSONObject(line.removePrefix("data: ")))
            }
        } finally {
            c.disconnect()
        }
    }.flowOn(Dispatchers.IO)
}

// ---- What the app shows, read from gorkd's JSON ----

data class Bot(val id: String, val name: String, val tone: String, val shape: String, val mood: String, val character: String, val isMaster: Boolean) {
    companion object {
        fun of(j: JSONObject) = Bot(j.getString("id"), j.getString("name"), j.getString("tone"), j.getString("shape"), j.getString("mood"), j.optString("character", "none"), j.optInt("is_master") == 1)
    }
}

data class Step(val id: String, val label: String, val status: String, val detail: String?) {
    companion object {
        fun of(j: JSONObject) = Step(j.getString("id"), j.getString("label"), j.getString("status"), j.optString("detail").ifEmpty { null })
    }
}

data class Msg(val role: String, val content: String, val steps: List<Step> = emptyList(), val stopped: Boolean = false) {
    companion object {
        fun of(j: JSONObject) = Msg(j.getString("role"), j.getString("content"), j.optJSONArray("steps").list(Step::of), j.optBoolean("stopped"))
    }
}

data class Approval(val id: String, val botName: String, val command: String, val reason: String, val kind: String?, val conversationId: Int) {
    companion object {
        fun of(j: JSONObject) = Approval(j.getString("id"), j.getString("bot_name"), j.getString("command"), j.optString("reason"), j.optString("kind").ifEmpty { null }, j.optInt("conversation_id"))
    }
}

data class TaskItem(val id: Int, val title: String, val botId: String, val whenText: String, val enabled: Boolean, val remind: Boolean) {
    companion object {
        fun of(j: JSONObject) = TaskItem(j.getInt("id"), j.getString("title"), j.getString("bot_id"), j.optString("when"), j.optInt("enabled") == 1, j.optString("action") == "remind")
    }
}

fun <T> JSONArray?.list(f: (JSONObject) -> T): List<T> = if (this == null) emptyList() else List(length()) { f(getJSONObject(it)) }
