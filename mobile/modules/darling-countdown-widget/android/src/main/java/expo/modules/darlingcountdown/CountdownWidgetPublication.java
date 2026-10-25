package expo.modules.darlingcountdown;

/** Snapshot capture and launcher publication are one boundary with state clears. */
public final class CountdownWidgetPublication {
  private CountdownWidgetPublication() {}

  public static void publish(Object stateLock, Runnable renderAndPublish) {
    synchronized (stateLock) {
      renderAndPublish.run();
    }
  }
}
