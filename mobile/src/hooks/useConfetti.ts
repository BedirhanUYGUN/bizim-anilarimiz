import { useState, useCallback } from "react";

/**
 * ConfettiHearts animasyonunu yönetmek için yeniden kullanılabilir hook.
 * Dashboard, bucket, capsules, create-memory ekranlarında tekrarlanan
 * `[showConfetti, setShowConfetti]` state kalıbını tek yerde toplar.
 *
 * Kullanım:
 *   const { showConfetti, triggerConfetti, dismissConfetti } = useConfetti();
 *   <ConfettiHearts active={showConfetti} onComplete={dismissConfetti} />
 */
export function useConfetti() {
  const [showConfetti, setShowConfetti] = useState(false);

  const triggerConfetti = useCallback(() => {
    setShowConfetti(true);
  }, []);

  const dismissConfetti = useCallback(() => {
    setShowConfetti(false);
  }, []);

  return { showConfetti, triggerConfetti, dismissConfetti };
}
