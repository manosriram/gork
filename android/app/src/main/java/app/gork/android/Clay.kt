package app.gork.android

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog

// ---- Clay controls: soft, outline-light buttons, fields and chips, in the graphite theme ----

/** A flat card in the soft grey fill. */
@Composable
fun ClayCard(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, radius: Dp = 20.dp, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(radius)
    Column(modifier.clip(shape).background(MaterialTheme.colorScheme.surfaceVariant)
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier), content = content)
}

/** [f] with a light key tick first, so a tap is felt even when it's too quick to see. */
@Composable
fun tick(f: () -> Unit): () -> Unit { val h = LocalHapticFeedback.current; return { h.performHapticFeedback(HapticFeedbackType.VirtualKey); f() } }

enum class ClayKind { Primary, Secondary, Tint, Danger, Quiet }

/** A flat button that squishes a little when pressed. */
@Composable
fun ClayButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, kind: ClayKind = ClayKind.Primary,
    icon: ImageVector? = null, enabled: Boolean = true, height: Dp = 50.dp,
) {
    val cs = MaterialTheme.colorScheme
    val press = remember { MutableInteractionSource() }
    val down by press.collectIsPressedAsState()
    val scale by animateFloatAsState(if (down) 0.94f else 1f, label = "press")
    val shape = RoundedCornerShape(10.dp)
    val (bg, fg) = when (kind) {
        ClayKind.Primary -> cs.primary to cs.onPrimary
        ClayKind.Danger -> cs.error to Color.White
        ClayKind.Secondary -> cs.surface to cs.onSurface
        ClayKind.Tint -> cs.primaryContainer to cs.onPrimaryContainer
        ClayKind.Quiet -> Color.Transparent to cs.onSurface
    }
    Box(
        modifier.scale(scale).heightIn(min = height).clip(shape).background(bg)
            .then(if (kind == ClayKind.Secondary) Modifier.border(1.dp, cs.outlineVariant, shape) else Modifier).graphicsLayer { alpha = if (enabled) 1f else 0.45f }
            .clickable(press, indication = null, enabled = enabled, role = Role.Button, onClick = tick(onClick))
            .padding(horizontal = if (height < 40.dp) 14.dp else 18.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) { Icon(icon, null, Modifier.size(18.dp), tint = fg); Spacer(Modifier.width(7.dp)) }
            Text(text, style = if (height < 40.dp) MaterialTheme.typography.labelLarge else MaterialTheme.typography.titleMedium, color = fg, maxLines = 1)
        }
    }
}

/** A round icon button: plain grey icon, or filled with the accent. */
@Composable
fun ClayIconButton(icon: ImageVector, label: String, onClick: () -> Unit, size: Dp = 46.dp, filled: Boolean = false, enabled: Boolean = true) {
    val cs = MaterialTheme.colorScheme
    val press = remember { MutableInteractionSource() }
    val down by press.collectIsPressedAsState()
    Box(
        Modifier.scale(if (down) 0.93f else 1f).size(size)
            .clip(CircleShape).background(if (filled) cs.primary else if (down) cs.primaryContainer else Color.Transparent).graphicsLayer { alpha = if (enabled) 1f else 0.5f }
            .clickable(press, indication = null, enabled = enabled, role = Role.Button, onClickLabel = label, onClick = tick(onClick)),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, Modifier.size(22.dp), tint = if (filled) cs.onPrimary else cs.onSurfaceVariant) }
}

/** A selectable pill: outlined when off, blue when on. */
@Composable
fun ClayChip(text: String, selected: Boolean, onClick: () -> Unit, icon: ImageVector? = null, enabled: Boolean = true) {
    val cs = MaterialTheme.colorScheme
    val shape = CircleShape
    Row(
        Modifier.clip(shape).background(if (selected) cs.primary else cs.surface)
            .then(if (selected) Modifier else Modifier.border(1.dp, cs.outline, shape))
            .clickable(enabled = enabled, role = Role.Checkbox, onClick = tick(onClick)).padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) { Icon(icon, null, Modifier.size(16.dp), tint = if (selected) cs.onPrimary else cs.onSurface); Spacer(Modifier.width(5.dp)) }
        Text(text, style = MaterialTheme.typography.labelLarge, color = if (selected) cs.onPrimary else cs.onSurface, maxLines = 1)
    }
}

