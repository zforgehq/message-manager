import { Controller, Get } from '@nestjs/common';
import { AiService } from './ai.service';

@Controller('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  /** Provedores de IA, modelo padrão de cada um e qual está em uso. */
  @Get('providers')
  providers() {
    return this.ai.describe();
  }
}
