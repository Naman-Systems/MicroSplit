// Walks through the saga against a running stack: a happy-path booking, then
// a forced failure (unknown patient) to show the compensation kick in.

import { logEvent } from '../shared/logger.js';

const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:3000';

async function book(patientId: string, slot: string): Promise<void> {
  const res = await fetch(`${GATEWAY}/book-appointment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ patientId, slot }),
  });
  const body = await res.json();
  logEvent(res.ok ? 'info' : 'warn', 'demo', 'booking.request.completed', {
    statusCode: res.status,
  });
  console.log(`\nPOST /book-appointment { patientId: ${patientId}, slot: ${slot} } -> ${res.status}`);
  console.log(JSON.stringify(body, null, 2));
}

async function main(): Promise<void> {
  logEvent('info', 'demo', 'run.started', { gatewayUrl: GATEWAY });
  console.log('--- happy path: patient 1 exists, booking should succeed ---');
  await book('1', '2026-07-10T09:00');

  console.log('\n--- failure path: patient 999 does not exist, saga should compensate ---');
  await book('999', '2026-07-10T10:00');

  console.log('\ncurrent appointments:');
  const res = await fetch(`${GATEWAY}/api/appointment-service/appointments`);
  console.log(JSON.stringify(await res.json(), null, 2));
  logEvent('info', 'demo', 'run.completed');
}

main().catch((err) => {
  logEvent('error', 'demo', 'run.failed', { error: (err as Error).message });
  console.error('demo failed:', err.message);
  process.exit(1);
});
