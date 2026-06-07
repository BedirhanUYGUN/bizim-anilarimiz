import { useCoupleQuery } from "./useCouple";
import type { Couple } from "../types/api";

export type CoupleGate = "loading" | "solo" | "paired";

export type CoupleGateResult = {
  gate: CoupleGate;
  couple: Couple | null | undefined;
  isLoading: boolean;
  refetch: () => void;
};

export function useCoupleGate(): CoupleGateResult {
  const coupleQuery = useCoupleQuery();
  let gate: CoupleGate = "loading";
  if (coupleQuery.data === null) gate = "solo";
  else if (coupleQuery.data) gate = "paired";
  return {
    gate,
    couple: coupleQuery.data,
    isLoading: coupleQuery.isLoading,
    refetch: () => void coupleQuery.refetch(),
  };
}
