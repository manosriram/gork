package app.gork.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// ---- Bottom bar ----

/** Today, Chats, Bots and Tasks, with Gork's face in the middle to ask from any of them. [needsYou]: something waits on Today. */
@Composable
fun BottomBar(page: Page, needsYou: Boolean, go: (Page) -> Unit, ask: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().background(cs.bar).drawBehind { drawRect(cs.outlineVariant, size = Size(size.width, 1.dp.toPx())) }
        .padding(start = 8.dp, end = 8.dp, top = 11.dp, bottom = maxOf(26.dp, navigationBar()))) {
        for ((p, icon) in listOf(Page.Today to Glyph.home, Page.Chats to Glyph.chat, null to null, Page.Bots to Glyph.bot, Page.Tasks to Glyph.clock)) {
            if (p == null || icon == null) Box(Modifier.padding(horizontal = 6.dp).size(72.dp, 52.dp).clip(RoundedCornerShape(16.dp)).background(cs.primary)
                .clickable(role = Role.Button, onClick = tick(ask)).semantics { contentDescription = "Ask Gork" }, contentAlignment = Alignment.Center) {
                Text("[O_O]", style = TextStyle(fontFamily = FaceFont, fontWeight = FontWeight.Bold, fontSize = 17.sp, lineHeight = 24.sp), color = cs.onPrimary)
            } else {
                val on = p == page
                val ink = if (on) cs.onBackground else cs.onSurfaceVariant
                Column(Modifier.weight(1f).clickable(interactionSource = null, indication = null, role = Role.Tab, onClick = tick { go(p) }), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.size(60.dp, 32.dp).background(if (on) cs.selected else Color.Transparent, RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
                        Icon(icon, null, Modifier.size(22.dp), tint = ink)
                        if (needsYou && p == Page.Today) Box(Modifier.align(Alignment.TopEnd).padding(top = 5.dp, end = 18.dp).size(8.dp).background(ATTENTION, CircleShape)
                            .semantics { contentDescription = "Needs you" })
                    }
                    Words(p.name, 13, 18, if (on) 600 else 500, ink, Modifier.padding(top = 3.dp))
                }
            }
        }
    }
}


// ---- Today ----

/** Home: what needs you, what's running, what's coming up and what got done today, most urgent first. */
@Composable
fun TodayPage(bots: List<Bot>, approvals: List<Approval>, runs: Map<Int, LiveRun>, tick: Int, settings: () -> Unit, answer: (Approval, Boolean) -> Unit,
              open: (bot: String, conversation: Int, title: String) -> Unit, openTask: (Int) -> Unit, stop: (Int) -> Unit) {
    val cs = MaterialTheme.colorScheme
    var upcoming by remember { mutableStateOf<List<TaskItem>?>(null) }
    var done by remember { mutableStateOf<List<DoneRun>?>(null) }
    LaunchedEffect(tick) { runCatching { Api.obj("api/today") }.onSuccess { upcoming = it.optJSONArray("upcoming").list(TaskItem::of); done = it.optJSONArray("done").list(DoneRun::of) } }
    fun bot(id: String) = bots.firstOrNull { it.id == id }

    PageTitle(greeting()) { BarIcon(Glyph.settings, "Settings", onClick = settings) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(if (approvals.isEmpty() && runs.isEmpty()) 20.dp else 26.dp)) {
        if (approvals.isNotEmpty()) Column {
            Heading("Needs you · ${approvals.size}")
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (a in approvals) key(a.id) { NeedsYou(a, bot(a.botId), { open(a.botId, a.conversationId, "Chat") }) { answer(a, it) } }
            }
        }
        if (runs.isNotEmpty()) Column {
            Heading("Running · ${runs.size}")
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((c, r) in runs.toSortedMap()) key(c) {
                    val b = bot(r.botId)
                    val step = r.steps.lastOrNull { it.status == "running" }?.label ?: if (r.text.isEmpty()) "Thinking…" else "Writing…"
                    Card(onClick = { open(r.botId, c, r.title) }) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (b != null) Face(b, dot = dot(approvals.any { it.conversationId == c }, true))
                            Spacer(Modifier.width(11.dp))
                            TwoLines(r.title, "${b?.name ?: r.botId} · $step")
                            Spacer(Modifier.width(11.dp))
                            SquareButton(Glyph.stop, "Stop") { stop(c) }
                        }
                    }
                }
            }
        }
        Column {
            Heading("Coming up")
            for (t in upcoming.orEmpty()) bot(t.botId)?.let { Line(it, t.title, t.nextRunAt?.let { at -> soon(at) }.orEmpty()) { openTask(t.id) } }
            if (upcoming?.isEmpty() == true) Hint("Nothing scheduled this week")
        }
        Column {
            Heading("Done today")
            for (r in done.orEmpty()) bot(r.botId)?.let { Line(it, r.title, clock(r.at), r.ok) { if (r.conversation > 0) open(r.botId, r.conversation, r.title) } }
            if (done?.isEmpty() == true) Hint("Nothing yet")
        }
    }
}

