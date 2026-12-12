package app.gork.android

import android.content.Context
import android.os.Bundle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

private val Ink = Color(0xFF1C1B19)
private val Muted = Color(0xFF6F6A62)
private val Accent = Color(0xFF4F46E5)

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val prefs = getSharedPreferences("gork", Context.MODE_PRIVATE)
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Accent)) {
                var server by remember { mutableStateOf(prefs.getString("server", "") ?: "") }
                if (server.isEmpty()) ConnectScreen { url -> prefs.edit().putString("server", url).apply(); server = url }
                else {
                    Api.base = server
                    App(onDisconnect = { prefs.edit().remove("server").apply(); server = "" }, confirm = ::confirm)
                }
            }
        }
    }

    /** Fingerprint, face or screen lock before saying yes to something a bot wants to do. */
    private suspend fun confirm(title: String): Boolean = suspendCoroutine { done ->
        val prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult) = done.resume(true)
            override fun onAuthenticationError(code: Int, msg: CharSequence) = done.resume(false)
        })
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle(title).setAllowedAuthenticators(BIOMETRIC_STRONG or DEVICE_CREDENTIAL).build())
    }
}

// ---------- Connect ----------

@Composable
private fun ConnectScreen(onConnected: (String) -> Unit) {
    var address by remember { mutableStateOf("http://100.") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    fun connect() {
        val url = address.trim().trimEnd('/').let { if (it.contains("://")) it else "http://$it" }.let { if (Regex(":\\d+$").containsMatchIn(it)) it else "$it:7777" }
        busy = true
        scope.launch {
            Api.base = url
            runCatching { Api.obj("api/health") }
                .onSuccess { onConnected(url) }
                .onFailure { error = "Couldn't reach Gork at $url. Check Tailscale is on and the address is right. (${it.message})" }
            busy = false
        }
    }
    Column(
        Modifier.fillMaxSize().background(Color(0xFFFAF8F4)).systemBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(28.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Spacer(Modifier.height(40.dp))
        Logo(64.dp)
        Spacer(Modifier.height(20.dp))
        Text("Connect to Gork", fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Ink)
        Text("Open Gork on your Mac, go to Settings › Gork server and type the address shown there. Your phone needs Tailscale on, signed in as you.", color = Muted, modifier = Modifier.padding(top = 8.dp, bottom = 20.dp))
        OutlinedTextField(
            address, { address = it; error = null }, label = { Text("Gork address") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go), keyboardActions = KeyboardActions(onGo = { if (!busy) connect() }),
        )
        error?.let { Text(it, color = Color(0xFFC92A2A), modifier = Modifier.padding(top = 8.dp)) }
        Button(::connect, enabled = !busy, modifier = Modifier.fillMaxWidth().padding(top = 16.dp).height(52.dp)) { Text(if (busy) "Connecting…" else "Connect") }
    }
}

// ---------- App state ----------

private class ChatState {
    var conversation: Int? = null
    val messages = mutableStateListOf<Msg>()
    var streaming by mutableStateOf("")
    val steps = mutableStateListOf<Step>()
    var busy by mutableStateOf(false)
    var startedAt by mutableLongStateOf(0L)
    var error by mutableStateOf<String?>(null)
}

private enum class Page { Chat, Tasks, Settings }

@Composable
private fun App(onDisconnect: () -> Unit, confirm: suspend (String) -> Boolean) {
    var bots by remember { mutableStateOf<List<Bot>>(emptyList()) }
    var sel by remember { mutableStateOf<String?>(null) }
    var page by remember { mutableStateOf(Page.Chat) }
    var loadError by remember { mutableStateOf<String?>(null) }
    val approvals = remember { mutableStateListOf<Approval>() }
    val chats = remember { mutableMapOf<String, ChatState>() }
    val scope = rememberCoroutineScope()

    suspend fun refreshApprovals() {
        runCatching { Api.arr("api/approvals").list(Approval::of) }.onSuccess { approvals.clear(); approvals.addAll(it) }
    }
    LaunchedEffect(Unit) {
        runCatching { Api.arr("api/bots").list(Bot::of) }
            .onSuccess { bots = it; sel = sel ?: it.firstOrNull()?.id; loadError = null }
            .onFailure { loadError = it.message }
    }
    // Live approvals from gorkd; reconnects if the stream drops.
    LaunchedEffect(Unit) {
        while (true) {
            refreshApprovals()
            runCatching { Api.stream("api/events").collect { if (it.optString("type").startsWith("approval")) refreshApprovals() } }
            delay(3_000)
        }
    }

    BackHandler(page != Page.Chat) { page = Page.Chat }
    val bot = bots.firstOrNull { it.id == sel }
    val tone = bot?.let { hex(it.tone) } ?: Color(0xFFFF9F5A)

    Box(Modifier.fillMaxSize().background(lerp(Color.White, tone, 0.14f))) {
        Sprinkle(tone)
        Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
            when (page) {
                Page.Tasks -> TasksPage(bots) { page = Page.Chat }
                Page.Settings -> SettingsPage(onDisconnect) { page = Page.Chat }
                Page.Chat -> {
                    Header(onTasks = { page = Page.Tasks }, onSettings = { page = Page.Settings })
                    val working = chats.filterValues { it.busy }.keys
                    LazyRow(contentPadding = PaddingValues(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        items(bots, key = { it.id }) { b ->
                            Column(Modifier.clickable { sel = b.id }, horizontalAlignment = Alignment.CenterHorizontally) {
                                Box(Modifier.size(54.dp).border(2.5.dp, if (b.id == sel) hex(b.tone) else Color.Transparent, CircleShape).padding(5.dp)) {
                                    Avatar(b, 44.dp, working = b.id in working)
                                }
                                Text(b.name, fontSize = 11.sp, color = if (b.id == sel) Ink else Muted, fontWeight = if (b.id == sel) FontWeight.SemiBold else FontWeight.Normal)
                            }
                        }
                    }
                    loadError?.let { Text("Can't reach Gork: $it", color = Color(0xFFC92A2A), modifier = Modifier.padding(16.dp)) }
                    for (a in approvals) ApprovalCard(a) { yes ->
                        scope.launch {
                            if (yes && !confirm("Let ${a.botName} do this?")) return@launch
                            runCatching { Api.obj("api/approvals/${a.id}", "POST", JSONObject().put("approve", yes)) }
                            refreshApprovals()
                        }
                    }
                    if (bot != null) Chat(bot, chats.getOrPut(bot.id) { ChatState() }, Modifier.weight(1f))
                }
            }
        }
    }
}

/** A light sprinkle of dots in the bot's colour, three sizes so it doesn't look like a grid. */
@Composable
private fun Sprinkle(tone: Color) {
    Canvas(Modifier.fillMaxSize()) {
        for ((step, r, a) in listOf(Triple(41f, 2.2f, 0.22f), Triple(89f, 3.6f, 0.16f), Triple(23f, 1.2f, 0.18f))) {
            val px = step * density
            var y = 0f; var row = 0
            while (y < size.height) {
                var x = if (row % 2 == 0) 0f else px / 2
                while (x < size.width) { drawCircle(tone.copy(alpha = a), r * density, Offset(x, y)); x += px }
                y += px * 1.3f; row++
            }
        }
    }
}

@Composable
private fun Header(onTasks: () -> Unit, onSettings: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Logo(28.dp)
        Text("gork", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Ink, modifier = Modifier.padding(start = 8.dp).weight(1f))
        RoundButton("◷", "Tasks", onTasks)
        Spacer(Modifier.width(8.dp))
        RoundButton("⚙", "Settings", onSettings)
    }
}

@Composable
private fun RoundButton(glyph: String, label: String, onClick: () -> Unit) {
    Box(Modifier.size(40.dp).clip(CircleShape).background(Color.White).clickable(onClickLabel = label, onClick = onClick), contentAlignment = Alignment.Center) {
        Text(glyph, fontSize = if (glyph == "◷") 24.sp else 18.sp, color = Ink)
    }
}

@Composable
private fun ApprovalCard(a: Approval, answer: (Boolean) -> Unit) {
    Card(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp), colors = CardDefaults.cardColors(containerColor = Color.White), shape = RoundedCornerShape(18.dp)) {
        Column(Modifier.padding(16.dp)) {
            Text("${a.botName} needs your OK", fontWeight = FontWeight.Bold, color = Ink)
            if (a.reason.isNotBlank()) Text(a.reason, color = Muted, fontSize = 14.sp, modifier = Modifier.padding(top = 4.dp))
            Text(a.command, fontFamily = if (a.kind == null) FontFamily.Monospace else FontFamily.Default, fontSize = 13.sp, color = Ink,
                modifier = Modifier.padding(vertical = 10.dp).fillMaxWidth().background(Color(0xFFF3F1EC), RoundedCornerShape(10.dp)).padding(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton({ answer(false) }, Modifier.weight(1f).height(48.dp)) { Text("Don't") }
                Button({ answer(true) }, Modifier.weight(1f).height(48.dp)) { Text("Yes, do it") }
            }
        }
    }
}

// ---------- Chat ----------

@Composable
private fun Chat(bot: Bot, s: ChatState, modifier: Modifier) {
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()
    var input by remember(bot.id) { mutableStateOf("") }

    LaunchedEffect(bot.id) {
        if (s.conversation == null && !s.busy) runCatching {
            Api.arr("api/bots/${bot.id}/conversations").optJSONObject(0)?.getInt("id")?.let { id ->
                s.conversation = id
                s.messages.clear(); s.messages.addAll(Api.arr("api/conversations/$id/messages").list(Msg::of))
            }
        }.onFailure { s.error = it.message }
    }
    val count = s.messages.size + s.steps.size + (if (s.streaming.isEmpty()) 0 else 1)
    LaunchedEffect(count, s.streaming.length / 80) { if (count > 0) list.scrollToItem(maxOf(0, list.layoutInfo.totalItemsCount - 1)) }

    fun send() {
        val text = input.trim()
        if (text.isEmpty() || s.busy) return
        input = ""
        s.busy = true; s.error = null; s.startedAt = System.currentTimeMillis()
        scope.launch {
            try {
                val id = s.conversation ?: Api.obj("api/bots/${bot.id}/conversations", "POST").getInt("id").also { s.conversation = it }
                Api.stream("api/conversations/$id/messages", JSONObject().put("content", text)).collect { e ->
                    e.optJSONObject("user")?.let { s.messages.add(Msg.of(it)) }
                    if (e.has("delta")) s.streaming += e.getString("delta")
                    if (e.has("rewind")) s.streaming = e.getString("rewind")
                    e.optJSONObject("step")?.let { st -> Step.of(st).let { n -> s.steps.indexOfFirst { it.id == n.id }.let { i -> if (i >= 0) s.steps[i] = n else s.steps.add(n) } } }
                    e.optJSONObject("done")?.let { s.messages.add(Msg.of(it)); s.streaming = ""; s.steps.clear() }
                    if (e.has("error")) s.error = e.getString("error")
                }
            } catch (e: Exception) {
                // gorkd keeps working if the phone drops off; show what it saved.
                s.conversation?.let { id -> runCatching { Api.arr("api/conversations/$id/messages").list(Msg::of) }.onSuccess { s.messages.clear(); s.messages.addAll(it) } }
                if (s.messages.lastOrNull()?.role != "assistant") s.error = "Lost the connection. ${bot.name} keeps working; reopen in a bit. (${e.message})"
            } finally {
                s.busy = false; s.streaming = ""; s.steps.clear()
            }
        }
    }

    Column(modifier) {
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list, contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (s.messages.isEmpty() && !s.busy) item { Text("Say hi to ${bot.name}.", color = Muted, modifier = Modifier.padding(top = 40.dp).fillMaxWidth()) }
            items(s.messages) { m -> Bubble(bot, m.role == "user", m.content, m.steps.size, m.stopped) }
            if (s.busy) item { Live(bot, s) }
            s.error?.let { item { SelectionContainer { Text(it, color = Color(0xFFC92A2A), fontSize = 14.sp) } } }
        }
        Composer(bot, input, { input = it }, s.busy, ::send) {
            scope.launch { s.conversation?.let { runCatching { Api.obj("api/conversations/$it/stop", "POST") } } }
        }
    }
}

