import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { parseCategorySlugs } from '../config/category-scope';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ProvisionedGuard } from '../auth/guards/provisioned.guard';
import type { ApiResponse, AuthUser } from '../auth/auth.types';
import {
  assertCanCreateContacts,
  assertCanExportContacts,
  assertCanImportContacts,
  assertCanManageContacts,
  assertCanReadContactForWrite,
  assertCanUpdateContacts,
  assertPermission,
} from '../auth/permission.util';
import { PERMISSION } from '../auth/roles';
import { buildContactImportSampleXlsxBuffer, MAX_CSV_BYTES } from './contacts-import.utils';
import { ContactsService } from './contacts.service';
import type {
  ContactDetail,
  ContactsFilterOptions,
  ContactsImportJob,
  ContactsImportPreview,
  ContactsListResult,
  ContactSummary,
} from './contacts.types';
import { ListContactsQueryDto } from './dto/list-contacts.query.dto';
import { BulkAddSegmentDto } from './dto/bulk-add-segment.dto';
import { BulkSetAttributeDto } from './dto/bulk-set-attribute.dto';
import { SetAssignableSegmentDto } from './dto/set-assignable-segment.dto';
import { UpsertContactDto } from './dto/upsert-contact.dto';

function normalizeSegmentParam(
  raw: string | string[] | undefined,
): string[] | undefined {
  if (raw === undefined) return undefined;
  const values = Array.isArray(raw) ? raw : [raw];
  return values.map((item) => String(item).trim()).filter(Boolean);
}

function isImportFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.csv') || lower.endsWith('.xlsx');
}

@Controller('contacts')
@UseGuards(JwtAuthGuard, ProvisionedGuard)
export class ContactsController {
  constructor(private readonly contactsService: ContactsService) {}

  @Get('filter-options')
  async filterOptions(
    @CurrentUser() user: AuthUser,
    @Query('category') category?: string | string[],
  ): Promise<ApiResponse<ContactsFilterOptions>> {
    assertCanReadContactForWrite(user);
    const data = await this.contactsService.getFilterOptions(
      user.area,
      parseCategorySlugs(category),
    );
    return { ok: true, data };
  }