@Composable
private fun Hint(text: String) = Box(Modifier.height(44.dp), contentAlignment = Alignment.CenterStart) { Words(text, color = MaterialTheme.colorScheme.onSurfaceVariant) }

/** One line of Coming up or Done today: face, title, how it went (Done only), when. */
@Composable
private fun Line(bot: Bot, title: String, time: String, ok: Boolean? = null, open: () -> Unit) =
    Row(Modifier.fillMaxWidth().height(48.dp).clickable(interactionSource = null, indication = null, onClick = tick(open)), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp)) {
        Face(bot)
        Words(title, modifier = Modifier.weight(1f))
        if (ok != null) StatusDot(ok)
        Words(time, 14, 21, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }

@Composable
fun StatusDot(ok: Boolean) = Box(Modifier.size(9.dp).background(if (ok) OK else FAILED, CircleShape).semantics { contentDescription = if (ok) "Done" else "Failed" })

/** An ask waiting on you, answered right here. A question opens its chat, where its choices fit. */
@Composable
private fun NeedsYou(a: Approval, bot: Bot?, open: () -> Unit, answer: (Boolean) -> Unit) {
    val first = a.command.lineSequence().first()
    val title = if (a.kind == null) "Run $first" else a.reason.ifEmpty { first }
    val detail = listOf(a.botName, if (a.kind == null) a.reason else if (a.reason.isEmpty()) "" else first).filter { it.isNotEmpty() }.joinToString(" · ")
    val (yes, no) = when (a.kind) { null -> "Run it" to "Don't"; "handoff" -> "I'm done" to "Cancel"; "payment" -> "Pay" to "Don't pay"; "email" -> "Send" to "Don't send"; else -> "Approve" to "Don't" }
    Card(needsYou = true, onClick = open) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (bot != null) { Face(bot); Spacer(Modifier.width(11.dp)) }
            TwoLines(title, detail)
            Spacer(Modifier.width(8.dp))
            if (a.kind == "question") ClayButton("Answer", open, height = 44.dp)
            else {
                SquareButton(Glyph.cross, no) { answer(false) }
                Spacer(Modifier.width(8.dp))
                SquareButton(Glyph.check, yes, primary = true) { answer(true) }
            }
        }
    }
}

// ---- Chats ----

/** Every bot's chats, the one talked in last first, 30 more each time you reach the end.
 *  Search and the bot chips narrow it on gorkd; a chat Gork handed work to shows as small faces on Gork's row. */
