# Kitchnlive POS — Stage 3G.1 Restaurant Operations Readiness Audit

**Date:** 10 November 2026  
**Scope:** Source and safe automated-test audit only. No production records, schema, API contract, or application behaviour were changed.

## Assessment

**Status: NOT READY for unsupervised daily production operation.** The core POS workflow is substantially implemented and its pricing, lifecycle, realtime-cache, and frontend checks pass. However, a confirmed concurrent-settlement table-release defect and unverified real-hardware/network-recovery workflows must be resolved or accepted before relying on it for daily service.

It is **conditionally suitable for supervised local development and controlled operational pilot testing** after the critical workflow verification listed below.

## Evidence basis

| Evidence type | Performed in this stage | Not established by this audit |
| --- | --- | --- |
| Source review | Frontend hooks/components, NestJS controllers/services, Prisma transaction paths, Socket.IO branch rooms, and existing tests. | Live multi-terminal, printer, payment-terminal, or outage behaviour. |
| Backend checks | Typecheck and two focused unit suites. | Database-backed/e2e workflow suites were not run because this audit must not create or alter restaurant records. |
| Frontend checks | Typecheck, all 118 Node frontend tests, lint, and production build. | Browser interaction, authenticated staff permissions, and physical touchscreen layout. |

## Workflow trace

| Workflow | Frontend entry | Backend / state transition | Permission and isolation | Existing automated evidence / error behaviour |
| --- | --- | --- | --- | --- |
| 1. Staff login and branch choice | `app/login/page.tsx`, `useLogin`; `BranchProvider` calls `/branches` and stores only the selected branch id locally. | `POST /auth/login`; subsequent branch-scoped APIs use the selected `branchId`. | Session cookie plus server-side branch access on operational endpoints. | Login hook clears prior non-auth cache. No authenticated browser login was run in this stage. |
| 2. Floor and table selection | `/scene-preview`, `/tables`, `useFloors`. | `GET /tables/floors?branchId=…`; records are filtered by branch/floor. | Table routes use table permissions and branch access. | Frontend tests cover selection, removed selected table, active-floor filtering, negative coordinates and management context. |
| 3. Dine-in order | `/pos`, `useCreateOrder`. | `POST /orders?branchId=…`; order/item/KOT creation is transactional and emits `order.created`. | `orders.create` plus `BranchAccessService.assertAccess`. | Payload tests ensure prices are not client supplied; no live create-order scenario run. |
| 4. Add another round | POS existing-order path, `useAddOrderItems`. | `POST /orders/:id/items`; validates branch menu/modifiers, rejects paid/non-open orders, creates items/KOTs in a transaction, then emits `order.updated`. | `orders.edit` and branch access. | Source validates invalid menu/modifiers and paid/open state; realtime keys test order refresh mapping. |
| 5. Send orders to kitchen | Order creation/add-items generates KOTs; checkout panel offers explicit KOT printing. | `generateKots` within the order transaction; KDS has ticket/status endpoints and branch-room events. | `orders.create` to create/print order KOTs; `kds.manage` to operate KDS. | KOT state-machine unit tests pass. Physical printer/KDS delivery was not exercised. |
| 6. Kitchen status updates | `/kds` through KDS hooks/components. | `PATCH /kds/tickets/:id/status`; `OrdersService.updateKotStatus` enforces state transitions and emits KOT updates. | `kds.manage`, branch access. | 10 kitchen-transition tests pass; live KDS terminal flow untested. |
| 7. View/modify active orders | POS/tables bill dialog, `useOpenOrders*`, `useUpdateOrder*`. | Branch-scoped order reads and edits; service rejects paid orders, payment-bearing orders where appropriate, and kitchen-started item edits. | `orders.create` to read relevant open orders, `orders.edit` for changes, branch access. | Realtime query-key tests cover refresh of per-table orders and KDS. |
| 8. Billing and payment | `CheckoutPanel` in POS and table bill dialog, `useCheckoutOrder`. | `POST /orders/:id/checkout`; server recomputes bill, validates settlement, records payment(s), deducts inventory, writes PAID state/fiscal record in a transaction, then emits updates. | `bills.print`, branch access; discount elevation is checked separately. | 34 settlement/pricing tests pass. Client reuses an idempotency request id for a retry; server replays matching request ids and conditionally updates only OPEN orders. |
| 9. Split payments, discounts, tips | Checkout payment plan / optional adjustment panels. | Checkout validates method/tendering/short-payment rules and locks bill figures once the first payment is made. | `bills.print`; discounts require `discounts.apply`, caps/reasons and elevated override are enforced server-side. | Settlement tests cover mixed payments, cash change, partial settlement, gift cards and discount caps. No live split-settlement E2E was run. |
| 10. Receipt printing | Completed checkout actions and bill-print actions. | Receipt/KOT controller routes and printer transport services; KOT print claim prevents accidental duplicate initial print and releases claim after transport failure. | `bills.print` / KDS permissions and branch access. | Receipt/ESC-POS unit tests exist; no real printer, drawer, paper, or Windows spooler was tested. |
| 11. Cancel order | `CancelOrderDialog`, `useCancelOrder`. | `POST /orders/:id/cancel`; conditional OPEN → CANCELLED transaction cancels live KOT/KOT items, writes audit data, then sends table/order/KOT events. | `orders.cancel`, branch access. | Server rejects paid/part-paid orders, served work, and requires confirmation for started kitchen work. KOT transition tests pass; cancellation against an actual DB order was not run. |
| 12. Automatic table release | Mutations invalidate floor/order caches; table screens receive Socket.IO updates with timed query fallback. | `releaseTableIfIdle` counts other OPEN orders in the same transaction and sets AVAILABLE only when none exist. | Table state remains branch scoped. | Correct single-order/serial behaviour is represented in source. A multi-order concurrent settlement race is a confirmed defect below. |

