# Roles and permissions

Generated from `packages/contracts/src/permissions.ts`. Admins can clone and edit roles in **Administration → Roles & permissions**; the API enforces every permission.

Scopes for scoped permissions: `own` (Own / assigned records), `team` (Own team), `campaign` (Own campaigns / clients), `global` (Everything).

## Permission catalogue

| Module | Key | Permission | Scoped |
|---|---|---|---|
| Administration | `admin.users.manage` | Manage users |  |
| Administration | `admin.roles.manage` | Manage roles and permissions |  |
| Administration | `admin.settings.manage` | Manage system settings and reference data |  |
| Administration | `audit.view` | View audit log |  |
| Dashboards | `dashboard.executive` | Executive dashboard |  |
| Dashboards | `dashboard.operations` | Operations dashboard |  |
| Clients | `clients.view` | View clients |  |
| Clients | `clients.manage` | Create and edit clients and insertion orders |  |
| Commercial | `commercial.view` | See CPL, budget and campaign value |  |
| Commercial | `commercial.edit` | Edit CPL, budget and commercial terms |  |
| Campaigns | `campaigns.view` | View campaigns | yes |
| Campaigns | `campaigns.create` | Create campaigns |  |
| Campaigns | `campaigns.edit` | Edit campaigns, specs, assets and questions |  |
| Campaigns | `campaigns.approve` | Approve, reject or cancel campaigns |  |
| Campaigns | `campaigns.golive` | Take campaigns live and complete them |  |
| Campaigns | `campaigns.pause` | Pause and resume campaigns |  |
| Documents | `documents.view` | View operational documents |  |
| Documents | `documents.manage` | Upload and version documents |  |
| Documents | `documents.sensitive` | Open contracts and SOWs |  |
| Delivery format | `delivery_schema.view` | View delivery formats |  |
| Delivery format | `delivery_schema.manage` | Build delivery formats and mappings |  |
| Distribution | `allocation.view` | View allocations |  |
| Distribution | `allocation.manage` | Allocate and reassign work |  |
| Distribution | `allocation.exception.request` | Request allocation over target |  |
| Distribution | `allocation.exception.approve` | Approve allocation over target |  |
| Leads | `leads.view` | View leads | yes |
| Leads | `leads.pii` | See unmasked email and phone |  |
| Leads | `leads.import` | Import and verify leads |  |
| Leads | `leads.work` | Work leads (calls, dispositions, answers) |  |
| Leads | `leads.export` | Export lead lists |  |
| Quality | `qa.review` | QA review |  |
| Quality | `validation.review` | Final validation |  |
| Delivery | `delivery.view` | View delivery batches |  |
| Delivery | `delivery.batch.create` | Create delivery batches |  |
| Delivery | `delivery.batch.release` | Release batches to clients |  |
| Delivery | `delivery.feedback` | Record client acceptance and rejection |  |
| Finance | `finance.view` | View financials | yes |
| Finance | `finance.manage` | Reconcile campaigns |  |
| Reports | `reports.view` | View reports |  |

## Default roles

### Super Administrator

Full access to every module and every employee record.

`admin.users.manage`, `admin.roles.manage`, `admin.settings.manage`, `audit.view`, `dashboard.executive`, `dashboard.operations`, `clients.view`, `clients.manage`, `commercial.view`, `commercial.edit`, `campaigns.view`, `campaigns.create`, `campaigns.edit`, `campaigns.approve`, `campaigns.golive`, `campaigns.pause`, `documents.view`, `documents.manage`, `documents.sensitive`, `delivery_schema.view`, `delivery_schema.manage`, `allocation.view`, `allocation.manage`, `allocation.exception.request`, `allocation.exception.approve`, `leads.view`, `leads.pii`, `leads.import`, `leads.work`, `leads.export`, `qa.review`, `validation.review`, `delivery.view`, `delivery.batch.create`, `delivery.batch.release`, `delivery.feedback`, `finance.view`, `finance.manage`, `reports.view`

### Management

Approves campaigns and exceptions; full visibility of operations and money.

