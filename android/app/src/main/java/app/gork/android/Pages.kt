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
fun TasksPage(bots: List<Bot>, snack: SnackbarHostState, back: () -> Unit) {
    var tasks by remember { mutableStateOf<List<TaskItem>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<TaskItem?>(null) }
    val scope = rememberCoroutineScope()
    suspend fun load() { runCatching { Api.arr("api/tasks").list(TaskItem::of) }.onSuccess { tasks = it; error = null }.onFailure { error = it.message } }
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
                    runNow = { act("run it") { Api.obj("api/tasks/${t.id}/run", "POST"); snack.showSnackbar("Running “${t.title}”") } },
                    delete = { deleting = t })
            }
        }
    }
    deleting?.let { t ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("Delete “${t.title}”?") },
            text = { Text("It won't run again. Its history goes too.") },
            confirmButton = { TextButton({ deleting = null; act("delete it") { Api.obj("api/tasks/${t.id}", "DELETE") } }) { Text("Delete", color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton({ deleting = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun TaskCard(t: TaskItem, bot: Bot?, toggle: (Boolean) -> Unit, runNow: () -> Unit, delete: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    val cs = MaterialTheme.colorScheme
    Surface(onClick = { open = !open }, shape = RoundedCornerShape(20.dp), color = cs.surface, shadowElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (bot != null) Avatar(bot, 44.dp, working = t.running)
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
                Switch(t.enabled, toggle)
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
                        FilledTonalButton(runNow, enabled = !t.running) { Icon(Icons.Outlined.PlayArrow, null, Modifier.size(18.dp)); Spacer(Modifier.width(4.dp)); Text("Run now") }
                        OutlinedButton(delete) { Icon(Icons.Outlined.Delete, null, Modifier.size(18.dp)); Spacer(Modifier.width(4.dp)); Text("Delete") }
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
        Section("Gork server")
        Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface, shadowElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(10.dp).background(when (online) { true -> MaterialTheme.colorScheme.tertiary; false -> MaterialTheme.colorScheme.error; null -> MaterialTheme.colorScheme.outline }, CircleShape))
                    Text(when (online) { true -> "Connected"; false -> "Can't reach it"; null -> "Checking…" }, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 8.dp))
                }
                Text(Api.base, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 6.dp))
                remote?.optString("owner")?.takeIf { it.isNotEmpty() }?.let { Text("Only $it's devices can use it.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                Text("Models, email and Google are set up in Gork on your computer.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 10.dp))
                OutlinedButton({ confirmDisconnect = true }, Modifier.padding(top = 12.dp).fillMaxWidth(), shape = RoundedCornerShape(14.dp)) { Text("Connect to a different Gork") }
            }
        }
        Section("Cards")
        CardList()
        Section("Phone access")
        Text("What your bots can use on this phone.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp, bottom = 4.dp))
        PermissionList()
        Section("About")
        val info = remember { c.packageManager.getPackageInfo(c.packageName, 0) }
        val server = health?.optString("version")?.takeIf { it.isNotEmpty() }?.let { " · gorkd $it (build ${health?.optString("build")})" } ?: ""
        Text("Gork ${info.versionName} (build ${info.longVersionCode})$server", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp, bottom = 24.dp))
    }
    if (confirmDisconnect) AlertDialog(
        onDismissRequest = { confirmDisconnect = false },
        title = { Text("Disconnect from this Gork?") },
        text = { Text("You'll type a new address next. Nothing on the server is deleted.") },
        confirmButton = { TextButton({ confirmDisconnect = false; onDisconnect() }) { Text("Disconnect") } },
        dismissButton = { TextButton({ confirmDisconnect = false }) { Text("Cancel") } },
    )
}

@Composable
private fun Section(title: String) {
    Text(title.uppercase(), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(start = 4.dp, top = 12.dp, bottom = 2.dp))
}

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
    for (c in cards) Surface(shape = RoundedCornerShape(20.dp), color = cs.surface, shadowElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(start = 16.dp, end = 6.dp, top = 10.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.CreditCard, null, tint = cs.primary)
            Column(Modifier.padding(start = 12.dp).weight(1f)) {
                val brand = c.getString("brand").replaceFirstChar { it.uppercase() }
                val label = c.getString("label").takeUnless { it.equals(brand, true) }?.let { "$it · " }.orEmpty()
                Text("$label$brand ••${c.getString("last4")}", style = MaterialTheme.typography.titleMedium)
                Text("Expires ${c.getString("exp")}", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
            }
            IconButton({ removing = c }) { Icon(Icons.Outlined.Delete, "Remove card", tint = cs.onSurfaceVariant) }
        }
    }
    if (adding) Surface(shape = RoundedCornerShape(20.dp), color = cs.surface, shadowElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val digits = KeyboardOptions(keyboardType = KeyboardType.Number)
            OutlinedTextField(number, { number = it.take(23) }, Modifier.fillMaxWidth(), label = { Text("Card number") }, singleLine = true, keyboardOptions = digits)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(exp, { exp = it.take(7) }, Modifier.weight(1f), label = { Text("MM/YY") }, singleLine = true)
                OutlinedTextField(cvc, { cvc = it.filter(Char::isDigit).take(4) }, Modifier.weight(1f), label = { Text("CVC") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), visualTransformation = PasswordVisualTransformation())
            }
            OutlinedTextField(label, { label = it.take(40) }, Modifier.fillMaxWidth(), label = { Text("Label (optional)") }, placeholder = { Text("Personal") }, singleLine = true)
            error?.let { Text(it, color = cs.error, style = MaterialTheme.typography.bodySmall) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button({
                    saving = true; error = null
                    scope.launch {
                        runCatching { Api.obj("api/cards", "POST", JSONObject().put("number", number).put("exp", exp).put("cvc", cvc).put("label", label)) }
                            .onSuccess { adding = false; number = ""; exp = ""; cvc = ""; label = ""; load() }
                            .onFailure { error = it.message }
                        saving = false
                    }
                }, enabled = !saving && number.count(Char::isDigit) >= 12 && exp.length >= 4 && cvc.length >= 3) { Text(if (saving) "Saving…" else "Save card") }
                OutlinedButton({ adding = false; error = null }) { Text("Cancel") }
            }
        }
    } else OutlinedButton({ adding = true }, Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp)) {
        Icon(Icons.Outlined.Add, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Add card")
    }
    removing?.let { c ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text("Remove ${c.getString("label")}?") },
            text = { Text("Bots won't be able to pay with it. Gork deletes its encrypted copy.") },
            confirmButton = { TextButton({ removing = null; scope.launch { runCatching { Api.obj("api/cards/${c.getInt("id")}", "DELETE") }; load() } }) { Text("Remove", color = cs.error) } },
            dismissButton = { TextButton({ removing = null }) { Text("Cancel") } },
        )
    }
}
