import { Module } from '@nestjs/common';
import { TesseraAccessService } from '@zforgehq/tessera';
import { HmacModule, TesseraAccessModule } from '@zforgehq/tessera/nest';
import { config } from '../config';
import { Database } from '../db/database.service';
import { accessEntity, ApiPrincipal } from './access-entity';

/** Acessos à API guardados em api_accesses, com o segredo cifrado. */
export const tesseraAccessModule = TesseraAccessModule.forRootAsync({
  inject: [Database],
  useFactory: (db: Database) => ({
    entity: accessEntity(db),
    secretCipher: { key: config().HMAC_SECRET_CIPHER_KEY },
    // Grava last_used_at no máximo uma vez por minuto por credencial.
    usageWriteIntervalSeconds: 60,
  }),
});

/**
 * Toda rota exige requisição assinada pela Tessera (x-api-key, x-api-signature,
 * x-api-timestamp, x-api-nonce). Exceções marcadas com @HmacPublic(): /webhook e /health.
 */
@Module({
  imports: [
    tesseraAccessModule,
    HmacModule.forRootAsync<ApiPrincipal>({
      imports: [tesseraAccessModule],
      inject: [TesseraAccessService],
      globalGuard: true,
      useFactory: (access: TesseraAccessService<ApiPrincipal>) => ({
        findCredential: access.findCredential,
        secretCipher: access.secretCipher,
        onVerified: access.recordUsage,
        // Uma instância só: os nonces ficam em memória. Com mais de uma réplica, use Redis.
        nonceStore: 'memory',
      }),
    }),
  ],
  exports: [tesseraAccessModule],
})
export class AuthModule {}
