export type NotificationPayload = {
  type?: string;
  memory_id?: string;
} | null | undefined;

const DASHBOARD_ROUTE = "/(protected)/(tabs)/dashboard";

export function getNotificationRoute(payload: NotificationPayload): string | null {
  if (!payload?.type) return null;

  switch (payload.type) {
    case "think_of_you":
      return DASHBOARD_ROUTE;
    case "memory_activity":
    case "nostalgia":
      return payload.memory_id
        ? `/(protected)/memory-detail?id=${payload.memory_id}`
        : DASHBOARD_ROUTE;
    case "bucket_activity":
      return "/(protected)/(tabs)/bucket";
    case "capsule":
    case "capsule_available":
      return "/(protected)/capsules";
    default:
      return null;
  }
}
