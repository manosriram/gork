package app.gork.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Grouped so related skills sit together. Payments works through the browser, so it's off until Browser is on.
private val SKILLS = listOf(
    "People" to listOf("email" to "Email", "calendar" to "Calendar", "phone" to "Phone", "reminders" to "Reminders"),
    "Web and money" to listOf("browser" to "Browser", "payments" to "Payments"),
    "Home" to listOf("machines" to "Machines", "files" to "Files", "google" to "Google Workspace", "photos" to "Photos"),
    "Everyday" to listOf("tools" to "Tools", "swiggy" to "Swiggy"),
)
private val AUTONOMY = listOf(
    Triple("ask", "Ask me first", "Checks with you before every action."),
    Triple("balanced", "Balanced", "Acts on its own, asks before anything big."),
    Triple("auto", "Just do it", "Gets it done. Only asks before paying."),
)

/** Create a skill (bot == null) or change one. done gets the saved skill's id, or null when cancelled or deleted. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BotEditor(bot: Bot?, snack: SnackbarHostState, start: (Bot) -> Unit, done: (String?, Boolean) -> Unit) {
    var name by remember { mutableStateOf(bot?.name ?: "") }
    var persona by remember { mutableStateOf(bot?.persona ?: "") }
    // Empty until picked: gorkd gives a new bot a free colour, and an icon that fits its skills.
    var color by remember { mutableStateOf(bot?.color.orEmpty()) }
    var icon by remember { mutableStateOf(bot?.icon.orEmpty()) }
    var useFor by remember { mutableStateOf(bot?.useFor.orEmpty()) }
    val skills = remember { mutableStateListOf<String>().apply { addAll(bot?.skills.orEmpty()) } }
    var autonomy by remember { mutableStateOf(bot?.autonomy ?: "balanced") }
    var saving by remember { mutableStateOf(false) }
    var describing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmDelete by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val cs = MaterialTheme.colorScheme
    // A new bot starts with one question; Gork drafts the name, description, skills and independence from the answer.
    var asking by remember { mutableStateOf(bot == null) }
    var idea by remember { mutableStateOf("") }
    var drafting by remember { mutableStateOf(false) }
    var drafted by remember { mutableStateOf(false) }
    if (asking) {
        fun draft() = scope.launch {
            drafting = true; error = null
            runCatching { Api.obj("api/bots/draft", "POST", JSONObject().put("idea", idea.trim())) }
                .onSuccess { d ->
                    name = d.getString("name"); persona = d.getString("persona"); useFor = d.optString("use_for"); autonomy = d.optString("autonomy", "balanced")
                    skills.clear(); d.optJSONArray("skills")?.let { a -> for (i in 0 until a.length()) skills.add(a.getString(i)) }
                    icon = d.optString("icon"); drafted = true; asking = false
                }
                .onFailure { error = it.message }
            drafting = false
        }
        IdeaStep(idea, { idea = it.take(500) }, drafting, error, draft = { draft() }, manual = { error = null; asking = false }, cancel = { done(null, false) })
        return
    }
    fun save() = scope.launch {
        saving = true; error = null
        val body = JSONObject().put("name", name.trim()).put("persona", persona.trim())
            .put("skills", JSONArray(skills.toList())).put("autonomy", autonomy).put("use_for", useFor.trim())
        if (color.isNotEmpty() && color != bot?.color) body.put("color", color)
        if (icon.isNotEmpty() && icon != bot?.icon) body.put("icon", icon)
        runCatching { if (bot == null) Api.obj("api/bots", "POST", body) else Api.obj("api/bots/${bot.id}", "PUT", body) }
            .onSuccess { done(it.getString("id"), true) }
            .onFailure { error = it.message }
        saving = false
    }

    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        CircleIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", { done(null, false) })
        Text(if (bot == null) "New skill" else bot.name, style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(start = 14.dp).weight(1f))
        if (bot != null && bot.enabled) ClayButton("Start a job", { start(bot) }, kind = ClayKind.Tint, height = 38.dp)
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (drafted) Text("Gork drafted this from “${idea.trim()}”. Change anything, then create it.", style = MaterialTheme.typography.bodyMedium, color = cs.onSurfaceVariant)
        if (bot != null) ByTalking(bot, { JSONObject().put("name", name).put("persona", persona).put("use_for", useFor).put("skills", JSONArray(skills.toList())).put("autonomy", autonomy) }) { d ->
            persona = d.getString("persona"); useFor = d.optString("use_for"); autonomy = d.optString("autonomy", autonomy)
            d.optJSONArray("skills")?.let { a -> skills.clear(); for (i in 0 until a.length()) skills.add(a.getString(i)) }
        }
        // Gork's look is fixed. Everyone else picks a colour and an icon.
        if (bot?.isMaster == true) Box(Modifier.fillMaxWidth().padding(vertical = 6.dp), contentAlignment = Alignment.Center) { GorkClayAvatar(96.dp) }
        else LookPicker(color, icon, { color = it }, { icon = it })
        Label("Name")
        ClayField(name, { name = it.take(40) }, Modifier.fillMaxWidth(), "e.g. Trip Buddy")
        if (bot?.isMaster != true) {
            Label("Use it for")
            ClayField(useFor, { useFor = it.take(120) }, Modifier.fillMaxWidth(), bot?.role ?: "e.g. Flights, stays and trip prices")
        }
        Label(if (bot?.isMaster == true) "How Gork works" else "How to do it")
        Box(Modifier.fillMaxWidth()) {
            ClayField(persona, { persona = it.take(4000) }, Modifier.fillMaxWidth(), "You are Trip Buddy. You plan weekend trips: trains, stays, and a short day plan.",
                singleLine = false, minHeight = 140.dp)
            // The wand: write this from the name (replaces what's there). Nothing is saved until Save.
            FilledIconButton({
                scope.launch {
                    describing = true; error = null
                    runCatching { Api.obj("api/bots/describe", "POST", JSONObject().put("name", name.trim()).put("skills", JSONArray(skills.toList()))) }
                        .onSuccess { persona = it.getString("persona").take(4000) }
                        .onFailure { error = it.message }
                    describing = false
                }
            }, Modifier.align(Alignment.BottomEnd).padding(8.dp).size(40.dp), enabled = name.isNotBlank() && !describing) {
                if (describing) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = LocalContentColor.current)
                else Icon(Icons.Outlined.AutoAwesome, "Write the description from the name")
            }
        }
        if (bot?.isMaster != true) {
            Label("Tools")
            for ((group, items) in SKILLS) {
                Text(group, style = MaterialTheme.typography.labelMedium, color = cs.onSurfaceVariant)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    for ((id, label) in items) ClayChip(label, id in skills, {
                        if (id in skills) skills.remove(id) else skills.add(id)
                        if ("browser" !in skills) skills.remove("payments") // payments goes through the browser
                    }, enabled = id != "payments" || "browser" in skills)
                }
            }
        }
        Label("Before acting")
        ClaySegmented(AUTONOMY.map { it.first to it.second }, autonomy, { autonomy = it })
        Text(AUTONOMY.first { it.first == autonomy }.third, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
        error?.let { Text(it, color = cs.error, style = MaterialTheme.typography.bodyMedium) }
        ClayButton(if (saving) "Saving…" else if (bot == null) "Create skill" else "Save", { save() }, Modifier.fillMaxWidth().padding(top = 10.dp),
            enabled = name.isNotBlank() && persona.isNotBlank() && !saving, height = 54.dp)
        if (bot != null && !bot.isMaster) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Text("Delete ${bot.name}", style = MaterialTheme.typography.labelLarge, color = cs.error, modifier = Modifier.clip(CircleShape).clickable { confirmDelete = true }.padding(14.dp))
        }
        Spacer(Modifier.height(24.dp))
    }
    if (confirmDelete && bot != null) ClayDialog("Delete ${bot.name}?", "Its chats and tasks go too.", "Delete", {
        confirmDelete = false
        scope.launch { runCatching { Api.obj("api/bots/${bot.id}", "DELETE") }.onSuccess { done(null, true) }.onFailure { snack.showSnackbar("Couldn't delete: ${it.message}") } }
    }, { confirmDelete = false }, danger = true)
}

/** "Never pick red-eyes": Gork works the change into the form below, for you to look over and save, or undo. */
@Composable
private fun ByTalking(bot: Bot, now: () -> JSONObject, fill: (JSONObject) -> Unit) {
    val cs = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    var ask by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var said by remember { mutableStateOf<String?>(null) }
    var before by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    Label("Change it by talking")
    ClayField(ask, { ask = it.take(1000) }, Modifier.fillMaxWidth(), "Tell Gork what to change", singleLine = false)
    if (ask.isNotBlank()) ClayButton(if (busy) "Changing…" else "Change it", {
        scope.launch {
            busy = true; error = null
            val was = now()
            runCatching { Api.obj("api/bots/${bot.id}/revise", "POST", now().put("ask", ask.trim())) }
                .onSuccess { fill(it); before = was; said = it.optString("said"); ask = "" }.onFailure { error = it.message }
            busy = false
        }
    }, Modifier.fillMaxWidth(), enabled = !busy, height = 46.dp)
    error?.let { Text(it, color = cs.error, style = MaterialTheme.typography.bodyMedium) }
    said?.let { text ->
        Column(Modifier.fillMaxWidth().background(cs.primaryContainer, androidx.compose.foundation.shape.RoundedCornerShape(10.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Words(text, maxLines = 6)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Words("Not saved yet: look it over, then Save.", 14, 20, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f), maxLines = 2)
                ClayButton("Undo", { before?.let(fill); said = null }, kind = ClayKind.Secondary, height = 38.dp)
            }
        }
    }
}

