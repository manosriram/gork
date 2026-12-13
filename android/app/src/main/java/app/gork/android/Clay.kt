package app.gork.android

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog

// ---- Soft clay: puffy, outline-free controls with warm coloured shadows (design canvas, "Android UI kit" B2) ----

/** The warm shadow every clay surface casts. */
@Composable
fun clayShadow(): Color = if (isSystemInDarkTheme()) Color.Black else Color(0xFFA05A28)

/** A soft, warm drop shadow under any shape. */
@Composable
fun Modifier.clay(shape: Shape, elevation: Dp = 10.dp, tint: Color = clayShadow()): Modifier =
    shadow(elevation, shape, clip = false, ambientColor = tint.copy(alpha = 0.35f), spotColor = tint.copy(alpha = 0.45f))

@Composable
private fun orange() = Brush.verticalGradient(listOf(MaterialTheme.colorScheme.secondary, MaterialTheme.colorScheme.primary))

/** A raised white card. */
@Composable
fun ClayCard(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, radius: Dp = 24.dp, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(radius)
    Column(modifier.clay(shape, 8.dp).clip(shape).background(MaterialTheme.colorScheme.surface)
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier), content = content)
}

enum class ClayKind { Primary, Secondary, Tint, Danger, Quiet }

/** A pill button that squishes a little when pressed. */
@Composable
fun ClayButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, kind: ClayKind = ClayKind.Primary,
    icon: ImageVector? = null, enabled: Boolean = true, height: Dp = 50.dp,
) {
    val cs = MaterialTheme.colorScheme
    val press = remember { MutableInteractionSource() }
    val down by press.collectIsPressedAsState()
    val scale by animateFloatAsState(if (down) 0.96f else 1f, label = "press")
    val shape = CircleShape
    val (bg, fg, lift) = when (kind) {
        ClayKind.Primary -> Triple(orange(), cs.onPrimary, 10.dp)
        ClayKind.Danger -> Triple(Brush.verticalGradient(listOf(Color(0xFFFF8A8A), Color(0xFFE5484D))), Color.White, 10.dp)
        ClayKind.Secondary -> Triple(SolidColor(cs.surface), cs.onSurface, 6.dp)
        ClayKind.Tint -> Triple(SolidColor(cs.primaryContainer), cs.onPrimaryContainer, 0.dp)
        ClayKind.Quiet -> Triple(SolidColor(Color.Transparent), cs.onPrimaryContainer, 0.dp)
    }
    val glow = when (kind) { ClayKind.Primary -> cs.primary; ClayKind.Danger -> Color(0xFFE5484D); else -> clayShadow() }
    Box(
        modifier.scale(scale).heightIn(min = height).then(if (lift > 0.dp && enabled) Modifier.clay(shape, if (down) 2.dp else lift, glow) else Modifier)
            .clip(shape).background(bg).graphicsLayer { alpha = if (enabled) 1f else 0.45f }
            .clickable(press, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = if (height < 40.dp) 14.dp else 22.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) { Icon(icon, null, Modifier.size(18.dp), tint = fg); Spacer(Modifier.width(7.dp)) }
            Text(text, style = if (height < 40.dp) MaterialTheme.typography.labelLarge else MaterialTheme.typography.titleMedium, color = fg, maxLines = 1)
        }
    }
}

/** A round white icon button. */
@Composable
fun ClayIconButton(icon: ImageVector, label: String, onClick: () -> Unit, size: Dp = 46.dp, filled: Boolean = false, enabled: Boolean = true) {
    val cs = MaterialTheme.colorScheme
    val press = remember { MutableInteractionSource() }
    val down by press.collectIsPressedAsState()
    Box(
        Modifier.scale(if (down) 0.93f else 1f).size(size).clay(CircleShape, if (down) 2.dp else 7.dp, if (filled) cs.primary else clayShadow())
            .clip(CircleShape).background(if (filled) orange() else SolidColor(cs.primaryContainer)).graphicsLayer { alpha = if (enabled) 1f else 0.5f }
            .clickable(press, indication = null, enabled = enabled, role = Role.Button, onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, Modifier.size(22.dp), tint = if (filled) cs.onPrimary else cs.onPrimaryContainer) }
}

/** A selectable pill: tinted and pressed-in when on. */
@Composable
fun ClayChip(text: String, selected: Boolean, onClick: () -> Unit, icon: ImageVector? = null, enabled: Boolean = true) {
    val cs = MaterialTheme.colorScheme
    val shape = CircleShape
    Row(
        Modifier.then(if (selected) Modifier else Modifier.clay(shape, 4.dp)).clip(shape)
            .background(if (selected) cs.primaryContainer else cs.surface)
            .clickable(enabled = enabled, role = Role.Checkbox, onClick = onClick).padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) { Icon(icon, null, Modifier.size(16.dp), tint = if (selected) cs.onPrimaryContainer else cs.onSurface); Spacer(Modifier.width(5.dp)) }
        Text(text, style = MaterialTheme.typography.labelLarge, color = if (selected) cs.onPrimaryContainer else cs.onSurface, maxLines = 1)
    }
}

