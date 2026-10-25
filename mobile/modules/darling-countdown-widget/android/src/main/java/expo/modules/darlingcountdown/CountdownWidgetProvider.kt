package expo.modules.darlingcountdown

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class CountdownWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    CountdownWidgetPublication.publish(CountdownWidgetState.lock) {
      val views = views(context)
      for (id in ids) manager.updateAppWidget(id, views)
    }
  }

  companion object {
    fun updateAll(context: Context) {
      CountdownWidgetPublication.publish(CountdownWidgetState.lock) {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, CountdownWidgetProvider::class.java))
        if (ids.isNotEmpty()) manager.updateAppWidget(ids, views(context))
      }
    }

    private fun views(context: Context): RemoteViews {
      val views = RemoteViews(context.packageName, R.layout.darling_countdown_widget)
      val snapshot = CountdownWidgetState.read(context)
      var value = context.getString(R.string.darling_countdown_open)
      var date = ""
      var freshness = ""
      if (snapshot != null) {
        val days = CountdownDateMath.daysUntil(snapshot.targetDate, snapshot.timeZone, System.currentTimeMillis())
        if (days != null && days >= 0) {
          value = if (days == 0L) context.getString(R.string.darling_countdown_today)
            else context.getString(R.string.darling_countdown_days, days)
          date = snapshot.targetDate.split("-").let { "${it[2]}.${it[1]}.${it[0]}" }
          val format = SimpleDateFormat("dd.MM HH:mm", Locale.forLanguageTag("tr-TR"))
          format.timeZone = TimeZone.getTimeZone(snapshot.timeZone)
          freshness = context.getString(R.string.darling_countdown_valid_until, format.format(Date(snapshot.validUntilMs)))
        }
      }
      views.setTextViewText(R.id.darling_countdown_value, value)
      views.setTextViewText(R.id.darling_countdown_date, date)
      views.setTextViewText(R.id.darling_countdown_freshness, freshness)
      views.setContentDescription(R.id.darling_countdown_root, "$value. $date. $freshness. Uygulamayı aç.")
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      if (launch != null) {
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pending = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        views.setOnClickPendingIntent(R.id.darling_countdown_root, pending)
      }
      return views
    }
  }
}

class CountdownTimeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action in setOf(Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_DATE_CHANGED)) {
      CountdownWidgetProvider.updateAll(context)
    }
  }
}