@Composable
fun ChatsPage(bots: List<Bot>, waiting: Set<Int>, working: Set<Int>, tick: Int, open: (bot: String, conversation: Int, title: String) -> Unit) {
    val cs = MaterialTheme.colorScheme
    var list by remember { mutableStateOf<List<Conversation>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }
    var only by remember { mutableStateOf<String?>(null) }
    // shortcut: a longer list is fetched again from the top (so it can't skip or repeat a chat), up to gorkd's 1000; page by cursor past that.
    var limit by remember { mutableIntStateOf(30) }
    var retry by remember { mutableIntStateOf(0) }
    LaunchedEffect(query, only) { limit = 30 }
    LaunchedEffect(tick, limit, working, retry, query, only) {
        if (query.isNotBlank()) kotlinx.coroutines.delay(250) // wait for a pause in typing
        val filter = (if (query.isNotBlank()) "&q=${android.net.Uri.encode(query.trim())}" else "") + (only?.let { "&bot=${android.net.Uri.encode(it)}" } ?: "")
        runCatching { Api.arr("api/conversations?limit=$limit$filter").list(Conversation::of) }.onSuccess { list = it; error = null }
            .onFailure { if (it is kotlinx.coroutines.CancellationException) throw it; error = it.message }
    }
    val more = (list?.size ?: 0) >= limit && limit < 1000
    val state = rememberLazyListState()
    val atEnd by remember { derivedStateOf { state.layoutInfo.let { i -> (i.visibleItemsInfo.lastOrNull()?.index ?: 0) >= i.totalItemsCount - 1 } } }
    LaunchedEffect(atEnd, more) { if (atEnd && more) limit += 30 }
    fun bot(id: String) = bots.firstOrNull { it.id == id }

    PageTitle("Chats")
    Column(Modifier.padding(horizontal = 20.dp).padding(top = 4.dp)) {
        Row(Modifier.fillMaxWidth().height(44.dp).background(cs.surfaceVariant, RoundedCornerShape(12.dp)).padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(Glyph.search, null, Modifier.size(18.dp), tint = cs.onSurfaceVariant)
            BasicTextField(query, { query = it }, Modifier.weight(1f), textStyle = type(15, 20).copy(color = cs.onSurface), cursorBrush = SolidColor(cs.primary), singleLine = true) { inner ->
                Box { if (query.isEmpty()) Words("Search chats", 15, 20, color = cs.onSurfaceVariant); inner() }
            }
            if (query.isNotEmpty()) Box(Modifier.size(44.dp).clickable(onClickLabel = "Clear search") { query = "" }, contentAlignment = Alignment.Center) {
                Icon(Glyph.cross, "Clear search", Modifier.size(14.dp), tint = cs.onSurfaceVariant)
            }
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            BotChip("All", only == null) { only = null }
            for (b in bots) BotChip(b.name, only == b.id) { only = if (only == b.id) null else b.id }
        }
    }
    LazyColumn(Modifier.fillMaxSize(), state, PaddingValues(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 20.dp)) {
        error?.let { e -> item { ErrorCard(e) { retry++ } } }
        if (list == null && error == null) item { Loading() }
        if (list?.isEmpty() == true) item { Hint(if (query.isBlank() && only == null) "No chats yet" else "No chats match") }
        val groups = list.orEmpty().filter { c -> bot(c.botId) != null }.groupBy { c -> when (daysFromToday(c.lastAt ?: 0)) { in 0..Int.MAX_VALUE -> "Today"; -1 -> "Yesterday"; else -> "Earlier" } }
        groups.entries.forEachIndexed { i, (name, chats) ->
            item(key = name) { Heading(name, Modifier.padding(top = if (i == 0) 0.dp else 12.dp)) }
            items(chats.size, key = { chats[it].id }) { n ->
                val c = chats[n]
                val b = bot(c.botId)!!
                val helpers = c.helpers.mapNotNull { bot(it.botId) }.distinctBy { it.id }
                val detail = if (helpers.isEmpty()) b.name else "${b.name}, with ${helpers.map { it.name }.let { if (it.size == 1) it[0] else it.dropLast(1).joinToString(", ") + " and " + it.last() }}"
                Row(Modifier.fillMaxWidth().height(60.dp).clickable(interactionSource = null, indication = null, onClick = tick { open(c.botId, c.id, c.title) }),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp)) {
                    Box {
                        Face(b, dot = dot(c.id in waiting, c.id in working), ground = cs.background)
                        // Who helped: small faces on Gork's, newest handoff last. The detail line says it in words.
                        if (helpers.isNotEmpty()) Row(Modifier.align(Alignment.BottomEnd).offset(6.dp, 6.dp), horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
                            for (h in helpers.take(3)) Avatar(h, 18.dp, modifier = Modifier.background(cs.background, CircleShape).padding(1.dp))
                        }
                    }
                    TwoLines(c.title, detail, 500)
                    c.lastAt?.let { Words(stamp(it), 14, 21, color = cs.onSurfaceVariant) }
                }
            }
        }
        if (more) item(key = "more") { Loading() }
    }
}

