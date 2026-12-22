package app.gork.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

class MainActivity : FragmentActivity() {
    /** A gork:// link from a widget or a reply: gork://chat/<bot>?text=…|conversation=<id>, gork://tasks, gork://approve/<id>. */
    private val link = mutableStateOf<Uri?>(null)
    private val chats by viewModels<Chats>()

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        link.value = intent.data
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) link.value = intent?.data
        val prefs = getSharedPreferences("gork", Context.MODE_PRIVATE)
        locked.value = savedInstanceState?.getBoolean("locked") ?: lockOn()
        EventService.start(this)
        setContent {
            GorkTheme {
                var server by remember { mutableStateOf(prefs.getString("server", "") ?: "") }
                var onboarded by remember { mutableStateOf(prefs.getBoolean("onboarded", false)) }
                var welcomed by remember { mutableStateOf(server.isNotEmpty()) }
                val stage = when { !welcomed -> 0; server.isEmpty() -> 1; !onboarded -> 2; else -> 3 }
                AnimatedContent(stage, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "stage") { s ->
                    when (s) {
                        0 -> WelcomeScreen { welcomed = true }
                        1 -> {
                            BackHandler { welcomed = false }
                            ConnectScreen(back = { welcomed = false }) { url ->
                                prefs.edit().putString("server", url).apply(); server = url; EventService.start(this@MainActivity)
                            }
                        }
                        2 -> PermissionsScreen { prefs.edit().putBoolean("onboarded", true).apply(); onboarded = true; EventService.start(this@MainActivity) }
                        else -> {
                            Api.base = server
                            // gork:// links in replies (search_chats) are handled here like a widget's, other links open as usual.
                            val web = androidx.compose.ui.platform.LocalUriHandler.current
                            val links = remember(web) { object : androidx.compose.ui.platform.UriHandler {
                                override fun openUri(uri: String) { if (uri.startsWith("gork://")) link.value = Uri.parse(uri) else web.openUri(uri) }
                            } }
                            if (locked.value) LockScreen { if (confirm("Unlock Gork")) locked.value = false }
                            else androidx.compose.runtime.CompositionLocalProvider(androidx.compose.ui.platform.LocalUriHandler provides links) {
                                App(chats, onDisconnect = {
                                    Incognito.eraseAll(); chats.states.clear() // they belong to the server you just left
                                    prefs.edit().remove("server").apply(); server = ""; EventService.stop(this@MainActivity)
                                }, confirm = ::confirm, link = link.value, linkDone = { link.value = null })
                            }
                        }
                    }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart(); visible = true
        // Locks again after a minute away. The grace period covers the screen-lock prompt itself, which stops the activity.
        if (lockOn() && stoppedAt > 0 && System.currentTimeMillis() - stoppedAt > 60_000) locked.value = true
    }
    override fun onStop() { visible = false; stoppedAt = System.currentTimeMillis(); super.onStop() }
    override fun onDestroy() { if (isFinishing) Incognito.eraseAll(); super.onDestroy() } // back out of the app: its incognito chats go
    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); out.putBoolean("locked", locked.value) }

    private val locked = mutableStateOf(false)
    private var stoppedAt = 0L
    private fun lockOn() = getSharedPreferences("gork", Context.MODE_PRIVATE).getBoolean("lock", false)

    companion object { @Volatile var visible = false }

    /** Fingerprint, face or screen lock before saying yes to something a bot wants to do. */
    suspend fun confirm(title: String): Boolean = suspendCoroutine { done ->
        // No fingerprint and no screen lock set up: there's nothing to check, so the tap itself is the yes.
        if (BiometricManager.from(this).canAuthenticate(BIOMETRIC_STRONG or DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) return@suspendCoroutine done.resume(true)
        val prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult) = done.resume(true)
            override fun onAuthenticationError(code: Int, msg: CharSequence) = done.resume(false)
        })
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle(title).setAllowedAuthenticators(BIOMETRIC_STRONG or DEVICE_CREDENTIAL).build())
    }
}

/** Shown instead of the app while it's locked; asks for the fingerprint, face or screen lock straight away. */
@Composable
private fun LockScreen(unlock: suspend () -> Unit) {
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { unlock() }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(Icons.Outlined.Lock, null, Modifier.size(40.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text("Gork is locked", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 16.dp, bottom = 24.dp))
        ClayButton("Unlock", { scope.launch { unlock() } }, Modifier.fillMaxWidth(), icon = Icons.Outlined.Fingerprint, height = 48.dp)
    }
}

// ---------- App state ----------

/** Messages come in pages of this many, newest first; older pages load as you scroll up. */
const val PAGE = 40

/** One page of a chat: the latest, or the one before message [before]. */
suspend fun messagePage(conversation: Int, before: Int? = null) =
    Api.arr("api/conversations/$conversation/messages?limit=$PAGE" + (before?.let { "&before=$it" } ?: "")).list(Msg::of)

/** A hand-off in progress in this reply: the helper's steps, live. */
class LiveHandoff(val d: Delegation) {
    var working by mutableStateOf(true)
    var writing by mutableStateOf(false)
    val steps = mutableStateListOf<Step>()
}

/** Incognito chats still open on the server: erased when left, or when the app closes (gorkd sweeps any it misses). */
object Incognito {
    private val open = java.util.Collections.synchronizedSet(mutableSetOf<Int>())
    private val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.IO)
    fun opened(id: Int) { open.add(id) }
    fun erase(id: Int) { open.remove(id); scope.launch { runCatching { Api.obj("api/conversations/$id", "DELETE") } } }
    fun eraseAll() = open.toList().forEach(::erase)
}

/** The chats, and the replies being received into them. Outlives the screen, so opening Tasks, locking or a theme change
 *  doesn't cut off a reply or lose what you've typed. */
class Chats : androidx.lifecycle.ViewModel() {
    val states = mutableStateMapOf<String, ChatState>()
    val scope get() = viewModelScope
}

