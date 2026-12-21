import { Module } from '@nestjs/common';
import { ReportsModule } from '../reports/reports.module';
import { MonitorsController } from './monitors.controller';
import { MonitorsEngine } from './monitors.engine';
import { MonitorsRepository } from './monitors.repository';

@Module({
  imports: [ReportsModule],
  controllers: [MonitorsController],
  providers: [MonitorsRepository, MonitorsEngine],
  exports: [MonitorsEngine],
})
export class MonitorsModule {}
