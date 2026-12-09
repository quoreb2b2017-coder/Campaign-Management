# API

Base path `/api/v1`. JSON in and out. Errors follow RFC 9457 (`application/problem+json`) with `type`, `title`,
`status`, `detail`, and `code` for machine handling (e.g. `PASSWORD_CHANGE_REQUIRED`, `VALIDATION_FAILED`).

**Auth:** the browser uses the HTTP-only `lm_session` cookie set by `POST /auth/login` (or the Keycloak
callback). Every POST/PUT/PATCH/DELETE must send `x-requested-with: leadsmatics`. Service integrations can
send a Keycloak access token as `Authorization: Bearer …`. Lists accept `page`, `pageSize`, `q` and return
`{ items, total, page, pageSize }`.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/login` · `POST /auth/logout` · `GET /auth/me` · `GET /auth/permissions` · `POST /auth/change-password` · `GET /auth/oidc/config` · `GET /auth/oidc/login` · `GET /auth/oidc/callback` |
| Admin | `GET/POST /admin/users` · `GET/PATCH /admin/users/:id` · `POST /admin/users/:id/reset-password` · `POST /admin/users/:id/unlock` · `GET /admin/directory` · `GET /admin/permissions` · `GET/POST /admin/roles` · `GET/DELETE /admin/roles/:id` · `PUT /admin/roles/:id/permissions` · `GET/POST /admin/departments` · `GET/POST /admin/teams` · `PATCH /admin/teams/:id` · `GET/PUT /admin/settings` · `GET /admin/audit` · `GET /admin/audit/verify` · `GET /admin/system` |
| Clients | `GET/POST /clients` · `GET /clients/options` · `GET/PATCH /clients/:id` · `POST /clients/:id/insertion-orders` |
| Campaigns | `GET/POST /campaigns` · `GET/PATCH /campaigns/:id` · `POST /campaigns/:id/actions/:action` (submit, approve, reject, go_live, pause, resume, complete, reconcile, archive, cancel) · `POST /campaigns/:id/clone` · `GET/POST /campaigns/:id/spec` · `POST /campaigns/:id/spec/acknowledge` · `GET /campaigns/:id/events` · `PUT /campaigns/:id/delivery-schema` · assets `GET/POST /campaigns/:id/assets`, `PATCH/DELETE …/assets/:assetId` · questions `GET/POST /campaigns/:id/questions`, `PATCH/DELETE …/questions/:qid` |
| Distribution | `GET /distribution/overview` · `GET /campaigns/:id/allocations` · `POST /campaigns/:id/allocations/preview` · `POST /campaigns/:id/allocations` · `PATCH /allocations/:id` · `POST /campaigns/:id/allocation-exceptions` · `GET /allocation-exceptions` · `POST /allocation-exceptions/:id/decide` · `POST /campaigns/:id/assign` · `POST /campaigns/:id/reassign` |
| Audience & leads | `GET /leads` · `GET /leads/stage-counts` · `GET /leads/:id` · `POST /leads/:id/transition` · `POST /imports/preview` · `POST /campaigns/:id/imports` · `GET /imports` · `GET /imports/:id` · `POST /campaigns/:id/leads/verify` · `GET/POST /suppressions` · `POST /suppressions/import` · `DELETE /suppressions/:id` |
| Work queues | `GET /calling/queue` · `GET /calling/stats` · `POST /leads/:id/calls` · `POST /leads/:id/submit` · `GET /qa/queue` · `POST /leads/:id/qa` · `GET /validation/queue` · `GET /leads/:id/validation-checks` · `POST /leads/:id/validation` |
| Delivery | `GET /fields` · `GET/POST /delivery-schemas` · `GET /delivery-schemas/:id` · `POST /delivery-schemas/:id/versions` · `POST /delivery-schema-versions/:vid/activate` · `GET /delivery-schema-versions/:vid/sample` · `GET /delivery/eligibility` · `GET/POST /delivery/batches` · `GET /delivery/batches/:id` · `POST /delivery/batches/:id/release` · `POST /delivery/batches/:id/void` · `GET /delivery/batches/:id/file` · `POST /delivery/batches/:id/feedback` |
| Documents | `GET/POST /documents` · `GET /documents/:id` · `POST /documents/:id/versions` · `POST /documents/:id/versions/:v/approve` · `GET /documents/:id/versions/:v/download` |
| Insights | `GET /health` · `GET /dashboard/summary` · `GET /reports/productivity` · `GET /reports/quality` · `GET /finance/campaigns` · `GET /search` · `GET /notifications` · `POST /notifications/:id/read` · `POST /notifications/read-all` |

Request bodies are validated by the zod schemas in `packages/contracts/src/schemas.ts` — that file is the
reference for every field. `apps/api/src/scripts/e2e.ts` shows each call in a working sequence.
