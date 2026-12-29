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
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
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
                                    Incognito.eraseAll(); chats.states.clear(); chats.current = null // they belong to the server you just left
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

/** The jobs being received or typed in, each with its own chat, so they run side by side. Outlives the screen, so opening Repeats,
 *  locking or a theme change doesn't cut off a reply or lose what you've typed. */
class Chats : androidx.lifecycle.ViewModel() {
    val states = mutableStateListOf<ChatState>()
    val scope get() = viewModelScope
    /** The job on screen, or behind the page that's over it. */
    var current by mutableStateOf<ChatState?>(null)

    /** Puts [s] on screen. The one it replaces stays only while it's working or has something typed in it. */
    fun show(s: ChatState) { if (current !== s) leave(); if (s !in states) states.add(s); current = s }
    /** Off the screen. An incognito chat is erased. */
    fun leave() {
        val s = current ?: return
        current = null
        if (s.incognito) { s.conversation?.let(Incognito::erase); states.remove(s) }
        else if (!s.busy && s.input.isBlank() && s.attachments.isEmpty() && s.uploading == 0) states.remove(s)
    }
    /** Jobs that ended off screen, with nothing left to send, aren't kept. */
    fun tidy() = states.removeAll { it !== current && !it.busy && it.input.isBlank() && it.attachments.isEmpty() && it.uploading == 0 }
}

class ChatState(val bot: String) {
    var conversation by mutableStateOf<Int?>(null)
    var incognito by mutableStateOf(false) // this chat is erased when you leave it
    /** Shows chat [id] (null: a new one). The chat screen loads its messages. */
    fun show(id: Int?, title: String = "New job", incognito: Boolean = false) {
        conversation = id; this.title = title; this.incognito = incognito
        messages.clear(); error = null; loaded = id == null; hasOlder = false
    }
    val handoffs = mutableStateListOf<LiveHandoff>()
    /** The chats it handed work to before now: what they ask is asked here too. */
    var helpers = emptySet<Int>()
    /** The approvals that are this job's. */
    fun mine(a: Approval) = a.conversationId == conversation || a.conversationId in helpers || handoffs.any { it.d.conversation == a.conversationId }
    var title by mutableStateOf("New job")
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
    var ask by mutableStateOf<String?>(null) // from the ask box: sent as soon as the chat shows, leaving its own draft alone
}

/** The bottom bar's four pages, then the ones that open over them. */
enum class Page { Jobs, Repeats, Skills, Settings, Chat, Edit, Browser }