class ChatState {
    var conversation by mutableStateOf<Int?>(null)
    var incognito by mutableStateOf(false) // this chat is erased when you leave it
    /** Shows chat [id] (null: a new one), erasing the incognito chat it replaces. The chat screen loads its messages. */
    fun show(id: Int?, title: String = "New chat", incognito: Boolean = false) {
        if (this.incognito) conversation?.let(Incognito::erase)
        conversation = id; this.title = title; this.incognito = incognito
        messages.clear(); error = null; loaded = id == null; hasOlder = false
    }
    val handoffs = mutableStateListOf<LiveHandoff>()
    var title by mutableStateOf("New chat")
    var loaded by mutableStateOf(false) // an unloaded chat isn't an empty one
    val messages = mutableStateListOf<Msg>()
    var streaming by mutableStateOf("")
    val steps = mutableStateListOf<Step>()
    val plan = mutableStateListOf<PlanStep>() // the bot's checklist for a long job, as it stands
    var busy by mutableStateOf(false)
    var startedAt by mutableLongStateOf(0L)
    var error by mutableStateOf<String?>(null)
    var input by mutableStateOf("") // kept here so a widget can prefill it
    val attachments = mutableStateListOf<FileRef>() // files waiting to go with the next message
    var hasOlder by mutableStateOf(false) // more messages before the first one shown
    var loadingOlder by mutableStateOf(false)
    var uploading by mutableIntStateOf(0)
    var focus by mutableStateOf(false)
}

private enum class Page { Chat, Tasks, Settings, Edit, Browser }

/** A scheduled task's run in progress, fed by gorkd's task_progress events; keyed by the run's chat. */
class LiveRun(val botId: String, val title: String, val startedAt: Long = System.currentTimeMillis()) {
    var text by mutableStateOf("")
    val steps = mutableStateListOf<Step>()
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun App(model: Chats, onDisconnect: () -> Unit, confirm: suspend (String) -> Boolean, link: Uri?, linkDone: () -> Unit) {
    var bots by remember { mutableStateOf<List<Bot>>(emptyList()) }
    var sel by rememberSaveable { mutableStateOf<String?>(null) }
    var page by rememberSaveable { mutableStateOf(Page.Chat) } // survives the restart a theme change causes
    var loadError by remember { mutableStateOf<String?>(null) }
    var history by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<Bot?>(null) } // null on Page.Edit: a new bot
    val approvals = remember { mutableStateListOf<Approval>() }
    val chats = model.states
    val liveRuns = remember { mutableStateMapOf<Int, LiveRun>() }
    val scope = rememberCoroutineScope()
    val snack = remember { SnackbarHostState() }
    val ctx = androidx.compose.ui.platform.LocalContext.current

    suspend fun refreshApprovals() {
        runCatching { Api.arr("api/approvals").list(Approval::of) }.onSuccess { approvals.clear(); approvals.addAll(it) }
    }
    suspend fun loadBots() {
        runCatching { Api.arr("api/bots").list(Bot::of) }
            .onSuccess { bots = it; sel = sel?.takeIf { id -> it.any { b -> b.id == id } } ?: it.firstOrNull()?.id; loadError = null }
            .onFailure { loadError = it.message }
    }
    LaunchedEffect(Unit) { while (bots.isEmpty()) { loadBots(); if (bots.isEmpty()) delay(4_000) } }
    // Live approvals from gorkd; reconnects if the stream drops.
    LaunchedEffect(Unit) {
        while (true) {
            refreshApprovals()
            loadBots() // catch up on bot changes missed while disconnected
            liveRuns.clear() // gorkd replays the runs still going, with their progress so far
            runCatching { Api.stream("api/events").collect { e ->
                when (e.optString("type")) {
                    "approval", "approval_done" -> refreshApprovals()
                    "bots_changed" -> loadBots()
                    "task_run" -> {
                        val t = e.getJSONObject("task"); val r = e.getJSONObject("run"); val c = r.optInt("conversation_id")
                        if (c <= 0 || t.optString("action") != "run") return@collect
                        if (r.optString("status") == "running") liveRuns.getOrPut(c) { LiveRun(t.getString("bot_id"), t.getString("title"), r.optLong("started_at", System.currentTimeMillis())) }
                        else {
                            liveRuns.remove(c)
                            // Done: show the saved reply if its chat is open.
                            chats[t.getString("bot_id")]?.takeIf { it.conversation == c && !it.busy }?.let { s ->
                                runCatching { messagePage(c) }.onSuccess { if (s.conversation != c || s.busy) return@onSuccess; s.messages.clear(); s.messages.addAll(it); s.hasOlder = it.size == PAGE }
                            }
                        }
                    }
                    "task_progress" -> liveRuns[e.optInt("conversation_id")]?.apply {
                        if (e.has("delta")) text += e.getString("delta")
                        if (e.has("rewind")) text = e.getString("rewind")
                        e.optJSONObject("step")?.let { st -> Step.of(st).let { n -> steps.indexOfFirst { it.id == n.id }.let { i -> if (i >= 0) steps[i] = n else steps.add(n) } } }
                    }
                }
            } }
            delay(3_000)
        }
    }

    suspend fun answer(a: Approval, yes: Boolean, choice: String? = null) {
        // A question's answer is a choice, not a permission: no fingerprint.
        if (yes && choice == null && !confirm(if (a.kind == "payment") "Approve this payment?" else "Let ${a.botName} do this?")) return
        runCatching { Api.obj("api/approvals/${a.id}", "POST", if (choice != null) JSONObject().put("answer", choice) else JSONObject().put("approve", yes)) }
            .onFailure { snack.showSnackbar("Couldn't answer: ${it.message}") }
        refreshApprovals()
        GorkWidgets.refresh(ctx)
    }
    // Widget taps land here once the bots are loaded.
    LaunchedEffect(link, bots) {
        val l = link ?: return@LaunchedEffect
        if (bots.isEmpty()) return@LaunchedEffect
        // Clear the link only once handled: clearing it restarts this effect and would cancel the approve.
        try { when (l.host) {
            "tasks" -> page = Page.Tasks
            "chat" -> {
                page = Page.Chat
                val id = l.pathSegments.firstOrNull()?.takeIf { b -> bots.any { it.id == b } } ?: sel ?: return@LaunchedEffect linkDone()
                sel = id
                chats.getOrPut(id) { ChatState() }.apply {
                    if (l.getQueryParameter("new") != null && !busy) show(null)
                    l.getQueryParameter("text")?.let { if (input.isBlank()) input = it } // keep a draft you've started
                    focus = l.getQueryParameter("new") != null // Ask, not a tap on a bot
                    // gork://chat/<bot>?conversation=<id>: one past chat (search_chats links to them).
                    l.getQueryParameter("conversation")?.toIntOrNull()?.let { c ->
                        if (!busy) {
                            show(c, "Chat")
                        } else if (conversation != c) scope.launch { snack.showSnackbar("This bot is still replying. Open that chat when it's done.") }
                    }
                }
            }
            "approve" -> {
                page = Page.Chat
                refreshApprovals()
                val a = approvals.firstOrNull { it.id == l.pathSegments.firstOrNull() }
                when {
                    a == null -> snack.showSnackbar("That request was already answered.")
                    a.kind == "question" -> bots.firstOrNull { it.name == a.botName }?.let { sel = it.id } // a yes isn't an answer: its choices show above the chat
                    else -> answer(a, true)
                }
            }
        } } finally { linkDone() }
    }

