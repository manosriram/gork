package app.gork.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.*
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider as Provider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

// Home-screen widgets (design: the "Android widgets" page of the Gork design canvas).
// Each one loads a fresh snapshot from gorkd when it updates; EventService asks for an update on every
// approval or task event, and Android adds one every 30 minutes.
// ponytail: system font (widgets can't load app fonts) and no picker previews; add previewLayout if the picker looks bare.

data class WidgetSnapshot(val bots: List<Bot>, val approvals: List<Approval>, val tasks: List<TaskItem>, val error: String?) {
    val gork get() = bots.firstOrNull { it.isMaster } ?: Bot("gork", "Gork", "#FF9F5A", "blob", "happy", "none", true)
    fun bot(name: String) = bots.firstOrNull { it.name == name || it.id == name }
    val upcoming get() = tasks.filter { it.enabled && it.nextRunAt != null }.sortedBy { it.nextRunAt }
    /** Runs that finished today, newest first: "Mail: archived 23 newsletters". */
    val doneToday get() = tasks.filter { it.lastStatus == "ok" && (it.lastAt ?: 0) > startOfDay() && !it.remind }.sortedByDescending { it.lastAt }
}

object GorkWidgets {
    private val all get() = listOf(AskWidget(), NeedsWidget(), NextWidget(), BotsWidget(), TodayWidget())

    suspend fun load(c: Context): WidgetSnapshot {
        val base = EventService.server(c) ?: return WidgetSnapshot(emptyList(), emptyList(), emptyList(), "Open Gork to connect")
        Api.base = base
        return runCatching {
            WidgetSnapshot(Api.arr("api/bots").list(Bot::of), Api.arr("api/approvals").list(Approval::of), Api.arr("api/tasks").list(TaskItem::of), null)
        }.getOrElse { WidgetSnapshot(emptyList(), emptyList(), emptyList(), "Can't reach Gork") }
    }

    /** Bumped on every refresh: widgets whose session is still running reload on it (updateAll alone only recomposes them). */
    val tick = MutableStateFlow(0)

    fun refresh(c: Context) {
        tick.value++
        CoroutineScope(Dispatchers.Default).launch { all.forEach { runCatching { it.updateAll(c) } } }
    }
}

@Composable
private fun rememberSnapshot(c: Context, first: WidgetSnapshot): WidgetSnapshot {
    val n by GorkWidgets.tick.collectAsState()
    val start = remember { n }
    var s by remember { mutableStateOf(first) }
    LaunchedEffect(n) { if (n != start) s = GorkWidgets.load(c) }
    return s
}

// ---------- Look ----------

private fun cp(day: Long, night: Long) = ColorProvider(day = Color(day), night = Color(night))
private object W {
    // Graphite, same as Theme.kt.
    val surface = cp(0xFFFFFFFF, 0xFF18181B)
    val ink = cp(0xFF141416, 0xFFF4F4F5)
    val muted = cp(0xFF6C6C74, 0xFF9C9CA4)
    val soft = cp(0xFFF0F0F2, 0xFF26262B)
    val accent = cp(0xFF141416, 0xFFF4F4F5)
    val onAccent = cp(0xFFFFFFFF, 0xFF111113)
    val warn = cp(0xFFFFF4E0, 0xFF2B2618)
    val warnInk = cp(0xFF9A6A12, 0xFFE8C07A)
    val okBg = cp(0xFFEAF6EC, 0xFF1F3324)
    val ok = cp(0xFF2B8A3E, 0xFF69DB7C)
}

private fun text(color: Provider, size: Int, bold: Boolean = false) = TextStyle(color = color, fontSize = size.sp, fontWeight = if (bold) FontWeight.Bold else FontWeight.Medium) // Glance has no heavier weight

private fun open(c: Context, link: String): Action =
    actionStartActivity(Intent(c, MainActivity::class.java).setAction(Intent.ACTION_VIEW).setData(Uri.parse(link)).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP))

private val primaryBg = GlanceModifier.background(ImageProvider(R.drawable.wi_primary))

private fun card(radius: Dp = 28.dp) = GlanceModifier.fillMaxSize().background(W.surface).cornerRadius(radius)

