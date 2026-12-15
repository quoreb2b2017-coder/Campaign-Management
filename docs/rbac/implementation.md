# Role-based access control — implementation report (Phases 1–6)

Covers deliverables 2–13 of the RBAC brief. The audit is in [phase-0-audit.md](phase-0-audit.md); the upgrade plan is
in [production-sync-plan.md](production-sync-plan.md); the generated role and permission reference is
[../roles-and-permissions.md](../roles-and-permissions.md). Everything below describes code that exists and is tested.

## 1. Roles: existing versus added

| Department | Roles | Change |
|---|---|---|
| Management | `management` | + `qa.reports.view` |
| Sales & Business Development | `sales_manager` | advertisers now **campaign**-scoped (own clients) |
| Account Management | `account_manager` | advertisers campaign-scoped |
| Campaign Operations | `campaign_manager`, `operations_manager` | Ops: campaign scope (was global), + `teams.manage`, `qa.reports.view`, `delivery.view` |
| Database & Audience Development | `database_manager`, `database_executive` | DB Manager: Data Intelligence campaign scope (was global), + `qc.assign`, `qc.review` |
| Email Marketing / Telemarketing / SDR | `email_executive`, `telemarketing_executive`, `team_leader`, `sdr` | unchanged grants |
| Quality Assurance | `qa_manager` **(new)**, `qa_analyst`, `data_qc_analyst` **(new)**, `qc_manager` | QA Analyst: campaign scope, **no data-QC rights**; QC Manager: campaign scope, **no lead QA**, + `qc.assign` |
| Data Validation | `data_validator` | campaign scope (assigned campaigns) |
| Reporting & Finance | `finance`, `auditor` | Auditor + `qa.reports.view` |
| Administration & IT | `super_admin` | + `teams.manage`, `data_intelligence.qc.assign`; still no calling, QA or validation rights |

No duplicate roles were created. Every role now carries a department, a plain-language data scope and its
restrictions (`RoleDef` in contracts), shown in the matrix.

**New permissions (4):** `teams.manage`, `qa.assign`, `qa.reports.view`, `data_intelligence.qc.assign`.
`clients.view` became scoped; `allocation.manage` and `reports.view` are now marked scoped (they already behaved so).
Permissions carry `sensitive` and `approval` flags for the matrix and access reviews. Proposed keys not added, and why:
separate QA approve/reject/rework/escalate and validation sub-keys (one decision endpoint with reason rules already
covers them), `work.assign`/`work.reassign` (`allocation.manage`), `teams.view` (membership scopes the list).

## 2. Scope matrix (enforced in SQL)

| Data | own | team | campaign | global |
|---|---|---|---|---|
| Campaigns (`campaigns.view`) | allocated to me or with my leads | allocated to my teams / team members | I own/manage it, I manage its advertiser, or **I am assigned on its Team tab** | tenant |
| Leads (`leads.view`) | assigned to me | assigned to my team members | in campaigns of my campaign scope | tenant |
| Advertisers (`clients.view`) | I manage or created | same as own | + advertisers of campaigns in my scope | tenant |
| End clients | brands of visible advertisers or campaigns | — | — | all brands |
| Data projects (`data_intelligence.view`) | I created or **I am assigned to QC** | — | + projects of campaigns in scope | tenant |
| Teams list | — | teams I belong to or lead | — | all (with `teams.manage` / `admin.users.manage`) |

## 3. Workflows

**Lead QA.** Agent submits → QA queue (campaign scope). Reviewers see the shared queue plus leads assigned to them;
QA Managers (`qa.assign`) assign/reassign (`POST /qa/assign`) only to reviewers who can see the lead and did not submit
it, see workload/turnaround (`GET /qa/workload`) and resolve escalations (`on_hold`) they did not raise. Decisions:
approve (→ validation), rework (back to the agent, original version kept), reject (reason required), escalate. Each
decision is a new `qa_reviews` row with reviewer, version and checklist; nothing is overwritten.

**Final validation.** Validators work QA-approved leads of their assigned campaigns; never the agent or anyone who
reviewed the lead in QA; checks re-screen DNC and suppression; only approved leads become delivery-eligible; batch
release is a separate permission validators do not have.

