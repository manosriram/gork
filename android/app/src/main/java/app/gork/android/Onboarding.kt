package app.gork.android

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// ---------- Welcome ----------

@Composable
fun WelcomeScreen(next: () -> Unit) {
    OnboardingPage(
        step = 1,
        title = "Meet Gork",
        subtitle = "Your own team of helpers. They read your mail, keep your calendar, book things and remind you, and they live on your computer, not someone else's cloud.",
        button = "Get started", onButton = next,
    ) {
        Feature(Icons.Outlined.Forum, "Chat with Gork and your bots", "Ask for anything; Gork hands it to the right helper.")
        Feature(Icons.Outlined.Fingerprint, "You stay in charge", "Anything that pays, sends or deletes waits for your fingerprint.")
        Feature(Icons.Outlined.Notifications, "Updates on your phone", "Reminders, finished tasks and requests come in as notifications.")
    }
}

// ---------- Connect ----------

@Composable
fun ConnectScreen(back: (() -> Unit)?, onConnected: (String) -> Unit) {
    var address by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    fun connect() {
        val raw = address.trim().trimEnd('/')
        if (raw.isEmpty()) { error = "Type the address shown on your computer."; return }
        val url = raw.let { if (it.contains("://")) it else "http://$it" }.let { if (Regex(":\\d+$").containsMatchIn(it)) it else "$it:7777" }
        busy = true; error = null
        scope.launch {
            Api.base = url
            runCatching { Api.obj("api/health") }
                .onSuccess { onConnected(url) }
                .onFailure { error = "Couldn't reach Gork at $url. Check that Tailscale is on here and on the computer, and that the address is right." }
            busy = false
        }
    }
    OnboardingPage(
        step = 2,
        title = "Connect to your Gork",
        subtitle = "On your computer, open Gork › Settings › Gork server and type the address shown there. This phone needs Tailscale on, signed in to the same account.",
        button = if (busy) "Connecting…" else "Connect", buttonEnabled = !busy, onButton = ::connect, back = back,
    ) {
        OutlinedTextField(
            address, { address = it; error = null },
            label = { Text("Gork address") }, placeholder = { Text("100.x.y.z:7777") }, singleLine = true,
            leadingIcon = { Icon(Icons.Outlined.Computer, null) },
            isError = error != null, supportingText = error?.let { { Text(it) } },
            shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go), keyboardActions = KeyboardActions(onGo = { if (!busy) connect() }),
        )
    }
}

// ---------- Permissions ----------

@Composable
fun PermissionsScreen(done: () -> Unit) {
    OnboardingPage(
        step = 3,
        title = "Let Gork help on this phone",
        subtitle = "Turn on what you want your bots to use. Each one is optional and you can change it later in Settings.",
        button = "Continue", onButton = done, secondary = "Not now", onSecondary = done,
    ) { PermissionList() }
}

private class Perm(val icon: ImageVector, val title: String, val why: String, val runtime: List<String>, val granted: (Context) -> Boolean, val open: ((Context) -> Unit)? = null)

private fun has(c: Context, vararg p: String) = p.all { c.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

private val perms = listOf(
    Perm(Icons.Outlined.Notifications, "Notifications", "Approvals, reminders and finished tasks.", listOf(Manifest.permission.POST_NOTIFICATIONS), { has(it, Manifest.permission.POST_NOTIFICATIONS) }),
    Perm(Icons.Outlined.Sms, "Text messages", "Read texts and one-time codes; send a text when you approve it.", listOf(Manifest.permission.READ_SMS, Manifest.permission.SEND_SMS), { has(it, Manifest.permission.READ_SMS, Manifest.permission.SEND_SMS) }),
    Perm(Icons.Outlined.Contacts, "Contacts", "Know who “text Mom” means.", listOf(Manifest.permission.READ_CONTACTS), { has(it, Manifest.permission.READ_CONTACTS) }),
    Perm(Icons.Outlined.CalendarMonth, "Calendars", "See every calendar on this phone, Samsung ones included.", listOf(Manifest.permission.READ_CALENDAR), { has(it, Manifest.permission.READ_CALENDAR) }),
    Perm(Icons.Outlined.PhotoLibrary, "Photos & files", "Find a photo, PDF or download and share it when you ask.", emptyList(), { Environment.isExternalStorageManager() }) { c ->
        c.startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${c.packageName}")))
    },
    Perm(Icons.Outlined.NotificationsActive, "Notification access", "Read alerts from other apps: WhatsApp, banks, deliveries, codes.", emptyList(), NotifyListener::enabled) { c ->
        c.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, ComponentName(c, NotifyListener::class.java).flattenToString()))
    },
    Perm(Icons.Outlined.BatteryChargingFull, "Stay connected", "Let Gork run in the background so updates arrive on time.", emptyList(), { it.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(it.packageName) }) { c ->
        c.startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${c.packageName}")))
    },
)

