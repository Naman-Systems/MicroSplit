// In-memory service registry that lives inside the gateway. Services POST
// their name and address here on startup; the gateway looks them up by name
// before routing, so nothing is hardcoded.

export interface ServiceInstance {
  name: string;
  host: string;
  port: number;
  url: string;
  lastSeen: number;
}

const instances = new Map<string, ServiceInstance>();

export function register(name: string, host: string, port: number): ServiceInstance {
  const instance: ServiceInstance = {
    name,
    host,
    port,
    url: `http://${host}:${port}`,
    lastSeen: Date.now(),
  };
  instances.set(name, instance);
  return instance;
}

export function lookup(name: string): ServiceInstance | undefined {
  return instances.get(name);
}

export function list(): ServiceInstance[] {
  return [...instances.values()];
}
