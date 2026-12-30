import { ROLE_SLUGS } from '../../auth/roles';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, ValidateIf, Matches, MaxLength, Min } from 'class-validator';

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

/** Línea que MALI ONE dedujo del curso. */
export class CrmEducationProgramDto {
  @IsIn(['ca', 'ep'])
  program_slug!: 'ca' | 'ep';
}

/** Asesor decidido en MALI ONE para un ciclo de Educación (se empareja por correo). */
export class CrmEducationAssigneeDto {
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) review_version?: string;

  /** Otro chat de un cliente que ya atiende este asesor. */
  @IsOptional() @IsBoolean() joined?: boolean;

  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(120)
  advisor_email!: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  actor_email?: string;
}

/** Cliente que también es el alumno, con datos confirmados en MALI ONE. */
export class CrmEducationContactDto {
  @IsOptional() @IsString() @MaxLength(150) name?: string | null;
  @IsOptional() @IsString() @MaxLength(150) last_name?: string | null;
  @IsOptional() @IsString() @MaxLength(255) email?: string | null;
  @IsOptional() @IsString() @MaxLength(32) dni?: string | null;
  /** Solo con `overwrite`. */
  @IsOptional() @IsString() @MaxLength(32) phone?: string | null;
  /** Alguien editó el contacto en MALI ONE: los campos que vienen reemplazan a los de aquí. */
  @IsOptional() @IsBoolean() overwrite?: boolean;
}

/** Rol y equipo decididos en MALI ONE > CRM Educación. */
export class CrmEducationUserDto {
  @IsOptional() @IsIn([...ROLE_SLUGS]) role_slug?: string;
  @IsOptional() @IsIn(['ca', 'ep']) team?: 'ca' | 'ep';
  @IsString() @MaxLength(120) actor_email!: string;
}

export class CrmEducationCycleIdsDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids!: number[];
}
