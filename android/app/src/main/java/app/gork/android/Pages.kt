package app.gork.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation

// ---------- Repeats ----------

/** The jobs Gork starts by itself: a sentence to set one up, then the ones that repeat, the ones that run once, and finished ones folded to a count. Tap one to open it in place. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RepeatsPage(bots: List<Bot>, snack: SnackbarHostState, tick: Int, setUp: (String) -> Unit, open: (bot: String, conversation: Int, title: String) -> Unit) {
    var tasks by remember { mutableStateOf<List<TaskItem>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<TaskItem?>(null) }
    var opened by remember { mutableStateOf<Int?>(null) }
    var showDone by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val cs = MaterialTheme.colorScheme
    suspend fun load() { runCatching { Api.arr("api/tasks").list(TaskItem::of) }.onSuccess { fresh ->
        // The server puts enabled tasks first: keep the order on screen so a toggle doesn't move the row. New ones go last.
        val at = tasks.orEmpty().withIndex().associate { (i, t) -> t.id to i }
        tasks = fresh.sortedBy { at[it.id] ?: Int.MAX_VALUE }; error = null }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it; error = it.message } }
    fun act(what: String, block: suspend () -> Unit) = scope.launch { runCatching { block() }.onFailure { snack.showSnackbar("Couldn't $what: ${it.message}") }; load() }
    LaunchedEffect(tick) { load() }
    var say by rememberSaveable { mutableStateOf("") }

    PageTitle("Repeats")
    PullToRefreshBox(refreshing, { scope.launch { refreshing = true; load(); refreshing = false } }, Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 20.dp)) {
            // Gork reads the schedule out of the sentence, in a job of its own where you can put it right.
            item(key = "say") {
                Words("Jobs Gork starts by itself.", color = cs.onSurfaceVariant, modifier = Modifier.padding(bottom = 10.dp))
                ClayField(say, { say = it.take(500) }, Modifier.fillMaxWidth(), "Every Sunday evening, plan my dinners", singleLine = false)
                if (say.isNotBlank()) ClayButton("Set it up", { setUp(say.trim()); say = "" }, Modifier.fillMaxWidth().padding(top = 8.dp), height = 48.dp)
                Spacer(Modifier.height(16.dp))
            }
            error?.let { item { ErrorCard(it) { scope.launch { load() } } } }
            if (tasks == null && error == null) item { Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() } }
            if (tasks?.isEmpty() == true) item { Words("Nothing repeats yet. Say it above, like “remind me to pay rent on the 1st, every month”.", color = cs.onSurfaceVariant, maxLines = 3) }
            fun rows(list: List<TaskItem>) = items(list, key = { it.id }) { t ->
                TaskRow(t, bots.firstOrNull { it.id == t.botId }, t.id == opened, first = t == list.first(),
                    tap = { opened = if (opened == t.id) null else t.id },
                    toggle = { on -> act("change it") { Api.obj("api/tasks/${t.id}", "PUT", JSONObject().put("enabled", on)) } },
                    runNow = { act("run it") {
                        // A run opens its chat, where the bot is shown at work; a reminder just goes out.
                        val c = Api.obj("api/tasks/${t.id}/run", "POST").optInt("conversation_id")
                        if (!t.remind && c > 0) open(t.botId, c, t.title) else snack.showSnackbar("Sent “${t.title}”")
                    } },
                    delete = { deleting = t })
            }
            val recurring = tasks.orEmpty().filter { it.repeats }
            val once = tasks.orEmpty().filter { !it.repeats && !it.finished }
            val done = tasks.orEmpty().filter { it.finished }
            if (recurring.isNotEmpty()) { item(key = "recurring") { Row(verticalAlignment = Alignment.CenterVertically) { Heading("Repeating", Modifier.weight(1f)); Marks() } }; rows(recurring) }
            if (once.isNotEmpty()) { item(key = "once") { Heading("Once", Modifier.padding(top = if (recurring.isEmpty()) 0.dp else 12.dp)) }; rows(once) }
            if (done.isNotEmpty()) {
                item(key = "done") {
                    Row(Modifier.padding(top = if (recurring.isEmpty() && once.isEmpty()) 0.dp else 12.dp).height(44.dp).clickable(interactionSource = null, indication = null, onClickLabel = if (showDone) "Hide" else "Show") { showDone = !showDone },
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Words("Done · ${done.size}", 14, 18, 600, cs.onSurfaceVariant)
                        Icon(Glyph.down, null, Modifier.size(16.dp).rotate(if (showDone) 180f else 0f), tint = cs.onSurfaceVariant)
                    }
                }
                if (showDone) rows(done)
            }
        }
    }
    deleting?.let { t ->
        ClayDialog("Delete “${t.title}”?", "It won't run again. Its history goes too.", "Delete",
            { deleting = null; act("delete it") { Api.obj("api/tasks/${t.id}", "DELETE") } }, { deleting = null }, danger = true)
    }
}

/** What the strips' colours mean. */
@Composable
private fun Marks() = Row(Modifier.padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
    for ((m, name) in listOf("done" to "Done", "quiet" to "Nothing new", "failed" to "Failed")) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Mark(m); Words(name, 12, 16, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun Mark(m: String) = Box(Modifier.size(6.dp, 14.dp).background(when (m) { "done" -> OK; "failed" -> FAILED; "partly" -> ATTENTION; "running" -> MaterialTheme.colorScheme.primary; else -> MaterialTheme.colorScheme.outline }, androidx.compose.foundation.shape.RoundedCornerShape(2.dp)))

/** How the last ten runs went, oldest first. */
@Composable
private fun RunStrip(recent: List<String>) {
    if (recent.isEmpty()) return
    val words = recent.groupingBy { it }.eachCount().entries.joinToString { (m, n) -> "$n " + when (m) { "quiet" -> "with nothing new"; "partly" -> "partly done"; else -> m } }
    Row(Modifier.semantics(mergeDescendants = true) { contentDescription = "Last runs: $words" }, horizontalArrangement = Arrangement.spacedBy(3.dp)) { for (m in recent) Mark(m) }
}

/** One task: its name and next run in a row, or, opened, a card with what it does, how it last went, Delete and Run now. */
@Composable
private fun TaskRow(t: TaskItem, bot: Bot?, open: Boolean, first: Boolean, tap: () -> Unit, toggle: (Boolean) -> Unit, runNow: () -> Unit, delete: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    val head: @Composable (String) -> Unit = { detail ->
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp)) {
            if (bot != null) SkillIcon(bot, dot = dot(false, t.running), ground = if (open) cs.surface else cs.background)
            TwoLines(t.title, detail)
            if (!t.finished) Box(Modifier.semantics { contentDescription = t.title }) { ClaySwitch(t.enabled, toggle) }
        }
    }
    val failed = t.lastStatus == "error"
    if (!open) {
        val next = when { t.running -> "Running"; t.finished -> t.lastAt?.let { friendly(it) }.orEmpty(); !t.enabled -> "Paused"; else -> t.nextRunAt?.let { friendly(it) }.orEmpty() }
        return Column(Modifier.fillMaxWidth().clickable(interactionSource = null, indication = null, onClick = tap).padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            head(if (failed && !t.running) listOf("Failed", next).filter { it.isNotEmpty() }.joinToString(" · ") else next)
            if (t.repeats) Box(Modifier.padding(start = 43.dp)) { RunStrip(t.recent) }
        }
    }
    Card(Modifier.padding(top = if (first) 0.dp else 4.dp, bottom = 4.dp), onClick = tap) {
        head(t.whenText)
        if (t.repeats) Box(Modifier.padding(start = 43.dp, top = 6.dp)) { RunStrip(t.recent) }
        if (t.prompt.isNotBlank() && t.prompt != t.title) Words(t.prompt, modifier = Modifier.padding(top = 10.dp), maxLines = Int.MAX_VALUE)
        if (failed) t.lastSummary?.let { Words(it, 14, 20, color = cs.onSurfaceVariant, modifier = Modifier.padding(top = 8.dp), maxLines = 4) } // why it failed
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (t.lastStatus != null) Box(Modifier.size(9.dp).background(if (failed) FAILED else OK, CircleShape))
            Words(when { t.running -> "Running now"; t.lastStatus == null -> "Not run yet"; else -> (if (failed) "Failed" else "OK") + t.lastAt?.let { " · " + friendly(it) }.orEmpty() },
                14, 21, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f))
            SquareButton(Glyph.trash, "Delete", tint = cs.error, onClick = delete)
            if (!t.running) SquareButton(Glyph.play, "Run now", primary = true, onClick = runNow)
        }
    }
}

