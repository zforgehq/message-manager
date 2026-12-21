import { Inject, Injectable } from '@nestjs/common';
import { AI_PROVIDER_IDS, AiProviderId } from '../config';
import type { AiProvider } from './ai-provider';

/** Token de injeção com a lista de provedores registrados no AiModule. */
export const AI_PROVIDERS = Symbol('AI_PROVIDERS');

/**
 * Registro dos provedores (padrão Registry + Factory): entrega a estratégia pelo id.
 * Para acrescentar um provedor: crie o adaptador em providers/, inclua o id em
 * AI_PROVIDER_IDS (config.ts) e registre a classe no AiModule.
 */
@Injectable()
export class AiProviderRegistry {
  private readonly byId: Map<AiProviderId, AiProvider>;

  constructor(@Inject(AI_PROVIDERS) providers: AiProvider[]) {
    this.byId = new Map(providers.map((p) => [p.id, p]));
    const missing = AI_PROVIDER_IDS.filter((id) => !this.byId.has(id));
    if (missing.length) throw new Error(`provedor de IA sem adaptador registrado: ${missing.join(', ')}`);
  }

  get(id: AiProviderId): AiProvider {
    const provider = this.byId.get(id);
    if (!provider) throw new Error(`provedor de IA desconhecido: ${id}`);
    return provider;
  }

  all(): AiProvider[] {
    return [...this.byId.values()];
  }
}