/** A scheduled task's run in progress, fed by gorkd's task_progress events; keyed by the run's chat. */
class LiveRun(val botId: String, val title: String, val startedAt: Long = System.currentTimeMillis()) {
    var text by mutableStateOf("")
    val steps = mutableStateListOf<Step>()
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun App(model: Chats, onDisconnect: () -> Unit, confirm: suspend (String) -> Boolean, link: Uri?, linkDone: () -> Unit) {
    var bots by remember { mutableStateOf<List<Bot>>(emptyList()) }
    var page by rememberSaveable { mutableStateOf(Page.Jobs) } // survives the restart a theme change causes
    var tab by rememberSaveable { mutableStateOf(Page.Jobs) } // the page to go back to from a job or a skill
    if (page <= Page.Settings) tab = page
    var asking by rememberSaveable { mutableStateOf(false) }
    var askText by rememberSaveable { mutableStateOf("") } // kept if you close the ask box
    var tick by remember { mutableIntStateOf(0) } // bumped when tasks change or run, or a chat is answered, so the pages reload
    var loadError by remember { mutableStateOf<String?>(null) }
    var about by remember { mutableStateOf(false) } // the job's sheet
    var editing by remember { mutableStateOf<Bot?>(null) } // null on Page.Edit: a new bot
    val approvals = remember { mutableStateListOf<Approval>() }
    val liveRuns = remember { mutableStateMapOf<Int, LiveRun>() }
    val scope = rememberCoroutineScope()
    val snack = remember { SnackbarHostState() }
    val ctx = androidx.compose.ui.platform.LocalContext.current

    suspend fun refreshApprovals() {
        runCatching { Api.arr("api/approvals").list(Approval::of) }.onSuccess { approvals.clear(); approvals.addAll(it) }
    }
    suspend fun loadBots() {
        runCatching { Api.arr("api/bots").list(Bot::of) }
            .onSuccess { bots = it; loadError = null }
            .onFailure { loadError = it.message }
    }
    LaunchedEffect(Unit) { while (bots.isEmpty()) { loadBots(); if (bots.isEmpty()) delay(4_000) } }
    /** Fetches a job's latest messages again, if it's still the one on screen and idle. */
    suspend fun reload(s: ChatState) {
        val c = s.conversation ?: return
        runCatching { messagePage(c) }.onSuccess { if (s.conversation != c || s.busy || !s.loaded || it.lastOrNull()?.id == s.messages.lastOrNull()?.id) return@onSuccess
            s.messages.clear(); s.messages.addAll(it); s.hasOlder = it.size == PAGE }
    }
    // Live approvals from gorkd; reconnects if the stream drops.
    LaunchedEffect(Unit) {
        while (true) {
            refreshApprovals()
            loadBots() // catch up on bot changes missed while disconnected
            tick++
            liveRuns.clear() // gorkd replays the runs still going, with their progress so far
            runCatching { Api.stream("api/events").collect { e ->
                when (e.optString("type")) {
                    "approval", "approval_done" -> { refreshApprovals(); tick++ }
                    // A reply began or ended somewhere: here, or on the Mac, whose answer this phone hasn't got yet.
                    "chats_changed" -> { tick++; model.current?.takeIf { !it.busy }?.let { reload(it) } }
                    "bots_changed" -> loadBots()
                    "tasks_changed" -> tick++
                    "task_run" -> {
                        tick++
                        val t = e.getJSONObject("task"); val r = e.getJSONObject("run"); val c = r.optInt("conversation_id")
                        if (c <= 0 || t.optString("action") != "run") return@collect
                        if (r.optString("status") == "running") liveRuns.getOrPut(c) { LiveRun(t.getString("bot_id"), t.getString("title"), r.optLong("started_at", System.currentTimeMillis())) }
                        else {
                            liveRuns.remove(c)
                            // Done: show the saved reply if its chat is open.
                            model.current?.takeIf { it.conversation == c && !it.busy }?.let { reload(it) }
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
            "tasks" -> page = Page.Repeats
            "chat" -> {
                val id = l.pathSegments.firstOrNull()?.takeIf { b -> bots.any { it.id == b } } ?: bots.first().id
                val new = l.getQueryParameter("new") != null // Ask, not a tap on a skill
                // gork://chat/<bot>?conversation=<id>: one past chat (search_chats links to them).
                val c = l.getQueryParameter("conversation")?.toIntOrNull()
                val s = model.states.firstOrNull { it.conversation != null && it.conversation == c } ?: model.states.firstOrNull { c == null && !new && it.bot == id && it.busy }
                    ?: ChatState(id).apply { if (new) show(null) else if (c != null) show(c, "Job") } // neither: its latest chat
                l.getQueryParameter("text")?.let { if (s.input.isBlank()) s.input = it } // keep a draft you've started
                s.focus = new
                model.show(s)
                page = Page.Chat
            }
            "approve" -> {
                page = Page.Jobs
                refreshApprovals()
                val a = approvals.firstOrNull { it.id == l.pathSegments.firstOrNull() }
                when {
                    a == null -> snack.showSnackbar("That request was already answered.")
                    // A yes isn't an answer to a question: its choices show in its job.
                    a.kind == "question" -> { model.show(model.states.firstOrNull { it.mine(a) } ?: ChatState(a.botId).apply { show(a.conversationId, "Job") }); page = Page.Chat }
                    else -> answer(a, true)
                }
            }
        } } finally { linkDone() }
    }

    /** Shows one job (from the list, a repeat's run or a hand-off). */
    fun openChat(botId: String, id: Int, title: String, helpers: Set<Int> = emptySet()) {
        val s = model.states.firstOrNull { it.conversation == id } ?: ChatState(botId)
        if (!s.busy) s.show(id, title)
        if (helpers.isNotEmpty()) s.helpers = helpers
        model.show(s)
        page = Page.Chat
    }

    /** The ask box's send: a new job with [to], opened. */
    fun ask(to: Bot, text: String) {
        model.show(ChatState(to.id).apply { show(null); ask = text })
        asking = false; askText = ""
        page = Page.Chat
    }
    fun back() {
        when (page) {
            Page.Browser -> page = Page.Chat
            Page.Edit -> page = if (model.current != null && editing?.id == model.current?.bot) Page.Chat else tab
            Page.Chat -> { model.leave(); page = tab }
            else -> page = Page.Jobs
        }
    }

    BackHandler(page != Page.Jobs || asking) { if (asking) asking = false else back() }
    if (page > Page.Settings && page != Page.Edit && model.current == null) page = Page.Jobs // Android closed the app meanwhile
    val bot = bots.firstOrNull { it.id == model.current?.bot }
    /** What each job this phone is following is doing, by chat. Changes per step, not per word. */
    val doing by remember { derivedStateOf {
        fun step(steps: List<Step>, writing: Boolean) = steps.lastOrNull { it.status == "running" }?.label ?: if (writing) "Writing…" else "Thinking…"
        model.states.filter { it.busy && !it.incognito && it.conversation != null }.associate { s -> s.conversation!! to (s.handoffs.lastOrNull { it.working }?.steps?.lastOrNull()?.label ?: step(s.steps, s.streaming.isNotEmpty())) } +
            liveRuns.map { (c, r) -> c to step(r.steps, r.text.isNotEmpty()) }
    } }
    LaunchedEffect(doing.keys) { model.tidy(); tick++ }
    val working = model.states.filter { it.busy }.map { it.bot }.toSet() + liveRuns.values.map { it.botId }
    val waiting = approvals.map { it.botId }.toSet()
    Scaffold(snackbarHost = { ClaySnackbarHost(snack) }, containerColor = MaterialTheme.colorScheme.background, contentWindowInsets = WindowInsets(0)) { pad ->
        // A skill whose open chat is incognito shows grey.
        androidx.compose.runtime.CompositionLocalProvider(LocalIncognito provides setOfNotNull(model.current?.takeIf { it.incognito }?.bot)) {
            Column(Modifier.fillMaxSize().padding(pad).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))) {
                if (page <= Page.Settings) {
                    Column(Modifier.weight(1f).clipToBounds()) {
                        if (page == Page.Settings) SettingsPage(onDisconnect) // reachable when gorkd isn't: its address is there
                        else if (bots.isEmpty()) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            if (loadError != null) ErrorCard("Can't reach Gork. Check that Tailscale is on.\n$loadError", retry = { scope.launch { loadBots() } })
                            else CircularProgressIndicator()
                        } else when (page) {
                            Page.Repeats -> RepeatsPage(bots, snack, tick, setUp = { ask(bots.firstOrNull { b -> b.isMaster } ?: bots.first(), it) }, open = ::openChat)
                            Page.Skills -> SkillsPage(bots, waiting, working, new = { editing = null; page = Page.Edit }, turn = { b, on -> scope.launch {
                                bots = bots.map { if (it.id == b.id) it.copy(enabled = on) else it }
                                runCatching { Api.obj("api/bots/${b.id}", "PUT", JSONObject().put("enabled", on)) }.onFailure { snack.showSnackbar("Couldn't turn ${b.name} ${if (on) "on" else "off"}: ${it.message}") }
                                loadBots()
                            } }) { editing = it; page = Page.Edit }
                            else -> JobsPage(bots, approvals, doing, tick, new = { asking = true }) { c -> openChat(c.botId, c.id, c.title, c.helpers.map { it.id }.toSet()) }
                        }
                    }
                    BottomBar(page, approvals.size) { page = it }
                } else if (page == Page.Chat) {
                    val s = model.current
                    if (bot == null || s == null) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    else key(s) {
                        val run = s.conversation?.let { liveRuns[it] }
                        val here = approvals.filter(s::mine)
                        val status = when { here.isNotEmpty() -> Status.Waiting; s.busy || run != null -> Status.Working; else -> Status.Ready }
                        JobHeader(bot, bots, s, run, status, back = ::back, new = { model.show(ChatState(bot.id).apply { show(null); focus = true }) }, incognito = { on -> model.show(ChatState(bot.id).apply { show(null, incognito = on); focus = true }) },
                            onAbout = { about = true }, onBrowser = { page = Page.Browser }, onEdit = { editing = bot; page = Page.Edit })
                        if (s.incognito) IncognitoNote()
                        BoxWithConstraints(Modifier.weight(1f)) {
                            val most = maxHeight / 2
                            Chat(bot, s, model.scope, run, status, Modifier.fillMaxSize(), bots, { b, c, t -> openChat(b, c, t) }) {
                                // What this job is stopped on sits right above the reply box. It scrolls within half the space, so it never pushes the box off the screen.
                                if (here.isNotEmpty()) Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.warn).heightIn(max = most).verticalScroll(rememberScrollState())) {
                                    for (a in here) key(a.id) { ApprovalBar(a) { yes, choice -> scope.launch { answer(a, yes, choice) } } }
                                }
                            }
                        }
                    }
                } else Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
                    when (page) {
                        Page.Browser -> BrowserPage(prefer = model.current?.conversation, ::back)
                        else -> BotEditor(editing, snack, start = { b -> model.show(ChatState(b.id).apply { show(null); focus = true }); page = Page.Chat }) { id, changed ->
                            if (changed && id == null) { if (model.current?.bot == editing?.id) model.leave(); model.states.removeAll { it.bot == editing?.id }; page = Page.Skills }
                            else back()
                            if (changed) scope.launch { loadBots(); GorkWidgets.refresh(ctx) }
                        }
                    }
                }
            }
            if (asking) AskSheet(bots, askText, { askText = it }, { asking = false }, ::ask)
        }
    }
    model.current?.let { s -> if (about && page == Page.Chat) AboutSheet(s, bots, onDismiss = { about = false }) }
}

