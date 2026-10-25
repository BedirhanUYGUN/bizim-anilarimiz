package expo.modules.darlingcountdown

import android.content.Context
import org.json.JSONObject

internal data class CountdownSnapshot(
  val targetDate: String,
  val timeZone: String,
  val issuedAtMs: Long,
  val validUntilMs: Long
)

/** Native generation validation and the disk commit share the same lock. */
internal object CountdownWidgetState {
  val lock = Any()
  private val gate = CountdownGenerationGate()
  private var activeOwner: String? = null
  private var candidateBlocked = false
  private const val PREFERENCES = "darling_countdown_snapshot_v1"
  private const val SNAPSHOT = "snapshot"
  private val allowedKeys = setOf("version", "targetDate", "timeZone", "issuedAtMs", "validUntilMs")

  private fun preferences(context: Context) = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

  private fun removeCandidate(context: Context): Boolean {
    // A failed disk clear must still hide its old candidate in this process.
    candidateBlocked = true
    return preferences(context).edit().remove(SNAPSHOT).commit()
  }

  fun attach(context: Context, owner: String) = synchronized(lock) {
    activeOwner = owner
    // A new React runtime must not reuse an unverified previous identity's candidate.
    removeCandidate(context)
  }

  fun detach(owner: String) = synchronized(lock) {
    if (activeOwner == owner) activeOwner = null
  }

  fun begin(context: Context, owner: String, session: String): Boolean = synchronized(lock) {
    if (owner != activeOwner || session.isEmpty() || session.length > 120) return@synchronized false
    gate.begin(session)
    removeCandidate(context)
  }

  private fun sequence(value: Double): Long? {
    if (!value.isFinite() || value < 0 || value > 9007199254740991.0 || value % 1.0 != 0.0) return null
    return value.toLong()
  }

  fun clear(context: Context, owner: String, session: String, value: Double): Boolean = synchronized(lock) {
    val generation = sequence(value) ?: return@synchronized false
    if (owner != activeOwner || !gate.accept(session, generation)) return@synchronized false
    removeCandidate(context)
  }

  fun update(context: Context, owner: String, session: String, value: Double, payload: String): Boolean = synchronized(lock) {
    val generation = sequence(value) ?: return@synchronized false
    if (owner != activeOwner || !gate.accept(session, generation)) return@synchronized false
    if (parse(payload, System.currentTimeMillis()) == null) {
      removeCandidate(context)
      return@synchronized false
    }
    candidateBlocked = true
    val committed = preferences(context).edit().putString(SNAPSHOT, payload).commit()
    if (committed) candidateBlocked = false
    committed
  }

  fun read(context: Context): CountdownSnapshot? = synchronized(lock) {
    if (candidateBlocked) return@synchronized null
    val raw = preferences(context).getString(SNAPSHOT, null) ?: return@synchronized null
    val snapshot = parse(raw, System.currentTimeMillis())
    if (snapshot == null) removeCandidate(context)
    snapshot
  }

  private fun parse(payload: String, now: Long): CountdownSnapshot? {
    if (payload.length > 2048) return null
    return try {
      val json = JSONObject(payload)
      if (json.keys().asSequence().toSet() != allowedKeys || json.getInt("version") != 1) return null
      val date = json.getString("targetDate")
      val zone = json.getString("timeZone")
      val issuedAt = sequence(json.getDouble("issuedAtMs")) ?: return null
      val validUntil = sequence(json.getDouble("validUntilMs")) ?: return null
      if (!CountdownDateMath.isSnapshotValid(date, zone, issuedAt, validUntil, now)) return null
      CountdownSnapshot(date, zone, issuedAt, validUntil)
    } catch (_: Exception) { null }
  }
}
