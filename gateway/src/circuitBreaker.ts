// Per-service circuit breaker. It counts recent failures to a service and,
// once they cross a threshold, trips open so the gateway fails fast instead
// of hammering a service that is down. After a cooldown it lets a single
// request through (half-open) to test recovery.

export type BreakerState = 'closed' | 'open' | 'half-open';

export interface BreakerOptions {
  failureThreshold: number;
  cooldownMs: number;
}

export class BreakerOpenError extends Error {
  constructor(serviceName: string) {
    super(`circuit breaker is open for ${serviceName}`);
    this.name = 'BreakerOpenError';
  }
}

export class CircuitBreaker {
  private state: BreakerState = 'closed';
  private failures = 0;
  private openedAt = 0;
  private probing = false;

  constructor(
    readonly name: string,
    private readonly opts: BreakerOptions,
  ) {}

  private canProbe(): boolean {
    return Date.now() - this.openedAt >= this.opts.cooldownMs;
  }

  // Called before making a request. Throws if the breaker is open and the
  // cooldown has not elapsed, or if a half-open probe is already in flight.
  guard(): void {
    if (this.state === 'open') {
      if (!this.canProbe()) throw new BreakerOpenError(this.name);
      this.state = 'half-open';
    }
    if (this.state === 'half-open') {
      if (this.probing) throw new BreakerOpenError(this.name);
      this.probing = true;
    }
  }

  onSuccess(): void {
    this.failures = 0;
    this.probing = false;
    this.state = 'closed';
  }

  onFailure(): void {
    this.probing = false;
    this.failures += 1;
    if (this.state === 'half-open' || this.failures >= this.opts.failureThreshold) {
      this.state = 'open';
      this.openedAt = Date.now();
    }
  }

  get status(): { name: string; state: BreakerState; failures: number } {
    // reflect the fact that an open breaker past its cooldown is ready to probe
    const state = this.state === 'open' && this.canProbe() ? 'half-open' : this.state;
    return { name: this.name, state, failures: this.failures };
  }
}