/** The way back, which job this is, how far it's got, and a menu for the rest. */
@Composable
private fun JobHeader(bot: Bot, bots: List<Bot>, s: ChatState, run: LiveRun?, status: Status, back: () -> Unit, new: () -> Unit, incognito: (Boolean) -> Unit, onAbout: () -> Unit, onBrowser: () -> Unit, onEdit: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    val now = when (status) { Status.Waiting -> "waiting for you"; Status.Working -> "working"; Status.Ready -> "" }
    val plan = s.plan.ifEmpty { s.messages.lastOrNull { it.plan.isNotEmpty() }?.plan.orEmpty() } // the kept one, if the reply isn't streaming here
    val at = plan.indexOfFirst { it.status != "done" }
    val far = when {
        at >= 0 && now.isNotEmpty() -> "Step ${at + 1} of ${plan.size}, $now"
        now.isNotEmpty() -> now.replaceFirstChar { it.uppercase() }
        s.incognito || s.conversation == null -> if (bot.isMaster) "With Gork" else "With ${bot.name}"
        else -> s.messages.firstOrNull()?.takeIf { !s.hasOlder }?.time(androidx.compose.ui.platform.LocalContext.current)?.let { "Started $it" } ?: bot.name
    }
    // The skill Gork put on it, as in the Jobs list.
    val on = (s.handoffs.lastOrNull()?.d?.bot ?: s.messages.lastOrNull { it.delegations.isNotEmpty() }?.delegations?.last()?.bot)?.let { id -> bots.firstOrNull { it.id == id } } ?: bot
    Row(Modifier.fillMaxWidth().background(cs.surface).padding(top = maxOf(40.dp, statusBar())).padding(start = 4.dp, end = 4.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        BarIcon(Glyph.back, "Back", cs.onBackground, onClick = back)
        SkillIcon(on, 36.dp, dot(status == Status.Waiting, status == Status.Working), cs.surface)
        Row(Modifier.weight(1f).padding(start = 8.dp).clickable(onClickLabel = "About this job", onClick = onAbout)) { TwoLines(if (s.incognito) "Incognito chat" else s.title, far) }
        Box {
            var open by remember { mutableStateOf(false) }
            BarIcon(Glyph.more, "More") { open = true }
            DropdownMenu(open, { open = false }) {
                fun pick(f: () -> Unit) = { open = false; f() }
                DropdownMenuItem({ Text("About this job") }, pick(onAbout), leadingIcon = { Icon(Icons.Outlined.Info, null) })
                DropdownMenuItem({ Text("New job") }, pick(new), leadingIcon = { Icon(Icons.Outlined.Add, null) })
                DropdownMenuItem({ Text(if (s.incognito) "Close incognito chat" else "Incognito chat") }, pick { if (s.incognito) back() else incognito(true) }, leadingIcon = { Icon(Icons.Outlined.VisibilityOff, null) })
                DropdownMenuItem({ Text("Browser") }, pick(onBrowser), leadingIcon = { Icon(Icons.Outlined.Language, null) })
                DropdownMenuItem({ Text("Change ${bot.name}") }, pick(onEdit), leadingIcon = { Icon(Icons.Outlined.Edit, null) })
            }
        }
    }
    HorizontalDivider(color = cs.outlineVariant)
}

/** About this job: its plan, what it paid or wants to, its files, the skills on it and the commands it ran, from the messages loaded so far. */
@Composable
private fun AboutSheet(s: ChatState, bots: List<Bot>, onDismiss: () -> Unit) = ClaySheet(onDismiss) {
    val cs = MaterialTheme.colorScheme
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val plan = s.plan.toList().ifEmpty { s.messages.lastOrNull { it.plan.isNotEmpty() }?.plan.orEmpty() }
    val cards = s.messages.flatMap { it.shell }
    val money = cards.filter { it.kind == "payment" && it.status == "done" }
    val files = s.messages.flatMap { it.files }.distinctBy { it.url }
    val skills = (s.messages.flatMap { m -> m.delegations.map { it.bot } } + s.handoffs.map { it.d.bot }).distinct().mapNotNull { id -> bots.firstOrNull { it.id == id } }
    val ran = cards.filter { it.kind == null }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Words("About this job", 18, 24, 600)
        @Composable fun part(title: String, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxWidth()) { Heading(title); content() }
        if (plan.isNotEmpty()) part("Plan") { PlanList(plan) }
        if (money.isNotEmpty()) part("Money") { for (c in money) Words(c.command, modifier = Modifier.padding(vertical = 3.dp), maxLines = 3) }
        if (files.isNotEmpty()) part("Files") { Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { for (f in files) FileChip(f, open = { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Api.base + f.url))) } }) } }
        part(if (skills.size > 1) "Skills" else "Skill") {
            for (b in skills.ifEmpty { bots.filter { it.id == s.bot } }) Row(Modifier.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) { SkillIcon(b); TwoLines(b.name, b.role) }
        }
        if (ran.isNotEmpty()) part("What it ran") {
            for (c in ran.takeLast(20)) Row(Modifier.padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val ok = c.status == "done"
                Icon(if (ok) Glyph.tick else Glyph.cross, if (ok) "Done" else "Not run", Modifier.size(14.dp), tint = if (ok) cs.okText else cs.onSurfaceVariant)
                Text(c.command.lineSequence().first(), fontFamily = Mono, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.navigationBarsPadding())
    }
}

