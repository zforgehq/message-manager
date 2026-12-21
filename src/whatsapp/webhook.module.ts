import { Module } from '@nestjs/common';
import { CommandsModule } from '../commands/commands.module';
import { DispatchModule } from '../dispatch/dispatch.module';
import { MonitorsModule } from '../monitors/monitors.module';
import { InboundService } from './inbound.service';
import { WebhookController } from './webhook.controller';

@Module({
  imports: [DispatchModule, MonitorsModule, CommandsModule],
  controllers: [WebhookController],
  providers: [InboundService],
})
export class WebhookModule {}
