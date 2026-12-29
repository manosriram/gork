package app.gork.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp

// ---- Bottom bar ----

/** Jobs, Repeats, Skills and Settings. [needsYou]: how many things wait on you, shown on Jobs. */
@Composable
fun BottomBar(page: Page, needsYou: Int, go: (Page) -> Unit) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().background(cs.surface).drawBehind { drawRect(cs.outlineVariant, size = Size(size.width, 1.dp.toPx())) }
        .padding(start = 8.dp, end = 8.dp, top = 8.dp, bottom = maxOf(12.dp, navigationBar() + 4.dp)), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for ((p, icon) in listOf(Page.Jobs to Glyph.chat, Page.Repeats to Glyph.clock, Page.Skills to Glyph.spark, Page.Settings to Glyph.settings)) {
            val on = p == page
            val ink = if (on) cs.link else cs.onSurfaceVariant
            Column(Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).background(if (on) cs.primaryContainer else Color.Transparent)
                .clickable(role = Role.Tab, onClick = tick { go(p) }).semantics { selected = on }.padding(vertical = 7.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Box {
                    Icon(icon, null, Modifier.size(22.dp), tint = ink)
                    if (needsYou > 0 && p == Page.Jobs) Box(Modifier.align(Alignment.TopEnd).offset(12.dp, (-4).dp).defaultMinSize(18.dp, 18.dp).background(ATTENTION, CircleShape).padding(horizontal = 4.dp)
                        .semantics(mergeDescendants = true) { contentDescription = "$needsYou waiting for you" }, contentAlignment = Alignment.Center) {
                        Words("$needsYou", 12, 16, 700, ON_ATTENTION)
                    }
                }
                Words(p.name, 13, 18, if (on) 600 else 500, ink, Modifier.padding(top = 2.dp))
            }
        }
    }
}

// ---- Jobs ----

/** One line of the Jobs list: a chat, how it stands and where it's got to. */
class Job(val chat: Conversation, val state: String, val note: String)

/** What an ask is about, in one line; the same rule as gorkd's. */
val Approval.asks: String get() {
    val first = command.lineSequence().first()
    return when { kind == null -> "Run $first"; kind == "question" || command.startsWith("Pay ") -> first; else -> reason.ifEmpty { first } }
}

/** The jobs with what this phone knows laid over what gorkd said when the list was loaded: asks come and go, and steps move, in between.
 *  [doing]: the step each chat is on, by chat. An ask from a chat that isn't in the list still gets its own line ([all]: nothing is filtered out). */
fun jobs(list: List<Conversation>, approvals: List<Approval>, doing: Map<Int, String>, all: Boolean): List<Job> {
    val known = list.map { c ->
        val ids = listOf(c.id) + c.helpers.map { it.id }
        val ask = approvals.firstOrNull { it.conversationId in ids }
        val step = ids.firstNotNullOfOrNull { doing[it] }
        when {
            ask != null -> Job(c, "waiting", ask.asks)
            step != null -> Job(c, "working", step)
            c.state == "waiting" -> Job(c, "working", "Thinking…") // answered since the list was loaded
            else -> Job(c, c.state, c.note)
        }
    }
    val seen = list.flatMap { c -> listOf(c.id) + c.helpers.map { it.id } }.toSet()
    val others = if (all) approvals.filter { it.conversationId !in seen }.distinctBy { it.conversationId }.map { a ->
        Job(Conversation(a.conversationId, a.botName, "", a.botId), "waiting", a.asks)
    } else emptyList()
    return others + known
}

