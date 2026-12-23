import { matchAuditSenderLabel } from '../conversations/chat-sender.util';
import { AuditLogService } from './audit-log.service';

describe('AuditLogService', () => {
  it('quita la mitad de un emoji cortado y conserva los emojis enteros', async () => {
    const create = jest.fn();
    const body = `😀${'a'.repeat(117)}😀 sigue`;
    await new AuditLogService({ audit_logs: { create } } as never).write({
      event_type: 'conversation.reply',
      message: `${'b'.repeat(3999)}😀`,
      meta: {
        text_preview: body.slice(0, 120),
        prompt: `${'c'.repeat(199)}😀`,
        nested: { long: `${'d'.repeat(1999)}😀` },
      },
    });

    const { data } = create.mock.calls[0][0];
    expect(data.message).toBe('b'.repeat(3999));
    expect(data.meta).toEqual({
      text_preview: `😀${'a'.repeat(117)}`,
      prompt: `${'c'.repeat(199)}…`,
      nested: { long: `${'d'.repeat(1999)}…` },
    });
    // El chat sigue reconociendo quién respondió con la vista previa limpia.
    const at = new Date();
    expect(
      matchAuditSenderLabel(
        { body_text: body, created_at: at.toISOString(), message_type: 'text' },
        [{ actor_email: 'ana@example.test', created_at: at, meta: data.meta }],
      ),
    ).toBeTruthy();
  });
});
