import type { AuthUser } from '../auth/auth.types';
import { InboxGateway } from './inbox.gateway';

describe('access changes on connected inbox sockets', () => {
  it('leaves old rooms before loading the affected user’s current access', async () => {
    const rooms = new Set(['socket-1', 'area:educacion', 'typing:150']);
    const user = {
      id: 9,
      area: 'educacion',
      businessAccess: {
        mode: 'all',
        lineMode: 'restricted',
        lineIds: [18],
        segmentInclude: null,
        segmentExclude: [],
      },
    } as unknown as AuthUser;
    const socket = {
      id: 'socket-1',
      connected: true,
      rooms,
      data: { userId: 9, area: 'educacion', user: { ...user, businessAccess: undefined } },
      leave: jest.fn((room: string) => { rooms.delete(room); }),
      join: jest.fn((names: string[]) => names.forEach((room) => rooms.add(room))),
      emit: jest.fn(),
    };
    const getDevUser = jest.fn(() => {
      expect([...rooms]).toEqual(['socket-1']);
      return user;
    });
    const gateway = new InboxGateway(
      { getDevUser } as never, {} as never, { requireAuth: false } as never, {} as never,
    );
    gateway.server = { sockets: { sockets: new Map([[socket.id, socket]]) } } as never;

    await gateway.revalidateUserAccess(9);

    expect(getDevUser).toHaveBeenCalledTimes(1);
    expect([...rooms]).toEqual(['socket-1', 'line:18']);
    expect(socket.emit).toHaveBeenCalledWith('inbox.invalidated', { reason: 'acl' });
  });
});