// ---------- Settings ----------

@Composable
fun SettingsPage(onDisconnect: () -> Unit) {
    var remote by remember { mutableStateOf<JSONObject?>(null) }
    var online by remember { mutableStateOf<Boolean?>(null) }
    var health by remember { mutableStateOf<JSONObject?>(null) }
    var connections by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var confirmDisconnect by remember { mutableStateOf(false) }
    val c = LocalContext.current
    LaunchedEffect(Unit) {
        health = runCatching { Api.obj("api/health") }.getOrNull()
        online = health != null
        remote = runCatching { Api.obj("api/remote") }.getOrNull()
        connections = runCatching { Api.arr("api/integrations").list { it } }.getOrDefault(emptyList())
    }
    PageTitle("Settings")
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (android.os.Build.VERSION.SDK_INT >= 31) { Section("Appearance"); ThemePicker() }
        if (connections.isNotEmpty()) { Section("Connections"); Connections(connections) }
        Section("Phone access")
        Text("What your skills can use on this phone.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp, bottom = 4.dp))
        PermissionList()
        Section("Security")
        AppLock()
        Section("Cards")
        CardList()
        Section("Gork server")
        ClayCard(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    ClayTile(Icons.Outlined.Computer)
                    Column(Modifier.padding(start = 12.dp).weight(1f)) {
                        Text("Gork server", style = MaterialTheme.typography.titleMedium)
                        Text(Api.base.removePrefix("http://").removePrefix("https://"), fontFamily = Mono, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Box(Modifier.size(8.dp).background(when (online) { true -> OK; false -> MaterialTheme.colorScheme.error; null -> MaterialTheme.colorScheme.outline }, CircleShape))
                    Text(when (online) { true -> "Connected"; false -> "Can't reach it"; null -> "Checking…" }, style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 6.dp))
                }
                remote?.optString("owner")?.takeIf { it.isNotEmpty() }?.let { Text("Only $it's devices can use it.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                Text("Models are chosen in Gork on your computer.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 10.dp))
                ClayButton("Connect to a different Gork", { confirmDisconnect = true }, Modifier.padding(top = 14.dp).fillMaxWidth(), ClayKind.Tint, height = 46.dp)
            }
        }
        Section("About")
        val info = remember { c.packageManager.getPackageInfo(c.packageName, 0) }
        val server = health?.optString("version")?.takeIf { it.isNotEmpty() }?.let { " · gorkd $it (build ${health?.optString("build")})" } ?: ""
        Text("Gork ${info.versionName} (build ${info.longVersionCode})$server", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp, bottom = 24.dp))
    }
    if (confirmDisconnect) ClayDialog("Disconnect from this Gork?", "You'll type a new address next. Nothing on the server is deleted.", "Disconnect",
        { confirmDisconnect = false; onDisconnect() }, { confirmDisconnect = false })
}

