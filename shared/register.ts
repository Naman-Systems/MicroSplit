import { logEvent } from './logger.js';

// Small helper every service uses to announce itself to the gateway's
// registry on startup, then keep announcing on a timer so a restart on a
// different port (or a gateway restart) heals itself.

interface RegisterOptions {
  name: string;
  port: number;
  host?: string;
  gatewayUrl?: string;
}

const HEARTBEAT_MS = 10_000;
const MAX_STARTUP_ATTEMPTS = 5;

async function announce(name: string, host: string, port: number, gatewayUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${gatewayUrl}/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, host, port }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function registerWithGateway(opts: RegisterOptions): Promise<void> {
  const gatewayUrl = opts.gatewayUrl ?? process.env.GATEWAY_URL ?? 'http://localhost:3000';
  const host = opts.host ?? process.env.SERVICE_HOST ?? 'localhost';

  for (let attempt = 1; attempt <= MAX_STARTUP_ATTEMPTS; attempt++) {
    if (await announce(opts.name, host, opts.port, gatewayUrl)) {
      logEvent('info', opts.name, 'service.registered', { gatewayUrl, host, port: opts.port });
      break;
    }
    logEvent('warn', opts.name, 'service.registration.failed', {
      attempt,
      maxAttempts: MAX_STARTUP_ATTEMPTS,
      gatewayUrl,
    });
    if (attempt === MAX_STARTUP_ATTEMPTS) {
      logEvent('warn', opts.name, 'service.registration.continuing_in_background', { gatewayUrl });
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  const timer = setInterval(() => {
    void announce(opts.name, host, opts.port, gatewayUrl).then((registered) => {
      if (!registered) {
        logEvent('warn', opts.name, 'service.heartbeat.failed', { gatewayUrl });
      }
    });
  }, HEARTBEAT_MS);
  timer.unref();
}
