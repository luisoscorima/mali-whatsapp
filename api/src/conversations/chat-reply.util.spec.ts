import { buildMessageReplyPreview } from './chat-reply.util';

describe('buildMessageReplyPreview', () => {
  it('al recortar no deja la mitad de un emoji', () => {
    expect(buildMessageReplyPreview(`${'a'.repeat(119)}😀 sigue`, 'text')).toBe(
      `${'a'.repeat(119)}…`,
    );
    expect(buildMessageReplyPreview('hola 😀', 'text')).toBe('hola 😀');
  });
});
