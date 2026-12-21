import { Module } from '@nestjs/common';
import { ReportsModule } from '../reports/reports.module';
import { OwnerCommandsService } from './owner-commands.service';

@Module({ imports: [ReportsModule], providers: [OwnerCommandsService], exports: [OwnerCommandsService] })
export class CommandsModule {}
