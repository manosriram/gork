package app.gork.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Grouped so related skills sit together. Payments works through the browser, so it's off until Browser is on.
private val SKILLS = listOf(
    "People" to listOf("email" to "Email", "calendar" to "Calendar", "phone" to "Phone", "reminders" to "Reminders"),
    "Web and money" to listOf("browser" to "Browser", "payments" to "Payments", "swiggy" to "Swiggy"),
    "Home" to listOf("machines" to "Machines", "files" to "Files", "photos" to "Photos"),
    "Everyday" to listOf("tools" to "Tools"),
)
private val AUTONOMY = listOf(
    Triple("ask", "Ask me first", "Checks with you before every action."),
    Triple("balanced", "Balanced", "Acts on its own, asks before anything big."),
    Triple("auto", "Just do it", "Gets it done. Only asks before paying."),
)

/** Create a bot (bot == null) or edit one. done gets the saved bot's id, or null when cancelled or deleted. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BotEditor(bot: Bot?, snack: SnackbarHostState, done: (String?, Boolean) -> Unit) {
    var name by remember { mutableStateOf(bot?.name ?: "") }
    var persona by remember { mutableStateOf(bot?.persona ?: "") }
    // A new bot's shape, face and colour follow its name until the person picks one.
    var autoLook by remember { mutableStateOf(bot == null) }
    var shape by remember { mutableStateOf(Clay.shape(bot?.shape ?: "circle")) }
    var mood by remember { mutableStateOf(Clay.mood(bot?.mood ?: "dots")) }
    var tone by remember { mutableStateOf(Clay.tone(bot?.tone ?: "", bot?.isMaster == true).hex) }
    fun follow(n: String) {
        if (!autoLook) return
        val s = Blocks.nameSeed(n)
        shape = Clay.shapes[s % Clay.shapes.size].first; mood = Clay.faces[(s / 3) % Clay.faces.size].first; tone = Clay.tones[(s / 33) % Clay.tones.size].hex
    }
    LaunchedEffect(Unit) { follow(name) }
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
    var lookOpen by remember { mutableStateOf(false) }
    if (asking) {
        fun draft() = scope.launch {
            drafting = true; error = null
            runCatching { Api.obj("api/bots/draft", "POST", JSONObject().put("idea", idea.trim())) }
                .onSuccess { d ->
                    name = d.getString("name"); persona = d.getString("persona"); autonomy = d.optString("autonomy", "balanced")
                    skills.clear(); d.optJSONArray("skills")?.let { a -> for (i in 0 until a.length()) skills.add(a.getString(i)) }
                    follow(name); drafted = true; asking = false
                }
                .onFailure { error = it.message }
            drafting = false
        }
        IdeaStep(idea, { idea = it.take(500) }, drafting, error, draft = { draft() }, manual = { error = null; asking = false }, cancel = { done(null, false) })
        return
    }
    val preview = Bot(bot?.id ?: "new", name.ifBlank { "New bot" }, tone, shape, mood, bot?.character ?: "none", bot?.isMaster == true)

    fun save() = scope.launch {
        saving = true; error = null
        val body = JSONObject().put("name", name.trim()).put("persona", persona.trim()).put("tone", tone).put("mood", mood)
            .put("shape", shape).put("skills", JSONArray(skills.toList())).put("autonomy", autonomy)
        runCatching { if (bot == null) Api.obj("api/bots", "POST", body) else Api.obj("api/bots/${bot.id}", "PUT", body) }
            .onSuccess { done(it.getString("id"), true) }
            .onFailure { error = it.message }
        saving = false
    }

    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        CircleIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", { done(null, false) })
        Text(if (bot == null) "New bot" else "Edit ${bot.name}", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(start = 14.dp).weight(1f))
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (drafted) Text("Gork drafted this from “${idea.trim()}”. Change anything, then create it.", style = MaterialTheme.typography.bodyMedium, color = cs.onSurfaceVariant)
        Box(Modifier.fillMaxWidth().padding(vertical = 6.dp), contentAlignment = Alignment.Center) { Avatar(preview, 96.dp) }
        Text(if (autoLook) "Picked from the name" else "Your pick", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant,
            modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center)
        // Gork's look is fixed: black, a circle, the attentive face.
        if (bot?.isMaster != true) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { ClayChip(if (lookOpen) "Done" else "Change look", lookOpen, { lookOpen = !lookOpen }) }
        if (lookOpen && bot?.isMaster != true) { // the pickers, folded away until asked for
            if (bot?.isMaster != true) { // Gork keeps its circle and face
                Label("Shape")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((id, label) in Clay.shapes) Pick(shape == id, label, { shape = id; autoLook = false }) { ClayAvatar(Clay.tone(tone), id, mood, 40.dp, idle = false) }
                }
                Label("Face")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((id, label) in Clay.faces) Pick(mood == id, label, { mood = id; autoLook = false }) { ClayAvatar(Clay.tone(tone), shape, id, 40.dp, idle = false) }
                }
            }
            for ((title, list) in listOf("Pastel" to Clay.pastels, "Bright" to Clay.brights, "Matte" to Clay.mattes)) {
                Label(title)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (c in list) {
                        val on = tone.equals(c.hex, ignoreCase = true)
                        Box(Modifier.size(48.dp).clip(CircleShape).border(if (on) 2.dp else 0.dp, if (on) cs.onSurface else Color.Transparent, CircleShape)
                            .clickable(onClickLabel = c.name) { tone = c.hex; autoLook = false }.padding(6.dp)
                            .clip(CircleShape).background(hex(c.hex)).border(1.dp, Color.Black.copy(alpha = 0.12f), CircleShape))
                    }
                }
            }
        }
        Label("Name")
        ClayField(name, { name = it.take(40); follow(name) }, Modifier.fillMaxWidth(), "e.g. Trip Buddy")
        Label("What it does")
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
            Label("Skills")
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
        Label("How much to ask")
        ClaySegmented(AUTONOMY.map { it.first to it.second }, autonomy, { autonomy = it })
        Text(AUTONOMY.first { it.first == autonomy }.third, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
        error?.let { Text(it, color = cs.error, style = MaterialTheme.typography.bodyMedium) }
        ClayButton(if (saving) "Saving…" else if (bot == null) "Create bot" else "Save", { save() }, Modifier.fillMaxWidth().padding(top = 10.dp),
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

@Composable
private fun Label(text: String) = SectionLabel(text)

private val IDEAS = listOf("Plans my weekend trips", "Keeps an eye on my bills", "Sums up my inbox every morning", "Sorts my new photos", "Checks on my home servers")

/** Step one of a new bot: say what it should do, in a sentence. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun IdeaStep(idea: String, onIdea: (String) -> Unit, drafting: Boolean, error: String?, draft: () -> Unit, manual: () -> Unit, cancel: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        CircleIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", cancel)
        Text("New bot", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(start = 14.dp))
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(Modifier.fillMaxWidth().padding(top = 8.dp), contentAlignment = Alignment.Center) { ClayAvatar(Clay.gork, "circle", "attentive", 96.dp) }
        Text("What should your new bot do?", style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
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

/** One shape or face to pick: a 56 dp tile, outlined when picked. */
@Composable
private fun Pick(on: Boolean, label: String, pick: () -> Unit, content: @Composable () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Box(Modifier.size(56.dp).clip(RoundedCornerShape(14.dp)).background(if (on) cs.surfaceContainer else Color.Transparent)
        .border(if (on) 1.5.dp else 1.dp, if (on) cs.primary else cs.outlineVariant, RoundedCornerShape(14.dp))
        .clickable(onClickLabel = label, onClick = pick), contentAlignment = Alignment.Center) { content() }
}
