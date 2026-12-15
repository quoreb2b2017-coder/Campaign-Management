import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthGuard, PermissionsGuard } from './common/auth';
import { DbModule } from './common/db';
import { ProblemFilter } from './common/http';
import { JobsService, StorageService } from './common/services';
import { AdminModule } from './modules/admin';
import { AuthModule } from './modules/auth';
import { CampaignsModule } from './modules/campaigns';
import { CatalogueModule } from './modules/catalogue';
import { ClientsModule } from './modules/clients';
import { ComplianceModule, DataIntelligenceModule, DataIntelligenceWorkerModule } from './modules/data-intelligence';
import { EndClientsModule } from './modules/end-clients';
import { DeliveryModule } from './modules/delivery';
import { DistributionModule } from './modules/distribution';
import { DocumentsModule } from './modules/documents';
import { InsightsModule } from './modules/insights';
import { LeadsModule } from './modules/leads';
import { WorkModule } from './modules/work';

@Global()
@Module({ providers: [StorageService, JobsService], exports: [StorageService, JobsService] })
export class CommonModule {}

@Module({
  imports: [
    DbModule,
    CommonModule,
    ComplianceModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 600 }]),
    AuthModule,
    AdminModule,
    CatalogueModule,
    ClientsModule,
    EndClientsModule,
    CampaignsModule,
    DocumentsModule,
    LeadsModule,
    DistributionModule,
    WorkModule,
    DeliveryModule,
    InsightsModule,
    DataIntelligenceModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: ProblemFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}

/** The worker process only needs the database, storage and the job handlers. */
@Module({ imports: [DbModule, CommonModule, ComplianceModule, LeadsModule, DataIntelligenceWorkerModule] })
export class WorkerModule {}
