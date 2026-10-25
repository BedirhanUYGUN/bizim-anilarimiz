package expo.modules.darlingcountdown;

import java.lang.reflect.Method;
import java.time.Instant;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Standalone JVM checks: run with javac/java, with no Android runtime or new test dependency. */
public final class CountdownDateMathTest {
  private static int checks = 0;

  private static void check(boolean condition, String message) {
    checks++;
    if (!condition) throw new AssertionError(message);
  }

  private static Class<?> implementation(String name) {
    try {
      return Class.forName("expo.modules.darlingcountdown." + name);
    } catch (ClassNotFoundException missing) {
      throw new AssertionError("Native countdown policy implementation is required: " + name);
    }
  }

  public static void main(String[] args) throws Exception {
    Class<?> math = implementation("CountdownDateMath");
    Method days = math.getMethod("daysUntil", String.class, String.class, long.class);
    Method valid = math.getMethod("isSnapshotValid", String.class, String.class, long.class, long.class, long.class);
    long spring = Instant.parse("2026-03-08T05:30:00Z").toEpochMilli();
    long autumn = Instant.parse("2026-11-01T04:30:00Z").toEpochMilli();
    long leap = Instant.parse("2028-02-28T23:00:00Z").toEpochMilli();
    check(Long.valueOf(1).equals(days.invoke(null, "2026-03-09", "America/New_York", spring)), "Spring DST calendar day");
    check(Long.valueOf(1).equals(days.invoke(null, "2026-11-02", "America/New_York", autumn)), "Autumn DST calendar day");
    check(Long.valueOf(1).equals(days.invoke(null, "2028-02-29", "UTC", leap)), "Leap day");
    check(days.invoke(null, "2026-02-29", "UTC", spring) == null, "Invalid leap date");
    check(days.invoke(null, "2026-10-28", "invalid/timezone", spring) == null, "Invalid zone must not become GMT silently");
    long now = Instant.parse("2026-10-25T10:00:00Z").toEpochMilli();
    long day = 86400000L;
    check(Boolean.TRUE.equals(valid.invoke(null, "2026-10-28", "Europe/Istanbul", now, now + day, now)), "Valid snapshot");
    check(Boolean.FALSE.equals(valid.invoke(null, "2026-10-28", "UTC", now - day, now, now)), "Expired snapshot");
    check(Boolean.FALSE.equals(valid.invoke(null, "2026-10-28", "UTC", now + day, now + 2 * day, now)), "Clock rollback/future issue time");
    check(Boolean.FALSE.equals(valid.invoke(null, "2026-10-28", "UTC", now, now + 3 * day, now)), "Lifetime over48h");
    check(Boolean.FALSE.equals(valid.invoke(null, "2026-10-01", "UTC", now, now + day, now)), "Past target does not invent recurrence");
    Class<?> gateClass = implementation("CountdownGenerationGate");
    Object gate = gateClass.getConstructor().newInstance();
    Method begin = gateClass.getMethod("begin", String.class);
    Method accept = gateClass.getMethod("accept", String.class, long.class);
    begin.invoke(gate, "runtime-a");
    check(Boolean.TRUE.equals(accept.invoke(gate, "runtime-a", 2L)), "Current generation accepted");
    check(Boolean.FALSE.equals(accept.invoke(gate, "runtime-a", 1L)), "Late pre-clear update rejected");
    begin.invoke(gate, "runtime-b");
    check(Boolean.TRUE.equals(accept.invoke(gate, "runtime-b", 0L)), "New runtime starts at zero");
    check(Boolean.FALSE.equals(accept.invoke(gate, "runtime-a", 999L)), "Old runtime cannot overwrite new session");
    Class<?> publication = implementation("CountdownWidgetPublication");
    Method publish = publication.getMethod("publish", Object.class, Runnable.class);
    Object lock = new Object();
    CountDownLatch oldRead = new CountDownLatch(1);
    CountDownLatch releaseOld = new CountDownLatch(1);
    CountDownLatch clearStarted = new CountDownLatch(1);
    CountDownLatch clearFinished = new CountDownLatch(1);
    AtomicReference<String> stored = new AtomicReference<>("old countdown");
    AtomicReference<String> launcher = new AtomicReference<>();
    AtomicReference<Throwable> failure = new AtomicReference<>();
    Thread oldPublisher = new Thread(() -> {
      try {
        publish.invoke(null, lock, (Runnable) () -> {
          String captured = stored.get();
          oldRead.countDown();
          try { if (!releaseOld.await(3, TimeUnit.SECONDS)) throw new AssertionError("Renderer release timed out"); }
          catch (InterruptedException interrupted) { throw new AssertionError(interrupted); }
          launcher.set(captured);
        });
      } catch (Throwable error) { failure.set(error); }
    });
    Thread clearer = new Thread(() -> {
      clearStarted.countDown();
      synchronized (lock) { stored.set(null); }
      try { publish.invoke(null, lock, (Runnable) () -> launcher.set(stored.get())); }
      catch (Throwable error) { failure.set(error); }
      clearFinished.countDown();
    });
    oldPublisher.start();
    check(oldRead.await(3, TimeUnit.SECONDS), "Old renderer reached controlled publication boundary");
    clearer.start();
    check(clearStarted.await(3, TimeUnit.SECONDS), "Clear requested while old renderer is suspended");
    boolean clearedBeforeOldFinished;
    try { clearedBeforeOldFinished = clearFinished.await(100, TimeUnit.MILLISECONDS); }
    finally { releaseOld.countDown(); }
    oldPublisher.join(3000); clearer.join(3000);
    check(!oldPublisher.isAlive() && !clearer.isAlive() && failure.get() == null, "Publication threads finish without error");
    check(!clearedBeforeOldFinished && launcher.get() == null, "Old render cannot resurrect a countdown after clear returns");
    System.out.println(checks + " native JVM countdown checks passed");
  }
}