    /** Shows one of a bot's chats (from past chats, a task run or a Watch link). */
    fun openChat(botId: String, id: Int, title: String) {
        page = Page.Chat
        sel = botId
        val s = chats.getOrPut(botId) { ChatState() }
        if (!s.busy) s.show(id, title)
        else if (s.conversation != id) scope.launch { snack.showSnackbar("This bot is still replying. Open that chat when it's done.") }
    }

    BackHandler(page != Page.Chat) { page = Page.Chat }
    val bot = bots.firstOrNull { it.id == sel }
    Scaffold(snackbarHost = { ClaySnackbarHost(snack) }, containerColor = Color.Transparent, contentWindowInsets = WindowInsets(0)) { pad ->
        Box(Modifier.fillMaxSize().background(backdrop()).then(if (page == Page.Chat && bot != null) Modifier.botGround(bot) else Modifier).padding(pad)) {
            Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
                when (page) {
                    Page.Tasks -> TasksPage(bots, snack, open = ::openChat) { page = Page.Chat }
                    Page.Settings -> SettingsPage(onDisconnect) { page = Page.Chat }
                    Page.Browser -> BrowserPage(prefer = bot?.let { chats[it.id]?.conversation }) { page = Page.Chat }
                    Page.Edit -> BotEditor(editing, snack) { id, changed ->
                        page = Page.Chat
                        if (changed) scope.launch {
                            if (id == null) { chats.remove(editing?.id); sel = null } else sel = id
                            loadBots()
                            GorkWidgets.refresh(ctx)
                        }
                    }
                    // A bot whose open chat is incognito shows grey here.
                    Page.Chat -> androidx.compose.runtime.CompositionLocalProvider(LocalIncognito provides chats.filterValues { it.incognito }.keys) {
                        val s = bot?.let { chats.getOrPut(it.id) { ChatState() } }
                        val working = chats.filterValues { it.busy }.keys + liveRuns.values.map { it.botId }
                        val waiting = approvals.map { it.botName }.toSet()
                        val status = when {
                            bot == null -> Status.Ready
                            bot.name in waiting -> Status.Waiting
                            s?.busy == true || bot.id in working -> Status.Working
                            else -> Status.Ready
                        }
                        HomeBar(bot, status, onHistory = { history = true }, onBrowser = { page = Page.Browser }, onTasks = { page = Page.Tasks },
                            onSettings = { page = Page.Settings }, newEnabled = s?.busy == false, incognito = s?.incognito == true,
                            onIncognito = { s?.apply { show(null, incognito = !incognito) } }) { s?.show(null) }
                        BotStrip(bots, sel, working, waiting, pick = { sel = it }, edit = { editing = it; page = Page.Edit })
                        if (s?.incognito == true) IncognitoNote()
                        if (bot == null) {
                            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                                if (loadError != null) ErrorCard("Can't reach Gork. Check that Tailscale is on.\n$loadError", retry = { scope.launch { loadBots() } })
                                else CircularProgressIndicator()
                            }
                        } else {
                            s!!
                            BoxWithConstraints(Modifier.weight(1f)) {
                                Column {
                                    // Asks scroll within half the space, so they never push the message box off the screen.
                                    Column(Modifier.heightIn(max = this@BoxWithConstraints.maxHeight / 2).verticalScroll(rememberScrollState())) {
                                        for (a in approvals) ApprovalCard(a, bots.firstOrNull { it.name == a.botName }) { yes, choice -> scope.launch { answer(a, yes, choice) } }
                                        if (bot.isMaster) for ((c, r) in liveRuns) RunCard(r, bots.firstOrNull { it.id == r.botId }) { openChat(r.botId, c, r.title) }
                                    }
                                    val run = s.conversation?.let { liveRuns[it] }
                                    Chat(bot, s, model.scope, run, status, Modifier.weight(1f), bots, ::openChat)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if (history && bot != null) HistorySheet(bot, onDismiss = { history = false }) { c ->
        history = false
        openChat(bot.id, c.id, c.title)
    }
}

/** The bot you're talking to and what it's doing (tap for past chats), then new chat and one menu: incognito, past chats, tasks, browser and settings. */
@Composable
private fun HomeBar(bot: Bot?, status: Status, onHistory: () -> Unit, onBrowser: () -> Unit, onTasks: () -> Unit, onSettings: () -> Unit, newEnabled: Boolean,
                    incognito: Boolean, onIncognito: () -> Unit, onNew: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 8.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).clickable(enabled = bot != null, onClickLabel = "Past chats", onClick = onHistory).padding(4.dp),
            verticalAlignment = Alignment.CenterVertically) {
            if (bot != null) {
                Avatar(bot, 44.dp, working = status == Status.Working, waiting = status == Status.Waiting)
                Column(Modifier.padding(start = 10.dp)) {
                    Text(bot.name, style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(when (status) { Status.Waiting -> "Needs your OK"; Status.Working -> "Working…"; Status.Ready -> role(bot) },
                        style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        // New chat, then one menu for the rest, so the bar stays calm.
        ClayIconButton(Icons.Outlined.Add, "New chat", onNew, size = 42.dp, enabled = newEnabled)
        Spacer(Modifier.width(6.dp))
        Box {
            var open by remember { mutableStateOf(false) }
            ClayIconButton(Icons.Outlined.MoreVert, "Menu", { open = true }, size = 42.dp)
            DropdownMenu(open, { open = false }) {
                fun pick(f: () -> Unit) = { open = false; f() }
                DropdownMenuItem({ Text(if (incognito) "Close incognito chat" else "Incognito chat") }, pick(onIncognito), leadingIcon = { Icon(Icons.Outlined.VisibilityOff, null) }, enabled = newEnabled)
                DropdownMenuItem({ Text("Past chats") }, pick(onHistory), leadingIcon = { Icon(Icons.Outlined.History, null) }, enabled = bot != null)
                DropdownMenuItem({ Text("Tasks") }, pick(onTasks), leadingIcon = { Icon(Icons.Outlined.Schedule, null) })
                HorizontalDivider()
                DropdownMenuItem({ Text("Browser") }, pick(onBrowser), leadingIcon = { Icon(Icons.Outlined.Language, null) })
                DropdownMenuItem({ Text("Settings") }, pick(onSettings), leadingIcon = { Icon(Icons.Outlined.Settings, null) })
            }
        }
    }
}

/** Under the bots while the chat is incognito. */
@Composable
private fun IncognitoNote() = Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
    Icon(Icons.Outlined.VisibilityOff, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    Text("Incognito: this chat isn't saved, and it's erased when you close it.", style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 8.dp))
}

/** Every bot in a row: tap to talk to it, long-press to edit it. A ring marks the one you're on; a dot, one working or waiting on you. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun BotStrip(bots: List<Bot>, sel: String?, working: Set<String>, waiting: Set<String>, pick: (String) -> Unit, edit: (Bot?) -> Unit) {
    val cs = MaterialTheme.colorScheme
    // Bots load after the "+" tile, and LazyRow keeps the first item it saw in view, so it opened scrolled to the end: start at Gork.
    val row = rememberLazyListState()
    LaunchedEffect(bots.firstOrNull()?.id) { row.scrollToItem(0) }
    LazyRow(Modifier.fillMaxWidth(), state = row, contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        items(bots, key = { it.id }) { b ->
            val on = b.id == sel
            Column(Modifier.width(56.dp).clip(RoundedCornerShape(14.dp)).combinedClickable(interactionSource = null, indication = null, onClickLabel = "Talk to ${b.name}", onLongClickLabel = "Edit ${b.name}",
                onLongClick = { edit(b) }, onClick = tick { pick(b.id) }).padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Box {
                    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                        // A rounded square ring in the bot's colour, a gap of surface, then the bot: every avatar is a bracket face.
                        if (on) { val tone = hex((if (b.id in LocalIncognito.current) Clay.incognito else b.clayTone()).hex)
                            Canvas(Modifier.size(40.dp)) { with(Clay) { drawHalo("squircle", tone, 22f); drawHalo("squircle", cs.surface, 11f) } } }
                        Avatar(b, 40.dp, working = b.id in working, waiting = b.name in waiting, idle = false) }
                    val dot = if (b.name in waiting) Color(0xFFD08A2E) else if (b.id in working) Color(0xFF2F9E44) else null
                    if (dot != null) Box(Modifier.align(Alignment.TopEnd).size(12.dp).border(2.dp, cs.background, CircleShape).padding(2.dp).background(dot, CircleShape))
                }
                Text(b.name, style = MaterialTheme.typography.labelSmall, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium,
                    color = if (on) cs.onSurface else cs.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
            }
        }
        item(key = "+new") {
            Column(Modifier.width(56.dp).clip(RoundedCornerShape(14.dp)).clickable(interactionSource = null, indication = null, onClickLabel = "New bot") { edit(null) }.padding(vertical = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.size(48.dp).padding(4.dp).border(1.5.dp, cs.outlineVariant, CircleShape), contentAlignment = Alignment.Center) {
                    Icon(Icons.Outlined.Add, null, tint = cs.onSurfaceVariant)
                }
                Text("New", style = MaterialTheme.typography.labelSmall, color = cs.onSurfaceVariant, modifier = Modifier.padding(top = 2.dp))
            }
        }
    }
    HorizontalDivider(Modifier.padding(top = 6.dp), color = cs.outlineVariant.copy(alpha = 0.6f))
}

/** The chat's ground: a pale wash of the bot's colour with a light sprinkle of dots. */
@Composable
private fun Modifier.botGround(bot: Bot): Modifier {
    val dark = isSystemInDarkTheme()
    val tone = hex(bot.clayTone().hex)
    val wash = if (dark) lerp(Color(0xFF111113), tone, 0.10f) else lerp(Color.White, tone, 0.14f)
    return drawBehind {
        drawRect(wash)
        val step = 22.dp.toPx(); val r = 1.3.dp.toPx(); val c = tone.copy(alpha = if (dark) 0.22f else 0.30f)
        var y = step / 2
        while (y < size.height) { var x = step / 2; while (x < size.width) { drawCircle(c, r, Offset(x, y)); x += step }; y += step }
    }
}

/** One row in the app's bottom sheets: clay-tinted when selected. */
@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun SheetRow(text: String, onClick: () -> Unit, selected: Boolean = false, sub: String? = null, onLongClick: (() -> Unit)? = null, trailing: @Composable () -> Unit = {}, leading: @Composable () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp).clip(RoundedCornerShape(18.dp)).background(if (selected) cs.primaryContainer else Color.Transparent)
            .combinedClickable(onLongClick = onLongClick, onClick = onClick).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        leading()
        Column(Modifier.weight(1f).padding(start = 12.dp)) {
            Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
        }
        trailing()
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ClaySheet(onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) =
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = MaterialTheme.colorScheme.background, shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)) {
        Column(Modifier.padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(2.dp), content = content)
    }

/** Switch bot. Tap: chat. Long press: edit. */
@Composable
fun CircleIcon(icon: ImageVector, label: String, onClick: () -> Unit, size: Dp = 46.dp) = ClayIconButton(icon, label, onClick, size)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HistorySheet(bot: Bot, onDismiss: () -> Unit, open: (Conversation) -> Unit) {
    var list by remember { mutableStateOf<List<Conversation>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(bot.id) { runCatching { Api.arr("api/bots/${bot.id}/conversations").list(Conversation::of) }.onSuccess { list = it }.onFailure { error = it.message } }
    ClaySheet(onDismiss) {
        Row(Modifier.padding(start = 22.dp, end = 22.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Avatar(bot, 38.dp)
            Text("Chats with ${bot.name}", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(start = 12.dp))
        }
        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 520.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            error?.let { item { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(20.dp)) } }
            if (list == null && error == null) item { Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() } }
            if (list?.isEmpty() == true) item { Text("No chats yet.", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(20.dp)) }
            items(list.orEmpty(), key = { it.id }) { c ->
                SheetRow(c.title, { open(c) }, sub = c.createdAt.take(16).replace('T', ' ')) { ClayTile(Icons.Outlined.ChatBubbleOutline) }
            }
        }
    }
}

/** A scheduled task being worked on by a bot, shown in Gork's chat like a handoff. */
@Composable
private fun RunCard(r: LiveRun, bot: Bot?, watch: () -> Unit) {
    ClayCard(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp), onClick = watch) {
        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            if (bot != null) Avatar(bot, 40.dp, working = true)
            Column(Modifier.padding(horizontal = 12.dp).weight(1f)) {
                Text("${bot?.name ?: r.botId} · Scheduled: ${r.title}", style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            ClayButton("Watch", watch, kind = ClayKind.Tint, height = 36.dp)
        }
    }
}

@Composable
private fun ApprovalCard(a: Approval, bot: Bot?, answer: (Boolean, String?) -> Unit) {
    ClayCard(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp)) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (bot != null) Avatar(bot, 40.dp, idle = false) else Icon(Icons.Outlined.Shield, null, Modifier.size(30.dp))
                Column(Modifier.padding(start = 12.dp)) {
                    Text(if (a.kind == "question") "${a.botName} asks" else "${a.botName} needs your OK", style = MaterialTheme.typography.titleMedium)
                    if (a.reason.isNotBlank()) Text(a.reason, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Text(a.command, fontFamily = if (a.kind == null) Mono else null, style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(vertical = 12.dp).fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(16.dp)).padding(12.dp))
            if (a.kind == "question") Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (o in a.options) ClayButton(o, { answer(true, o) }, Modifier.fillMaxWidth(), ClayKind.Secondary)
                if (a.allowOther) {
                    var other by remember(a.id) { mutableStateOf("") }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(other, { other = it }, Modifier.weight(1f), placeholder = { Text("Something else…") }, singleLine = true)
                        ClayButton("Send", { if (other.isNotBlank()) answer(true, other.trim()) })
                    }
                }
                ClayButton("Skip", { answer(false, null) }, Modifier.fillMaxWidth(), ClayKind.Secondary)
            } else Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                ClayButton(if (a.kind == "payment") "Don't pay" else "Don't", { answer(false, null) }, Modifier.weight(1f), ClayKind.Secondary)
                ClayButton(if (a.kind == "payment") "Pay" else "Do it", { answer(true, null) }, Modifier.weight(1f), icon = Icons.Outlined.Fingerprint)
            }
        }
    }
}

