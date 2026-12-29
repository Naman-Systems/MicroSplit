import express from 'express';

import { registerWithGateway } from '../../../shared/register.js';
import { logEvent, requestLogger } from '../../../shared/logger.js';

const PORT = Number(process.env.PORT ?? 4003);
const SERVICE_NAME = 'notification-service';

const app = express();
app.use(requestLogger(SERVICE_NAME));
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ service: SERVICE_NAME, status: 'ok' });
});

// step 3 of the saga: pretend to send a confirmation. It just logs and
// reports success, which is enough to demonstrate the flow.
app.post('/notify', (req, res) => {
  const patientId = String(req.body?.patientId ?? '');
  const appointmentId = String(req.body?.appointmentId ?? '');
  logEvent('info', SERVICE_NAME, 'notification.simulated', { appointmentId });
  res.json({ sent: true, patientId, appointmentId });
});

app.listen(PORT, () => {
  logEvent('info', SERVICE_NAME, 'service.started', { port: PORT });
  void registerWithGateway({ name: SERVICE_NAME, port: PORT });
});