## Confirmed defects

| Severity | Finding and evidence | Operational impact | Recommended correction |
| --- | --- | --- | --- |
| **High** | **Concurrent final settlement of two different OPEN orders for the same table can leave that table OCCUPIED.** In `OrdersService.checkout`, `releaseTableIfIdle(tx, tableId, orderId)` runs before the current order is atomically changed to PAID. If two checkout transactions for separate orders at the same table overlap, each count can see the other order still OPEN; both skip release, then both commit PAID. No later release occurs. | The table can remain unavailable after all bills are settled, causing staff workarounds and inaccurate floor state. It does not create a duplicate payment, but blocks normal table turnover. | **Stage 3G.2:** make table release conditional after the order’s terminal transition, with a concurrency-safe locking/conditional update strategy; add database-backed concurrent-two-order regression coverage. |

No other defects are marked confirmed. The remaining items below are risks, limitations, or unverified workflows—not evidence of failure.

## High-risk unverified workflows and limitations

| Severity | Item | Evidence and consequence |
| --- | --- | --- |
| **High** | No offline terminal mutation queue or local outbox. | LAN terminals use HTTP to the Windows backend/PostgreSQL host. Socket reconnect invalidates queries, but mutations are not stored and replayed locally. A terminal/backend/network outage prevents creation, order edits, KDS updates, and settlement until connectivity returns; a user must interpret any ambiguous failure using existing idempotency/error feedback. Local hosting is not independent offline operation for terminals. |
| **High** | End-to-end financial lifecycle is not executed in this audit. | Unit tests prove pricing/settlement functions, but no isolated DB scenario created, split-settled, cancelled, and refreshed an order. Existing backend e2e suites exist but were not safe to run against operational data under this scope. |
| **High** | Multi-terminal operational synchronization is not browser-verified. | Source uses one branch-authorized Socket.IO room and query invalidation; `useFloors` has a 10-second refresh fallback. Two authenticated terminal contexts, a disconnect, and recovery were not available/executed here. |
| **Medium** | Physical printing is unverified. | Transport/receipt code and tests exist, but printer reachability, Windows driver/spooler behavior, cash-drawer behavior, paper handling, and error recovery require hardware acceptance testing. |
| **Medium** | Kitchen delivery is not hardware/terminal verified. | KOT generation and state machine are coded and tested, but ticket visibility on a real KDS, printer routing, and reconnection were not observed. |
| **Medium** | Permission enforcement is code-evidenced but not exhaustively HTTP-tested for every order/payment route in this stage. | Controllers consistently apply `@Auth(...)` and branch access; focused order endpoints were not run with a matrix of restricted authenticated roles. |
| **Low** | Web lint has four pre-existing warnings. | No lint errors. Warnings are unused scene imports/values and an unnecessary dependency in scene-preview components; they do not establish an operational defect. |