@Composable
fun ErrorCard(text: String, retry: (() -> Unit)? = null) {
    Surface(Modifier.fillMaxWidth().padding(horizontal = 14.dp), shape = RoundedCornerShape(22.dp), color = MaterialTheme.colorScheme.errorContainer) {
        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.ErrorOutline, null, tint = MaterialTheme.colorScheme.onErrorContainer)
            SelectionContainer(Modifier.weight(1f).padding(horizontal = 10.dp)) { Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onErrorContainer) }
            if (retry != null) ClayButton("Retry", retry, kind = ClayKind.Secondary, height = 36.dp)
        }
    }
}

// ---------- Chat ----------

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Chat(bot: Bot, s: ChatState, scope: CoroutineScope, run: LiveRun?, status: Status, modifier: Modifier, bots: List<Bot>, open: (String, Int, String) -> Unit) {
    val list = rememberLazyListState()
    var input by s::input
    // The composer's own value, so a prefilled text (from a widget) puts the cursor at its end.
    var value by remember(bot.id) { mutableStateOf(TextFieldValue(input, TextRange(input.length))) }
    if (value.text != input) value = TextFieldValue(input, TextRange(input.length))
    val field = remember { FocusRequester() }
    LaunchedEffect(s.focus) { if (s.focus) { s.focus = false; runCatching { field.requestFocus() } } }

    // Loads the chat asked for, or the bot's latest one. Clearing the error (Retry) runs it again.
    LaunchedEffect(bot.id, s.conversation, s.loaded, s.error == null) {
        if (s.loaded || s.busy || s.error != null) return@LaunchedEffect
        try {
            val asked = s.conversation
            val latest = if (asked == null) Api.arr("api/bots/${bot.id}/conversations").optJSONObject(0)?.let(Conversation::of) else null
            val page = (asked ?: latest?.id)?.let { messagePage(it) }.orEmpty()
            if (s.loaded || s.conversation != asked) return@LaunchedEffect // another chat was opened meanwhile
            s.messages.clear(); s.messages.addAll(page); s.hasOlder = page.size == PAGE
            s.loaded = true
            if (latest != null) { s.conversation = latest.id; s.title = latest.title }
        } catch (e: CancellationException) {
            throw e // switched to another bot: not an error
        } catch (e: Exception) { s.error = e.message ?: "Couldn't load this chat" }
    }
    // Follow new messages and the live reply to the bottom; an older page going in above doesn't move you.
    // Opening a chat jumps straight to the end; only what arrives after that scrolls into view.
    val last = s.messages.lastOrNull()?.let { it.id.takeIf { id -> id > 0 } ?: s.messages.size } ?: 0
    var opened by remember(bot.id, s.conversation) { mutableStateOf(false) }
    LaunchedEffect(last, s.steps.size, s.plan, s.streaming.isEmpty(), s.streaming.length / 80, run?.steps?.size, run?.text?.length?.div(80), s.error) {
        if (last == 0 && !s.busy && run == null) return@LaunchedEffect
        if (!opened) snapshotFlow { list.layoutInfo.totalItemsCount }.first { it > 0 } // the first messages may not be laid out yet
        withFrameNanos {} // let a new last item be laid out before scrolling to it
        val end = maxOf(0, list.layoutInfo.totalItemsCount - 1)
        if (opened) list.animateScrollToItem(end) else { list.scrollToItem(end); opened = true }
    }
    // Near the top: fetch the page before. Keys keep the message you're looking at in place.
    val nearTop by remember { derivedStateOf { list.firstVisibleItemIndex <= 2 && list.lastScrolledBackward } } // you scrolled up, not just opened it
    LaunchedEffect(nearTop, s.hasOlder, s.conversation, s.messages.firstOrNull()?.id) {
        val id = s.conversation ?: return@LaunchedEffect
        val first = s.messages.firstOrNull()?.id ?: return@LaunchedEffect
        if (!nearTop || !s.hasOlder || s.loadingOlder || s.busy) return@LaunchedEffect
        s.loadingOlder = true
        runCatching { messagePage(id, first) }.onSuccess { if (s.conversation == id) { s.messages.addAll(0, it); s.hasOlder = it.size == PAGE } }
        s.loadingOlder = false
    }

    val ctx = androidx.compose.ui.platform.LocalContext.current
    val pick = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        for (u in uris) scope.launch {
            s.uploading++
            runCatching { Api.upload(ctx, u) }.onSuccess { s.attachments.add(it) }.onFailure { s.error = "Couldn't attach that file: ${it.message}" }
            s.uploading--
        }
    }

    fun send(text: String = input.trim()) {
        if ((text.isEmpty() && s.attachments.isEmpty()) || s.uploading > 0 || s.busy || !s.loaded) return
        val files = s.attachments.toList()
        s.attachments.clear()
        input = ""
        s.busy = true; s.error = null; s.startedAt = System.currentTimeMillis()
        val before = s.messages.lastOrNull()?.id ?: 0
        var delivered = false
        scope.launch {
            try {
                val id = s.conversation ?: Api.obj("api/bots/${bot.id}/conversations", "POST", JSONObject().put("incognito", s.incognito)).getInt("id").also { if (s.incognito) Incognito.opened(it); s.conversation = it; s.title = text.ifEmpty { files.joinToString { f -> f.name } }.take(40) }
                Api.stream("api/conversations/$id/messages", JSONObject().put("content", text).put("attachments", org.json.JSONArray(files.map { it.json() }))).collect { e ->
                    e.optJSONObject("user")?.let { delivered = true; s.messages.add(Msg.of(it)) }
                    if (e.has("delta")) s.streaming += e.getString("delta")
                    if (e.has("rewind")) s.streaming = e.getString("rewind")
                    e.optJSONObject("delegate")?.let { j ->
                        val d = Delegation.of(j)
                        (s.handoffs.firstOrNull { it.d.id == d.id } ?: LiveHandoff(d).also { s.handoffs.add(it) }).working = j.optString("status") == "working"
                    }
                    e.optJSONObject("delegateDelta")?.let { j -> s.handoffs.firstOrNull { it.d.id == j.optString("id") }?.writing = true }
                    e.optJSONObject("step")?.let { st ->
                        val n = Step.of(st)
                        // A helper's step ("<handoff id>/<step id>") goes on its hand-off card, without the "<Bot>: " prefix.
                        val h = s.handoffs.firstOrNull { n.id.startsWith(it.d.id + "/") }
                        val list = h?.steps ?: if ('/' in n.id) return@let else s.steps // a helper's step with no card: not Gork's own
                        val name = bots.firstOrNull { it.id == h?.d?.bot }?.name
                        val own = if (name != null && n.label.startsWith("$name: ")) n.copy(label = n.label.removePrefix("$name: ")) else n
                        list.indexOfFirst { it.id == own.id }.let { i -> if (i >= 0) list[i] = own else list.add(own) }
                    }
                    e.optJSONArray("plan")?.let { a -> s.plan.clear(); s.plan.addAll(a.list(PlanStep::of)) }
                    e.optJSONObject("done")?.let { s.messages.add(Msg.of(it)); s.streaming = ""; s.steps.clear(); s.plan.clear(); s.handoffs.clear() }
                    if (e.has("error")) s.error = e.getString("error")
                }
            } catch (e: CancellationException) {
                throw e // the app was closed
            } catch (e: Exception) {
                // gorkd keeps working if the phone drops off; show what it saved.
                s.conversation?.let { id -> runCatching { messagePage(id) }.onSuccess { s.messages.clear(); s.messages.addAll(it); s.hasOlder = it.size == PAGE } }
                if (!delivered && s.messages.none { it.role == "user" && it.id > before }) {
                    // It never reached gorkd: give it back, ahead of anything typed since.
                    input = if (input.isBlank()) text else "$text\n$input"
                    s.attachments.addAll(0, files)
                    s.error = "Couldn't send: ${e.message}"
                } else if (s.messages.lastOrNull()?.role != "assistant") s.error = "Lost the connection. ${bot.name} keeps working; check back in a bit. (${e.message})"
            } finally {
                s.busy = false; s.streaming = ""; s.steps.clear(); s.plan.clear(); s.handoffs.clear()
            }
        }
    }

    Column(modifier) {
      Box(Modifier.weight(1f).fillMaxWidth()) {
        // The spinner sits over the list, not in it: an item that comes and goes would lose your place.
        if (s.loadingOlder) CircularProgressIndicator(Modifier.align(Alignment.TopCenter).padding(top = 8.dp).size(22.dp), strokeWidth = 2.5.dp)
        LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (!s.loaded && s.messages.isEmpty() && !s.busy && s.error == null) item {
                Box(Modifier.fillMaxWidth().padding(top = 80.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 3.dp) }
            }
            // The stage: the bot large, what it does and what it's doing. An empty chat centres it on the screen.
            item(key = "stage") {
                val empty = s.loaded && s.messages.isEmpty() && !s.busy && run == null
                Box(if (empty) Modifier.fillParentMaxHeight(0.9f) else Modifier, contentAlignment = Alignment.Center) { Stage(bot, status, empty) }
            }
            itemsIndexed(s.messages, key = { i, m -> if (m.id > 0) m.id else -i - 1 }) { _, m ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (d in m.delegations) HandoffCard(bots.firstOrNull { it.id == d.bot }, d, null) { open(d.bot, d.conversation, d.task.take(40)) }
                    Bubble(bot, m)
                }
            }
            items(s.handoffs.toList(), key = { "handoff-" + it.d.id }) { h ->
                // The helper works inside Gork's reply, so Stop stops that reply.
                HandoffCard(bots.firstOrNull { it.id == h.d.bot }, h.d, h.takeIf { it.working },
                    stop = { scope.launch { s.conversation?.let { runCatching { Api.obj("api/conversations/$it/stop", "POST") } } } }) { open(h.d.bot, h.d.conversation, h.d.task.take(40)) }
            }
            if (s.busy) item { Live(bot, s.steps, s.streaming, s.startedAt, s.plan) }
            else if (run != null) item { Live(bot, run.steps, run.text, run.startedAt) } // a scheduled run in this chat
            s.error?.let { item { ErrorCard(it, retry = if (s.loaded) null else ({ s.error = null })) } }
        }
      }
        Composer(bot, value, { value = it; input = it.text }, s.busy || run != null, { send() }, Modifier.focusRequester(field), s, attach = { pick.launch(arrayOf("*/*")) }) {
            scope.launch { s.conversation?.let { runCatching { Api.obj("api/conversations/$it/stop", "POST") } } }
        }
    }
}

