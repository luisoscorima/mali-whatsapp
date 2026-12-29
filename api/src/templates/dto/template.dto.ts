import {
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateTemplateDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  name!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(32)
  language!: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsObject()
  builder!: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  source_template_id?: number;

  /** Cuenta de Meta destino; sin valor, la de la línea predeterminada del área. */
  @IsOptional()
  @IsInt()
  whatsapp_waba_id?: number;
}

export class UpdateTemplateDto {
  @IsOptional()
  @IsString()
  category?: string;

  @IsObject()
  builder!: Record<string, unknown>;
}

export class UpdateTemplateFlagsDto {
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ValidateTemplateDto {
  @IsObject()
  builder!: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  whatsapp_waba_id?: number;
}
