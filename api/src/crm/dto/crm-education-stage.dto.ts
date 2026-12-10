import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** Etapa decidida en MALI ONE para un ciclo de Educación. */
export class CrmEducationStageDto {
  @IsString()
  @Matches(/^[a-z_]{3,50}$/)
  stage_slug!: string;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  actor_email?: string;
}
