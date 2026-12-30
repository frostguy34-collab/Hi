export interface MaintenanceConfig {
  enabled: boolean;
  /** ISO-8601 timestamp when the app automatically reopens. Leave empty for indefinite maintenance. */
  reopenAt: string | null;
  message: string;
}

/**
 * Shared scheduled maintenance flag used by both the Express backend (HTTP 503)
 * and the React frontend (live DD:HH:MM:SS countdown screen).
 * Set `enabled: true` and a future ISO `reopenAt` timestamp (or configure
 * MAINTENANCE_MODE=true and MAINTENANCE_END_TIME env vars on the server)
 * to temporarily take the studio offline.
 */
export const DEFAULT_MAINTENANCE_CONFIG: MaintenanceConfig = {
  enabled: false,
  reopenAt: null,
  message: 'Anti Code by PS Devs is undergoing scheduled upgrades. Please check back when the timer reaches zero.',
};

export function isMaintenanceActive(config: MaintenanceConfig, nowMs: number = Date.now()): boolean {
  if (!config.enabled) return false;
  if (!config.reopenAt) return true;
  const reopenMs = Date.parse(config.reopenAt);
  if (Number.isNaN(reopenMs)) return true;
  return nowMs < reopenMs;
}
