// Orchestrated saga for booking an appointment. The gateway drives every
// step explicitly and, if a later step fails, runs the matching compensation
// so nothing is left half-booked.

import { logEvent } from '../../../shared/logger.js';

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
  logEvent('info', 'gateway', 'saga.started');

  // Step 1 — reserve the slot (pending). If this fails there is nothing to
  // undo yet, so we just report it.
  logEvent('info', 'gateway', 'saga.step.started', { step: 'reserve_appointment' });
  const reserve = await callService('appointment-service', '/appointments', {
    method: 'POST',
    body: { patientId: input.patientId, slot: input.slot },
  });
  if (reserve.status !== 201) {
    logEvent('warn', 'gateway', 'saga.step.failed', {
      step: 'reserve_appointment',
      statusCode: reserve.status,
    });
    return { status: 'failed', reason: 'could not reserve appointment', log };
  }
  const appointmentId = (reserve.body as { id: string }).id;
  log.push(`reserved appointment ${appointmentId} (pending)`);
  logEvent('info', 'gateway', 'saga.step.completed', { step: 'reserve_appointment', appointmentId });

  try {
    // Step 2 — confirm the patient exists.
    logEvent('info', 'gateway', 'saga.step.started', { step: 'verify_patient' });
    const patient = await callService('patient-service', `/patients/${input.patientId}`);
    if (patient.status === 404) throw new SagaStepError(`patient ${input.patientId} not found`);
    if (patient.status !== 200) throw new SagaStepError('patient lookup failed');
    log.push(`verified patient ${input.patientId}`);
    logEvent('info', 'gateway', 'saga.step.completed', { step: 'verify_patient' });

    // Step 3 — send the (mocked) confirmation.
    logEvent('info', 'gateway', 'saga.step.started', { step: 'send_notification', appointmentId });
    const notify = await callService('notification-service', '/notify', {
      method: 'POST',
      body: { patientId: input.patientId, appointmentId },
    });
    if (notify.status !== 200) throw new SagaStepError('notification failed');
    log.push('sent confirmation notification');
    logEvent('info', 'gateway', 'saga.step.completed', { step: 'send_notification', appointmentId });

    // All forward steps done — finalize the reservation.
    logEvent('info', 'gateway', 'saga.step.started', { step: 'confirm_appointment', appointmentId });
    const confirmation = await callService(
      'appointment-service',
      `/appointments/${appointmentId}/confirm`,
      { method: 'POST' },
    );
    if (confirmation.status !== 200) throw new SagaStepError('appointment confirmation failed');
    log.push(`confirmed appointment ${appointmentId}`);
    logEvent('info', 'gateway', 'saga.step.completed', { step: 'confirm_appointment', appointmentId });

    return { status: 'booked', appointmentId, log };
  } catch (err) {
    // Compensation for step 1: cancel the pending reservation.
    logEvent('warn', 'gateway', 'saga.compensation.started', { appointmentId });
    try {
      const cancellation = await callService(
        'appointment-service',
        `/appointments/${appointmentId}/cancel`,
        { method: 'POST' },
      );
      if (cancellation.status !== 200) throw new SagaStepError('appointment cancellation failed');
      log.push(`compensation: cancelled appointment ${appointmentId}`);
      logEvent('info', 'gateway', 'saga.compensation.completed', { appointmentId });
    } catch (compensationError) {
      log.push(`compensation failed: appointment ${appointmentId} may need manual cleanup`);
      logEvent('error', 'gateway', 'saga.compensation.failed', {
        appointmentId,
        error: (compensationError as Error).message,
      });
    }
    const reason = (err as Error).message;
    logEvent('warn', 'gateway', 'saga.failed', { appointmentId, reason });
    return { status: 'failed', appointmentId, reason, log };
  }
}
