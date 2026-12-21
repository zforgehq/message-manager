import { Module } from '@nestjs/common';
import { DispatchController } from './dispatch.controller';
import { DispatchService } from './dispatch.service';
import { DispatchWorker } from './dispatch.worker';

@Module({ controllers: [DispatchController], providers: [DispatchService, DispatchWorker], exports: [DispatchService] })
export class DispatchModule {}
