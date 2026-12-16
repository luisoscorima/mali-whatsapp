import {
  canAssignEducationConversations,
  educationClaimBlocked,
  isEducationAssignCoordinator,
} from './education-assign-bridge.util';

const base = {
  id: 10,
  isBootstrapAdmin: false,
  isMaster: false,
  canAssignConversations: false,
  roleSlug: null as string | null,
};

describe('education assign bridge', () => {
  it('lets coordinators and masters assign; advisors via claim; others no', () => {
    expect(
      canAssignEducationConversations({
        ...base,
        canAssignConversations: true,
        roleSlug: 'coordinador',
      }),
    ).toBe(true);
    expect(
      canAssignEducationConversations({
        ...base,
        isMaster: true,
        roleSlug: 'master',
      }),
    ).toBe(true);
    expect(
      canAssignEducationConversations({
        ...base,
        roleSlug: 'asesor_comercial',
      }),
    ).toBe(true);
    expect(
      canAssignEducationConversations({
        ...base,
        roleSlug: 'supervisor',
      }),
    ).toBe(false);
  });

  it('marks only permission holders as education coordinators', () => {
    expect(
      isEducationAssignCoordinator({
        ...base,
        canAssignConversations: true,
        roleSlug: 'coordinador',
      }),
    ).toBe(true);
    expect(
      isEducationAssignCoordinator({
        ...base,
        roleSlug: 'asesor_comercial',
      }),
    ).toBe(false);
  });

  it('blocks advisor claim when taking someone else or a taken cycle', () => {
    const advisor = { ...base, roleSlug: 'asesor_comercial' };
    expect(
      educationClaimBlocked({
        user: advisor,
        assigneeUserId: 10,
        cycleAssignedUserId: null,
      }),
    ).toBeNull();
    expect(
      educationClaimBlocked({
        user: advisor,
        assigneeUserId: 99,
        cycleAssignedUserId: null,
      }),
    ).toMatch(/ti mismo/);
    expect(
      educationClaimBlocked({
        user: advisor,
        assigneeUserId: 10,
        cycleAssignedUserId: 3,
      }),
    ).toMatch(/ya tiene/);
    expect(
      educationClaimBlocked({
        user: { ...base, canAssignConversations: true, roleSlug: 'coordinador' },
        assigneeUserId: 99,
        cycleAssignedUserId: 3,
      }),
    ).toBeNull();
  });
});
