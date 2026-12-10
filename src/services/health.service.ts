import { pingDatabase, pingRedis } from '../repositories/health.repository';
import { HealthStatus } from '../types';

export interface HealthCheckResult {
  checks: HealthStatus;
  healthy: boolean;
}

export async function checkHealth(): Promise<HealthCheckResult> {
  const checks: HealthStatus = {
    api: 'ok',
    database: 'unknown',
    redis: 'unknown',
  };

  try {
    await pingDatabase();
    checks.database = 'ok';
  } catch (err: unknown) {
    console.error('Health check falhou no banco de dados:', err);
    checks.database = 'error';
  }

  try {
    await pingRedis();
    checks.redis = 'ok';
  } catch (err: unknown) {
    console.error('Health check falhou no Redis:', err);
    checks.redis = 'error';
  }

  const healthy = Object.values(checks).every((status) => status === 'ok');
  return { checks, healthy };
}
