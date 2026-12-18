import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AttributeDefinitionsModule } from '../attribute-definitions/attribute-definitions.module';
import { LeadsModule } from '../leads/leads.module';
import { PeopleModule } from '../people/people.module';
import { CrmController } from './crm.controller';
import { CrmService } from './crm.service';
import { CrmServiceTokenGuard } from './crm-service-token.guard';

@Module({
  imports: [AdminModule, AttributeDefinitionsModule, LeadsModule, PeopleModule],
  controllers: [CrmController],
  providers: [CrmService, CrmServiceTokenGuard],
  exports: [CrmService],
})
export class CrmModule {}
