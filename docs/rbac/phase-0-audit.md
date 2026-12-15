# Phase 0 — Role and permission audit

Audited 15 Dec 2026 against the current source (after the campaign-management redesign) and the **sandbox test database**.
No production database was reachable from this workspace, so every "database" finding below describes the sandbox; the
production checks in section 7 must be run on the real server before any upgrade.

## 1. What exists and works

| Area | Status |
|---|---|
| Permission catalogue | 58 keys in `packages/contracts/src/permissions.ts`, grouped by module, with `scoped` flags on `campaigns.view`, `leads.view`, `finance.view`, `data_intelligence.view` |
| Default roles | 17 system roles (`super_admin` … `auditor`, incl. `database_manager`, `qc_manager`) |
| Enforcement | Global `AuthGuard` (session or Keycloak bearer, CSRF header, deactivation and session revocation checked on **every** request) + `PermissionsGuard` (`@RequirePermissions`) |
| Effective permissions | `mergeGrants`: union of all roles, widest scope wins |
| Record scope | `campaignScopeSql`, `leadScopeSql`, `projectScopeSql` (own / team / campaign / global) used in lists and `loadCampaign`/`loadLead`/`loadProject`, so knowing an id is not enough |
| Masking | `maskCommercial` (CPL, budget…), `maskEmail`/`maskPhone` (`leads.pii`), DICE `maskValues` |
| Separation of duties already enforced | agent cannot QA own lead; validator ≠ agent ≠ last QA reviewer; validation re-runs DNC/suppression; allocation exceptions need a second person; DNC deactivation needs a second person; campaign approval four-eyes (partial — see gaps); calls and delivery screen DNC (fail closed) |
| Admin | users (create, edit, roles, teams, deactivate, reset password, unlock), roles (create/clone, permission matrix with scopes, system roles undeletable, Super Admin lock-out guard), teams (create/edit), departments (list/create), settings, hash-chained audit log |
| Sync | `db:sync-roles` creates missing default roles and adds grants for listed new permission prefixes only; custom roles and non-system roles are left alone |

## 2. Roles: source vs requirement

| Required role | In source | Finding |
|---|---|---|
| super_admin, management, sales_manager, account_manager, campaign_manager, operations_manager, team_leader, database_manager, database_executive, email_executive, telemarketing_executive, sdr, qa_analyst, qc_manager, data_validator, finance, auditor | yes | definitions exist; several scopes and grants need correction (section 4) |
| **qa_manager** | **no** | lead-QA department has no manager role, no assignment, no reviewer workload view |
| **data_qc_analyst** | **no** | data QC is done by `qa_analyst` (it holds `data_intelligence.qc.review`) — lead QA and data QC are mixed |

Sandbox database: every default role exists in both tenants with source-default grants; 27 users, all active, 14 with
no department, none without a role. (Production may differ — see section 7.)

## 3. Missing functionality

**Users and organisation**
- No designation field; no "revoke sessions" action (only implicit on deactivate/role change); no per-user activity view; effective permissions not shown.
- **Privilege escalation**: a holder of `admin.users.manage` can change **their own** roles and can assign any role except Super Administrator, including roles with permissions they do not hold.
- No conflict detection for risky role combinations (e.g. calling + QA, QA + validation, data upload + data QC approval).
- Role changes replace `user_roles` / `team_members` rows; the audit entry records the new values only, not the previous ones.
- No "Administration & IT" department; roles have no department; teams have no active/inactive state; no campaign-access assignment other than the four manager fields on a campaign.
- Invitations: no email infrastructure exists; onboarding uses a temporary password with a forced change on first sign-in.

**Scope**
- `clients.view` is unscoped: Sales and Account Managers see **every** advertiser (spec: assigned clients). `GET /clients/options` and global search ignore client scope.
- `qa_analyst`, `data_validator`, `qc_manager` and `operations_manager` hold **global** `campaigns.view`/`leads.view`: a QA analyst sees every campaign (spec: assigned QA queue / campaigns).
- `GET /admin/teams` (all teams and members), `GET /admin/roles` (all roles with user counts) and `GET /admin/directory` need only a session — a team leader or agent can list other teams.
- Web: route access is not checked; a user who types `/admin/users` gets the page shell and API errors. (The API still refuses — frontend hiding only.)

