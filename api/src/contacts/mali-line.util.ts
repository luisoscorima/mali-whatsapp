import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

const tail = (phone?: string | null) => String(phone ?? '').replace(/\D/g, '').slice(-9);

/** El número es una línea de WhatsApp del MALI (una sede, CA, EP…): nunca es el teléfono de un cliente. */
export async function isMaliLine(db: Pick<Prisma.TransactionClient, 'whatsapp_lines'>, phone?: string | null): Promise<boolean> {
  const wanted = tail(phone);
  if (wanted.length < 9) return false;
  return (await db.whatsapp_lines.findMany({ select: { display_phone_number: true } }))
    .some((line) => tail(line.display_phone_number) === wanted);
}

export async function assertNotMaliLine(db: Pick<Prisma.TransactionClient, 'whatsapp_lines'>, phone?: string | null): Promise<void> {
  if (await isMaliLine(db, phone)) {
    throw new BadRequestException('Ese número es una línea de WhatsApp del MALI, no del cliente. Si el cliente no muestra su número, deja el teléfono vacío.');
  }
}
