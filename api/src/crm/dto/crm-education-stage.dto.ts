import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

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

/** Asesor decidido en MALI ONE para un ciclo de Educación (se empareja por correo). */
export class CrmEducationAssigneeDto {
  @IsString()
  @MaxLength(120)
  advisor_email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  actor_email?: string;
}

export class CrmEducationCycleIdsDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids!: number[];
}
