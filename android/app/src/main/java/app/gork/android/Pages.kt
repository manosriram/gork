package app.gork.android

import android.text.format.DateUtils
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation

@Composable
private fun PageHeader(title: String, back: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        CircleIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", back)
        Text(title, style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(start = 14.dp))
    }
}

// ---------- Tasks ----------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TasksPage(bots: List<Bot>, snack: SnackbarHostState, open: (bot: String, conversation: Int, title: String) -> Unit, back: () -> Unit) {
    var tasks by remember { mutableStateOf<List<TaskItem>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<TaskItem?>(null) }
    val scope = rememberCoroutineScope()
    suspend fun load() { runCatching { Api.arr("api/tasks").list(TaskItem::of) }.onSuccess { fresh ->
        // The server puts enabled tasks first: keep the order on screen so a toggle doesn't move the card. New ones go last.
        val at = tasks.orEmpty().withIndex().associate { (i, t) -> t.id to i }
        tasks = fresh.sortedBy { at[it.id] ?: Int.MAX_VALUE }; error = null }.onFailure { error = it.message } }
    fun act(what: String, block: suspend () -> Unit) = scope.launch { runCatching { block() }.onFailure { snack.showSnackbar("Couldn't $what: ${it.message}") }; load() }
    LaunchedEffect(Unit) { load() }

    PageHeader("Tasks", back)
    PullToRefreshBox(refreshing, { scope.launch { refreshing = true; load(); refreshing = false } }, Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            error?.let { item { ErrorCard(it) { scope.launch { load() } } } }
            if (tasks == null && error == null) item { Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() } }
            if (tasks?.isEmpty() == true) item {
                Column(Modifier.fillMaxWidth().padding(top = 60.dp, start = 24.dp, end = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Outlined.EventNote, null, Modifier.size(56.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text("No tasks yet", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 12.dp))
                    Text("Ask Gork: “Remind me to pay rent on the 1st, every month.”", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
                }
            }
            items(tasks.orEmpty(), key = { it.id }) { t ->
                TaskCard(t, bots.firstOrNull { it.id == t.botId },
                    toggle = { on -> act("change it") { Api.obj("api/tasks/${t.id}", "PUT", JSONObject().put("enabled", on)) } },
                    runNow = { act("run it") {
                        // A run opens its chat, where the bot is shown at work; a reminder just goes out.
                        val c = Api.obj("api/tasks/${t.id}/run", "POST").optInt("conversation_id")
                        if (!t.remind && c > 0) open(t.botId, c, t.title) else snack.showSnackbar("Sent “${t.title}”")
                    } },
                    delete = { deleting = t })
            }
        }
    }
    deleting?.let { t ->
        ClayDialog("Delete “${t.title}”?", "It won't run again. Its history goes too.", "Delete",
            { deleting = null; act("delete it") { Api.obj("api/tasks/${t.id}", "DELETE") } }, { deleting = null }, danger = true)
    }
}

@Composable
private fun TaskCard(t: TaskItem, bot: Bot?, toggle: (Boolean) -> Unit, runNow: () -> Unit, delete: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    val cs = MaterialTheme.colorScheme
    ClayCard(Modifier.fillMaxWidth(), onClick = { open = !open }) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (bot != null) Avatar(bot, 44.dp, working = t.running, idle = false)
                Column(Modifier.padding(horizontal = 12.dp).weight(1f)) {
                    Text(t.title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
                        Icon(if (t.remind) Icons.Outlined.NotificationsNone else Icons.Outlined.Bolt, null, Modifier.size(14.dp), tint = cs.onSurfaceVariant)
                        Text((if (t.remind) "Reminder · " else "") + t.whenText, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp))
                    }
                    val next = t.nextRunAt
                    if (t.enabled && next != null) Text("Next " + DateUtils.getRelativeTimeSpanString(next, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS), style = MaterialTheme.typography.bodySmall, color = cs.primary)
                    if (!t.enabled) Text("Paused", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
                }
                ClaySwitch(t.enabled, toggle)
            }
            AnimatedVisibility(open) {
                Column(Modifier.padding(top = 12.dp)) {
                    if (t.prompt.isNotBlank() && t.prompt != t.title) Text(t.prompt, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(bottom = 8.dp))
                    if (t.lastStatus != null) {
                        val at = t.lastAt?.let { " · " + DateUtils.getRelativeTimeSpanString(it, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS) }.orEmpty()
                        Text(when (t.lastStatus) { "error" -> "Last run failed"; "running" -> "Running now"; else -> "Last run OK" } + at,
                            style = MaterialTheme.typography.labelMedium, color = if (t.lastStatus == "error") cs.error else cs.onSurfaceVariant)
                        t.lastSummary?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, maxLines = 4, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp)) }
                    }
                    Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        ClayButton("Run now", runNow, kind = ClayKind.Tint, icon = Icons.Outlined.PlayArrow, enabled = !t.running, height = 40.dp)
                        ClayButton("Delete", delete, kind = ClayKind.Secondary, icon = Icons.Outlined.Delete, height = 40.dp)
                    }
                }
            }
        }
    }
}

// ---------- Settings ----------

@Composable
fun SettingsPage(onDisconnect: () -> Unit, back: () -> Unit) {
    var remote by remember { mutableStateOf<JSONObject?>(null) }
    var online by remember { mutableStateOf<Boolean?>(null) }
    var health by remember { mutableStateOf<JSONObject?>(null) }
    var confirmDisconnect by remember { mutableStateOf(false) }
    val c = LocalContext.current
    LaunchedEffect(Unit) {
        health = runCatching { Api.obj("api/health") }.getOrNull()
        online = health != null
        remote = runCatching { Api.obj("api/remote") }.getOrNull()
    }
    PageHeader("Settings", back)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (android.os.Build.VERSION.SDK_INT >= 31) { Section("Appearance"); ThemePicker() }
        Section("Phone access")
        Text("What your bots can use on this phone.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp, bottom = 4.dp))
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
                    Box(Modifier.size(8.dp).background(when (online) { true -> androidx.compose.ui.graphics.Color(0xFF2F9E44); false -> MaterialTheme.colorScheme.error; null -> MaterialTheme.colorScheme.outline }, CircleShape))
                    Text(when (online) { true -> "Connected"; false -> "Can't reach it"; null -> "Checking…" }, style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 6.dp))
                }
                remote?.optString("owner")?.takeIf { it.isNotEmpty() }?.let { Text("Only $it's devices can use it.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                Text("Models, email and Google are set up in Gork on your computer.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 10.dp))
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

    Text("Bots with the Payments skill can pay with these in the browser. Every payment asks you first. Bots never see the number.",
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
        ClayDialog("Remove ${c.getString("label")}?", "Bots won't be able to pay with it. Gork deletes its encrypted copy.", "Remove",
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
