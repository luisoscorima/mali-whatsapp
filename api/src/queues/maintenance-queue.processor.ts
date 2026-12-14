import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { AuditLogService } from '../audit/audit-log.service';
import { runCampaignChatBackfills } from '../campaigns/campaign-chat-backfill.util';
import { backfillUnassignedConversationAssignments, backfillFirstSenderHistoricalAssignments } from '../conversations/conversation-assignment.util';
import { CampaignJobsService } from '../campaigns/campaign-jobs.service';
import { CampaignRetryService } from '../campaigns/campaign-retry.service';
import { FlowsService } from '../flows/flows.service';
import { EducationLeadWorkflowService } from '../leads/education-lead-workflow.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  MAINTENANCE_QUEUE,
  MaintenanceJobName,
} from './queue.constants';

@Injectable()
@Processor(MAINTENANCE_QUEUE, { concurrency: 1 })
export class MaintenanceQueueProcessor extends WorkerHost {
  private readonly logger = new Logger(MaintenanceQueueProcessor.name);

  constructor(
    private readonly campaignJobs: CampaignJobsService,
    private readonly retry: CampaignRetryService,
    private readonly auditLog: AuditLogService,
    private readonly prisma: PrismaService,
    private readonly flows: FlowsService,
    private readonly educationLeads: EducationLeadWorkflowService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case MaintenanceJobName.PROMOTE_SCHEDULED:
        await this.campaignJobs.promoteDueScheduledCampaigns();
        return;

      case MaintenanceJobName.PROMOTE_AUTO_RETRIES:
        await this.retry.promoteDueCampaignRetries();
        return;

      case MaintenanceJobName.PROMOTE_FLOW_TIMEOUTS: {
        const sent = await this.flows.processDueTimeouts();
        if (sent > 0) {
          this.logger.log(`Flujos: ${sent} recordatorio(s) de confirmación enviado(s)`);
        }
        return;
      }

      case MaintenanceJobName.AUDIT_PURGE: {
        const deleted = await this.auditLog.purgeOld();
        const source = String((job.data as { source?: string })?.source || 'job');
        if (deleted > 0) {
          this.logger.log(`Bitácora: ${deleted} fila(s) purgadas (${source})`);
        }
        return;
      }

      case MaintenanceJobName.STARTUP_CAMPAIGNS:
        try {
          await runCampaignChatBackfills(this.prisma);
        } catch (error) {
          this.logger.warn(
            `Backfill campañas en chat: ${
              error instanceof Error ? error.message : error
            }`,
          );
        }
        try {
          const assignStats = await backfillUnassignedConversationAssignments(
            this.prisma,
            this.auditLog,
          );
          if (assignStats.assigned > 0) {
            this.logger.log(
              `Autoasignación: ${assignStats.assigned} conversación(es) asignada(s)`,
            );
          }
        } catch (error) {
          this.logger.warn(
            `Backfill autoasignación: ${
              error instanceof Error ? error.message : error
            }`,
          );
        }
        try {
          const reassignStats = await backfillFirstSenderHistoricalAssignments(
            this.prisma,
            this.auditLog,
          );
          if (reassignStats.updated > 0) {
            this.logger.log(
              `Migración primer asesor: ${reassignStats.updated} conversación(es) reasignada(s)`,
            );
          }
        } catch (error) {
          this.logger.warn(
            `Backfill primer asesor: ${
              error instanceof Error ? error.message : error
            }`,
          );
        }
        await this.campaignJobs.resumeInterruptedCampaigns();
        await this.campaignJobs.resumeQueuedCampaigns();
        return;

      case MaintenanceJobName.EXPIRE_EDUCATION_LEADS:
        // Fase 5: ONE cierra por inactividad (EP 60 días, resto 30) y lo copia aquí; mali-whatsapp ya no vence ciclos.
        // shortcut: el job repetido que ya está en Redis sigue llegando cada hora y no hace nada; quitarlo con removeJobScheduler.
        return;

      case MaintenanceJobName.EDUCATION_SLA_FIRST_REPLY: {
        const result = await this.educationLeads.createSlaFirstReplyAlerts();
        if (result.created > 0 || result.purged > 0) {
          this.logger.log(
            `Leads Educación SLA: ${result.created} nueva(s), ${result.purged} histórica(s) purgada(s)`,
          );
        }
        return;
      }

      default:
        this.logger.warn(`Job de mantenimiento desconocido: ${job.name}`);
    }
  }
}
