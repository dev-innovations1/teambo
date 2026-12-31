import { checkDependencies } from '../../../modules/health/check-dependencies';
import { getWebConnections } from '../../web-connections';

export async function GET() {
  try {
    const { database, redis } = getWebConnections();
    const { isDatabaseReady, isRedisReady } = await checkDependencies(database, redis);
    const isHealthy = isDatabaseReady && isRedisReady;

    return Response.json({ status: isHealthy ? 'ok' : 'unavailable' }, { status: isHealthy ? 200 : 503 });
  } catch (error) {
    console.error(`Health check failed: ${(error as Error).message}`);
    return Response.json({ status: 'unavailable' }, { status: 503 });
  }
}