@Composable
private fun Bubble(bot: Bot, mine: Boolean, text: String, steps: Int = 0, stopped: Boolean = false) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start, verticalAlignment = Alignment.Top) {
        if (!mine) { Avatar(bot, 30.dp); Spacer(Modifier.width(8.dp)) }
        Column(
            Modifier.widthIn(max = 300.dp).shadow(if (mine) 0.dp else 2.dp, RoundedCornerShape(18.dp))
                .background(if (mine) Accent else Color.White, RoundedCornerShape(18.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
        ) {
            if (steps > 0) Text("$steps steps", fontSize = 12.sp, color = Muted, modifier = Modifier.padding(bottom = 4.dp))
            SelectionContainer { Text(text, color = if (mine) Color.White else Ink, fontSize = 15.sp, lineHeight = 21.sp) }
            if (stopped) Text("Stopped", fontSize = 12.sp, color = Muted, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

/** The reply in progress: steps as they happen, elapsed time, then the text streaming in. */
@Composable
private fun Live(bot: Bot, s: ChatState) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1_000); now = System.currentTimeMillis() } }
    Row(verticalAlignment = Alignment.Top) {
        Avatar(bot, 30.dp, working = true)
        Spacer(Modifier.width(8.dp))
        Column(Modifier.widthIn(max = 300.dp).shadow(2.dp, RoundedCornerShape(18.dp)).background(Color.White, RoundedCornerShape(18.dp)).padding(14.dp)) {
            for (st in s.steps) Row(Modifier.padding(bottom = 4.dp)) {
                Text(when (st.status) { "done" -> "✓"; "error" -> "!"; else -> "•" }, color = when (st.status) { "done" -> Color(0xFF2B8A3E); "error" -> Color(0xFFE8590C); else -> Accent }, modifier = Modifier.width(18.dp))
                Text(st.label + (st.detail?.let { " · $it" } ?: ""), fontSize = 13.sp, color = Ink)
            }
            val secs = (now - s.startedAt) / 1000
            val phase = when { s.streaming.isNotEmpty() -> "Writing"; s.steps.any { it.status == "running" } -> "Working"; else -> "Thinking" }
            Text("$phase · ${secs}s", fontSize = 12.sp, color = Muted)
            if (s.streaming.isNotEmpty()) Text(s.streaming, color = Ink, fontSize = 15.sp, lineHeight = 21.sp, modifier = Modifier.padding(top = 6.dp))
        }
    }
}

@Composable
private fun Composer(bot: Bot, input: String, onInput: (String) -> Unit, busy: Boolean, send: () -> Unit, stop: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(12.dp).shadow(4.dp, RoundedCornerShape(26.dp)).background(Color.White, RoundedCornerShape(26.dp)).padding(start = 18.dp, end = 6.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        TextField(input, onInput, placeholder = { Text("Message ${bot.name}…") }, modifier = Modifier.weight(1f), maxLines = 5,
            colors = TextFieldDefaults.colors(focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent, focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent))
        Box(Modifier.size(44.dp).clip(CircleShape).background(if (busy) Ink else if (input.isBlank()) Color(0xFFD8D4CC) else Accent)
            .clickable(onClickLabel = if (busy) "Stop" else "Send") { if (busy) stop() else send() }, contentAlignment = Alignment.Center) {
            if (busy) Box(Modifier.size(14.dp).background(Color.White, RoundedCornerShape(3.dp))) else Text("↑", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        }
    }
}

// ---------- Tasks & Settings ----------

@Composable
private fun BackHeader(title: String, back: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        RoundButton("←", "Back", back)
        Text(title, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Ink, modifier = Modifier.padding(start = 12.dp))
    }
}

@Composable
private fun TasksPage(bots: List<Bot>, back: () -> Unit) {
    var tasks by remember { mutableStateOf<List<TaskItem>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { runCatching { Api.arr("api/tasks").list(TaskItem::of) }.onSuccess { tasks = it }.onFailure { error = it.message } }
    BackHeader("Tasks", back)
    LazyColumn(contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        error?.let { item { Text(it, color = Color(0xFFC92A2A)) } }
        if (tasks?.isEmpty() == true) item { Text("No tasks yet. Ask Gork: \"Remind me to pay rent on the 1st, every month.\"", color = Muted) }
        items(tasks.orEmpty()) { t ->
            Row(Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(16.dp)).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                bots.firstOrNull { it.id == t.botId }?.let { Avatar(it, 32.dp) }
                Column(Modifier.padding(start = 12.dp).weight(1f)) {
                    Text(t.title, fontWeight = FontWeight.SemiBold, color = Ink)
                    Text((if (t.remind) "Reminder · " else "") + t.whenText + if (t.enabled) "" else " · paused", fontSize = 13.sp, color = Muted)
                }
            }
        }
    }
}

@Composable
private fun SettingsPage(onDisconnect: () -> Unit, back: () -> Unit) {
    var remote by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(Unit) { remote = runCatching { Api.obj("api/remote") }.getOrNull() }
    BackHeader("Settings", back)
    Column(Modifier.padding(16.dp).background(Color.White, RoundedCornerShape(18.dp)).padding(16.dp).fillMaxWidth()) {
        Text("Gork server", fontWeight = FontWeight.Bold, color = Ink)
        Text(Api.base, fontFamily = FontFamily.Monospace, fontSize = 14.sp, color = Ink, modifier = Modifier.padding(vertical = 6.dp))
        remote?.optString("owner")?.takeIf { it.isNotEmpty() }?.let { Text("Only $it's devices can use it.", fontSize = 13.sp, color = Muted) }
        Text("Models, email, Google and bots are set up in Gork on your Mac.", fontSize = 13.sp, color = Muted, modifier = Modifier.padding(top = 10.dp))
        OutlinedButton(onDisconnect, Modifier.padding(top = 14.dp).fillMaxWidth()) { Text("Connect to a different Gork") }
    }
}
