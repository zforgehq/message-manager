import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AiModule } from './ai/ai.module';
import { AuthModule } from './access/auth.module';
import { ContactsController } from './contacts/contacts.controller';
import { DatabaseModule } from './db/database.module';
import { DispatchModule } from './dispatch/dispatch.module';
import { AccessLogMiddleware } from './maintenance/access-log.middleware';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { CoreModule } from './messages/core.module';
import { MessagesController } from './messages/messages.controller';
import { MonitorsModule } from './monitors/monitors.module';
import { ReportsModule } from './reports/reports.module';
import { WebhookModule } from './whatsapp/webhook.module';

@Module({
  imports: [DatabaseModule, AuthModule, CoreModule, AiModule, ReportsModule, DispatchModule, MonitorsModule, WebhookModule, MaintenanceModule],
  controllers: [ContactsController, MessagesController],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AccessLogMiddleware).forRoutes('*path');
  }
}
