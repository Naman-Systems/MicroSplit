import express from 'express';

import { registerWithGateway } from '../../../shared/register.js';
import { logEvent, requestLogger } from '../../../shared/logger.js';

const PORT = Number(process.env.PORT ?? 4002);
const SERVICE_NAME = 'appointment-service';

type AppointmentStatus = 'pending' | 'confirmed' | 'cancelled';

interface Appointment {
  id: string;
  patientId: string;
  slot: string;
  status: AppointmentStatus;
}

const appointments = new Map<string, Appointment>();
let nextId = 1;

const app = express();
app.use(requestLogger(SERVICE_NAME));
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ service: SERVICE_NAME, status: 'ok' });
});

app.get('/appointments', (_req, res) => {
  res.json([...appointments.values()]);
});

app.get('/appointments/:id', (req, res) => {
  const appointment = appointments.get(req.params.id);
  if (!appointment) {
    res.status(404).json({ error: 'appointment not found' });
    return;
  }
  res.json(appointment);
});

// step 1 of the saga: reserve a slot in a pending state
app.post('/appointments', (req, res) => {
  const patientId = String(req.body?.patientId ?? '').trim();
  const slot = String(req.body?.slot ?? '').trim();
  if (!patientId || !slot) {
    res.status(400).json({ error: 'patientId and slot are required' });
    return;
  }
  const id = String(nextId++);
  const appointment: Appointment = { id, patientId, slot, status: 'pending' };
  appointments.set(id, appointment);
  logEvent('info', SERVICE_NAME, 'appointment.reserved', { appointmentId: id });
  res.status(201).json(appointment);
});

// forward step: finalize a reservation once the rest of the saga succeeds
app.post('/appointments/:id/confirm', (req, res) => {
  const appointment = appointments.get(req.params.id);
  if (!appointment) {
    res.status(404).json({ error: 'appointment not found' });
    return;
  }
  appointment.status = 'confirmed';
  logEvent('info', SERVICE_NAME, 'appointment.confirmed', { appointmentId: appointment.id });
  res.json(appointment);
});

// compensating step: undo the reservation when a later saga step fails
app.post('/appointments/:id/cancel', (req, res) => {
  const appointment = appointments.get(req.params.id);
  if (!appointment) {
    res.status(404).json({ error: 'appointment not found' });
    return;
  }
  appointment.status = 'cancelled';
  logEvent('warn', SERVICE_NAME, 'appointment.cancelled', { appointmentId: appointment.id });
  res.json(appointment);
});

app.listen(PORT, () => {
  logEvent('info', SERVICE_NAME, 'service.started', { port: PORT });
  void registerWithGateway({ name: SERVICE_NAME, port: PORT });
});
