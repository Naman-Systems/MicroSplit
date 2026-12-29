import express from 'express';

import { CircuitBreaker, BreakerOpenError } from './circuitBreaker.js';
import { register, lookup, list } from './discovery/registry.js';
import { bookAppointmentSaga, type CallService, type ServiceResponse } from './saga/bookAppointmentSaga.js';
import { logEvent, requestLogger } from '../../shared/logger.js';

const PORT = Number(process.env.PORT ?? 3000);
const REQUEST_TIMEOUT_MS = 2000;

const BREAKER_OPTS = { failureThreshold: 3, cooldownMs: 5000 };
const breakers = new Map<string, CircuitBreaker>();

function breakerFor(service: string): CircuitBreaker {
  let breaker = breakers.get(service);
  if (!breaker) {
    breaker = new CircuitBreaker(service, BREAKER_OPTS);
    breakers.set(service, breaker);
  }
  return breaker;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Every gateway-to-service call goes through here: discovery to find the
// address, then the circuit breaker to guard the call and record the result.
// A 5xx or a transport error counts as a failure; anything else is a success
// as far as the breaker is concerned (a 404 is a valid answer, not an outage).
const callService: CallService = async (service, path, init = {}) => {
  const breaker = breakerFor(service);
  try {
    breaker.guard();
  } catch (err) {
    logEvent('warn', 'gateway', 'service.request.blocked', {
      service,
      reason: (err as Error).message,
    });
    throw err;
  }

  const target = lookup(service);
  if (!target) {
    breaker.onFailure();
    logEvent('error', 'gateway', 'service.not_registered', { service });
    throw new Error(`service ${service} is not registered`);
  }

  const requestInit: RequestInit = { method: init.method ?? 'GET' };
  if (init.body !== undefined) {
    requestInit.headers = { 'content-type': 'application/json' };
    requestInit.body = JSON.stringify(init.body);
  }

  const startedAt = Date.now();
  logEvent('info', 'gateway', 'service.request.started', {
    service,
    method: requestInit.method,
  });

  try {
    const res = await fetchWithTimeout(`${target.url}${path}`, requestInit);
    if (res.status >= 500) {
      breaker.onFailure();
    } else {
      breaker.onSuccess();
    }
    const body = res.status === 204 ? null : await res.json().catch(() => null);
    logEvent(res.status >= 500 ? 'error' : 'info', 'gateway', 'service.request.completed', {
      service,
      method: requestInit.method,
      statusCode: res.status,
      durationMs: Date.now() - startedAt,
    });
    return { status: res.status, body } satisfies ServiceResponse;
  } catch (err) {
    breaker.onFailure();
    logEvent('error', 'gateway', 'service.request.failed', {
      service,
      method: requestInit.method,
      durationMs: Date.now() - startedAt,
      error: (err as Error).message,
    });
    throw err;
  }
};

const app = express();
app.use(requestLogger('gateway'));
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ service: 'gateway', status: 'ok' });
});

// Service discovery: services register themselves here on startup.
app.post('/register', (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const host = String(req.body?.host ?? '').trim();
  const port = Number(req.body?.port);
  if (!name || !host || !Number.isFinite(port)) {
    res.status(400).json({ error: 'name, host and port are required' });
    return;
  }
  const instance = register(name, host, port);
  logEvent('info', 'gateway', 'service.registered', { name, url: instance.url });
  res.status(201).json(instance);
});

// Inspectable state for the demo.
app.get('/services', (_req, res) => {
  res.json(list());
});

app.get('/breakers', (_req, res) => {
  res.json([...breakers.values()].map((b) => b.status));
});

// The saga entry point.
app.post('/book-appointment', async (req, res) => {
  const patientId = String(req.body?.patientId ?? '').trim();
  const slot = String(req.body?.slot ?? '').trim();
  if (!patientId || !slot) {
    res.status(400).json({ error: 'patientId and slot are required' });
    return;
  }
  try {
    logEvent('info', 'gateway', 'appointment.booking.requested');
    const result = await bookAppointmentSaga({ patientId, slot }, callService);
    logEvent(result.status === 'booked' ? 'info' : 'warn', 'gateway', 'appointment.booking.finished', {
      status: result.status,
      appointmentId: result.appointmentId,
      reason: result.reason,
    });
    res.status(result.status === 'booked' ? 201 : 422).json(result);
  } catch (err) {
    logEvent('error', 'gateway', 'appointment.booking.failed', { error: (err as Error).message });
    res.status(502).json({ status: 'failed', reason: (err as Error).message });
  }
});

// Generic pass-through: /api/<service>/<path> is routed to the registered
// service of that name via discovery, guarded by its circuit breaker.
app.all('/api/:service/*', async (req, res) => {
  const service = req.params.service;
  const path = '/' + ((req.params as Record<string, string>)[0] ?? '');
  try {
    const result = await callService(service, path, {
      method: req.method,
      body: req.method === 'GET' || req.method === 'DELETE' ? undefined : req.body,
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    if (err instanceof BreakerOpenError) {
      res.status(503).json({ error: err.message });
      return;
    }
    res.status(502).json({ error: `${service} is unreachable`, detail: (err as Error).message });
  }
});

app.listen(PORT, () => {
  logEvent('info', 'gateway', 'service.started', { port: PORT });
});