/** Under the header while the chat is incognito. */
@Composable
private fun IncognitoNote() = Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
    Icon(Icons.Outlined.VisibilityOff, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    Text("Incognito: this chat isn't saved, and it's erased when you close it.", style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 8.dp))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ClaySheet(onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) =
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = MaterialTheme.colorScheme.background, shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)) {
        Column(Modifier.padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(2.dp), content = content)
    }

@Composable
fun CircleIcon(icon: ImageVector, label: String, onClick: () -> Unit, size: Dp = 46.dp) = ClayIconButton(icon, label, onClick, size)

/** What the job is stopped on, in yellow above the reply box: what it wants, the exact command or payment, and the answers. */
@Composable
private fun ApprovalBar(a: Approval, answer: (Boolean, String?) -> Unit) {
    val cs = MaterialTheme.colorScheme
    val pay = a.command.startsWith("Pay ")
    val title = when { a.kind == null -> "Run this?"; a.kind == "question" -> a.command; pay -> a.command.lineSequence().first() + "?"; else -> a.reason.ifEmpty { "${a.botName} needs your OK" } }
    val detail = when { a.kind == "question" -> ""; pay -> a.command.lineSequence().drop(1).joinToString("\n"); a.kind == null -> a.reason; else -> a.command }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Words(title, 17, 23, 700, maxLines = 4, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            if (a.kind == null) Text(a.command, fontFamily = Mono, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(vertical = 4.dp).fillMaxWidth().background(cs.surface, RoundedCornerShape(8.dp)).padding(10.dp))
            if (detail.isNotEmpty()) Words(detail, 14, 20, color = cs.onSurfaceVariant, maxLines = Int.MAX_VALUE)
        }
        if (a.kind == "question") {
            for (o in a.options) ClayButton(o, { answer(true, o) }, Modifier.fillMaxWidth(), ClayKind.Secondary, height = 46.dp)
            if (a.allowOther) {
                var other by remember(a.id) { mutableStateOf("") }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ClayField(other, { other = it }, Modifier.weight(1f), "Something else…")
                    ClayButton("Send", { answer(true, other.trim()) }, enabled = other.isNotBlank())
                }
            }
            ClayButton("Skip", { answer(false, null) }, Modifier.fillMaxWidth(), ClayKind.Quiet, height = 44.dp)
        } else {
            val (yes, no) = when (a.kind) { null -> "Run it" to "Don't run"; "handoff" -> "I'm done" to "Cancel"; "payment" -> "Pay" to "Don't pay"; "email" -> "Send" to "Don't send"; else -> "Approve" to "Don't" }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                ClayButton(yes, { answer(true, null) }, Modifier.weight(1.4f), icon = Icons.Outlined.Fingerprint)
                ClayButton(no, { answer(false, null) }, Modifier.weight(1f), ClayKind.Secondary)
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
private fun Chat(bot: Bot, s: ChatState, scope: CoroutineScope, run: LiveRun?, status: Status, modifier: Modifier, bots: List<Bot>, open: (String, Int, String) -> Unit, dock: @Composable () -> Unit) {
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
    // Android may close the app while the camera is open, so where the shot goes has to survive that.
    var shot by rememberSaveable { mutableStateOf<String?>(null) }
    val camera = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult()) { r ->
        val file = java.io.File(shot ?: return@rememberLauncherForActivityResult)
        shot = null
        if (r.resultCode != android.app.Activity.RESULT_OK || file.length() == 0L) { file.delete(); return@rememberLauncherForActivityResult }
        scope.launch {
            s.uploading++
            runCatching { Api.upload(ctx, Camera.uri(ctx, file)) }.onSuccess { s.attachments.add(it) }.onFailure {
                val kept = Camera.toGallery(ctx, file)
                s.error = "Couldn't attach that: ${it.message}." + if (kept) " It's saved in your gallery." else ""
            }
            file.delete()
            s.uploading--
        }
    }
    fun shoot(video: Boolean) {
        val file = Camera.newFile(ctx, video)
        shot = file.path
        runCatching { camera.launch(Camera.intent(ctx, file, video)) }.onFailure { shot = null; s.error = "Couldn't open the camera: ${it.message}" }
    }

    /** [asked]: text from the ask box, sent on its own; the draft and files waiting in this chat's box stay there. */
    fun send(asked: String? = null) {
        val text = asked ?: input.trim()
        if ((text.isEmpty() && s.attachments.isEmpty()) || (asked == null && s.uploading > 0) || s.busy || !s.loaded) return
        val files = if (asked == null) s.attachments.toList() else emptyList()
        if (asked == null) { s.attachments.clear(); input = "" }
        s.busy = true; s.error = null; s.startedAt = System.currentTimeMillis()
        val before = s.messages.lastOrNull()?.id ?: 0
        var delivered = false
        scope.launch {
            val pendingDelta = StringBuilder()
            var flushJob: kotlinx.coroutines.Job? = null
            fun flushNow() {
                flushJob?.cancel(); flushJob = null
                if (pendingDelta.isNotEmpty()) { s.streaming += pendingDelta.toString(); pendingDelta.setLength(0) }
            }
            fun queueDelta(chunk: String) {
                pendingDelta.append(chunk)
                if (flushJob == null) flushJob = launch { delay(60); flushJob = null; flushNow() }
            }
            try {
                val id = s.conversation ?: Api.obj("api/bots/${bot.id}/conversations", "POST", JSONObject().put("incognito", s.incognito)).getInt("id").also { if (s.incognito) Incognito.opened(it); s.conversation = it; s.title = text.ifEmpty { files.joinToString { f -> f.name } }.take(40) }
                Api.stream("api/conversations/$id/messages", JSONObject().put("content", text).put("attachments", org.json.JSONArray(files.map { it.json() }))).collect { e ->
                    e.optJSONObject("user")?.let { delivered = true; s.messages.add(Msg.of(it)) }
                    if (e.has("delta")) queueDelta(e.getString("delta"))
                    if (e.has("rewind")) { pendingDelta.setLength(0); flushJob?.cancel(); flushJob = null; s.streaming = e.getString("rewind") }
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
                    e.optJSONObject("done")?.let { pendingDelta.setLength(0); flushJob?.cancel(); flushJob = null; s.messages.add(Msg.of(it)); s.streaming = ""; s.steps.clear(); s.plan.clear(); s.handoffs.clear() }
                    if (e.has("error")) { flushNow(); s.error = e.getString("error") }
                }
            } catch (e: CancellationException) {
                throw e // the app was closed
            } catch (e: Exception) {
                flushNow()
                // gorkd keeps working if the phone drops off; show what it saved.
                s.conversation?.let { id -> runCatching { messagePage(id) }.onSuccess { s.messages.clear(); s.messages.addAll(it); s.hasOlder = it.size == PAGE } }
                if (!delivered && s.messages.none { it.role == "user" && it.id > before }) {
                    // It never reached gorkd: give it back, ahead of anything typed since.
                    input = if (input.isBlank()) text else "$text\n$input"
                    s.attachments.addAll(0, files)
                    s.error = "Couldn't send: ${e.message}"
                } else if (s.messages.lastOrNull()?.role != "assistant") s.error = "Lost the connection. ${bot.name} keeps working; check back in a bit. (${e.message})"
            } finally {
                flushJob?.cancel()
                s.busy = false; s.streaming = ""; s.steps.clear(); s.plan.clear(); s.handoffs.clear()
            }
        }
    }

    LaunchedEffect(s.ask) { s.ask?.let { s.ask = null; send(it) } }

    Column(modifier) {
      Box(Modifier.weight(1f).fillMaxWidth()) {
        // The spinner sits over the list, not in it: an item that comes and goes would lose your place.
        if (s.loadingOlder) CircularProgressIndicator(Modifier.align(Alignment.TopCenter).padding(top = 8.dp).size(22.dp), strokeWidth = 2.5.dp)
        LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            if (!s.loaded && s.messages.isEmpty() && !s.busy && s.error == null) item {
                Box(Modifier.fillMaxWidth().padding(top = 80.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 3.dp) }
            }
            // An empty chat: the bot large in the middle, and what it does.
            if (s.loaded && s.messages.isEmpty() && !s.busy && run == null && s.ask == null) item(key = "stage") {
                Box(Modifier.fillParentMaxHeight(0.9f), contentAlignment = Alignment.Center) { Stage(bot, status) }
            }
            itemsIndexed(s.messages, key = { i, m -> if (m.id > 0) m.id else -i - 1 }) { _, m ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (d in m.delegations) HandoffCard(bots.firstOrNull { it.id == d.bot }, d, null) { open(d.bot, d.conversation, d.task.take(40)) }
                    val told = m.runPrompt
                    if (told != null) RunPrompt(told) else Said(bot, m)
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
        dock()
        Composer(bot, value, { value = it; input = it.text }, s.busy || run != null, status, { send() }, Modifier.focusRequester(field), s, attach = { pick.launch(arrayOf("*/*")) }, shoot = ::shoot) {
            scope.launch { s.conversation?.let { runCatching { Api.obj("api/conversations/$it/stop", "POST") } } }
        }
    }
}

/** What a scheduled run was told, folded: you come for what it found. */
@Composable
private fun RunPrompt(text: String) {
    var open by remember { mutableStateOf(false) }
    val cs = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable(onClickLabel = if (open) "Hide" else "Show") { open = !open }.padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(Glyph.clock, null, Modifier.size(16.dp), tint = cs.onSurfaceVariant)
            Words("What this repeat was told", 14, 20, 500, cs.onSurfaceVariant)
            Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null, Modifier.size(16.dp), tint = cs.onSurfaceVariant)
        }
        if (open) Words(text, 15, 22, modifier = Modifier.padding(top = 6.dp).fillMaxWidth().background(cs.surfaceVariant, RoundedCornerShape(10.dp)).padding(12.dp), maxLines = Int.MAX_VALUE)
    }
}