/** One row per permission with its state; tapping asks for it. Re-checks every second, since some are granted in system Settings. */
@Composable
fun PermissionList() {
    val c = LocalContext.current
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (true) { delay(1_000); tick++ } }
    var denied by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r -> tick++; denied = r.values.any { !it } }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (p in perms) {
            val on = remember(tick) { p.granted(c) }
            Surface(shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
                Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(40.dp).background(MaterialTheme.colorScheme.primaryContainer, CircleShape), contentAlignment = Alignment.Center) {
                        Icon(p.icon, null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(22.dp))
                    }
                    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                        Text(p.title, style = MaterialTheme.typography.titleMedium)
                        Text(p.why, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (on) Icon(Icons.Outlined.CheckCircle, "On", tint = MaterialTheme.colorScheme.tertiary, modifier = Modifier.size(28.dp))
                    else FilledTonalButton({ if (p.open != null) p.open.invoke(c) else ask.launch(p.runtime.toTypedArray()) }, contentPadding = PaddingValues(horizontal = 16.dp)) { Text("Allow") }
                }
            }
        }
        if (denied) Text(
            "Android didn't ask? It may block sideloaded apps: open App info › ⋮ › Allow restricted settings, then try again.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (denied) TextButton({ c.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${c.packageName}"))) }) { Text("Open App info") }
    }
}

// ---------- Shared layout ----------

@Composable
private fun OnboardingPage(
    step: Int, title: String, subtitle: String, button: String, onButton: () -> Unit, buttonEnabled: Boolean = true,
    back: (() -> Unit)? = null, secondary: String? = null, onSecondary: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit,
) {
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).systemBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp).height(48.dp), verticalAlignment = Alignment.CenterVertically) {
            if (back != null) IconButton(back) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") }
            Spacer(Modifier.weight(1f))
            Row(Modifier.padding(end = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (i in 1..3) Box(Modifier.size(width = if (i == step) 22.dp else 8.dp, height = 8.dp).background(
                    if (i <= step) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, CircleShape))
            }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp)) {
            Spacer(Modifier.height(16.dp))
            Logo(56.dp)
            Spacer(Modifier.height(24.dp))
            Text(title, style = MaterialTheme.typography.headlineMedium)
            Text(subtitle, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 10.dp, bottom = 28.dp))
            content()
            Spacer(Modifier.height(24.dp))
        }
        Column(Modifier.padding(horizontal = 24.dp, vertical = 16.dp)) {
            Button(onButton, enabled = buttonEnabled, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().height(54.dp)) { Text(button, style = MaterialTheme.typography.titleMedium) }
            if (secondary != null && onSecondary != null) TextButton(onSecondary, Modifier.fillMaxWidth().padding(top = 4.dp)) { Text(secondary) }
        }
    }
}

@Composable
private fun Feature(icon: ImageVector, title: String, text: String) {
    Row(Modifier.padding(bottom = 20.dp), verticalAlignment = Alignment.Top) {
        Box(Modifier.size(44.dp).background(MaterialTheme.colorScheme.primaryContainer, RoundedCornerShape(14.dp)), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = MaterialTheme.colorScheme.onPrimaryContainer)
        }
        Column(Modifier.padding(start = 14.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