@Composable
private fun Bubble(bot: Bot, m: Msg) {
    val mine = m.role == "user"
    val cs = MaterialTheme.colorScheme
    if (mine && m.files.isNotEmpty()) {
        val ctx = androidx.compose.ui.platform.LocalContext.current
        Column(Modifier.fillMaxWidth().padding(bottom = if (m.content.isEmpty()) 0.dp else 6.dp), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (f in m.files) FileChip(f, open = { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Api.base + f.url))) } })
        }
    }
    val photos = if (mine) emptyList() else m.files.filter { it.url.startsWith("/api/photos/") }
    val made = if (mine) emptyList() else m.files.filter { !it.url.startsWith("/api/photos/") } // files a tool made
    if (m.content.isEmpty() && photos.isEmpty() && made.isEmpty() && m.plan.isEmpty()) return
    val time = m.time(androidx.compose.ui.platform.LocalContext.current)
    val timeStyle = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.sp)
    if (mine) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        val shape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomStart = 20.dp, bottomEnd = 6.dp)
        // Bottom right of the bubble: the column is as wide as its widest line, so End is the bubble's edge.
        Column(Modifier.widthIn(max = 300.dp).clip(shape).background(cs.surfaceContainer).padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 8.dp)) {
            SelectionContainer { Text(m.content, style = MaterialTheme.typography.bodyLarge, color = cs.onSurface) }
            if (time != null) Text(time, style = timeStyle, color = cs.onSurfaceVariant, modifier = Modifier.align(Alignment.End).padding(top = 3.dp))
        }
    } else Column(Modifier.fillMaxWidth().padding(end = 8.dp)) {
        if (m.plan.isNotEmpty()) PlanList(m.plan)
        if (m.steps.isNotEmpty()) StepsSummary(m.steps)
        if (m.content.isNotEmpty()) SelectionContainer { Markdown(m.content, cs.onSurface) }
        if (photos.isNotEmpty()) PhotoGrid(photos)
        if (made.isNotEmpty()) {
            val ctx = androidx.compose.ui.platform.LocalContext.current
            Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (f in made) FileChip(f, open = { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Api.base + f.url))) } })
            }
        }
        if (m.stopped) Text("Stopped", style = MaterialTheme.typography.labelSmall, color = cs.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
        if (time != null) Text(time, style = timeStyle, color = cs.onSurfaceVariant, modifier = Modifier.align(Alignment.End).padding(top = 3.dp))
    }
}