**QA, data QC, validation**
- No QA assignment or reassignment, reviewer workload, turnaround or reviewer performance; escalated (`on_hold`) leads can be decided by the reviewer who escalated them.
- Validation separation checks only the **last** QA reviewer, not every reviewer of the lead.
- Data QC has **no separation of duties**: the person who uploaded or processed a project can approve its records; a correction can be approved by the person who proposed it; enrichment values can be approved by the person who requested or typed them.
- No data-QC assignment (projects to QC analysts).
- Campaign four-eyes applies only when the approver is both creator **and** owner; a creator who is not the owner can approve their own campaign.

**Sync**
- `syncDefaultRoles` re-adds every missing grant under the "new" prefixes (`data_intelligence.`, `dnc.`, `campaigns.catalogue.`) on **every** run — if an administrator deliberately removed such a grant, the next sync puts it back. Scope or grant changes to existing roles are never reported.

**Dashboards**
- One dashboard: management KPIs (`campaigns.view`) plus "My day" for `leads.work`. QA, validation, data QC, database, team-leader, finance and auditor users get no workspace of their own. `dashboard.executive`/`dashboard.operations` are checked only in the web app.

**Unused permission**
- `finance.manage` guards only the campaign *reconcile* action — correct, but documented nowhere.

## 4. Proposed role and scope corrections

| Role | Current (source) | Proposed default |
|---|---|---|
| sales_manager, account_manager | `clients.view` global | `clients.view` **campaign** (clients they manage, created, or run campaigns for) |
| campaign_manager | `clients.view` global | `clients.view` campaign |
| operations_manager | `campaigns.view`, `leads.view`, `data_intelligence.view` global | campaign scope; + `teams.manage` |
| qa_analyst | global campaigns/leads; holds data-QC rights | campaign scope (assigned campaigns); **no** data-QC rights |
| **qa_manager** (new) | — | lead QA + `qa.assign`, `qa.reports.view`, campaign scope |
| **data_qc_analyst** (new) | — | `data_intelligence.view` own (own + assigned projects), `qc.review` |
| qc_manager | global; holds lead `qa.review` | campaign scope, no lead QA; + `data_intelligence.qc.assign` |
| data_validator | global campaigns/leads | campaign scope (assigned campaigns) |
| database_manager | `data_intelligence.view` global | campaign scope; + `data_intelligence.qc.assign` |

"Campaign" scope will also include campaigns a user is **assigned to** (new campaign access assignment), which is how
QA analysts, validators and executives get their assigned campaigns.

## 5. New permissions (only where a workflow needs them)

| Key | Why an existing key is not enough |
|---|---|
| `qa.assign` | assign/reassign QA work and see reviewer workload; reviewers must not reassign each other |
| `qa.reports.view` | QA reviewer performance and rejection trends without general operational reports |
| `data_intelligence.qc.assign` | assign data-QC reviewers to projects without approval rights |
| `teams.manage` | Operations can manage teams and members without full user administration |

Not added (existing keys already cover them): separate approve/reject/rework/escalate keys (one decision endpoint,
reason rules enforced), `validation.*` sub-keys, `work.assign`/`work.reassign` (`allocation.manage`), `teams.view`
(team membership itself scopes the list).

## 6. Plan

Phase 1 roles/permissions/sync ledger · Phase 2 users, departments, teams, campaign access, escalation guards ·
Phase 3–5 QA/QC/validation assignment and separation of duties, role workspaces, route guard, scope hardening, access
review · Phase 6 role-based integration suite, regression, docs, production synchronisation plan.

## 7. Production checks to run before upgrading (not possible from here)

```sql
-- roles present per tenant and their holders
select t.name, r.key, r.is_system, count(ur.user_id) holders from roles r join tenants t on t.id = r.tenant_id
  left join user_roles ur on ur.role_id = r.id group by 1,2,3 order by 1,2;
-- users with no role, no department, or inactive
select email, is_active, department_id is null no_dept, not exists(select 1 from user_roles ur where ur.user_id = u.id) no_role from users u;
-- grants that differ from source defaults: run `node packages/db/dist/sync-roles.js --report` (added in Phase 1; read-only)
```
