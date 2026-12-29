package app.gork.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Geocoder
import android.location.Location
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingEvent
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit

/**
 * Location reminders: "remind me to buy milk when I'm near DMart". Play services geofences do the watching (cheap on
 * battery, the phone notifies even when the server is away). Saved places ("Home", "Store") and reminders live in prefs, since
 * Android drops geofences on reboot and BootReceiver puts them back. One-shot: a reminder is gone once it fires.
 */
object Places {
    private const val CHANNEL = "places"
    private fun prefs(c: Context) = c.getSharedPreferences("places", Context.MODE_PRIVATE)
    private fun saved(c: Context) = JSONObject(prefs(c).getString("saved", null) ?: "{}")
    private fun reminders(c: Context) = JSONArray(prefs(c).getString("reminders", null) ?: "[]")
    private fun store(c: Context, saved: JSONObject? = null, reminders: JSONArray? = null) = prefs(c).edit().apply {
        saved?.let { putString("saved", it.toString()) }; reminders?.let { putString("reminders", it.toString()) }
    }.apply()

    fun handle(c: Context, op: String, a: JSONObject): Any = when (op) {
        "place_save" -> save(c, a.getString("name").trim())
        "places" -> saved(c)
        "place_forget" -> { val s = saved(c); key(s, a.getString("name"))?.let { s.remove(it); store(c, saved = s) } ?: throw IllegalArgumentException("No saved place called \"${a.getString("name")}\"."); "ok" }
        "geo_add" -> add(c, a.getString("text"), a.getString("place"), a.optString("label"), a.optInt("radius", 200), a.optString("on").ifEmpty { "arrive" })
        "geo_list" -> reminders(c)
        "geo_cancel" -> cancel(c, a.getString("id"))
        else -> throw IllegalArgumentException("Unknown op $op")
    }

    private fun need(c: Context, background: Boolean) {
        val p = if (background) Manifest.permission.ACCESS_BACKGROUND_LOCATION else Manifest.permission.ACCESS_FINE_LOCATION
        if (c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED || c.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED)
            throw SecurityException("Gork can't use the phone's location yet. Turn on Location (\"Allow all the time\") in the Gork app › Settings › Phone access.")
    }

    private fun <T> await(t: Task<T>): T = try { Tasks.await(t, 30, TimeUnit.SECONDS) } catch (e: ExecutionException) { throw IllegalStateException(e.cause?.message ?: "Location failed", e.cause) }

