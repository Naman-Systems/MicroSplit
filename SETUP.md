# Setup & Deployment

This covers installing, running, and deploying MicroSplit. For the pattern
walkthrough and the demo, see [README.md](README.md).

## Requirements

- Node.js 20 or newer (`node --version`) — the gateway uses the built-in
  `fetch` and `AbortController`.
- npm (ships with Node).

No database, no external services. Every service keeps its state in memory.

## Install

```bash
git clone git@github.com:NamanBharsakale/MicroSplit.git microsplit
cd microsplit
npm install
```

## Run in development

Development runs straight from the TypeScript sources via `tsx` — no build step.
Start the gateway and all three services together:

```bash
npm run start:all
```

Or run each process on its own (handy for restarting one to watch discovery or
the circuit breaker react):

```bash
npm run gateway         # :3000
npm run patient         # :4001
npm run appointment     # :4002
npm run notification    # :4003
```

Then, in another terminal:

```bash
npm run demo
```

## Configuration

There is no config file — everything is driven by environment variables, all
optional with sensible defaults.

| Variable       | Applies to     | Default                 | Purpose                                   |
|----------------|----------------|-------------------------|-------------------------------------------|
| `PORT`         | any process    | 3000 / 4001 / 4002 / 4003 | port that process listens on            |
| `GATEWAY_URL`  | the services   | `http://localhost:3000` | where a service registers itself          |
| `SERVICE_HOST` | the services   | `localhost`             | host a service advertises in the registry |

Because the gateway discovers services by name, a service can move ports freely:

```bash
PORT=4009 npm run patient        # gateway re-routes to 4009 on the next call
```

The circuit breaker thresholds (3 failures, 5s cooldown) and the gateway's
per-call timeout (2s) are constants at the top of `gateway/src/server.ts` and
`gateway/src/circuitBreaker.ts`.

## Run in production

Compile to plain JavaScript, then run each compiled entry point with Node.

```bash
npm run build     # emits dist/
```

Each process is its own entry point:

```bash
node dist/gateway/src/server.js
node dist/services/patient-service/src/index.js
node dist/services/appointment-service/src/index.js
node dist/services/notification-service/src/index.js
```

In a real deployment each of these runs as its own service (its own container
or its own systemd unit), and the services point at the gateway with
`GATEWAY_URL` and advertise a reachable `SERVICE_HOST`. A minimal systemd unit
for the gateway:

```ini
[Unit]
Description=MicroSplit Gateway
After=network.target

[Service]
WorkingDirectory=/opt/microsplit
ExecStart=/usr/bin/node dist/gateway/src/server.js
Environment=PORT=3000
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
```

A service unit is the same shape, pointing at its own entry point with
`GATEWAY_URL` and `SERVICE_HOST` set:

```ini
[Service]
WorkingDirectory=/opt/microsplit
ExecStart=/usr/bin/node dist/services/patient-service/src/index.js
Environment=PORT=4001
Environment=GATEWAY_URL=http://gateway-host:3000
Environment=SERVICE_HOST=patient-host
Restart=always
RestartSec=2
```

The registry lives in the gateway's memory, so if the gateway restarts it comes
up empty — but every service re-announces itself on a 10s heartbeat, so the
registry refills on its own within seconds. No manual step needed.

## Verify it's up

With everything running:

```bash
curl http://localhost:3000/health      # gateway
curl http://localhost:3000/services    # who has registered
curl http://localhost:3000/breakers    # live circuit breaker states
```

End-to-end saga check:

```bash
curl -s -X POST http://localhost:3000/book-appointment \
  -H 'content-type: application/json' \
  -d '{"patientId":"1","slot":"2026-07-10T09:00"}'
```

## Ports & firewall

- Gateway `PORT` (default 3000) is the only port clients need to reach.
- Service ports (4001–4003) only need to be reachable **from the gateway host** —
  clients never talk to services directly.
- `/services` and `/breakers` are unauthenticated introspection endpoints; keep
  them on an internal interface or behind firewall rules in production.

## Tests

```bash
npm test
```

Runs the circuit breaker state-machine tests and both saga paths (happy path +
compensation). Type-check separately with `npx tsc --noEmit`.

## Troubleshooting

- **`503 circuit breaker is open for <service>`** — the gateway tripped the
  breaker after repeated failures and is failing fast. Confirm the service is up
  (`curl http://localhost:3000/services`) and wait out the 5s cooldown; the next
  call is a half-open probe that closes the breaker on success.
- **`502 <service> is unreachable`** — the service is registered but the call
  failed (down, or slower than the 2s timeout). Check the service's own logs.
- **`service <name> is not registered`** — the service never reached the gateway.
  Start the gateway first, or check `GATEWAY_URL` on the service.
- **Saga always fails at step 2** — the `patientId` you booked with doesn't
  exist. The patient service seeds ids `1` and `2` on startup; create more with
  `POST /api/patient-service/patients {"name":"..."}`.
- **Port already in use** — another process holds the port; free it or set
  `PORT` to something else (the service will register under the new port).
```
