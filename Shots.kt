package app.gork.android
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.graphics.Bitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import org.junit.*
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.*
import java.io.File

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-port-420dpi")
class Shots {
    @get:Rule val rule = createEmptyComposeRule()
    private fun settle(n: Int = 20) = repeat(n) { Thread.sleep(60); org.robolectric.shadows.ShadowLooper.idleMainLooper(60, java.util.concurrent.TimeUnit.MILLISECONDS); rule.mainClock.advanceTimeBy(60) }
    private fun shot(name: String) {
        val f = File(System.getProperty("user.home"), "shots/out/android-$name.png"); f.parentFile!!.mkdirs()
        f.outputStream().use { rule.onAllNodes(isRoot()).onFirst().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("shot $name")
    }
    private fun tap(t: String) { rule.onAllNodesWithText(t).onLast().performClick(); settle() }
    @Test fun all() {
        rule.mainClock.autoAdvance = false
        val c = ApplicationProvider.getApplicationContext<Context>()
        c.getSharedPreferences("gork", 0).edit().putString("server", "http://127.0.0.1:7801").putBoolean("onboarded", true).commit()
        ActivityScenario.launch<MainActivity>(Intent(c, MainActivity::class.java)).use {
            settle(40); shot("jobs")
            println(rule.onAllNodes(isRoot()).onFirst().printToString(40).take(6000))
            for (p in listOf("Repeats", "Skills", "Settings")) { runCatching { tap(p); shot(p.lowercase()) }.onFailure { println("FAIL $p $it") } }
            runCatching { tap("Jobs"); tap("Tokyo in March"); settle(20); shot("job") }.onFailure { println("FAIL job $it") }
        }
    }
}