    @SuppressLint("MissingPermission")
    private fun here(c: Context): Location {
        need(c, false)
        return await(LocationServices.getFusedLocationProviderClient(c).getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, null))
            ?: throw IllegalStateException("Couldn't get the phone's location. Is Location turned on?")
    }

    private fun key(o: JSONObject, name: String) = o.keys().asSequence().firstOrNull { it.equals(name.trim(), true) }

    private fun save(c: Context, name: String): JSONObject {
        require(name.isNotEmpty()) { "A place needs a name." }
        val l = here(c)
        val s = saved(c); key(s, name)?.let(s::remove)
        val p = JSONObject().put("lat", l.latitude).put("lng", l.longitude).put("accuracy_m", l.accuracy.toInt())
        store(c, saved = s.put(name, p))
        return p.put("name", name)
    }

    /** Places matching `query`, nearest first: Android's geocoder, looked up near the phone first. */
    @Suppress("DEPRECATION") // the listener version needs API 33; this runs off the main thread anyway
    private fun find(c: Context, query: String): List<JSONObject> {
        val g = Geocoder(c)
        val me = runCatching { here(c) }.getOrNull()
        val near = me?.let { runCatching { g.getFromLocationName(query, 5, it.latitude - 0.5, it.longitude - 0.5, it.latitude + 0.5, it.longitude + 0.5) }.getOrNull() }
        val hits = near?.takeIf { it.isNotEmpty() } ?: runCatching { g.getFromLocationName(query, 5) }.getOrNull().orEmpty()
        return hits.map { h ->
            val d = FloatArray(1).also { d -> me?.let { Location.distanceBetween(it.latitude, it.longitude, h.latitude, h.longitude, d) } }[0]
            JSONObject().put("label", h.getAddressLine(0) ?: h.featureName ?: query).put("lat", h.latitude).put("lng", h.longitude)
                .apply { if (me != null) put("km_away", Math.round(d / 100) / 10.0) }
        }.sortedBy { it.optDouble("km_away", 0.0) }
    }

    @SuppressLint("MissingPermission")
    private fun add(c: Context, text: String, place: String, label: String, radius: Int, on: String): JSONObject {
        require(on == "arrive" || on == "leave") { "on is arrive or leave" }
        need(c, true)
        val s = saved(c)
        val coords = Regex("""^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$""").find(place)
        val (name, lat, lng) = key(s, place)?.let { k -> Triple(k, s.getJSONObject(k).getDouble("lat"), s.getJSONObject(k).getDouble("lng")) }
            ?: coords?.let { Triple(label.ifBlank { place }, it.groupValues[1].toDouble(), it.groupValues[2].toDouble()) }
            ?: find(c, place).let { hits ->
                if (hits.size != 1) return JSONObject().put("candidates", JSONArray(hits)) // none, or the user picks one
                Triple(label.ifBlank { hits[0].getString("label") }, hits[0].getDouble("lat"), hits[0].getDouble("lng"))
            }
        val r = JSONObject().put("id", UUID.randomUUID().toString().take(8)).put("text", text).put("place", name)
            .put("lat", lat).put("lng", lng).put("radius", radius.coerceIn(100, 2000)).put("on", on).put("at", System.currentTimeMillis())
        await(register(c, r))
        store(c, reminders = reminders(c).put(r))
        return r
    }

    private fun cancel(c: Context, id: String): String {
        val all = reminders(c)
        val i = (0 until all.length()).firstOrNull { all.getJSONObject(it).getString("id") == id } ?: throw IllegalArgumentException("No location reminder $id.")
        all.remove(i); store(c, reminders = all)
        LocationServices.getGeofencingClient(c).removeGeofences(listOf(id))
        return "ok"
    }

    private fun intent(c: Context) = PendingIntent.getBroadcast(c, 7, Intent(c, GeoReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE) // Play services fills it in

    @SuppressLint("MissingPermission")
    private fun register(c: Context, r: JSONObject): Task<Void> {
        val fence = Geofence.Builder().setRequestId(r.getString("id")).setCircularRegion(r.getDouble("lat"), r.getDouble("lng"), r.getInt("radius").toFloat())
            .setExpirationDuration(Geofence.NEVER_EXPIRE).setTransitionTypes(transition(r)).build()
        // No initial trigger: an arrive set while you're already there waits for the next arrival; a leave set at home fires as you go.
        return LocationServices.getGeofencingClient(c).addGeofences(GeofencingRequest.Builder().setInitialTrigger(0).addGeofence(fence).build(), intent(c))
    }

    fun transition(r: JSONObject) = if (r.optString("on") == "leave") Geofence.GEOFENCE_TRANSITION_EXIT else Geofence.GEOFENCE_TRANSITION_ENTER

    /** After a reboot or an app update Android has forgotten every geofence. */
    fun restore(c: Context) {
        if (c.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED) return
        val all = reminders(c)
        for (i in 0 until all.length()) runCatching { register(c, all.getJSONObject(i)) }
    }

    fun fire(c: Context, id: String, transition: Int) {
        val all = reminders(c)
        val i = (0 until all.length()).firstOrNull { all.getJSONObject(it).getString("id") == id } ?: return
        val r = all.getJSONObject(i)
        if (transition(r) != transition) return
        all.remove(i); store(c, reminders = all)
        LocationServices.getGeofencingClient(c).removeGeofences(listOf(id))
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Place reminders", NotificationManager.IMPORTANCE_HIGH))
        val open = PendingIntent.getActivity(c, 0, Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        nm.notify(id.hashCode(), Notification.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_notify).setContentTitle(if (r.optString("on") == "leave") "Leaving ${r.getString("place")}" else "Near ${r.getString("place")}")
            .setContentText(plain(r.getString("text"))).setStyle(Notification.BigTextStyle().bigText(plain(r.getString("text"))))
            .setCategory(Notification.CATEGORY_REMINDER).setContentIntent(open).setAutoCancel(true).build())
    }
}

class GeoReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val e = GeofencingEvent.fromIntent(i) ?: return
        if (e.hasError()) return
        e.triggeringGeofences?.forEach { Places.fire(c, it.requestId, e.geofenceTransition) }
    }
}