/** What Gork is connected to, trouble first. Set up on the Mac, where the sign-ins are. */
@Composable
private fun Connections(all: List<JSONObject>) = ClayCard(Modifier.fillMaxWidth()) {
    val cs = MaterialTheme.colorScheme
    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
        for (i in all.sortedBy { when (it.optString("status")) { "attention" -> 0; "connected" -> 1; else -> 2 } }) Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            val status = i.optString("status")
            Box(Modifier.size(10.dp).background(when (status) { "connected" -> OK; "attention" -> ATTENTION; else -> cs.outline }, CircleShape))
            TwoLines(i.optString("name"), listOf(when (status) { "connected" -> "Connected"; "attention" -> "Needs a look"; else -> "Not set up" }, i.optString("detail")).filter { it.isNotBlank() }.joinToString(", "))
        }
        Words("Set these up in Gork on your computer, under Settings.", 14, 20, color = cs.onSurfaceVariant, modifier = Modifier.padding(vertical = 8.dp), maxLines = 2)
    }
}

@Composable
private fun Section(title: String) = SectionLabel(title)

// ---------- Cards ----------
// gorkd seals the number and code; the app only ever gets back the label, brand, last 4 and expiry.

@Composable
private fun CardList() {
    var cards by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var adding by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var number by remember { mutableStateOf("") }
    var exp by remember { mutableStateOf("") }
    var cvc by remember { mutableStateOf("") }
    var label by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val cs = MaterialTheme.colorScheme
    suspend fun load() { runCatching { Api.arr("api/cards").list { it } }.onSuccess { cards = it } }
    LaunchedEffect(Unit) { load() }

    Text("Skills with the Payments tool can pay with these in the browser. Every payment asks you first. They never see the number.",
        style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp, bottom = 4.dp))
    for (c in cards) ClayCard(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(start = 12.dp, end = 6.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            ClayTile(Icons.Outlined.CreditCard)
            Column(Modifier.padding(start = 12.dp).weight(1f)) {
                val brand = c.getString("brand").replaceFirstChar { it.uppercase() }
                val label = c.getString("label").takeUnless { it.equals(brand, true) }?.let { "$it · " }.orEmpty()
                Text("$label$brand ••${c.getString("last4")}", style = MaterialTheme.typography.titleMedium)
                Text("Expires ${c.getString("exp")}", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
            }
            ClayIconButton(Icons.Outlined.Delete, "Remove card", { removing = c }, size = 38.dp)
        }
    }
    if (adding) ClayCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val digits = KeyboardOptions(keyboardType = KeyboardType.Number)
            ClayField(number, { number = it.take(23) }, Modifier.fillMaxWidth(), "4242 4242 4242 4242", "Card number", keyboard = digits)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                ClayField(exp, { exp = it.take(7) }, Modifier.weight(1f), "MM/YY", "Expiry")
                ClayField(cvc, { cvc = it.filter(Char::isDigit).take(4) }, Modifier.weight(1f), "123", "Security code",
                    keyboard = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), visual = PasswordVisualTransformation())
            }
            ClayField(label, { label = it.take(40) }, Modifier.fillMaxWidth(), "Personal", "Label (optional)")
            error?.let { Text(it, color = cs.error, style = MaterialTheme.typography.bodySmall) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ClayButton(if (saving) "Saving…" else "Save card", {
                    saving = true; error = null
                    scope.launch {
                        runCatching { Api.obj("api/cards", "POST", JSONObject().put("number", number).put("exp", exp).put("cvc", cvc).put("label", label)) }
                            .onSuccess { adding = false; number = ""; exp = ""; cvc = ""; label = ""; load() }
                            .onFailure { error = it.message }
                        saving = false
                    }
                }, enabled = !saving && number.count(Char::isDigit) >= 12 && exp.length >= 4 && cvc.length >= 3, height = 44.dp)
                ClayButton("Cancel", { adding = false; error = null }, kind = ClayKind.Secondary, height = 44.dp)
            }
        }
    } else ClayButton("Add card", { adding = true }, Modifier.fillMaxWidth(), ClayKind.Secondary, Icons.Outlined.Add, height = 46.dp)
    removing?.let { c ->
        ClayDialog("Remove ${c.getString("label")}?", "Skills won't be able to pay with it. Gork deletes its encrypted copy.", "Remove",
            { removing = null; scope.launch { runCatching { Api.obj("api/cards/${c.getInt("id")}", "DELETE") }; load() } }, { removing = null }, danger = true)
    }
}

