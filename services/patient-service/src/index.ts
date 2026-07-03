import express from 'express';

import { registerWithGateway } from '../../../shared/register.js';

const PORT = Number(process.env.PORT ?? 4001);
const SERVICE_NAME = 'patient-service';

interface Patient {
  id: string;
  name: string;
}

const patients = new Map<string, Patient>();
let nextId = 1;

function seed(name: string): Patient {
  const id = String(nextId++);
  const patient = { id, name };
  patients.set(id, patient);
  return patient;
}

// a couple of patients to make the demo runnable out of the box
seed('Ada Lovelace');
seed('Alan Turing');

const app = express();
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ service: SERVICE_NAME, status: 'ok' });
});

app.post('/patients', (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: 'name is required' });
    return;
  }
  const patient = seed(name);
  res.status(201).json(patient);
});

app.get('/patients/:id', (req, res) => {
  const patient = patients.get(req.params.id);
  if (!patient) {
    res.status(404).json({ error: 'patient not found' });
    return;
  }
  res.json(patient);
});

app.listen(PORT, () => {
  console.log(`${SERVICE_NAME} listening on ${PORT}`);
  void registerWithGateway({ name: SERVICE_NAME, port: PORT });
});
