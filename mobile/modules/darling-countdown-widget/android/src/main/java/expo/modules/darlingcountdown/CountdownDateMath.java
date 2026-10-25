package expo.modules.darlingcountdown;

import java.util.Arrays;
import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;

/** Date-only math compatible with Android API24, without java.time/desugaring. */
public final class CountdownDateMath {
  private static final long DAY_MS = 86400000L;
  private static final Set<String> ZONES = new HashSet<>(Arrays.asList(TimeZone.getAvailableIDs()));

  private CountdownDateMath() {}

  private static Long ordinal(int year, int month, int day) {
    if (year < 1900 || year > 9999) return null;
    GregorianCalendar calendar = new GregorianCalendar(TimeZone.getTimeZone("UTC"), Locale.ROOT);
    calendar.clear();
    calendar.setLenient(false);
    calendar.set(year, month - 1, day, 0, 0, 0);
    try {
      return calendar.getTimeInMillis() / DAY_MS;
    } catch (IllegalArgumentException invalid) {
      return null;
    }
  }

  public static Long daysUntil(String date, String zone, long nowMs) {
    if (date == null || !date.matches("\\d{4}-\\d{2}-\\d{2}") || zone == null || !ZONES.contains(zone)) return null;
    String[] pieces = date.split("-");
    Long target = ordinal(Integer.parseInt(pieces[0]), Integer.parseInt(pieces[1]), Integer.parseInt(pieces[2]));
    if (target == null) return null;
    Calendar today = new GregorianCalendar(TimeZone.getTimeZone(zone), Locale.ROOT);
    today.setTimeInMillis(nowMs);
    Long current = ordinal(today.get(Calendar.YEAR), today.get(Calendar.MONTH) + 1, today.get(Calendar.DAY_OF_MONTH));
    return current == null ? null : target - current;
  }

  public static boolean isSnapshotValid(String date, String zone, long issuedAt, long validUntil, long nowMs) {
    if (issuedAt < 0 || issuedAt > nowMs + 300000L || validUntil <= nowMs || validUntil <= issuedAt) return false;
    if (validUntil - issuedAt > 2 * DAY_MS) return false;
    Long days = daysUntil(date, zone, nowMs);
    return days != null && days >= 0;
  }
}
