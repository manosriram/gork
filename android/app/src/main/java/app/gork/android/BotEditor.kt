package app.gork.android

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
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
    "reminders" to "Reminders", "machines" to "Machines", "files" to "Files", "phone" to "Phone")
private val AUTONOMY = listOf(
    Triple("ask", "Ask me first", "Checks with you before every action."),
    Triple("balanced", "Balanced", "Acts on its own, asks before anything big."),
    Triple("auto", "Just do it", "Gets it done. Only asks before paying."),
)

/** Create a bot (bot == null) or edit one. done gets the saved bot's id, or null when cancelled or deleted. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BotEditor(bot: Bot?, snack: SnackbarHostState, done: (String?, Boolean) -> Unit) {
    val first = snackPresets.first()
    var name by remember { mutableStateOf(bot?.name ?: "") }
    var persona by remember { mutableStateOf(bot?.persona ?: "") }
    var look by remember { mutableStateOf(bot?.let { listOf(it.character, it.tone, it.mood) } ?: listOf(first[0], first[2], first[3])) }
    val skills = remember { mutableStateListOf<String>().apply { addAll(bot?.skills.orEmpty()) } }
    var autonomy by remember { mutableStateOf(bot?.autonomy ?: "balanced") }
    var saving by remember { mutableStateOf(false) }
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
        Label("Avatar")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for ((id, label, tone, mood) in snackPresets) {
                val on = look[0] == id && look[2] == mood
                Box(Modifier.size(56.dp).clip(CircleShape).border(2.5.dp, if (on) hex(tone) else Color.Transparent, CircleShape)
                    .clickable(interactionSource = null, indication = null, onClickLabel = label) { look = listOf(id, tone, mood) }.padding(5.dp)) {
                    Avatar(Bot("p$id", label, tone, "circle", mood, id, false), 46.dp)
                }
            }
        }
        Label("Name")
        OutlinedTextField(name, { name = it.take(40) }, Modifier.fillMaxWidth(), placeholder = { Text("e.g. Trip Buddy") }, singleLine = true, shape = RoundedCornerShape(14.dp))
        Label("What it does")
        OutlinedTextField(persona, { persona = it.take(4000) }, Modifier.fillMaxWidth().heightIn(min = 120.dp), shape = RoundedCornerShape(14.dp),
            placeholder = { Text("You are Trip Buddy. You plan weekend trips: trains, stays, and a short day plan.") })
        if (bot?.isMaster != true) {
            Label("Skills")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((id, label) in SKILLS) FilterChip(id in skills, { if (id in skills) skills.remove(id) else skills.add(id) }, { Text(label) })
            }
        }
        Label("How much to ask")
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            AUTONOMY.forEachIndexed { i, (id, label) ->
                SegmentedButton(autonomy == id, { autonomy = id }, SegmentedButtonDefaults.itemShape(i, AUTONOMY.size)) { Text(label, maxLines = 1) }
            }
        }
        Text(AUTONOMY.first { it.first == autonomy }.third, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
        error?.let { Text(it, color = cs.error, style = MaterialTheme.typography.bodyMedium) }
        Button(::save, Modifier.fillMaxWidth().padding(top = 8.dp).height(52.dp), enabled = name.isNotBlank() && persona.isNotBlank() && !saving, shape = RoundedCornerShape(16.dp)) {
            Text(if (saving) "Saving…" else if (bot == null) "Create bot" else "Save")
        }
        if (bot != null && !bot.isMaster) TextButton({ confirmDelete = true }, Modifier.fillMaxWidth()) { Text("Delete ${bot.name}", color = cs.error) }
        Spacer(Modifier.height(24.dp))
    }
    if (confirmDelete && bot != null) AlertDialog(
        onDismissRequest = { confirmDelete = false },
        title = { Text("Delete ${bot.name}?") },
        text = { Text("Its chats and tasks go too.") },
        confirmButton = {
            TextButton({
                confirmDelete = false
                scope.launch { runCatching { Api.obj("api/bots/${bot.id}", "DELETE") }.onSuccess { done(null, true) }.onFailure { snack.showSnackbar("Couldn't delete: ${it.message}") } }
            }) { Text("Delete", color = cs.error) }
        },
        dismissButton = { TextButton({ confirmDelete = false }) { Text("Cancel") } },
    )
}

@Composable
private fun Label(text: String) = Text(text, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp))
