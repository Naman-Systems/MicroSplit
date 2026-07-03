# MicroSplit

A small monolith split into three microservices behind a hand-written API
gateway. It's a portfolio piece for showing a handful of distributed-systems
patterns working together, not a full application:

- **Service ownership** — three services, each owning its own data, talking
  only over HTTP. No shared database.
- **Service discovery** — services register themselves with the gateway on
  startup; the gateway looks them up by name instead of using hardcoded URLs.
- **Circuit breakers** — the gateway trips a per-service breaker when a service
  starts failing, so it fails fast instead of hanging on every call, and
  recovers on its own once the service is healthy again.
- **Orchestrated saga** — booking an appointment spans all three services; if a
  later step fails, the earlier step is compensated (undone) rather than left
  half-done.

## Service map

```
                          ┌────────────────────────────┐
      client  ───────────▶│          Gateway           │  :3000
   POST /book-appointment │                            │
   GET  /api/<svc>/<path> │  registry (discovery)      │
                          │  circuit breaker per svc   │
                          │  book-appointment saga     │
                          └───────┬────────┬───────┬───┘
                                  │        │       │
                  looks up name   │        │       │  (all HTTP, no shared DB)
                                  ▼        ▼       ▼
                        ┌──────────┐ ┌──────────┐ ┌──────────────┐
                        │ patient  │ │appointmnt│ │ notification │
                        │ service  │ │ service  │ │   service    │
                        │  :4001   │ │  :4002   │ │    :4003     │
                        │ patients │ │ appts    │ │ (mocked send)│
                        │ in-mem   │ │ in-mem   │ │              │
                        └──────────┘ └──────────┘ └──────────────┘
```

Each service registers with the gateway on startup and re-announces on a timer,
so restarting a service on a different port heals automatically.

## Book-appointment saga

The gateway is the orchestrator. It drives each step and, on failure, runs the
matching compensation.

```
  POST /book-appointment {patientId, slot}
        │
        ▼
  ┌─ step 1 ─ appointment-service: reserve slot ........ (pending)
  │     │ ok
  │     ▼
  ├─ step 2 ─ patient-service: patient exists?
  │     │ ok                         │ 404 / error
  │     ▼                            ▼
  ├─ step 3 ─ notification: send   COMPENSATE ──▶ appointment-service:
  │     │ ok            │ error        cancel reservation (cancelled)
  │     ▼              └──────────────▶ (same compensation)
  └─ finalize ─ appointment-service: confirm .......... (confirmed)
        │
        ▼
   booked
```

Happy path leaves the appointment `confirmed`. Any failure after step 1 leaves
it `cancelled` — never half-booked.

## Circuit breaker states

One breaker per service, inside the gateway. Threshold: 3 failures. Cooldown: 5s.

```
                 failures >= threshold
      ┌────────┐ ───────────────────────▶ ┌────────┐
      │ CLOSED │                           │  OPEN  │
      │ (calls │ ◀───────────────────────  │ (fail  │
      │  pass) │        probe succeeds      │  fast) │
      └────────┘                           └────────┘
           ▲                                    │
           │                                    │ cooldown elapsed
           │        ┌───────────┐               │
           └────────│ HALF-OPEN │◀──────────────┘
        probe ok    │ (let one  │
                    │  through) │──┐
                    └───────────┘  │ probe fails
                          ▲        │
                          └────────┘  back to OPEN
```

Only a 5xx or a transport error counts as a failure. A 404 is a valid answer
(the service is up, it just doesn't have that record), so it does not trip the
breaker.

## Running it

Requires Node 20+. For production builds, environment variables, and a systemd
example, see [SETUP.md](SETUP.md).

```bash
npm install
npm run start:all      # gateway :3000 + all three services
```

In another terminal:

```bash
npm run demo           # runs the happy path and a compensating failure
```

Useful gateway endpoints for poking at it by hand:

| Endpoint                         | What it does                                  |
|----------------------------------|-----------------------------------------------|
| `GET  /services`                 | current service registry                      |
| `GET  /breakers`                 | live circuit breaker states                   |
| `POST /book-appointment`         | run the saga `{ patientId, slot }`            |
| `ALL  /api/<service>/<path>`     | pass-through to a registered service          |

### See the circuit breaker trip and recover

```bash
# 1. kill the patient service
lsof -ti:4001 | xargs kill -9

# 2. hammer it through the gateway — first 3 fail slow-ish, then fail fast
for i in 1 2 3 4 5; do
  curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api/patient-service/patients/1
done
curl -s http://localhost:3000/breakers      # patient-service is "open"

# 3. bring it back (even on a different port) and wait out the 5s cooldown
PORT=4009 npm run patient &
sleep 6
curl -s http://localhost:3000/api/patient-service/patients/1   # 200 again, breaker closed
```

## Tests

```bash
npm test
```

Covers the circuit breaker state transitions and both saga paths (happy path +
compensation on a missing patient and on a failed notification).

## Layout

```
microsplit/
├── gateway/
│   └── src/
│       ├── discovery/registry.ts     # in-memory service registry
│       ├── circuitBreaker.ts         # per-service breaker state machine
│       ├── saga/bookAppointmentSaga.ts
│       └── server.ts                 # routing, discovery, breaker wiring
├── services/
│   ├── patient-service/
│   ├── appointment-service/
│   └── notification-service/
├── shared/register.ts                # startup registration + heartbeat
├── scripts/demo.ts
└── tests/
```

## Notes on the design

- The registry lives inside the gateway rather than as a separate Consul/etcd —
  simplest thing that demonstrates discovery at this scale.
- Storage is in-memory per service. Restarting a service clears its data; that's
  fine for a demo and keeps the "no shared database" boundary honest.
- The saga is orchestrated (the gateway drives the steps) rather than
  choreographed (services reacting to each other's events) — easier to read and
  the compensation is explicit and visible per step.