@Composable
private fun AvatarImage(bot: Bot, size: Dp) {
    if (bot.isMaster) {
        Image(ImageProvider(R.drawable.gork_idle), bot.name, GlanceModifier.size(size))
        return
    }
    val night = (androidx.glance.LocalContext.current.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES
    BracketFace.load(androidx.glance.LocalContext.current)
    Image(ImageProvider(avatarBitmap(bot, (size.value * 3).toInt(), night)), bot.name, GlanceModifier.size(size))
}

@Composable
private fun Icon(res: Int, tint: Provider, size: Dp = 18.dp) {
    Image(ImageProvider(res), null, GlanceModifier.size(size), colorFilter = ColorFilter.tint(tint))
}

@Composable
private fun RoundButton(res: Int, bg: Provider?, tint: Provider, size: Dp, action: Action) {
    Box(GlanceModifier.size(size).then(if (bg == null) primaryBg else GlanceModifier.background(bg)).cornerRadius(size / 2).clickable(action), contentAlignment = Alignment.Center) { Icon(res, tint, 20.dp) }
}

@Composable
private fun Header(res: Int, title: String, badge: Int = 0) {
    Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Icon(res, W.accent, 17.dp)
        Spacer(GlanceModifier.width(7.dp))
        Text(title, style = text(W.ink, 14, true), modifier = GlanceModifier.defaultWeight())
        if (badge > 0) Box(GlanceModifier.height(22.dp).width(if (badge > 9) 30.dp else 22.dp).background(W.warn).cornerRadius(11.dp), contentAlignment = Alignment.Center) {
            Text("$badge", style = text(W.warnInk, 12, true))
        }
    }
}

@Composable
private fun Offline(msg: String) {
    Column(card().padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(msg, style = text(W.muted, 14, true))
    }
}

private fun startOfDay() = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0) }.timeInMillis

/** "6:00 PM" today, "Mon 9:00 AM" this week, else "19 Dec". */
private fun whenShort(ms: Long): String {
    val days = (ms - startOfDay()) / 86_400_000
    val f = when { days < 1 -> "h:mm a"; days < 7 -> "EEE h:mm a"; else -> "d MMM" }
    return SimpleDateFormat(f, Locale.getDefault()).format(Date(ms)).replace(":00", "")
}

// ---------- Ask Gork (4×1) ----------

class AskWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val first = GorkWidgets.load(context)
        provideContent {
            val s = rememberSnapshot(context, first)
            Row(card(36.dp).padding(start = 14.dp, end = 12.dp).clickable(open(context, "gork://chat/${s.gork.id}?new=1")), verticalAlignment = Alignment.CenterVertically) {
                AvatarImage(s.gork, 42.dp)
                Spacer(GlanceModifier.width(12.dp))
                Text("Ask ${s.gork.name}…", style = text(W.muted, 16), maxLines = 1, modifier = GlanceModifier.defaultWeight())
                RoundButton(R.drawable.wi_bell, W.soft, W.ink, 44.dp, open(context, "gork://chat/${s.gork.id}?new=1&text=${Uri.encode("Remind me to ")}"))
                Spacer(GlanceModifier.width(8.dp))
                RoundButton(R.drawable.wi_up, null, W.onAccent, 48.dp, open(context, "gork://chat/${s.gork.id}?new=1"))
            }
        }
    }
}

// ---------- Needs you (4×2) ----------

val ApprovalKey = ActionParameters.Key<String>("approval")

/** "Don't" answers straight from the widget; "Approve" opens the app, which asks for a fingerprint first. */
class DenyAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val id = parameters[ApprovalKey] ?: return
        Api.base = EventService.server(context) ?: return
        runCatching { Api.obj("api/approvals/$id", "POST", JSONObject().put("approve", false)) }
        GorkWidgets.refresh(context)
    }
}

class NeedsWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val first = GorkWidgets.load(context)
        provideContent {
            val s = rememberSnapshot(context, first)
            if (s.error != null) return@provideContent Offline(s.error)
            Column(card().padding(16.dp)) {
                Header(R.drawable.wi_shield, "Needs you", s.approvals.size)
                Spacer(GlanceModifier.height(12.dp))
                val a = s.approvals.firstOrNull()
                if (a != null) {
                    Row(GlanceModifier.fillMaxWidth().clickable(open(context, "gork://chat/${s.bot(a.botName)?.id ?: s.gork.id}")), verticalAlignment = Alignment.CenterVertically) {
                        s.bot(a.botName)?.let { AvatarImage(it, 40.dp); Spacer(GlanceModifier.width(12.dp)) }
                        Column(GlanceModifier.defaultWeight()) {
                            Text(a.reason.ifBlank { a.command }, style = text(W.ink, 16, true), maxLines = 1)
                            Text(if (a.reason.isBlank()) a.botName else "${a.botName} · ${a.command}", style = text(W.muted, 13), maxLines = 1)
                        }
                    }
                    Spacer(GlanceModifier.defaultWeight())
                    Row(GlanceModifier.fillMaxWidth()) {
                        Box(GlanceModifier.defaultWeight().height(44.dp).background(W.soft).cornerRadius(22.dp).clickable(actionRunCallback<DenyAction>(actionParametersOf(ApprovalKey to a.id))), contentAlignment = Alignment.Center) {
                            Text(if (a.kind == "question") "Skip" else "Don't", style = text(W.ink, 14, true))
                        }
                        Spacer(GlanceModifier.width(8.dp))
                        Row(GlanceModifier.defaultWeight().height(44.dp).then(primaryBg).cornerRadius(22.dp).clickable(open(context, "gork://approve/${a.id}")),
                            verticalAlignment = Alignment.CenterVertically, horizontalAlignment = Alignment.CenterHorizontally) {
                            if (a.kind != "question") {
                                Icon(R.drawable.wi_fingerprint, W.onAccent, 17.dp)
                                Spacer(GlanceModifier.width(6.dp))
                            }
                            Text(if (a.kind == "question") "Answer" else "Approve", style = text(W.onAccent, 14, true))
                        }
                    }
                } else {
                    Row(GlanceModifier.fillMaxWidth().defaultWeight().clickable(open(context, "gork://chat/${s.gork.id}")), verticalAlignment = Alignment.CenterVertically) {
                        Box(GlanceModifier.size(52.dp).background(W.okBg).cornerRadius(26.dp), contentAlignment = Alignment.Center) { Icon(R.drawable.wi_check, W.ok, 26.dp) }
                        Spacer(GlanceModifier.width(14.dp))
                        Column {
                            Text("All clear", style = text(W.ink, 18, true))
                            val done = s.doneToday.firstOrNull()
                            Text(if (done != null) "Nothing is waiting on you. ${s.bots.firstOrNull { it.id == done.botId }?.name ?: "A bot"} finished “${done.title}”." else "Nothing is waiting on you.",
                                style = text(W.muted, 13), maxLines = 2)
                        }
                    }
                }
            }
        }
    }
}

// ---------- Up next (2×2 to 4×2) ----------

class NextWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val first = GorkWidgets.load(context)
        provideContent {
            val s = rememberSnapshot(context, first)
            if (s.error != null) return@provideContent Offline(s.error)
            val wide = LocalSize.current.width >= 250.dp
            val list = s.upcoming
            Column(card().padding(horizontal = 16.dp, vertical = 14.dp).clickable(open(context, "gork://tasks"))) {
                Header(R.drawable.wi_clock, "Up next")
                Spacer(GlanceModifier.height(10.dp))
                if (list.isEmpty()) Text("Nothing scheduled. Ask Gork to remind you of something.", style = text(W.muted, 13), maxLines = 3)
                val shown = list.take(if (wide) 3 else 2)
                for (t in shown) {
                    val bot = s.bots.firstOrNull { it.id == t.botId }
                    if (wide) Row(GlanceModifier.fillMaxWidth().height(30.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(whenShort(t.nextRunAt!!), style = text(W.muted, 13, true), maxLines = 1, modifier = GlanceModifier.width(84.dp))
                        Text(t.title, style = text(W.ink, 15, true), maxLines = 1, modifier = GlanceModifier.defaultWeight())
                        bot?.let { AvatarImage(it, 24.dp) }
                    } else Column(GlanceModifier.fillMaxWidth().padding(bottom = 8.dp)) {
                        Text(whenShort(t.nextRunAt!!), style = text(W.muted, 12, true), maxLines = 1)
                        Text(t.title, style = text(W.ink, 14, true), maxLines = 2)
                    }
                }
                if (list.size > shown.size) Text("+${list.size - shown.size} more", style = text(W.accent, 12, true))
            }
        }
    }
}

// ---------- Bots (2×2 or 4×1) ----------

class BotsWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val first = GorkWidgets.load(context)
        provideContent {
            val s = rememberSnapshot(context, first)
            if (s.error != null) return@provideContent Offline(s.error)
            val size = LocalSize.current
            val row = size.height < 100.dp && size.width > size.height * 2
            val bots = s.bots.take(4)
            val busy = s.tasks.filter { it.running }.map { it.botId }.toSet()
            @Composable fun Cell(b: Bot, m: GlanceModifier) = Column(m.clickable(open(context, "gork://chat/${b.id}")), horizontalAlignment = Alignment.CenterHorizontally, verticalAlignment = Alignment.CenterVertically) {
                AvatarImage(b, if (row) 38.dp else 46.dp)
                Text(if (b.id in busy) "• ${b.name}" else b.name, style = text(if (b.id in busy) W.accent else W.ink, 12, true), maxLines = 1)
            }
            if (row) Row(card(38.dp).padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                for (b in bots) Cell(b, GlanceModifier.defaultWeight())
            } else Column(card().padding(10.dp)) {
                for (pair in bots.chunked(2)) Row(GlanceModifier.fillMaxWidth().defaultWeight()) {
                    for (b in pair) Cell(b, GlanceModifier.defaultWeight().fillMaxHeight())
                }
            }
        }
    }
}

// ---------- Today (4×3) ----------

class TodayWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val first = GorkWidgets.load(context)
        provideContent {
            val s = rememberSnapshot(context, first)
            if (s.error != null) return@provideContent Offline(s.error)
            val now = Date()
            Column(card().padding(16.dp)) {
                Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(GlanceModifier.defaultWeight()) {
                        Text(SimpleDateFormat("EEEE", Locale.getDefault()).format(now), style = text(W.muted, 13, true))
                        Text(SimpleDateFormat("d MMMM", Locale.getDefault()).format(now), style = text(W.ink, 22, true))
                    }
                    AvatarImage(s.gork, 40.dp)
                }
                Spacer(GlanceModifier.height(12.dp))
                s.approvals.firstOrNull()?.let { a ->
                    Row(GlanceModifier.fillMaxWidth().height(50.dp).background(W.warn).cornerRadius(16.dp).padding(horizontal = 12.dp).clickable(open(context, "gork://approve/${a.id}")),
                        verticalAlignment = Alignment.CenterVertically) {
                        s.bot(a.botName)?.let { AvatarImage(it, 28.dp); Spacer(GlanceModifier.width(10.dp)) }
                        Column(GlanceModifier.defaultWeight()) {
                            Text(a.reason.ifBlank { a.command }, style = text(W.ink, 14, true), maxLines = 1)
                            Text("${a.botName} is waiting on you", style = text(W.warnInk, 12, true), maxLines = 1)
                        }
                        Icon(R.drawable.wi_chevron, W.ink)
                    }
                    Spacer(GlanceModifier.height(12.dp))
                }
                // Glance drops any child past the 10th in a Row/Column, so each section is its own Column.
                Column(GlanceModifier.fillMaxWidth().clickable(open(context, "gork://tasks"))) {
                    Text("COMING UP", style = text(W.muted, 11, true), modifier = GlanceModifier.padding(bottom = 4.dp))
                    if (s.upcoming.isEmpty()) Text("Nothing scheduled", style = text(W.muted, 14))
                    for (t in s.upcoming.take(2)) Row(GlanceModifier.fillMaxWidth().padding(bottom = 3.dp)) {
                        Text(whenShort(t.nextRunAt!!), style = text(W.muted, 14, true), maxLines = 1, modifier = GlanceModifier.width(84.dp))
                        Text(t.title, style = text(W.ink, 14, true), maxLines = 1)
                    }
                }
                Column(GlanceModifier.fillMaxWidth().padding(top = 10.dp)) {
                    Text("DONE TODAY", style = text(W.muted, 11, true), modifier = GlanceModifier.padding(bottom = 4.dp))
                    val done = s.doneToday.firstOrNull()
                    Text(if (done == null) "Nothing yet" else "${s.bots.firstOrNull { it.id == done.botId }?.name ?: "A bot"}: ${done.lastSummary ?: done.title}",
                        style = text(W.muted, 14), maxLines = 1)
                }
                Spacer(GlanceModifier.defaultWeight())
                Row(GlanceModifier.fillMaxWidth().height(42.dp).background(W.soft).cornerRadius(21.dp).padding(start = 14.dp, end = 5.dp).clickable(open(context, "gork://chat/${s.gork.id}?new=1")),
                    verticalAlignment = Alignment.CenterVertically) {
                    Text("Ask ${s.gork.name} anything…", style = text(W.muted, 14), modifier = GlanceModifier.defaultWeight())
                    RoundButton(R.drawable.wi_up, null, W.onAccent, 32.dp, open(context, "gork://chat/${s.gork.id}?new=1"))
                }
            }
        }
    }
}

// ---------- Receivers (one per widget, listed in the manifest) ----------

class AskWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = AskWidget() }
class NeedsWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = NeedsWidget() }
class NextWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = NextWidget() }
class BotsWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = BotsWidget() }
class TodayWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = TodayWidget() }
