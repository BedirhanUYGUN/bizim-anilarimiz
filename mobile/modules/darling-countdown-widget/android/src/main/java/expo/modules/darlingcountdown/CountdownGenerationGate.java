package expo.modules.darlingcountdown;

/** Runtime session and sequence are deliberately never persisted with the snapshot. */
public final class CountdownGenerationGate {
  private String session;
  private long generation = -1;

  public synchronized void begin(String value) {
    session = value;
    generation = -1;
  }

  public synchronized boolean accept(String value, long next) {
    if (session == null || !session.equals(value) || next < 0 || next < generation) return false;
    generation = next;
    return true;
  }
}