## Risk controls confirmed in code

- Branch access is checked server-side before the reviewed order/KDS routes; Socket.IO authenticates before joining a branch room.
- The server calculates totals, taxes, discounts, tips, and payment settlement; client prices are not trusted.
- Checkout has client duplicate-submit disablement and retry-stable request ids; the service has request-id replay plus an OPEN-state concurrency guard for duplicate checkout of one order.
- Cancellation rejects paid/part-paid orders, served kitchen work, and requires an explicit confirmation when cooking has begun.
- KOT state transitions are constrained; terminal states cannot transition again.
- A table is intentionally not released while another OPEN order remains, supporting separate rounds/QR orders on one table.
- Realtime events invalidate order, floor, KDS, and dashboard query families; reconnect triggers a broad refetch. The floor query has a 10-second fallback refresh.

## Automated coverage reviewed

**Executed in this stage**

- Backend: typecheck; `order-lifecycle.spec.ts` and `settlement.spec.ts` — **44 passing tests**.
- Frontend: full Node suite — **118 passing tests**. It includes checkout layout/payment-plan, operation-sync invalidation, table status/realtime keys, KOT station persistence, POS draft/idempotency-flow logic, scene/table management, and floor-plan geometry tests.
- Frontend typecheck, lint, and production build all passed.

**Present but not executed**

- Backend database/e2e tests such as order lifecycle/flow, discount guards, and permission tests. They need an isolated explicitly approved test database/fixtures.
- Browser and hardware acceptance scenarios.

## Local-first architecture assessment

The reviewed system can run with a native local PostgreSQL database and a locally hosted NestJS backend. Multiple LAN terminals can target the same host; Socket.IO branch rooms plus TanStack Query invalidation and 10-second floor refresh are designed to synchronize them.

It does **not** currently provide offline-first terminal operation: clients depend on the backend/API to write orders and payments, with no durable terminal-side operation queue or conflict resolution. On a temporary outage, read data can become stale; the UI’s confirmed-data/stale-data treatment avoids silently reporting zero tables, but operations cannot safely continue until connectivity returns. Backups, Windows service supervision, firewall/LAN binding, printer discovery, and disaster-recovery runbooks remain deployment/operations work, not verified application capabilities.

## Recommended next stages

1. **Stage 3G.2 — Table-release concurrency repair (highest priority).** Reproduce the two-open-orders/same-table concurrent settlement case on an isolated database, make release atomic after terminal order transition, and add a DB-backed regression test. Acceptance: both orders PAID and table AVAILABLE only when no OPEN order remains.
2. **Stage 3G.3 — Isolated operational lifecycle and authorization E2E.** Use a disposable database/fixtures to test dine-in creation, add round, KDS status, partial/split settlement, cancellation guards, final release, duplicate checkout/idempotency, and role/branch denial. Acceptance: no real records changed and expected HTTP/state transitions asserted.
3. **Stage 3G.4 — Local deployment and resilience acceptance.** Two authenticated LAN terminals plus KDS/printer hardware; test Socket.IO disconnect/reconnect, 10-second fallback, backend restart, ambiguous checkout retry, receipts/KOTs, and documented operator recovery. Decide separately whether offline queueing is required before production rollout.

## Validation results

| Command | Result |
| --- | --- |
| `pnpm --filter @nodedr-restaurant/backend typecheck` | PASS — exit 0 |
| `pnpm --filter @nodedr-restaurant/backend test -- --runInBand src/modules/orders/order-lifecycle.spec.ts src/modules/orders/settlement.spec.ts` | PASS — exit 0, 2 suites / 44 tests |
| `pnpm --filter web typecheck` | PASS — exit 0 |
| `pnpm --filter web test` | PASS — exit 0, 118 tests |
| `pnpm --filter web lint` | PASS — exit 0, 0 errors / 4 warnings |
| `pnpm --filter web build` | PASS — exit 0; generated 50 routes including `/kds`, `/pos`, `/tables`, and `/scene-preview` |

## Audit limitations

This report does not claim browser, touchscreen, printer, payment-terminal, multi-terminal, or live database workflows passed. Those require isolated fixtures and/or real local hardware. No application code was changed as part of Stage 3G.1.
