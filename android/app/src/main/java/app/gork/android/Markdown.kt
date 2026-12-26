package app.gork.android

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

// The markdown bots write: headings, lists, quotes, code, tables (shown as monospace), bold, italic, code, links.
// ponytail: no nested lists or HTML; add a library if replies start needing them.

private sealed interface Block
private data class Para(val text: String) : Block
private data class Heading(val level: Int, val text: String) : Block
private data class Item(val marker: String, val text: String, val indent: Int) : Block
private data class Code(val text: String) : Block
private data class Quote(val text: String) : Block
private data object Rule : Block

private val HEADING = Regex("^(#{1,6})\\s+(.*)")
private val BULLET = Regex("^(\\s*)[-*+]\\s+(.*)")
private val NUMBER = Regex("^(\\s*)(\\d+)[.)]\\s+(.*)")
private val RULE = Regex("^\\s*([-*_])(\\s*\\1){2,}\\s*$")
private val TABLE_SEP = Regex("^\\s*\\|?\\s*:?-{2,}.*$")

private fun blocks(src: String): List<Block> {
    val out = ArrayList<Block>()
    val para = StringBuilder()
    fun flush() { if (para.isNotBlank()) out += Para(para.toString().trim()); para.clear() }
    val lines = src.lines()
    var i = 0
    while (i < lines.size) {
        val l = lines[i]
        when {
            l.trimStart().startsWith("```") -> {
                flush()
                val code = StringBuilder()
                i++
                while (i < lines.size && !lines[i].trimStart().startsWith("```")) code.appendLine(lines[i++])
                out += Code(code.toString().trimEnd())
            }
            l.isBlank() -> flush()
            RULE.matches(l) -> { flush(); out += Rule }
            HEADING.matches(l) -> { flush(); HEADING.find(l)!!.let { out += Heading(it.groupValues[1].length, it.groupValues[2]) } }
            BULLET.matches(l) -> { flush(); BULLET.find(l)!!.let { out += Item("•", it.groupValues[2], it.groupValues[1].length / 2) } }
            NUMBER.matches(l) -> { flush(); NUMBER.find(l)!!.let { out += Item("${it.groupValues[2]}.", it.groupValues[3], it.groupValues[1].length / 2) } }
            l.startsWith(">") -> { flush(); out += Quote(l.removePrefix(">").trim()) }
            l.trimStart().startsWith("|") -> {
                flush()
                val rows = ArrayList<List<String>>()
                while (i < lines.size && lines[i].trimStart().startsWith("|")) {
                    if (!TABLE_SEP.matches(lines[i])) rows += lines[i].trim().trim('|').split("|").map { it.trim().replace("**", "") }
                    i++
                }
                i--
                val widths = (0 until (rows.maxOfOrNull { it.size } ?: 0)).map { c -> rows.maxOf { it.getOrNull(c)?.length ?: 0 } }
                out += Code(rows.joinToString("\n") { r -> r.mapIndexed { c, v -> v.padEnd(widths[c]) }.joinToString("  ").trimEnd() })
            }
            else -> { if (para.isNotEmpty()) para.append('\n'); para.append(l.trimEnd()) }
        }
        i++
    }
    flush()
    return out
}

private val LINK = Regex("\\[([^\\]]+)]\\(([^)\\s]+)\\)")
private val URL = Regex("https?://[^\\s)\\]]+[^\\s)\\].,;:!?]")

private fun Regex.at(s: String, i: Int) = find(s, i)?.takeIf { it.range.first == i }

