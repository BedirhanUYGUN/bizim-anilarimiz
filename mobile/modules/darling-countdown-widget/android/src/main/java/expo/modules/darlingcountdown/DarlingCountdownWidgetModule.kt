package expo.modules.darlingcountdown

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID

class DarlingCountdownWidgetModule : Module() {
  private val owner = UUID.randomUUID().toString()
  @Volatile private var alive = false

  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw CodedException("Widget context is unavailable")

  override fun definition() = ModuleDefinition {
    Name("DarlingCountdownWidget")

    OnCreate {
      synchronized(CountdownWidgetState.lock) {
        alive = true
        CountdownWidgetState.attach(context, owner)
      }
      CountdownWidgetProvider.updateAll(context)
    }
    OnDestroy {
      synchronized(CountdownWidgetState.lock) {
        alive = false
        CountdownWidgetState.detach(owner)
      }
    }

    AsyncFunction("beginSessionAsync") { session: String ->
      val accepted = synchronized(CountdownWidgetState.lock) {
        alive && CountdownWidgetState.begin(context, owner, session)
      }
      if (alive) CountdownWidgetProvider.updateAll(context)
      accepted
    }
    AsyncFunction("clearAsync") { session: String, generation: Double ->
      val accepted = synchronized(CountdownWidgetState.lock) {
        alive && CountdownWidgetState.clear(context, owner, session, generation)
      }
      if (alive) CountdownWidgetProvider.updateAll(context)
      accepted
    }
    AsyncFunction("updateAsync") { session: String, generation: Double, payload: String ->
      val accepted = synchronized(CountdownWidgetState.lock) {
        alive && CountdownWidgetState.update(context, owner, session, generation, payload)
      }
      // Invalid current payloads clear the persisted candidate too; redraw the
      // honest fallback even when the bridge reports that no snapshot was stored.
      if (alive) CountdownWidgetProvider.updateAll(context)
      accepted
    }
    AsyncFunction("requestPinAsync") {
      if (!alive || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@AsyncFunction false
      val manager = AppWidgetManager.getInstance(context)
      if (!manager.isRequestPinAppWidgetSupported) return@AsyncFunction false
      manager.requestPinAppWidget(ComponentName(context, CountdownWidgetProvider::class.java), null, null)
    }
  }
}
