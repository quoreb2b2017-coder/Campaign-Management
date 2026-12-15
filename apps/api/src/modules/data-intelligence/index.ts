import { Module } from '@nestjs/common';
import { DataIntelligenceController } from './controller-main';
import { DataProcessingController } from './controller-processing';
import { DedupeService } from './dedupe';
import { EnrichmentService } from './enrichment';
import { DataJobService } from './jobs';
import { OutputService } from './outputs';
import { CoreProcessors } from './processors-core';

/** Data Intelligence, Cleansing & Enrichment. Processors register their job types; the worker runs the queues. */
@Module({
  controllers: [DataIntelligenceController, DataProcessingController],
  providers: [DataJobService, CoreProcessors, DedupeService, EnrichmentService, OutputService],
  exports: [DataJobService],
})
export class DataIntelligenceModule {}

/** Worker variant: the same processors, no HTTP controllers. */
@Module({ providers: [DataJobService, CoreProcessors, DedupeService, EnrichmentService, OutputService] })
export class DataIntelligenceWorkerModule {}

export { ComplianceModule, ScreeningService } from './screening';
