import { Global, Module } from '@nestjs/common';
import { Cipher } from '../common/crypto';
import { config } from '../config';
import { WhatsAppClient } from '../whatsapp/whatsapp.client';
import { ContactsRepository } from './contacts.repository';
import { CIPHER, MessagesRepository } from './messages.repository';
import { MessagesService } from './messages.service';
import { NotifierService } from './notifier.service';

@Global()
@Module({
  providers: [
    { provide: CIPHER, useFactory: () => new Cipher(config().DATA_KEY) },
    WhatsAppClient, ContactsRepository, MessagesRepository, MessagesService, NotifierService,
  ],
  exports: [CIPHER, WhatsAppClient, ContactsRepository, MessagesRepository, MessagesService, NotifierService],
})
export class CoreModule {}