private fun inline(s: String, link: Color, codeBg: Color): AnnotatedString = buildAnnotatedString {
    val linkStyle = TextLinkStyles(SpanStyle(color = link, textDecoration = TextDecoration.Underline))
    var i = 0
    while (i < s.length) {
        val ch = s[i]
        if (ch == '`') {
            val e = s.indexOf('`', i + 1)
            if (e > i) { withStyle(SpanStyle(fontFamily = Mono, background = codeBg, fontSize = 0.9.em)) { append(s.substring(i + 1, e)) }; i = e + 1; continue }
        }
        if (s.startsWith("**", i) || s.startsWith("__", i)) {
            val e = s.indexOf(s.substring(i, i + 2), i + 2)
            if (e > i + 2) { withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(inline(s.substring(i + 2, e), link, codeBg)) }; i = e + 2; continue }
        }
        if ((ch == '*' || ch == '_') && i + 1 < s.length && s[i + 1] != ' ' && (ch == '*' || i == 0 || !s[i - 1].isLetterOrDigit())) {
            val e = s.indexOf(ch, i + 1)
            if (e > i + 1 && s[e - 1] != ' ' && (ch == '*' || e + 1 >= s.length || !s[e + 1].isLetterOrDigit())) {
                withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(inline(s.substring(i + 1, e), link, codeBg)) }; i = e + 1; continue
            }
        }
        val md = if (ch == '[') LINK.at(s, i) else null
        if (md != null) { withLink(LinkAnnotation.Url(md.groupValues[2].let { if (it.startsWith("/api/")) Api.base + it else it }, linkStyle)) { append(md.groupValues[1]) }; i += md.value.length; continue }
        val url = if (ch == 'h' && (i == 0 || !s[i - 1].isLetterOrDigit())) URL.at(s, i) else null
        if (url != null) { withLink(LinkAnnotation.Url(url.value, linkStyle)) { append(url.value) }; i += url.value.length; continue }
        append(ch)
        i++
    }
}

/** The same text without its markdown, for notifications, which can't draw it. */
fun plain(text: String) = blocks(text).filter { it != Rule }.joinToString("\n") { b ->
    fun words(s: String) = inline(s, Color.Unspecified, Color.Unspecified).text
    when (b) {
        is Para -> words(b.text)
        is Heading -> words(b.text)
        is Item -> "  ".repeat(b.indent) + b.marker + " " + words(b.text)
        is Quote -> words(b.text)
        is Code -> b.text
        Rule -> ""
    }
}

@Composable
fun Markdown(text: String, color: Color, modifier: Modifier = Modifier) {
    val parsed = remember(text) { blocks(text) }
    val cs = MaterialTheme.colorScheme
    val codeBg = cs.surfaceVariant
    val link = if (color == cs.onPrimary) color else cs.link
    val body = MaterialTheme.typography.bodyLarge.copy(color = color)
    Column(modifier) {
        parsed.forEachIndexed { i, b ->
          if (i > 0) Spacer(Modifier.height(if (b is Item && parsed[i - 1] is Item) 8.dp else 10.dp))
          when (b) {
            is Para -> {
                val styled = remember(b.text, link, codeBg) { inline(b.text, link, codeBg) }
                Text(styled, style = body)
            }
            is Heading -> {
                val styled = remember(b.text, link, codeBg) { inline(b.text, link, codeBg) }
                Text(styled, style = body.copy(fontWeight = FontWeight.Bold, fontSize = if (b.level <= 2) 18.sp else 16.sp))
            }
            is Item -> Row(Modifier.padding(start = (b.indent * 14).dp)) {
                val styled = remember(b.text, link, codeBg) { inline(b.text, link, codeBg) }
                Text(b.marker, style = body, textAlign = TextAlign.End, modifier = Modifier.widthIn(min = 22.dp).padding(end = if (b.marker == "•") 8.dp else 4.dp))
                Text(styled, style = body)
            }
            is Quote -> Row(Modifier.height(IntrinsicSize.Min)) {
                val styled = remember(b.text, link, codeBg) { inline(b.text, link, codeBg) }
                Box(Modifier.width(3.dp).fillMaxHeight().background(color.copy(alpha = 0.25f), RoundedCornerShape(2.dp)))
                Text(styled, style = body.copy(color = color.copy(alpha = 0.8f)), modifier = Modifier.padding(start = 10.dp))
            }
            is Code -> Text(b.text, style = body.copy(fontFamily = Mono, fontSize = 13.sp, lineHeight = 19.sp),
                softWrap = false, modifier = Modifier.fillMaxWidth().background(codeBg, RoundedCornerShape(10.dp)).horizontalScroll(rememberScrollState()).padding(12.dp))
            Rule -> HorizontalDivider(color = color.copy(alpha = 0.15f))
          }
        }
    }
}