@Composable
private fun StepsSummary(steps: List<Step>) {
    var open by remember { mutableStateOf(false) }
    val failed = steps.count { it.status == "error" }
    Row(Modifier.padding(bottom = 6.dp).clip(RoundedCornerShape(8.dp)).clickable { open = !open }.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(if (failed > 0) Icons.Outlined.ErrorOutline else Icons.Outlined.TaskAlt, null, Modifier.size(15.dp), tint = if (failed > 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.tertiary)
        Text("${steps.size} step${if (steps.size == 1) "" else "s"}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 5.dp))
        Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, if (open) "Hide steps" else "Show steps", Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    AnimatedVisibility(open) { Column(Modifier.padding(bottom = 8.dp)) { for (st in steps) StepRow(st) } }
}

/** A bot's checklist for a long job: done ticked, the current one with a spinner, the rest as open boxes. */
@Composable
private fun PlanList(plan: List<PlanStep>) {
    val cs = MaterialTheme.colorScheme
    Column(Modifier.padding(bottom = 8.dp).clip(RoundedCornerShape(12.dp)).background(cs.surfaceContainer).padding(horizontal = 12.dp, vertical = 8.dp)) {
        for (p in plan) Row(Modifier.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(18.dp), contentAlignment = Alignment.Center) {
                when (p.status) {
                    "done" -> Icon(Icons.Outlined.CheckBox, "Done", Modifier.size(16.dp), tint = cs.tertiary)
                    "doing" -> CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.6.dp)
                    else -> Icon(Icons.Outlined.CheckBoxOutlineBlank, "To do", Modifier.size(16.dp), tint = cs.onSurfaceVariant)
                }
            }
            Text(p.title, style = MaterialTheme.typography.bodyMedium, color = if (p.status == "done") cs.onSurfaceVariant else cs.onSurface,
                textDecoration = if (p.status == "done") androidx.compose.ui.text.style.TextDecoration.LineThrough else null, modifier = Modifier.padding(start = 6.dp))
        }
    }
}

@Composable
private fun StepRow(st: Step) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.padding(vertical = 3.dp), verticalAlignment = Alignment.Top) {
        Box(Modifier.size(18.dp).padding(top = 2.dp), contentAlignment = Alignment.Center) {
            when (st.status) {
                "running" -> CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.6.dp)
                "error" -> Icon(Icons.Outlined.ErrorOutline, null, Modifier.size(15.dp), tint = cs.error)
                else -> Icon(Icons.Outlined.Check, null, Modifier.size(15.dp), tint = cs.tertiary)
            }
        }
        Column(Modifier.padding(start = 6.dp)) {
            Text(st.label, style = MaterialTheme.typography.bodyMedium)
            st.detail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
    }
}