  @Get('import/sample')
  downloadSample(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ): void {
    assertCanImportContacts(user);
    const buffer = buildContactImportSampleXlsxBuffer();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="contactos-ejemplo.xlsx"',
    );
    res.send(buffer);
  }

  @Get('import/status')
  importStatus(@CurrentUser() user: AuthUser): ApiResponse<ContactsImportJob | null> {
    assertCanImportContacts(user);
    return { ok: true, data: this.contactsService.getImportJob(user.id) };
  }

  @Post('import/preview')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_CSV_BYTES },
    }),
  )
  async importPreview(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined,
    @Query('category') category?: string | string[],
  ): Promise<ApiResponse<ContactsImportPreview>> {
    assertCanImportContacts(user);
    if (!file?.buffer?.length) {
      throw new BadRequestException('Selecciona un archivo CSV o Excel');
    }
    if (!isImportFileName(file.originalname ?? '')) {
      throw new BadRequestException('Solo archivos .csv o .xlsx');
    }
    const data = await this.contactsService.previewImport(
      user.area,
      file.buffer,
      file.originalname,
      parseCategorySlugs(category),
    );
    return { ok: true, data };
  }

  @Post('import')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_CSV_BYTES },
    }),
  )
  async import(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined,
    @Query('category') category?: string | string[],
  ): Promise<ApiResponse<ContactsImportJob>> {
    assertCanImportContacts(user);
    if (!file?.buffer?.length) {
      throw new BadRequestException('Selecciona un archivo CSV o Excel');
    }
    if (!isImportFileName(file.originalname ?? '')) {
      throw new BadRequestException('Solo archivos .csv o .xlsx');
    }
    const data = await this.contactsService.startImport(
      user,
      file.buffer,
      file.originalname,
      parseCategorySlugs(category),
    );
    return { ok: true, data };
  }

  @Get('export')
  async exportList(
    @CurrentUser() user: AuthUser,
    @Query() query: ListContactsQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    assertCanExportContacts(user);
    const { buffer, filename } = await this.contactsService.exportFiltered(
      user.area,
      {
        page: query.page,
        limit: query.limit,
        q: query.q,
        segment: normalizeSegmentParam(query.segment),
        attr_key: query.attr_key,
        attr_value: query.attr_value,
        categories: parseCategorySlugs(query.category),
      },
      String(query.attrs ?? '1') !== '0',
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Post('bulk-add-segment')
  async bulkAddSegment(
    @CurrentUser() user: AuthUser,
    @Body() body: BulkAddSegmentDto,
  ): Promise<ApiResponse<{ updated: number }>> {
    assertPermission(user, PERMISSION.SEGMENTS_ASSIGN_BULK);
    const data = await this.contactsService.bulkAddSegment(
      user,
      body.segment_slug,
      body.contact_ids,
      Boolean(body.assignable_only),
    );
    return { ok: true, data };
  }

  @Post('bulk-set-attribute')
  async bulkSetAttribute(
    @CurrentUser() user: AuthUser,
    @Body() body: BulkSetAttributeDto,
  ): Promise<ApiResponse<{ updated: number }>> {
    assertPermission(user, PERMISSION.ATTRIBUTES_ASSIGN_BULK);
    const data = await this.contactsService.bulkSetAttribute(
      user,
      body.attr_key,
      body.attr_value,
      body.contact_ids,
    );
    return { ok: true, data };
  }

  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListContactsQueryDto,
  ): Promise<ApiResponse<ContactsListResult>> {
    assertCanManageContacts(user);
    const data = await this.contactsService.list(user.area, {
      page: query.page,
      limit: query.limit,
      q: query.q,
      segment: normalizeSegmentParam(query.segment),
      attr_key: query.attr_key,
      attr_value: query.attr_value,
      categories: parseCategorySlugs(query.category),
    });
    return { ok: true, data };
  }

  @Get('summary')
  async summary(
    @CurrentUser() user: AuthUser,
    @Query('days') days?: string,
  ): Promise<ApiResponse<ContactSummary>> {
    assertCanManageContacts(user);
    const data = await this.contactsService.getSummary(user.area, days);
    return { ok: true, data };
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body() body: UpsertContactDto,
  ): Promise<ApiResponse<ContactDetail>> {
    assertCanCreateContacts(user);
    const data = await this.contactsService.create(user, body);
    return { ok: true, data };
  }

  @Get(':id')
  async getOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Query('category') category?: string,
    @Query('include_general') includeGeneral?: string,
  ): Promise<ApiResponse<ContactDetail>> {
    assertCanReadContactForWrite(user);
    const data = await this.contactsService.getById(
      user.area,
      id,
      category?.trim().toLowerCase() || null,
      includeGeneral === 'true',
    );
    return { ok: true, data };
  }

  @Patch(':id/assignable-segment')
  async setAssignableSegment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SetAssignableSegmentDto,
  ): Promise<ApiResponse<{ segment_slugs: string[] }>> {
    assertPermission(user, PERMISSION.SEGMENTS_ASSIGN);
    const data = await this.contactsService.setAssignableSegment(
      user,
      id,
      body.segment_slug,
      body.category,
    );
    return { ok: true, data };
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpsertContactDto,
  ): Promise<ApiResponse<ContactDetail>> {
    assertCanUpdateContacts(user);
    const data = await this.contactsService.update(user, id, body);
    return { ok: true, data };
  }

  @Delete(':id')
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<{ deleted: true }>> {
    assertCanManageContacts(user);
    await this.contactsService.remove(user, id);
    return { ok: true, data: { deleted: true } };
  }

  @Post(':id/reactivate')
  async reactivate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<ContactDetail>> {
    assertCanManageContacts(user);
    const data = await this.contactsService.reactivate(user.area, id);
    return { ok: true, data };
  }
}