/** Options in a grey track; the chosen one is a white pill. */
@Composable
fun ClaySegmented(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit, modifier: Modifier = Modifier) {
    val cs = MaterialTheme.colorScheme
    Row(modifier.fillMaxWidth().clip(CircleShape).background(cs.surfaceVariant).padding(4.dp)) {
        for ((id, label) in options) {
            val on = id == selected
            Box(
                Modifier.weight(1f).clip(CircleShape)
                    .background(if (on) cs.surface else Color.Transparent)
                    .clickable(role = Role.RadioButton, onClick = tick { onSelect(id) }).padding(vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) { Text(label, style = MaterialTheme.typography.labelLarge, color = if (on) cs.onSurface else cs.onSurfaceVariant, maxLines = 1) }
        }
    }
}

/** A blue switch with a white knob, 44 by 26 in a 48dp touch box. */
@Composable
fun ClaySwitch(checked: Boolean, onChange: (Boolean) -> Unit) {
    val cs = MaterialTheme.colorScheme
    val x by animateDpAsState(if (checked) 21.dp else 3.dp, label = "knob")
    val track by animateColorAsState(if (checked) cs.primary else Color(0xFF8A8A93), label = "track")
    val flip = tick { onChange(!checked) }
    Box(Modifier.size(48.dp).toggleable(checked, interactionSource = null, indication = null, role = Role.Switch, onValueChange = { flip() }), contentAlignment = Alignment.Center) {
        Box(Modifier.size(44.dp, 26.dp).background(track, CircleShape)) { Box(Modifier.offset(x = x, y = 3.dp).size(20.dp).background(Color.White, CircleShape)) }
    }
}

/** A text field with a hairline border that darkens when focused. */
@Composable
fun ClayField(
    value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, placeholder: String = "", label: String? = null,
    singleLine: Boolean = true, minHeight: Dp = 52.dp, keyboard: KeyboardOptions = KeyboardOptions.Default,
    visual: VisualTransformation = VisualTransformation.None,
) {
    val cs = MaterialTheme.colorScheme
    val focus = remember { MutableInteractionSource() }
    val focused by focus.collectIsFocusedAsState()
    val shape = RoundedCornerShape(18.dp)
    Column(modifier) {
        if (label != null) Text(label, style = MaterialTheme.typography.labelMedium, color = cs.onSurfaceVariant, modifier = Modifier.padding(start = 6.dp, bottom = 6.dp))
        BasicTextField(
            value, onChange, singleLine = singleLine, interactionSource = focus, keyboardOptions = keyboard, visualTransformation = visual,
            textStyle = MaterialTheme.typography.bodyLarge.copy(color = cs.onSurface), cursorBrush = SolidColor(cs.primary),
            modifier = Modifier.fillMaxWidth().heightIn(min = minHeight).clip(shape)
                .background(cs.surface).border(if (focused) 1.5.dp else 1.dp, if (focused) cs.primary else cs.outline, shape),
            decorationBox = { inner ->
                Box(Modifier.padding(horizontal = 16.dp, vertical = 14.dp), contentAlignment = if (singleLine) Alignment.CenterStart else Alignment.TopStart) {
                    if (value.isEmpty()) Text(placeholder, style = MaterialTheme.typography.bodyLarge, color = cs.onSurfaceVariant.copy(alpha = 0.7f))
                    inner()
                }
            },
        )
    }
}

/** A green "done" dot. */
@Composable
fun ClayTick(size: Dp = 28.dp) {
    Box(Modifier.size(size).clip(CircleShape).background(MaterialTheme.colorScheme.tertiary), contentAlignment = Alignment.Center) {
        Icon(Icons.Rounded.Check, "On", Modifier.size(size * 0.6f), tint = Color.White)
    }
}

/** An icon in a soft grey tile, for list rows. */
@Composable
fun ClayTile(icon: ImageVector, size: Dp = 42.dp) {
    val cs = MaterialTheme.colorScheme
    Box(Modifier.size(size).clip(RoundedCornerShape(15.dp)).background(cs.surfaceVariant), contentAlignment = Alignment.Center) {
        Icon(icon, null, Modifier.size(size * 0.52f), tint = cs.onSurface)
    }
}

/** A small grey heading above a group of cards. */
@Composable
fun SectionLabel(title: String, modifier: Modifier = Modifier) {
    Text(title, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = modifier.padding(start = 6.dp, top = 14.dp, bottom = 2.dp))
}

/** A confirm dialog. danger turns the confirm button red. */
@Composable
fun ClayDialog(title: String, text: String, confirm: String, onConfirm: () -> Unit, onDismiss: () -> Unit, danger: Boolean = false, cancel: String = "Cancel") {
    Dialog(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surface)) {
            Column(Modifier.padding(22.dp)) {
                Text(title, style = MaterialTheme.typography.titleLarge)
                Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 8.dp, bottom = 20.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
                    ClayButton(cancel, onDismiss, kind = ClayKind.Quiet, height = 40.dp)
                    ClayButton(confirm, onConfirm, kind = if (danger) ClayKind.Danger else ClayKind.Primary, height = 40.dp)
                }
            }
        }
    }
}

/** Snackbars as dark pills. */
@Composable
fun ClaySnackbarHost(state: SnackbarHostState) {
    SnackbarHost(state) { data ->
        val shape = RoundedCornerShape(20.dp)
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 10.dp).fillMaxWidth().clip(shape)
                .background(MaterialTheme.colorScheme.inverseSurface).padding(horizontal = 18.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(data.visuals.message, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.inverseOnSurface, modifier = Modifier.weight(1f))
            data.visuals.actionLabel?.let { a ->
                Text(a, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.inverseOnSurface, textDecoration = TextDecoration.Underline,
                    modifier = Modifier.padding(start = 12.dp).clickable { data.performAction() })
            }
        }
    }
}