/** Options in a sunken track; the chosen one is a raised white pill. */
@Composable
fun ClaySegmented(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit, modifier: Modifier = Modifier) {
    val cs = MaterialTheme.colorScheme
    Row(modifier.fillMaxWidth().clip(CircleShape).background(cs.surfaceVariant).padding(4.dp)) {
        for ((id, label) in options) {
            val on = id == selected
            Box(
                Modifier.weight(1f).then(if (on) Modifier.clay(CircleShape, 5.dp) else Modifier).clip(CircleShape)
                    .background(if (on) cs.surface else Color.Transparent)
                    .clickable(role = Role.RadioButton) { onSelect(id) }.padding(vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) { Text(label, style = MaterialTheme.typography.labelLarge, color = if (on) cs.onSurface else cs.onSurfaceVariant, maxLines = 1) }
        }
    }
}

/** An orange switch with a white knob. */
@Composable
fun ClaySwitch(checked: Boolean, onChange: (Boolean) -> Unit) {
    val cs = MaterialTheme.colorScheme
    val x by animateDpAsState(if (checked) 21.dp else 3.dp, label = "knob")
    val track by animateColorAsState(if (checked) cs.primary else cs.outline, label = "track")
    Box(Modifier.size(48.dp, 30.dp).clip(CircleShape).background(track).clickable(role = Role.Switch) { onChange(!checked) }) {
        Box(Modifier.offset(x = x, y = 3.dp).size(24.dp).shadow(3.dp, CircleShape).background(Color.White, CircleShape))
    }
}

/** A sunken text field that lights up with an orange ring when focused. */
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
                .background(if (focused) cs.surface else cs.surfaceVariant)
                .border(if (focused) 3.dp else 0.dp, if (focused) cs.secondary.copy(alpha = 0.6f) else Color.Transparent, shape),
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
    Box(Modifier.size(size).clay(CircleShape, 5.dp, Color(0xFF3DBE62)).clip(CircleShape)
        .background(Brush.verticalGradient(listOf(Color(0xFF7BE495), Color(0xFF3DBE62)))), contentAlignment = Alignment.Center) {
        Icon(Icons.Rounded.Check, "On", Modifier.size(size * 0.6f), tint = Color.White)
    }
}

/** An icon in a soft orange tile, for list rows. */
@Composable
fun ClayTile(icon: ImageVector, size: Dp = 42.dp) {
    val cs = MaterialTheme.colorScheme
    Box(Modifier.size(size).clip(RoundedCornerShape(15.dp)).background(Brush.verticalGradient(listOf(cs.surfaceVariant, cs.primaryContainer))), contentAlignment = Alignment.Center) {
        Icon(icon, null, Modifier.size(size * 0.52f), tint = cs.onPrimaryContainer)
    }
}

/** Small caps heading above a group of cards. */
@Composable
fun SectionLabel(title: String, modifier: Modifier = Modifier) {
    Text(title.uppercase(), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onPrimaryContainer, modifier = modifier.padding(start = 6.dp, top = 14.dp, bottom = 2.dp))
}

/** A clay confirm dialog. danger turns the confirm button red. */
@Composable
fun ClayDialog(title: String, text: String, confirm: String, onConfirm: () -> Unit, onDismiss: () -> Unit, danger: Boolean = false, cancel: String = "Cancel") {
    Dialog(onDismissRequest = onDismiss) {
        ClayCard(Modifier.fillMaxWidth(), radius = 28.dp) {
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

/** Snackbars as dark clay pills. */
@Composable
fun ClaySnackbarHost(state: SnackbarHostState) {
    SnackbarHost(state) { data ->
        val shape = RoundedCornerShape(20.dp)
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 10.dp).fillMaxWidth().clay(shape, 12.dp, Color.Black).clip(shape)
                .background(MaterialTheme.colorScheme.inverseSurface).padding(horizontal = 18.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(data.visuals.message, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.inverseOnSurface, modifier = Modifier.weight(1f))
            data.visuals.actionLabel?.let { a ->
                Text(a.uppercase(), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.secondary,
                    modifier = Modifier.padding(start = 12.dp).clickable { data.performAction() })
            }
        }
    }
}

/** The orange gradient, for things drawn outside these components (your chat bubbles). */
@Composable
fun clayOrange(): Brush = orange()