/** One message: who said it and when, then what they said, the full width. */
@Composable
private fun Said(bot: Bot, m: Msg) {
    val mine = m.role == "user"
    val cs = MaterialTheme.colorScheme
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val photos = if (mine) emptyList() else m.files.filter { it.url.startsWith("/api/photos/") }
    val made = m.files.filter { it !in photos } // attached, or made by a tool
    if (m.content.isEmpty() && photos.isEmpty() && made.isEmpty() && m.plan.isEmpty()) return
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (mine) Box(Modifier.size(28.dp).background(cs.surfaceVariant, RoundedCornerShape(7.dp)), contentAlignment = Alignment.Center) { Icon(Icons.Outlined.Person, null, Modifier.size(17.dp), tint = cs.onSurfaceVariant) }
            else Avatar(bot, 28.dp)
            Words(if (mine) "You" else bot.name, 15, 21, 600)
            m.time(ctx)?.let { Words(it, 13, 20, color = cs.onSurfaceVariant) }
        }
        if (m.plan.isNotEmpty()) PlanList(m.plan)
        if (m.steps.isNotEmpty()) StepsSummary(m.steps)
        if (m.content.isNotEmpty()) SelectionContainer { if (mine) Text(m.content, style = type(16, 23), color = cs.onSurface) else Markdown(m.content, cs.onSurface) }
        if (photos.isNotEmpty()) PhotoGrid(photos)
        if (made.isNotEmpty()) Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (f in made) FileChip(f, open = { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Api.base + f.url))) } })
        }
        if (m.stopped) Text("Stopped", style = MaterialTheme.typography.labelSmall, color = cs.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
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

/** Gork handing a task to another bot: who has it, what it is, and its latest steps while it works ([live] set). Tap to see what it did. */
@Composable
private fun HandoffCard(helper: Bot?, d: Delegation, live: LiveHandoff?, stop: (() -> Unit)? = null, open: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    val name = helper?.name ?: d.bot
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(cs.surface).border(1.dp, cs.outlineVariant, RoundedCornerShape(10.dp))
        .clickable(onClickLabel = "Open $name's side", onClick = open).padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (helper != null) SkillIcon(helper) else Spacer(Modifier.size(32.dp))
            Column(Modifier.padding(horizontal = 10.dp).weight(1f)) {
                Text("Handed to $name", style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(d.task, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (live != null && stop != null) ClayButton("Stop", stop, kind = ClayKind.Secondary, icon = Icons.Rounded.Stop, height = 34.dp)
            else if (live == null) Row(Modifier.clip(CircleShape).background(cs.surfaceVariant).padding(horizontal = 10.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Check, null, Modifier.size(13.dp), tint = OK)
                Text("Done", style = MaterialTheme.typography.labelMedium, color = cs.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp))
            }
        }
        if (live != null) StepList(live.steps, live.writing)
    }
}

/** The helper's latest steps, three at most: done ones ticked green, the current one with a dot. */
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
                    else -> OK to Icons.Outlined.Check
                }
                Box(Modifier.size(18.dp).background(fill, CircleShape), contentAlignment = Alignment.Center) {
                    if (mark != null) Icon(mark, null, Modifier.size(12.dp), tint = Color.White)
                    else Box(Modifier.size(8.dp).background(OK, CircleShape))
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
    val cs = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Avatar(bot, 40.dp, working = true)
            Words("${if (streaming.isEmpty()) "Thinking" else "Writing"}… ${(now - startedAt) / 1000}s", 14, 21, color = cs.onSurfaceVariant)
        }
        if (plan.isNotEmpty()) PlanList(plan)
        for (st in steps) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            when (st.status) {
                "running" -> Ring()
                "error" -> Icon(Icons.Outlined.ErrorOutline, "Failed", Modifier.size(16.dp), tint = cs.error)
                else -> Icon(Glyph.tick, "Done", Modifier.size(16.dp), tint = cs.okText)
            }
            Words(st.label, 14, 20, color = if (st.status == "running") cs.onBackground else cs.onSurfaceVariant)
        }
        if (streaming.isNotEmpty()) Markdown(streaming, cs.onSurface)
    }
}

