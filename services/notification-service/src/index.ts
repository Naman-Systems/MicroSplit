import express from 'express';

import { registerWithGateway } from '../../../shared/register.js';

const PORT = Number(process.env.PORT ?? 4003);
const SERVICE_NAME = 'notification-service';

const app = express();
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ service: SERVICE_NAME, status: 'ok' });
});

// step 3 of the saga: pretend to send a confirmation. It just logs and
// reports success, which is enough to demonstrate the flow.
app.post('/notify', (req, res) => {
  const patientId = String(req.body?.patientId ?? '');
  const appointmentId = String(req.body?.appointmentId ?? '');
  console.log(`confirmation sent to patient ${patientId} for appointment ${appointmentId}`);
  res.json({ sent: true, patientId, appointmentId });
});

app.listen(PORT, () => {
  console.log(`${SERVICE_NAME} listening on ${PORT}`);
  void registerWithGateway({ name: SERVICE_NAME, port: PORT });
});