/** Every job: what needs you, what's being worked on, then the rest by day. 30 more each time you reach the end; search looks through them all on gorkd. */
@Composable
fun ColumnScope.JobsPage(bots: List<Bot>, approvals: List<Approval>, doing: Map<Int, String>, tick: Int, new: () -> Unit, open: (Conversation) -> Unit) {
    val cs = MaterialTheme.colorScheme
    var list by remember { mutableStateOf<List<Conversation>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var searching by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    // shortcut: a longer list is fetched again from the top (so it can't skip or repeat a chat), up to gorkd's 1000; page by cursor past that.
    var limit by remember { mutableIntStateOf(30) }
    var retry by remember { mutableIntStateOf(0) }
    LaunchedEffect(query) { limit = 30 }
    LaunchedEffect(tick, limit, doing.keys, retry, query) {
        if (query.isNotBlank()) kotlinx.coroutines.delay(250) // wait for a pause in typing
        val filter = if (query.isNotBlank()) "&q=${android.net.Uri.encode(query.trim())}" else ""
        runCatching { Api.arr("api/conversations?limit=$limit$filter").list(Conversation::of) }.onSuccess { list = it; error = null }
            .onFailure { if (it is kotlinx.coroutines.CancellationException) throw it; error = it.message }
    }
    val more = (list?.size ?: 0) >= limit && limit < 1000
    val state = rememberLazyListState()
    val atEnd by remember { derivedStateOf { state.layoutInfo.let { i -> (i.visibleItemsInfo.lastOrNull()?.index ?: 0) >= i.totalItemsCount - 1 } } }
    LaunchedEffect(atEnd, more) { if (atEnd && more) limit += 30 }
    fun bot(id: String) = bots.firstOrNull { it.id == id }

    Row(Modifier.fillMaxWidth().padding(top = maxOf(40.dp, statusBar())).padding(start = 16.dp, end = 8.dp, bottom = 4.dp).height(52.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (searching) {
            val field = remember { FocusRequester() }
            LaunchedEffect(Unit) { field.requestFocus() }
            Row(Modifier.weight(1f).height(44.dp).background(cs.surfaceVariant, RoundedCornerShape(10.dp)).padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(Glyph.search, null, Modifier.size(18.dp), tint = cs.onSurfaceVariant)
                BasicTextField(query, { query = it }, Modifier.weight(1f).focusRequester(field), textStyle = type(16, 21).copy(color = cs.onSurface), cursorBrush = SolidColor(cs.primary), singleLine = true) { inner ->
                    Box { if (query.isEmpty()) Words("Search jobs", 16, 21, color = cs.onSurfaceVariant); inner() }
                }
                Box(Modifier.size(44.dp).clickable(onClickLabel = "Close search") { query = ""; searching = false }, contentAlignment = Alignment.Center) { Icon(Glyph.cross, "Close search", Modifier.size(14.dp), tint = cs.onSurfaceVariant) }
            }
        } else {
            GorkClayAvatar(40.dp)
            Words("Jobs", 26, 32, 700, modifier = Modifier.weight(1f).semantics { heading() })
            BarIcon(Glyph.search, "Search jobs", cs.onBackground) { searching = true }
        }
    }
    LazyColumn(Modifier.weight(1f).fillMaxWidth(), state, PaddingValues(start = 8.dp, end = 8.dp, top = 4.dp, bottom = 16.dp)) {
        error?.let { e -> item { ErrorCard(e) { retry++ } } }
        if (list == null && error == null) item { Loading() }
        val all = list?.let { jobs(it, approvals, doing, all = query.isBlank()) }.orEmpty().filter { bot(it.chat.botId) != null }
        if (list != null && all.isEmpty()) item { Words(if (query.isBlank()) "No jobs yet. Say what you need below, and Gork gets on with it." else "No jobs match", color = cs.onSurfaceVariant, modifier = Modifier.padding(12.dp), maxLines = 3) }
        val groups = all.groupBy { j -> when {
            j.state == "waiting" -> "Needs you"
            j.state == "working" -> "Working"
            else -> when (daysFromToday(j.chat.lastAt ?: 0)) { in 0..Int.MAX_VALUE -> "Done today"; -1 -> "Yesterday"; else -> "Earlier" }
        } }
        for (name in listOf("Needs you", "Working", "Done today", "Yesterday", "Earlier")) {
            val jobs = groups[name] ?: continue
            item(key = name) { Row(Modifier.padding(start = 8.dp, top = 12.dp, bottom = 4.dp).semantics(mergeDescendants = true) { heading() }, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Words(name, 14, 20, 600)
                if (name != "Yesterday" && name != "Earlier") Words("${jobs.size}", 14, 20, color = cs.onSurfaceVariant) // the older ones are only counted as far as they're loaded
            } }
            items(jobs.size, key = { jobs[it].chat.id }) { JobRow(jobs[it], bots) { open(jobs[it].chat) } }
        }
        if (more) item(key = "more") { Loading() }
    }
    // The way in: opens the ask box, where @ picks a skill.
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 10.dp).height(54.dp).clip(RoundedCornerShape(12.dp)).background(cs.surface).border(1.dp, cs.outline, RoundedCornerShape(12.dp))
        .clickable(role = Role.Button, onClick = tick(new)).padding(start = 16.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Words("Start a new job", 16, 22, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f))
        Box(Modifier.size(42.dp).background(cs.primary, RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) { Icon(Glyph.up, null, Modifier.size(20.dp), tint = cs.onPrimary) }
    }
}

/** The skill on it, the job, where it's got to; the time and, while it isn't simply done, a dot. */
@Composable
private fun JobRow(j: Job, bots: List<Bot>, open: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    val c = j.chat
    val on = c.helpers.lastOrNull()?.botId ?: c.botId
    val bot = bots.firstOrNull { it.id == on } ?: bots.firstOrNull { it.id == c.botId } ?: return
    val (dot, word) = when (j.state) { "waiting" -> ATTENTION to "Needs you"; "working" -> OK to "Working"; "failed" -> FAILED to "Failed"; else -> null to "Done" }
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable(onClick = tick(open)).padding(horizontal = 8.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        SkillIcon(bot, 38.dp)
        Column(Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Words(c.title, 16, 22, 600, modifier = Modifier.weight(1f))
                c.lastAt?.let { Words(stamp(it), 13, 20, color = cs.onSurfaceVariant) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Words(j.note.ifEmpty { bot.name }, 14, 20, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f))
                if (dot != null) Box(Modifier.size(10.dp).background(dot, CircleShape).semantics { contentDescription = word })
            }
        }
    }
}

