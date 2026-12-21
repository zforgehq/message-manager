import { Global, Module } from '@nestjs/common';
import { AiController } from './ai.controller';
import { AI_PROVIDERS, AiProviderRegistry } from './ai-provider.registry';
import { AiService } from './ai.service';
import { ClaudeProvider } from './providers/claude.provider';
import { GeminiProvider } from './providers/gemini.provider';
import { OpenAiProvider } from './providers/openai.provider';

const ADAPTERS = [ClaudeProvider, OpenAiProvider, GeminiProvider];

@Global()
@Module({
  controllers: [AiController],
  providers: [
    ...ADAPTERS,
    { provide: AI_PROVIDERS, inject: ADAPTERS, useFactory: (...providers: InstanceType<(typeof ADAPTERS)[number]>[]) => providers },
    AiProviderRegistry,
    AiService,
  ],
  exports: [AiService],
})
export class AiModule {}