/** One filter chip: ink when picked, a hairline when not. */
@Composable
private fun BotChip(name: String, on: Boolean, pick: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Box(Modifier.height(34.dp).clip(RoundedCornerShape(17.dp)).background(if (on) cs.onBackground else cs.surface)
        .border(1.dp, if (on) cs.onBackground else cs.outline, RoundedCornerShape(17.dp))
        .clickable(onClickLabel = if (on) null else "Show only $name", onClick = pick).semantics { selected = on }.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
        Words(name, 14, 20, 500, if (on) cs.background else cs.onSurface)
    }
}

@Composable
private fun Loading() = Box(Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.5.dp) }

// ---- Bots ----

/** Every bot as a card, two to a row. Tap one to talk to it. */
@Composable
fun BotsPage(bots: List<Bot>, waiting: Set<String>, working: Set<String>, new: () -> Unit, open: (Bot) -> Unit) {
    val cs = MaterialTheme.colorScheme
    PageTitle("Bots") { BarIcon(Glyph.plus, "New bot", cs.onBackground, onClick = new) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (pair in bots.chunked(2)) Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            for (b in pair) {
                val shape = RoundedCornerShape(10.dp)
                Column(Modifier.weight(1f).fillMaxHeight().clip(shape).background(cs.surface).border(1.dp, cs.outlineVariant, shape).clickable(onClick = tick { open(b) }).padding(15.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Face(b, 60.dp, dot(b.id in waiting, b.id in working))
                    Row { TwoLines(b.name, if (b.id in waiting) "Needs your OK" else b.role) }
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        val tags = if (b.isMaster) listOf("Everything") else if (b.skills.isEmpty()) listOf("Chat") else b.skills.take(2).map(::skillName) + listOfNotNull((b.skills.size - 2).takeIf { it > 0 }?.let { "+$it" })
                        for (t in tags) Words(t, 14, 20, color = cs.onSurfaceVariant, modifier = Modifier.background(cs.surfaceVariant, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 2.dp))
                    }
                }
            }
            if (pair.size == 1) Spacer(Modifier.weight(1f))
        }
    }
}

private fun skillName(id: String) = when (id) { "machines" -> "Shell"; "google" -> "Google Workspace"; else -> id.replaceFirstChar { it.uppercase() } }

/** The bot's job in a few words: the first sentence of its description, past any "You are X." The same rule as the Mac. */
val Bot.role: String get() {
    if (isMaster) return "Your main assistant"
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

/** The ask box, slid up over any page to sit just above the keyboard. It goes to Gork in a new chat, or to the bot you @. */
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
                    Face(b)
                    Words(b.name, weight = 600)
                    Words(b.role, 14, 21, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f))
                }
            }
            Row(Modifier.fillMaxWidth().heightIn(min = 58.dp).drawBehind { val r = 3.dp.toPx(); drawRoundRect(cs.primary.copy(alpha = 0.22f), Offset(-r, -r), Size(size.width + 2 * r, size.height + 2 * r), CornerRadius(17.dp.toPx())) }
                .background(cs.surface, RoundedCornerShape(14.dp)).border(1.dp, cs.primary, RoundedCornerShape(14.dp)).padding(start = 13.dp, end = 9.dp, top = 7.dp, bottom = 7.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Face(to)
                BasicTextField(value, ::set, Modifier.weight(1f).focusRequester(field), textStyle = type(16, 22).copy(color = cs.onSurface), cursorBrush = SolidColor(cs.primary), maxLines = 8,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)) { inner ->
                    Box { if (value.text.isEmpty()) Words("Ask Gork, or @ a bot…", 16, 22, color = cs.onSurfaceVariant); inner() }
                }
                SendButton(rest.isNotEmpty()) { send(to, rest) }
            }
        }
    }
}
