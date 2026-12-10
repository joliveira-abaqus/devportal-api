export type HealthCheckStatus = 'ok' | 'error' | 'unknown';

export interface HealthStatus {
  api: HealthCheckStatus;
  database: HealthCheckStatus;
  redis: HealthCheckStatus;
}