@Composable
private fun Loading() = Box(Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.5.dp) }

// ---- Skills ----

/** Every skill and its switch. Tap one to change how it works. */
@Composable
fun SkillsPage(bots: List<Bot>, waiting: Set<String>, working: Set<String>, new: () -> Unit, turn: (Bot, Boolean) -> Unit, open: (Bot) -> Unit) {
    val cs = MaterialTheme.colorScheme
    PageTitle("Skills") { BarIcon(Glyph.plus, "New skill", cs.onBackground, onClick = new) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 8.dp, end = 8.dp, top = 4.dp, bottom = 20.dp)) {
        for (b in bots.filter { !it.isMaster } + bots.filter { it.isMaster }) Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable(onClickLabel = "Change ${b.name}", onClick = tick { open(b) }).padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SkillIcon(b, 38.dp, dot(b.id in waiting, b.id in working), cs.background)
            TwoLines(b.name, b.role)
            if (!b.isMaster) Box(Modifier.semantics { contentDescription = "${b.name} on" }) { ClaySwitch(b.enabled) { turn(b, it) } }
        }
        Words("Gork answers everything no skill covers, and never uses one you've turned off.", 14, 20, color = cs.onSurfaceVariant, modifier = Modifier.padding(horizontal = 10.dp, vertical = 12.dp), maxLines = 3)
    }
}

/** The bot's job in a few words: the first sentence of its description, past any "You are X." The same rule as the Mac. */
val Bot.role: String get() {
    if (isMaster) return "Everything else"
    if (useFor.isNotBlank()) return useFor
    val sentences = persona.split('.').map { it.trim() }.filter { it.isNotEmpty() }
    return sentences.firstOrNull { !it.lowercase().startsWith("you are") } ?: sentences.firstOrNull().orEmpty()
}

