import { describe, it, expect } from 'vitest';

import { bookAppointmentSaga, type CallService } from '../gateway/src/saga/bookAppointmentSaga.js';

// A fake stack that records every call and answers based on a small script,
// so the saga can be exercised without any services running.
function makeStack(
  overrides: Partial<Record<string, (path: string) => { status: number; body: unknown }>> = {},
) {
  const calls: string[] = [];
  const callService: CallService = async (service, path, init = {}) => {
    const key = `${init.method ?? 'GET'} ${service}${path}`;
    calls.push(key);

    if (service === 'appointment-service' && path === '/appointments') {
      return { status: 201, body: { id: '42', status: 'pending' } };
    }
    if (overrides[service]) return overrides[service]!(path);
    if (service === 'patient-service') return { status: 200, body: { id: '1', name: 'Ada' } };
    if (service === 'notification-service') return { status: 200, body: { sent: true } };
    return { status: 200, body: {} };
  };
  return { callService, calls };
}

describe('bookAppointmentSaga', () => {
  it('books the appointment when every step succeeds', async () => {
    const { callService, calls } = makeStack();

    const result = await bookAppointmentSaga({ patientId: '1', slot: 'slot-a' }, callService);

    expect(result.status).toBe('booked');
    expect(result.appointmentId).toBe('42');
    expect(calls).toContain('POST appointment-service/appointments/42/confirm');
    expect(calls).not.toContain('POST appointment-service/appointments/42/cancel');
  });

  it('compensates by cancelling the reservation when the patient is missing', async () => {
    const { callService, calls } = makeStack({
      'patient-service': () => ({ status: 404, body: { error: 'patient not found' } }),
    });

    const result = await bookAppointmentSaga({ patientId: '999', slot: 'slot-a' }, callService);

    expect(result.status).toBe('failed');
    expect(result.reason).toMatch(/not found/);
    expect(calls).toContain('POST appointment-service/appointments/42/cancel');
    expect(calls).not.toContain('POST appointment-service/appointments/42/confirm');
  });

  it('compensates when the notification step fails', async () => {
    const { callService, calls } = makeStack({
      'notification-service': () => ({ status: 500, body: { error: 'down' } }),
    });

    const result = await bookAppointmentSaga({ patientId: '1', slot: 'slot-a' }, callService);

    expect(result.status).toBe('failed');
    expect(calls).toContain('POST appointment-service/appointments/42/cancel');
  });

  it('compensates when appointment confirmation is rejected', async () => {
    const { callService, calls } = makeStack({
      'appointment-service': (path) => path.endsWith('/confirm')
        ? { status: 500, body: { error: 'confirmation failed' } }
        : { status: 200, body: { status: 'cancelled' } },
    });

    const result = await bookAppointmentSaga({ patientId: '1', slot: 'slot-a' }, callService);

    expect(result.status).toBe('failed');
    expect(result.reason).toBe('appointment confirmation failed');
    expect(calls).toContain('POST appointment-service/appointments/42/cancel');
  });
});
