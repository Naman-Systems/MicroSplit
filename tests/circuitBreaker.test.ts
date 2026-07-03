import { describe, it, expect, vi, afterEach } from 'vitest';

import { CircuitBreaker, BreakerOpenError } from '../gateway/src/circuitBreaker.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('CircuitBreaker', () => {
  it('stays closed and passes requests while below the failure threshold', () => {
    const breaker = new CircuitBreaker('svc', { failureThreshold: 3, cooldownMs: 1000 });
    breaker.guard();
    breaker.onFailure();
    breaker.guard();
    breaker.onFailure();
    expect(breaker.status.state).toBe('closed');
  });

  it('opens once the failure threshold is reached and then fails fast', () => {
    const breaker = new CircuitBreaker('svc', { failureThreshold: 3, cooldownMs: 1000 });
    for (let i = 0; i < 3; i++) {
      breaker.guard();
      breaker.onFailure();
    }
    expect(() => breaker.guard()).toThrow(BreakerOpenError);
  });

  it('lets a single probe through after the cooldown and closes on success', () => {
    vi.useFakeTimers();
    const breaker = new CircuitBreaker('svc', { failureThreshold: 2, cooldownMs: 1000 });
    breaker.guard();
    breaker.onFailure();
    breaker.guard();
    breaker.onFailure();
    expect(() => breaker.guard()).toThrow(BreakerOpenError);

    vi.advanceTimersByTime(1000);
    breaker.guard(); // half-open probe allowed
    breaker.onSuccess();
    expect(breaker.status.state).toBe('closed');
  });

  it('re-opens if the half-open probe fails', () => {
    vi.useFakeTimers();
    const breaker = new CircuitBreaker('svc', { failureThreshold: 1, cooldownMs: 1000 });
    breaker.guard();
    breaker.onFailure();
    vi.advanceTimersByTime(1000);
    breaker.guard();
    breaker.onFailure();
    expect(() => breaker.guard()).toThrow(BreakerOpenError);
  });
});
