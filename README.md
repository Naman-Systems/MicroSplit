# MicroSplit

> A small monolith split into three microservices behind a hand-written API gateway, built to show core distributed-systems patterns working together.

![Node](https://img.shields.io/badge/node-20%2B-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)

This is a portfolio project, not a full application. The domain (booking an appointment) is deliberately small so the patterns stay easy to read.

| Pattern | What it does here | Where to look |
|---|---|---|
| **Service ownership** | Each service owns its data and is reached only over HTTP. No shared database. | `services/` |
| **Service discovery** | Services register with the gateway on startup and are looked up by name, not hardcoded URL. | `gateway/src/discovery/registry.ts` |
| **Circuit breaker** | A failing service is cut off so calls fail fast, then probed for recovery. | `gateway/src/circuitBreaker.ts` |
| **Orchestrated saga** | A booking spans three services; if a later step fails, the reservation is cancelled. | `gateway/src/saga/bookAppointmentSaga.ts` |

## Contents

- [Quick start](#quick-start)
- [Architecture](#architecture)
- [Book-appointment saga](#book-appointment-saga)
- [Circuit breaker](#circuit-breaker)
- [API](#api)
- [Tests](#tests)
- [Project layout](#project-layout)
- [Design decisions](#design-decisions)
- [Limitations](#limitations)

## Quick start

Requires **Node 20+**.

```bash
git clone https://github.com/NamanBharsakale/microsplit.git
cd microsplit
npm install
npm run start:all      # gateway :3000 + all three services
```

In a second terminal:

```bash
npm run demo           # happy path, then a compensating failure
```

For production builds, environment variables and a systemd example, see [SETUP.md](SETUP.md).

## Architecture

```mermaid
flowchart TD
    C([Client]) --> G
    G["Gateway :3000<br/>registry · circuit breakers · saga"]
    G -->|HTTP| P["patient-service :4001<br/>patients (in memory)"]
    G -->|HTTP| A["appointment-service :4002<br/>appointments (in memory)"]
    G -->|HTTP| N["notification-service :4003<br/>mocked send"]
```

Each service registers with the gateway on startup and re-announces on a timer, so a service restarted on a different port is picked up automatically.

## Book-appointment saga

The gateway is the orchestrator. It drives each step and runs the compensation if one fails.

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway
    participant A as Appointment
    participant P as Patient
    participant N as Notification

    C->>G: POST /book-appointment {patientId, slot}
    G->>A: 1. Reserve slot (pending)
    G->>P: 2. Does the patient exist?
    alt patient found
        G->>N: 3. Send notification
        alt notification sent
            G->>A: Confirm (confirmed)
            G-->>C: Booked
        else notification failed
            G->>A: Compensate (cancelled)
            G-->>C: Booking failed
        end
    else 404 or error
        G->>A: Compensate (cancelled)
        G-->>C: Booking failed
    end
```

The happy path ends with the appointment `confirmed`. A failed patient check or notification ends with it `cancelled`.

## Circuit breaker

The gateway keeps one breaker per service. It opens at **3 failures** and cools down for **5 seconds**.

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: failures reach 3
    Open --> HalfOpen: 5s cooldown elapsed
    HalfOpen --> Closed: probe succeeds
    HalfOpen --> Open: probe fails
```

| State | Behaviour |
|---|---|
| Closed | Calls pass through. |
| Open | Calls fail fast without reaching the service. |
| Half-open | One probe call is let through. |

Only a **5xx or a transport error** counts as a failure. A 404 is a valid answer (the service is up, it just has no such record), so it does not trip the breaker.

### Watch it trip and recover

```bash
# 1. Kill the patient service
lsof -ti:4001 | xargs kill -9

# 2. Call it through the gateway: the first 3 fail, then the breaker fails fast
for i in 1 2 3 4 5; do
  curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api/patient-service/patients/1
done
curl -s http://localhost:3000/breakers      # patient-service is "open"

# 3. Restart it on a different port and wait out the cooldown
PORT=4009 npm run patient &
sleep 6
curl -s http://localhost:3000/api/patient-service/patients/1   # 200, breaker closed
```

## API

All requests go through the gateway on `:3000`.

| Endpoint | Description |
|---|---|
| `POST /book-appointment` | Run the saga with `{ patientId, slot }` |
| `ALL /api/<service>/<path>` | Pass through to a registered service |
| `GET /services` | Current service registry |
| `GET /breakers` | Live circuit breaker states |

## Tests

```bash
npm test
```

Covers the circuit breaker state transitions and the saga: the happy path, plus compensation for a missing patient and for a failed notification.

## Project layout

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

## Design decisions

- **Registry inside the gateway** instead of Consul or etcd: the simplest thing that demonstrates discovery at this scale.
- **In-memory storage per service:** restarting a service clears its data. That is fine for a demo and keeps the ownership boundary clear.
- **Orchestration over choreography:** the flow is easier to read, and each compensation is explicit and visible.

## Limitations

- The registry and all service data live in memory and do not survive a restart.
- The gateway is a single point of failure, since it handles routing, discovery and orchestration.