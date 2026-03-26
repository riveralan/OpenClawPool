import net from 'node:net';
import { AppError } from './errors';

export async function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();

    server.once('error', () => {
      resolve(false);
    });

    server.once('listening', () => {
      server.close(() => resolve(true));
    });

    server.listen(port, '0.0.0.0');
  });
}

export async function findNextAvailablePort(startPort: number, usedPorts: Set<number>): Promise<number> {
  const maxPort = 65535;
  for (let port = startPort; port <= maxPort; port += 1) {
    if (usedPorts.has(port)) {
      continue;
    }

    // Double check system-level port occupancy to avoid conflict with non-managed services.
    const available = await isPortAvailable(port);
    if (available) {
      return port;
    }
  }

  throw new AppError(507, 'NO_PORT_AVAILABLE', '没有可用端口可用于创建新实例');
}

/** Find port P such that both P and P+1 are available and not in usedPorts (for gateway + relay). */
export async function findNextAvailablePortPair(
  startPort: number,
  usedPorts: Set<number>
): Promise<number> {
  const maxPort = 65534;
  for (let port = startPort; port <= maxPort; port += 1) {
    if (usedPorts.has(port) || usedPorts.has(port + 1)) {
      continue;
    }
    const [availablePort, availableNext] = await Promise.all([
      isPortAvailable(port),
      isPortAvailable(port + 1)
    ]);
    if (availablePort && availableNext) {
      return port;
    }
  }

  throw new AppError(507, 'NO_PORT_AVAILABLE', '没有可用端口对可用于创建新实例（需连续两个端口：gateway、relay）');
}
