# Production synchronisation plan (requires explicit approval before running)

Nothing in this release has been run against production. The steps below were rehearsed on the sandbox database:
first as an **upgrade of an existing database** (migrations applied on top of live data, then sync), then on a fresh
database with all test suites.

## 1. Before the change window

```bash
cd /opt/leadsmatics
deploy/backup/backup.sh full                                        # restore point
```

Run the read-only checks (as the database owner):

```sql
select t.name tenant, r.key, r.is_system, count(ur.user_id) holders
from roles r join tenants t on t.id = r.tenant_id left join user_roles ur on ur.role_id = r.id
group by 1, 2, 3 order by 1, 2;                                      -- roles present and in use
select email, is_active, department_id is null as no_department,
       not exists (select 1 from user_roles ur where ur.user_id = u.id) as no_role
from users u order by is_active desc, email;                         -- unassigned or inactive users
select key, count(*) from roles group by key having count(*) > 1;   -- mismatched / duplicated role keys
```

## 2. Upgrade

```bash
docker compose --env-file .env build
docker compose --env-file .env run --rm migrate                      # 0008 and 0009: additive
docker compose --env-file .env run --rm sync-roles node /app/packages/db/dist/sync-roles.js --report   # read-only
docker compose --env-file .env run --rm sync-roles                   # creates qa_manager, data_qc_analyst; adds 4 new permissions once
docker compose --env-file .env up -d
```

What sync does on an existing tenant (sandbox output, abridged):

```
super_admin: 2 grant(s) (teams.manage, data_intelligence.qc.assign); management: 1 grant(s) (qa.reports.view);
operations_manager: 2 grant(s); database_manager: 1; role qa_manager; role data_qc_analyst; qc_manager: 1; auditor: 1
  qa_analyst differs from the default — scope differs: campaigns.view: global (default campaign), leads.view: global (default campaign)
                                         | extra grants: data_intelligence.view:global, data_intelligence.qc.review:global
  qc_manager differs from the default — scope differs: campaigns.view, reports.view, data_intelligence.view (default campaign)
                                         | extra grants: leads.view:global, qa.review:global
  data_validator, operations_manager, database_manager, sales/account/campaign managers — scope differences (default campaign)
```

Sync **never narrows a scope or removes a grant**. Existing users therefore keep working exactly as before after the
upgrade; nobody loses access in the change window.

## 3. Applying the new defaults (separately approved, role by role)

For each role reported as differing: open **Administration → Roles & permissions → role → Load default grants**,
read the review dialog (added / removed / scope changes, number of holders) and save. Before tightening QA, validation
and data-QC roles, assign their people first so their queues are not emptied:

1. Campaign **Team & access** tab: add QA Analysts/Managers (QA) and Data Validators (validation) to every live campaign.
2. Data project **QC reviewers** tab: add Data QC Analysts and QC Managers.
3. Move people who do data QC today under `qa_analyst` to the new `data_qc_analyst` role; give QA leads `qa_manager`.
4. Then load defaults for `qa_analyst`, `qc_manager`, `data_validator`, `operations_manager`, `database_manager`,
   `sales_manager`, `account_manager`, `campaign_manager`.

Every change is audited (`role.permissions_update` with before/after). Do not create test users in production; the
RBAC suite runs only against a test database.

## 4. Rollback

* Role or scope change: load the previous grants from the audit entry's "before" list and save, or re-run step 3 in
  reverse. No data is lost.
* Code: redeploy the previous image. The previous release ignores the new tables and columns (all nullable/defaulted).
* Database: migrations are forward-only; if a full return is needed, restore the backup taken in step 1
  (see backup-and-restore.md). The new tables can stay in place harmlessly.
