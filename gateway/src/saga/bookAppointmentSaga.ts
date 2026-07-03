// Orchestrated saga for booking an appointment. The gateway drives every
// step explicitly and, if a later step fails, runs the matching compensation
// so nothing is left half-booked.

export interface ServiceResponse {
  status: number;
  body: unknown;
}

export type CallService = (
  service: string,
  path: string,
  init?: { method?: string; body?: unknown },
) => Promise<ServiceResponse>;

export interface BookInput {
  patientId: string;
  slot: string;
}

export interface SagaResult {
  status: 'booked' | 'failed';
  appointmentId?: string;
  reason?: string;
  log: string[];
}

class SagaStepError extends Error {}

export async function bookAppointmentSaga(input: BookInput, callService: CallService): Promise<SagaResult> {
  const log: string[] = [];

  // Step 1 — reserve the slot (pending). If this fails there is nothing to
  // undo yet, so we just report it.
  const reserve = await callService('appointment-service', '/appointments', {
    method: 'POST',
    body: { patientId: input.patientId, slot: input.slot },
  });
  if (reserve.status !== 201) {
    return { status: 'failed', reason: 'could not reserve appointment', log };
  }
  const appointmentId = (reserve.body as { id: string }).id;
  log.push(`reserved appointment ${appointmentId} (pending)`);

  try {
    // Step 2 — confirm the patient exists.
    const patient = await callService('patient-service', `/patients/${input.patientId}`);
    if (patient.status === 404) throw new SagaStepError(`patient ${input.patientId} not found`);
    if (patient.status !== 200) throw new SagaStepError('patient lookup failed');
    log.push(`verified patient ${input.patientId}`);

    // Step 3 — send the (mocked) confirmation.
    const notify = await callService('notification-service', '/notify', {
      method: 'POST',
      body: { patientId: input.patientId, appointmentId },
    });
    if (notify.status !== 200) throw new SagaStepError('notification failed');
    log.push('sent confirmation notification');

    // All forward steps done — finalize the reservation.
    await callService('appointment-service', `/appointments/${appointmentId}/confirm`, { method: 'POST' });
    log.push(`confirmed appointment ${appointmentId}`);

    return { status: 'booked', appointmentId, log };
  } catch (err) {
    // Compensation for step 1: cancel the pending reservation.
    try {
      await callService('appointment-service', `/appointments/${appointmentId}/cancel`, { method: 'POST' });
      log.push(`compensation: cancelled appointment ${appointmentId}`);
    } catch {
      log.push(`compensation failed: appointment ${appointmentId} may need manual cleanup`);
    }
    return { status: 'failed', appointmentId, reason: (err as Error).message, log };
  }
}