/** Gork handing a task to another bot: who has it, what it is, and its latest steps while it works ([live] set). Tap to open that bot's side. */
@Composable
private fun HandoffCard(helper: Bot?, d: Delegation, live: LiveHandoff?, stop: (() -> Unit)? = null, open: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    val name = helper?.name ?: d.bot
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(cs.surface).border(1.dp, cs.outlineVariant, RoundedCornerShape(16.dp))
        .clickable(onClickLabel = "Open $name's side", onClick = open).padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            // Still while done; blinks (never the working motion) while the helper works.
            if (helper != null) Avatar(helper, 32.dp, idle = live != null) else Spacer(Modifier.size(32.dp))
            Column(Modifier.padding(horizontal = 10.dp).weight(1f)) {
                Text("Handed to $name", style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(d.task, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (live != null && stop != null) ClayButton("Stop", stop, kind = ClayKind.Secondary, icon = Icons.Rounded.Stop, height = 34.dp)
            else if (live == null) Row(Modifier.clip(CircleShape).background(cs.surfaceVariant).padding(horizontal = 10.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Check, null, Modifier.size(13.dp), tint = Color(0xFF2F9E44))
                Text("Done", style = MaterialTheme.typography.labelMedium, color = cs.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp))
            }
        }
        if (live != null) StepList(live.steps, live.writing)
    }
}

/** The helper's latest steps, three at most: done ones ticked green, the current one with an amber dot. */
@Composable
private fun StepList(steps: List<Step>, writing: Boolean) {
    val cs = MaterialTheme.colorScheme
    // Between tool calls the helper is thinking (or writing its answer): show that as the current step.
    val busy = if (steps.lastOrNull()?.status == "running") steps else steps + Step("thinking-${steps.size}", if (writing) "Writing the answer…" else "Thinking…", "running", null)
    Column(Modifier.animateContentSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (st in busy.takeLast(3)) key(st.id) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                val (fill, mark) = when (st.status) {
                    "running" -> cs.surfaceVariant to null
                    "error" -> cs.error to Icons.Outlined.PriorityHigh
                    else -> Color(0xFF2F9E44) to Icons.Outlined.Check
                }
                Box(Modifier.size(18.dp).background(fill, CircleShape), contentAlignment = Alignment.Center) {
                    if (mark != null) Icon(mark, null, Modifier.size(12.dp), tint = Color.White)
                    else Box(Modifier.size(8.dp).background(Color(0xFFD08A2E), CircleShape))
                }
                Text(st.label, style = MaterialTheme.typography.bodySmall, color = if (st.status == "running") cs.onSurface else cs.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 10.dp))
            }
        }
    }
}