// ---------- App lock ----------
// MainActivity asks for the fingerprint, face or screen lock when the app opens, and after a minute away.

@Composable
private fun AppLock() {
    val c = LocalContext.current
    val prefs = remember { c.getSharedPreferences("gork", android.content.Context.MODE_PRIVATE) }
    var on by remember { mutableStateOf(prefs.getBoolean("lock", false)) }
    // Without a screen lock there's nothing to unlock with, so the toggle can't turn on.
    val can = remember { androidx.biometric.BiometricManager.from(c).canAuthenticate(androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG or androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL) == androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS }
    ClayCard(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            ClayTile(Icons.Outlined.Fingerprint)
            Column(Modifier.padding(horizontal = 12.dp).weight(1f)) {
                Text("Unlock with biometrics", style = MaterialTheme.typography.titleMedium)
                Text(if (can) "Ask for your fingerprint, face or screen lock when Gork opens" else "Set up a screen lock in Android settings first",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            // Both ways ask first: turning it on proves the prompt works, turning it off can't be done by whoever holds the unlocked phone.
            val scope = rememberCoroutineScope()
            ClaySwitch(on && can) { want -> if (can) scope.launch {
                if ((c as MainActivity).confirm(if (want) "Turn on biometric unlock" else "Turn off biometric unlock")) { on = want; prefs.edit().putBoolean("lock", want).apply() }
            } }
        }
    }
}

// ---------- Appearance ----------
// Android's per-app night mode: everything that follows dark mode (chat, avatars, widgets) follows this. Android 12+.

@androidx.annotation.RequiresApi(31)
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ThemePicker() {
    val c = LocalContext.current
    val prefs = remember { c.getSharedPreferences("gork", android.content.Context.MODE_PRIVATE) }
    var mode by remember { mutableStateOf(prefs.getString("theme", "system")!!) }
    val modes = listOf("system" to "System", "light" to "Light", "dark" to "Dark")
    ClaySegmented(modes, mode, { id ->
                mode = id
                prefs.edit().putString("theme", id).apply()
                c.getSystemService(android.app.UiModeManager::class.java).setApplicationNightMode(
                    when (id) { "light" -> android.app.UiModeManager.MODE_NIGHT_NO; "dark" -> android.app.UiModeManager.MODE_NIGHT_YES; else -> android.app.UiModeManager.MODE_NIGHT_AUTO })
                GorkWidgets.refresh(c)
            })
}