// ---- Asking ----

/** What you typed, split into the bot named with an @ (the longest name wins, so "@Trip Buddy" beats "@Trip") and the rest. */
fun addressed(text: String, bots: List<Bot>): Pair<Bot?, String> {
    val bot = bots.filter { text.contains("@" + it.name, ignoreCase = true) }.maxByOrNull { it.name.length } ?: return null to text.trim()
    val at = text.indexOf("@" + bot.name, ignoreCase = true)
    return bot to text.removeRange(at, at + bot.name.length + 1).replace("  ", " ").trim()
}

/** The word being typed after an "@", while it's the last thing in the box (not one inside an email address). */
fun mention(text: String): String? {
    val at = text.lastIndexOf('@')
    if (at < 0 || ' ' in text.substring(at) || (at > 0 && !text[at - 1].isWhitespace())) return null
    return text.substring(at + 1)
}

/** The ask box, slid up over any page to sit just above the keyboard. It starts a job with Gork, or with the skill you @. */
@Composable
fun AskSheet(bots: List<Bot>, text: String, onText: (String) -> Unit, close: () -> Unit, send: (Bot, String) -> Unit) {
    val cs = MaterialTheme.colorScheme
    var value by remember { mutableStateOf(TextFieldValue(text, TextRange(text.length))) }
    fun set(v: TextFieldValue) { value = v; onText(v.text) }
    val field = remember { FocusRequester() }
    LaunchedEffect(Unit) { field.requestFocus() }
    val (named, rest) = addressed(value.text, bots)
    val to = named ?: bots.firstOrNull { it.isMaster } ?: return
    val word = mention(value.text)
    // Best match last, right above the box, nearest your thumb.
    val offered = if (word == null) emptyList() else bots.filter { !it.isMaster && it.name.contains(word, ignoreCase = true) }.take(6).reversed()

    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().background(Color(0x73111113)).clickable(interactionSource = null, indication = null, onClickLabel = "Close", onClick = close))
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(top = statusBar()).clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp)).background(cs.background)
            .clickable(interactionSource = null, indication = null) {}.windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars)).padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 12.dp)) {
            if (offered.isNotEmpty()) Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState(), reverseScrolling = true).padding(start = 2.dp, end = 2.dp, bottom = 8.dp)) {
                for (b in offered) Row(Modifier.fillMaxWidth().height(52.dp).clip(RoundedCornerShape(8.dp)).background(if (b == offered.last()) cs.surfaceVariant else Color.Transparent)
                    .clickable(onClick = tick { val t = value.text.substringBeforeLast('@') + "@${b.name} "; set(TextFieldValue(t, TextRange(t.length))) }).padding(horizontal = 10.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    SkillIcon(b)
                    Words(b.name, weight = 600)
                    Words(b.role, 14, 21, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f))
                }
            }
            Row(Modifier.fillMaxWidth().heightIn(min = 58.dp).drawBehind { val r = 3.dp.toPx(); drawRoundRect(cs.primary.copy(alpha = 0.22f), Offset(-r, -r), Size(size.width + 2 * r, size.height + 2 * r), CornerRadius(17.dp.toPx())) }
                .background(cs.surface, RoundedCornerShape(14.dp)).border(1.dp, cs.primary, RoundedCornerShape(14.dp)).padding(start = 13.dp, end = 9.dp, top = 7.dp, bottom = 7.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SkillIcon(to)
                BasicTextField(value, ::set, Modifier.weight(1f).focusRequester(field), textStyle = type(16, 22).copy(color = cs.onSurface), cursorBrush = SolidColor(cs.primary), maxLines = 8,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)) { inner ->
                    Box { if (value.text.isEmpty()) Words("Say what you need, or @ a skill…", 16, 22, color = cs.onSurfaceVariant); inner() }
                }
                SendButton(rest.isNotEmpty()) { send(to, rest) }
            }
        }
    }
}