@Composable
private fun Label(text: String) = SectionLabel(text)

private val IDEAS = listOf("Plans my weekend trips", "Keeps an eye on my bills", "Sums up my inbox every morning", "Sorts my new photos", "Checks on my home servers")

/** Step one of a new skill: say what it should do, in a sentence. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun IdeaStep(idea: String, onIdea: (String) -> Unit, drafting: Boolean, error: String?, draft: () -> Unit, manual: () -> Unit, cancel: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        CircleIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", cancel)
        Text("New skill", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(start = 14.dp))
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(Modifier.fillMaxWidth().padding(top = 8.dp), contentAlignment = Alignment.Center) { GorkClayAvatar(96.dp) }
        Text("What should Gork do your way?", style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        Text("Say it in a sentence. Gork drafts the rest, and you can change anything before it's made.", style = MaterialTheme.typography.bodyMedium,
            color = cs.onSurfaceVariant, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        ClayField(idea, onIdea, Modifier.fillMaxWidth(), "e.g. Finds cheap flights and tells me when prices drop", singleLine = false, minHeight = 110.dp)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (i in IDEAS) ClayChip(i, idea == i, { onIdea(i) })
        }
        error?.let { Text(it, color = cs.error, style = MaterialTheme.typography.bodyMedium) }
        ClayButton(if (drafting) "Drafting…" else "Draft it", draft, Modifier.fillMaxWidth().padding(top = 6.dp), enabled = idea.isNotBlank() && !drafting, height = 54.dp)
        ClayButton("Fill it in myself", manual, Modifier.fillMaxWidth(), ClayKind.Quiet, height = 44.dp)
    }
}