@Composable
private fun Composer(bot: Bot, input: TextFieldValue, onInput: (TextFieldValue) -> Unit, busy: Boolean, status: Status, send: () -> Unit, field: Modifier, s: ChatState, attach: () -> Unit, shoot: (video: Boolean) -> Unit, stop: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    // 30dp off the bottom of the screen, or 10 off the keyboard.
    val keyboard = WindowInsets.ime.asPaddingValues().calculateBottomPadding()
    Column(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = maxOf(30.dp, navigationBar() + 6.dp, if (keyboard > 0.dp) keyboard + 10.dp else 0.dp))
        .clip(shape).background(cs.surface).border(1.dp, cs.outlineVariant, shape)) {
        if (s.attachments.isNotEmpty() || s.uploading > 0) LazyRow(contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            items(s.attachments.toList(), key = { it.url }) { f -> FileChip(f, remove = { s.attachments.remove(f) }) }
            if (s.uploading > 0) item { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) }
        }
        Row(Modifier.heightIn(min = 58.dp).padding(start = 5.dp, end = 7.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Box(Modifier.padding(vertical = 5.dp)) {
                var open by remember { mutableStateOf(false) }
                BarIcon(Glyph.clip, "Attach") { open = true }
                DropdownMenu(open, { open = false }) {
                    fun pick(f: () -> Unit) = { open = false; f() }
                    DropdownMenuItem({ Text("Take photo") }, pick { shoot(false) }, leadingIcon = { Icon(Icons.Outlined.PhotoCamera, null) })
                    DropdownMenuItem({ Text("Record video") }, pick { shoot(true) }, leadingIcon = { Icon(Icons.Outlined.Videocam, null) })
                    DropdownMenuItem({ Text("Choose files") }, pick(attach), leadingIcon = { Icon(Icons.Outlined.AttachFile, null) })
                }
            }
            BasicTextField(input, onInput, field.weight(1f).align(Alignment.CenterVertically).padding(vertical = 16.dp), textStyle = type(16, 21).copy(color = cs.onSurface), cursorBrush = SolidColor(cs.primary), maxLines = 6) { inner ->
                Box { if (input.text.isEmpty()) Words(if (s.messages.isEmpty() && !s.busy) "What do you need?" else if (status == Status.Waiting) "Answer above first" else "Reply, or change the job", 16, 21, color = cs.onSurfaceVariant); inner() }
            }
            val canSend = busy || ((input.text.isNotBlank() || s.attachments.isNotEmpty()) && s.uploading == 0 && s.loaded)
            Box(Modifier.padding(vertical = 7.dp)) { SendButton(canSend, stop = busy) { if (busy) stop() else send() } }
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

/** An empty chat: Gork's face or the bot's tile, large, its name and job. */
@Composable
private fun Stage(bot: Bot, status: Status) {
    val cs = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Avatar(bot, if (bot.isMaster) 128.dp else 72.dp, working = status == Status.Working, waiting = status == Status.Waiting)
        Words(bot.name, 24, 30, 600, modifier = Modifier.padding(top = if (bot.isMaster) 0.dp else 14.dp))
        Words(bot.role, color = cs.onSurfaceVariant, modifier = Modifier.padding(top = 2.dp))
    }
}