/** The reply in progress: steps as they happen, elapsed time, then the text streaming in. */
@Composable
private fun Live(bot: Bot, steps: List<Step>, streaming: String, startedAt: Long, plan: List<PlanStep> = emptyList()) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1_000); now = System.currentTimeMillis() } }
    Row(verticalAlignment = Alignment.Top) {
        Avatar(bot, 28.dp, working = true)
        Spacer(Modifier.width(10.dp))
        Box(Modifier.weight(1f).padding(top = 4.dp)) {
            Column {
                if (plan.isNotEmpty()) PlanList(plan)
                for (st in steps) StepRow(st)
                val secs = (now - startedAt) / 1000
                val phase = when { streaming.isNotEmpty() -> "Writing"; steps.any { it.status == "running" } -> "Working"; else -> "Thinking" }
                Text("$phase… ${secs}s", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = if (steps.isEmpty()) 0.dp else 4.dp))
                if (streaming.isNotEmpty()) Markdown(streaming, MaterialTheme.colorScheme.onSurface, Modifier.padding(top = 8.dp))
            }
        }
    }
}

@Composable
private fun Composer(bot: Bot, input: TextFieldValue, onInput: (TextFieldValue) -> Unit, busy: Boolean, send: () -> Unit, field: Modifier, s: ChatState, attach: () -> Unit, stop: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(24.dp)
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp).clip(shape).background(cs.surface).border(1.dp, cs.outline, shape)) {
        if (s.attachments.isNotEmpty() || s.uploading > 0) LazyRow(contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            items(s.attachments.toList(), key = { it.url }) { f -> FileChip(f, remove = { s.attachments.remove(f) }) }
            if (s.uploading > 0) item { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) }
        }
        Row(Modifier.padding(start = 2.dp, end = 6.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.Bottom) {
            Box(Modifier.padding(bottom = 6.dp).size(40.dp).clip(CircleShape).clickable(onClickLabel = "Attach files", onClick = attach), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.AttachFile, "Attach files", Modifier.size(22.dp), tint = cs.onSurfaceVariant)
            }
            TextField(input, onInput, placeholder = { Text("Message ${bot.name}…") }, modifier = field.weight(1f), maxLines = 6,
                colors = TextFieldDefaults.colors(focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent, focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent))
            val canSend = busy || ((input.text.isNotBlank() || s.attachments.isNotEmpty()) && s.uploading == 0 && s.loaded)
            Box(Modifier.padding(bottom = 4.dp)) {
                ClayIconButton(if (busy) Icons.Rounded.Stop else Icons.Outlined.ArrowUpward, if (busy) "Stop" else "Send", { if (busy) stop() else send() }, size = 44.dp, filled = true, enabled = canSend)
            }
        }
    }
}

/** A file as a small clay card: icon, name and size; ✕ to remove it before sending, or tap to open it once sent. */
@Composable
private fun FileChip(f: FileRef, remove: (() -> Unit)? = null, open: (() -> Unit)? = null) {
    val cs = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(16.dp)
    val ext = f.name.substringAfterLast('.', "").lowercase()
    val icon = when (ext) {
        "pdf" -> Icons.Outlined.PictureAsPdf
        "png", "jpg", "jpeg", "gif", "heic", "webp" -> Icons.Outlined.Image
        else -> Icons.Outlined.Description
    }
    Row(Modifier.widthIn(max = 240.dp).clip(shape).background(cs.surfaceVariant)
        .then(if (open != null) Modifier.clickable(onClickLabel = "Open ${f.name}", onClick = open) else Modifier)
        .padding(start = 6.dp, end = if (remove != null) 2.dp else 12.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        ClayTile(icon, 32.dp)
        Column(Modifier.padding(start = 8.dp).weight(1f, fill = false)) {
            Text(f.name, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            Text(android.text.format.Formatter.formatShortFileSize(androidx.compose.ui.platform.LocalContext.current, f.size), style = MaterialTheme.typography.labelSmall, color = cs.onSurfaceVariant)
        }
        if (remove != null) Box(Modifier.size(32.dp).clip(CircleShape).clickable(onClickLabel = "Remove ${f.name}", onClick = remove), contentAlignment = Alignment.Center) {
            Icon(Icons.Outlined.Close, "Remove ${f.name}", Modifier.size(16.dp), tint = cs.onSurfaceVariant)
        }
    }
}

enum class Status { Ready, Working, Waiting }

/** The top of every chat: the bot's avatar large, its job, and what it's doing now. */
@Composable
private fun Stage(bot: Bot, status: Status, empty: Boolean) {
    val cs = MaterialTheme.colorScheme
    val dark = isSystemInDarkTheme()
    Column(Modifier.fillMaxWidth().padding(top = 16.dp, bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Avatar(bot, 112.dp) // only blinks: the label under it says whether it's working
        Text(bot.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Black, modifier = Modifier.padding(top = 10.dp))
        Text(role(bot), style = MaterialTheme.typography.bodyMedium, color = cs.onSurfaceVariant, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 2.dp, start = 24.dp, end = 24.dp))
        val (label, color) = when (status) {
            Status.Waiting -> "Needs your OK" to if (dark) Color(0xFFF5C26B) else Color(0xFF8A5A00)
            Status.Working -> "Working" to if (dark) Color(0xFF7CC4F5) else Color(0xFF1D6FA8)
            Status.Ready -> "Ready" to cs.onSurfaceVariant
        }
        Text(label, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.ExtraBold, color = color,
            modifier = Modifier.padding(top = 8.dp).clip(CircleShape).background(cs.surfaceVariant).padding(horizontal = 10.dp, vertical = 3.dp))
        if (empty) Text("What can I do for you?", style = MaterialTheme.typography.bodyLarge, color = cs.onSurfaceVariant, modifier = Modifier.padding(top = 20.dp))
    }
}

/** One line on what a bot does, from its skills. */
private fun role(bot: Bot): String {
    if (bot.isMaster) return "Asks the right bot for you"
    val s = bot.skills
    return when (s.size) {
        0 -> "Chat"
        1 -> s[0].replaceFirstChar { it.uppercase() }
        else -> (s.dropLast(1).joinToString(", ") + " and " + s.last()).replaceFirstChar { it.uppercase() }
    }
}
