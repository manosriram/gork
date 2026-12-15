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
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

private val SKILLS = listOf("email" to "Email", "calendar" to "Calendar", "browser" to "Browser", "payments" to "Payments",
    "reminders" to "Reminders", "machines" to "Machines", "files" to "Files", "phone" to "Phone", "photos" to "Photos", "tools" to "Tools")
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
    var look by remember { mutableStateOf(bot?.let { listOf(if (it.isMaster) Blocks.GORK else Blocks.resolve(it.character, it.tone), it.tone, it.mood) } ?: listOf(Blocks.chars[0].id, "#8A8A93", "happy")) }
    val skills = remember { mutableStateListOf<String>().apply { addAll(bot?.skills.orEmpty()) } }
    var autonomy by remember { mutableStateOf(bot?.autonomy ?: "balanced") }
    var saving by remember { mutableStateOf(false) }
    var describing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmDelete by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val cs = MaterialTheme.colorScheme
    val preview = Bot(bot?.id ?: "new", name.ifBlank { "New bot" }, look[1], "circle", look[2], look[0], bot?.isMaster == true)

    fun save() = scope.launch {
        saving = true; error = null
        val body = JSONObject().put("name", name.trim()).put("persona", persona.trim()).put("character", look[0]).put("tone", look[1]).put("mood", look[2])
            .put("shape", "circle").put("skills", JSONArray(skills.toList())).put("autonomy", autonomy)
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
        Box(Modifier.fillMaxWidth().padding(vertical = 6.dp), contentAlignment = Alignment.Center) { Avatar(preview, 96.dp) }
        if (bot?.isMaster != true) { // Gork keeps its own avatar
        Label("Avatar")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (ch in Blocks.chars.filter { it.id != Blocks.GORK }) {
                val on = look[0] == ch.id
                Box(Modifier.size(56.dp).clip(RoundedCornerShape(16.dp)).background(if (on) cs.surfaceContainer else cs.surface)
                    .border(if (on) 1.5.dp else 1.dp, if (on) cs.primary else cs.outlineVariant, RoundedCornerShape(16.dp))
                    .clickable(onClickLabel = ch.name) { look = listOf(ch.id, look[1], look[2]) }, contentAlignment = Alignment.Center) {
                    BlockAvatar(ch.id, 48.dp, animated = false, tint = Blocks.tint(look[1]))
                }
            }
        }
        Label("Colour")
        // Original (the character's own colours) or one of five pastels, saved as the bot's tone.
        val ch = Blocks.char(look[0])
        val can = Blocks.tintable(ch)
        val own = Blocks.ownTone(ch)
        val picked = if (!can || Blocks.tint(look[1]) == null) own else look[1].uppercase()
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for ((label, hexValue) in listOf("Original" to own) + Blocks.tints.map { it.first to it.second }) {
                val on = picked == hexValue
                val enabled = can || label == "Original"
                Box(Modifier.size(40.dp).clip(CircleShape).border(if (on) 2.dp else 0.dp, if (on) cs.onSurface else Color.Transparent, CircleShape)
                    .clickable(enabled = enabled, onClickLabel = label) { look = listOf(look[0], hexValue, look[2]) }.padding(5.dp)
                    .clip(CircleShape).background(hex(hexValue).copy(alpha = if (enabled) 1f else 0.3f))
                    .border(1.dp, Color.Black.copy(alpha = 0.12f), CircleShape))
            }
        }
        }
        Label("Name")
        ClayField(name, { name = it.take(40) }, Modifier.fillMaxWidth(), "e.g. Trip Buddy")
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
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((id, label) in SKILLS) ClayChip(label, id in skills, { if (id in skills) skills.remove(id) else skills.add(id) })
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