`audit.view`, `dashboard.executive`, `dashboard.operations`, `clients.view`, `clients.manage`, `commercial.view`, `commercial.edit`, `campaigns.view`, `campaigns.create`, `campaigns.edit`, `campaigns.approve`, `campaigns.golive`, `campaigns.pause`, `documents.view`, `documents.manage`, `documents.sensitive`, `delivery_schema.view`, `allocation.view`, `allocation.manage`, `allocation.exception.approve`, `leads.view`, `leads.pii`, `leads.export`, `delivery.view`, `delivery.batch.create`, `delivery.batch.release`, `delivery.feedback`, `finance.view`, `finance.manage`, `reports.view`

### Sales Manager

Owns client relationships and commercial terms for their clients.

`dashboard.operations`, `clients.view`, `clients.manage`, `commercial.view`, `commercial.edit`, `campaigns.view` (campaign), `campaigns.create`, `documents.view`, `documents.manage`, `documents.sensitive`, `delivery_schema.view`, `leads.view` (campaign), `leads.pii`, `delivery.view`, `delivery.feedback`, `finance.view` (campaign), `reports.view`

### Account Manager

Sets up campaigns from SOWs and manages client feedback.

`dashboard.operations`, `clients.view`, `clients.manage`, `commercial.view`, `commercial.edit`, `campaigns.view` (campaign), `campaigns.create`, `campaigns.edit`, `documents.view`, `documents.manage`, `documents.sensitive`, `delivery_schema.view`, `leads.view` (campaign), `leads.pii`, `delivery.view`, `delivery.feedback`, `finance.view` (campaign), `reports.view`

### Campaign Manager

Configures and runs campaigns; builds delivery formats and batches.

`dashboard.operations`, `clients.view`, `commercial.view`, `campaigns.view` (campaign), `campaigns.create`, `campaigns.edit`, `campaigns.golive`, `campaigns.pause`, `documents.view`, `documents.manage`, `delivery_schema.view`, `delivery_schema.manage`, `allocation.view`, `allocation.manage`, `allocation.exception.request`, `leads.view` (campaign), `leads.pii`, `leads.import`, `leads.export`, `delivery.view`, `delivery.batch.create`, `delivery.feedback`, `reports.view`

### Operations Manager

Distributes work across teams and keeps campaigns on pace.

`dashboard.operations`, `clients.view`, `campaigns.view`, `campaigns.golive`, `campaigns.pause`, `documents.view`, `documents.manage`, `delivery_schema.view`, `allocation.view`, `allocation.manage`, `allocation.exception.request`, `leads.view`, `leads.pii`, `leads.import`, `reports.view`

### Team Leader

Splits team allocations between team members and tracks their progress.

`dashboard.operations`, `campaigns.view` (team), `documents.view`, `allocation.view`, `allocation.manage` (team), `leads.view` (team), `leads.pii`, `reports.view` (team)

### Database Executive

Builds audiences and imports data.

`campaigns.view` (own), `documents.view`, `leads.view` (own), `leads.pii`, `leads.work`, `leads.import`

### Email Marketing Executive

Runs email touches and verification.

`campaigns.view` (own), `documents.view`, `leads.view` (own), `leads.pii`, `leads.work`, `leads.import`

### Telemarketing Executive

Works the calling queue.

`campaigns.view` (own), `documents.view`, `leads.view` (own), `leads.pii`, `leads.work`

### SDR

Qualifies leads against campaign criteria.

`campaigns.view` (own), `documents.view`, `leads.view` (own), `leads.pii`, `leads.work`

### QA Analyst

Reviews submitted leads; cannot edit original submissions.

`campaigns.view`, `documents.view`, `delivery_schema.view`, `leads.view`, `leads.pii`, `qa.review`

### Data Validator

Final validation before delivery; separate from QA.

`campaigns.view`, `documents.view`, `delivery_schema.view`, `leads.view`, `leads.pii`, `validation.review`

### Finance

Revenue, reconciliation and invoicing.

`dashboard.executive`, `clients.view`, `commercial.view`, `campaigns.view`, `delivery.view`, `finance.view`, `finance.manage`, `reports.view`

### Read-Only Auditor

Reads everything, changes nothing; personal data masked.

`audit.view`, `dashboard.executive`, `clients.view`, `commercial.view`, `campaigns.view`, `documents.view`, `delivery_schema.view`, `allocation.view`, `leads.view`, `delivery.view`, `finance.view`, `reports.view`

