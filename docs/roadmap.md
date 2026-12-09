# Roadmap

## Phase 1 — this release
Everything listed in the README: admin panel and roles, clients and IOs, campaigns with lifecycle and
approval, distribution, imports and suppression, calling/SDR workspace, QA and validation, client delivery
formats and batches, dashboards, reports, finance view, documents, audit, on-prem deployment and encrypted
offsite backup.

## Phase 2 — integrations
- Dialler / telephony integration: click-to-call, automatic recording reference and duration on each attempt.
- Email verification provider (bulk verification job) and email touch tracking for Email Marketing Executives.
- Active Directory / LDAP user sync through Keycloak user federation (joiners, movers, leavers).
- Delivery by SFTP or client API in addition to file download; scheduled batches.

## Phase 3 — client-facing and automation
- Client portal: clients see their campaign progress, download batches and post feedback themselves.
- Configurable rule engine for custom QA and validation checks per client.
- Invoicing export to the accounting system from reconciled campaigns.
- Forecasting: predicted completion date and agent capacity planning per campaign.

## Hardening backlog
- Row-level security policies in PostgreSQL as a second line behind API scopes.
- Prometheus metrics and Grafana dashboards for the server; alerting on backup age.
- Field-level encryption for direct-dial numbers at rest.