**Data QC (DICE).** Database staff import and process → the Database/QC Manager assigns Data QC Analysts and QC
Managers to the project (`data_project_members`; processors cannot be assigned) → analysts review, propose corrections,
request correction or escalate → QC Managers approve/reject records and enrichment, accept corrections and promote.
Anyone who uploaded or processed the project's data, proposed the correction or entered/requested the enrichment value
is refused (`SEPARATION_OF_DUTIES`). Approval re-runs DNC/suppression screening; blocks cannot be overridden.

## 4. User onboarding and assignment

Administration → Users → **Add user**: name, work email, employee code, designation, department, roles (grouped by
department, with each role's scope), teams, temporary password (shown once; change forced at first sign-in; there is
no email infrastructure for invitations). The user page shows **effective access** (each permission, its scope and the
roles it comes from), conflicts, teams, campaign and data-QC assignments, managed campaigns and the activity/audit
trail, with reset password, unlock, sign out everywhere, deactivate/reactivate and access review. Campaign access is
assigned on the campaign's **Team & access** tab (QA, validation, database, email, calling, SDR, general); the person's
permissions must match the function. Departments, Teams (leader, members, active flag, campaigns, 7-day production)
and **Access review** (sensitive/approval rights, conflicts, dormant accounts, last review; 90-day cycle) have their own
pages.

## 5. Database changes

* `0008_rbac_foundation.sql` (generated): new tables `campaign_members`, `data_project_members`, `access_reviews`,
  `role_sync_ledger`; nullable columns `users.designation`, `roles.department_id`, `clients.created_by`,
  `leads.qa_assignee_id`; `teams.is_active` (default true). Additive only.
* `0009_rbac_foundation_sql.sql` (custom): partial unique indexes (one active assignment per person/function), check
  constraints, the twelfth department, department of each default role, and the ledger backfill (every existing
  default-role grant counts as applied). Assignments are ended with `removed_at`, never deleted.
* Historic migrations 0000–0007 are byte-identical to the previous release.

## 6. Frontend

Route guard (pages outside the role show "not part of your role"; the API still decides), new menu entries
(Departments, Access review; QA visible to `qa.assign`/`qa.reports.view`), role list with department/scope/sensitive/
approval/conflict columns, full **permission matrix** and **compare roles**, role editor with department, "differs from
default", **Load default grants** and a **review-before-save** diff showing affected holders, user access page, team
and department pages, campaign Team tab, QA manager views (unassigned, escalations, reviewers) with bulk assignment,
QC reviewers tab on data projects, Settings toggle for data-QC separation, and a **role workspace** on the dashboard
(QA, QA management, validation, data projects, my team today, finance, administration, audit — counted live).

## 7. Tests (run 15 Dec 2026, fresh database, logs in `docs/test-results/`)

| Suite | Result |
|---|---|
| Business rules | 52 / 52 |
| End-to-end workflow | 69 / 69 (one new check; QA and validator are now assigned to the campaign before working it) |
| Campaign catalogue acceptance | 54 / 54 |
| DICE | 148 / 148 (Database Manager and data-QC staff are now assigned to projects; a Data QC Analyst replaces the lead QA Analyst in data QC) |
| **RBAC** (`npm run rbac-tests -w @leadsmatics/api`) | **87 / 87** — one account per default role; administration, escalation guards, scope own/team/campaign/global, multi-role aggregation, QA assignment/escalation/rework/reasons, validation independence and delivery eligibility, data-QC separation (incl. a person holding both Database Manager and QC Manager), DNC vault access, sync ledger, workspace blocks |

The RBAC suite inserts its QA-stage lead fixtures directly (contacts, leads, frozen version) so QA and validation rules
can be tested without repeating the calling workflow, which `e2e` covers end to end.

## 8. Known limits

* No invitation e-mails (temporary password + forced change instead).
* Validation work is shared within assigned campaigns; there is no per-lead validator assignment.
* The productivity report keeps its previous scope rule (global only when both reports and leads are global; otherwise
  the caller's team members).
* Existing installations keep their current scopes until an administrator applies the new defaults (see the sync plan).
