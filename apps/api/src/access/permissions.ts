/** Yes for anything, own for only what the person owns, not-own for only what they did not. */
export type Grant = 'yes' | 'own' | 'not-own';

interface Row {
  /** Held across the platform, or only in the projects where the person has the role. */
  applies: 'everywhere' | 'their-projects';
  admin?: Grant;
  engineer?: Grant;
  author?: Grant;
  reviewer?: Grant;
  decision_maker?: Grant;
}

const everywhere = 'everywhere';
const theirProjects = 'their-projects';

/** `docs/prd/permissions.md` with ADR-0015, for all built-in roles. An empty cell is a refusal. */
export const permissions = {
  'user.manage': { applies: everywhere, admin: 'yes' },
  'user.view': {
    applies: theirProjects,
    admin: 'yes',
    engineer: 'yes',
    author: 'yes',
    reviewer: 'yes',
    decision_maker: 'yes',
  },
  'role.edit': { applies: everywhere, admin: 'yes' },
  'signup.configure': { applies: everywhere, admin: 'yes' },
  'email.configure': { applies: everywhere, admin: 'yes' },
  'email.send': {
    applies: theirProjects,
    admin: 'yes',
    engineer: 'yes',
    author: 'yes',
    reviewer: 'yes',
    decision_maker: 'yes',
  },
  'activity.view': { applies: everywhere, admin: 'yes' },
  'status.view': { applies: everywhere, admin: 'yes' },
  'proxy.configure': { applies: everywhere, admin: 'yes' },
  'model.manage': { applies: everywhere, admin: 'yes' },
  'model.assign': { applies: everywhere, admin: 'yes' },
  'model.view': { applies: everywhere, admin: 'yes', engineer: 'yes', author: 'yes' },
  'adapter.manage': { applies: everywhere, admin: 'yes' },
  'adapter.view': { applies: everywhere, admin: 'yes', engineer: 'yes' },
  'limits.configure': { applies: everywhere, admin: 'yes' },
  'project.manage': { applies: everywhere, admin: 'yes' },
  'project.view': {
    applies: theirProjects,
    admin: 'yes',
    engineer: 'yes',
    author: 'yes',
    reviewer: 'yes',
    decision_maker: 'yes',
  },
  'budget.manage': { applies: everywhere, admin: 'yes' },
  'policy.edit': { applies: everywhere, admin: 'yes' },
  'profile.edit': { applies: theirProjects, admin: 'yes', engineer: 'yes' },
  'deployment.view': {
    applies: theirProjects,
    admin: 'yes',
    engineer: 'yes',
    author: 'yes',
    decision_maker: 'yes',
  },
  'config.edit': { applies: theirProjects, admin: 'yes', engineer: 'yes' },
  'config.view': {
    applies: theirProjects,
    admin: 'yes',
    engineer: 'yes',
    author: 'yes',
    decision_maker: 'yes',
  },
  'task.edit': { applies: theirProjects, admin: 'yes', author: 'yes' },
  'task.publish': { applies: theirProjects, admin: 'yes', author: 'yes' },
  // Includes the expected value of every check (docs/prd/decisions-after-lock.md).
  'task.view': {
    applies: theirProjects,
    admin: 'yes',
    engineer: 'yes',
    author: 'yes',
    reviewer: 'yes',
    decision_maker: 'yes',
  },
  // The reference solution and rubric examples, not the expected value of a check.
  'answer.view': { applies: theirProjects, admin: 'yes', author: 'yes', reviewer: 'yes' },
  'rubric.edit': { applies: theirProjects, admin: 'yes', author: 'yes' },
  'review.assign': { applies: theirProjects, admin: 'yes', author: 'own' },
  'task.review': { applies: theirProjects, admin: 'not-own', reviewer: 'not-own' },
  'rubric.view': {
    applies: theirProjects,
    admin: 'yes',
    engineer: 'yes',
    author: 'yes',
    reviewer: 'yes',
    decision_maker: 'yes',
  },
  'experiment.run': { applies: theirProjects, admin: 'yes', engineer: 'yes' },
  'experiment.control': { applies: theirProjects, admin: 'yes', engineer: 'own' },
  'experiment.view': {
    applies: theirProjects,
    admin: 'yes',
    engineer: 'yes',
    author: 'yes',
    decision_maker: 'yes',
  },
  'score.regrade': { applies: theirProjects, admin: 'yes', engineer: 'own' },
  'trial.label': { applies: theirProjects, admin: 'yes', engineer: 'yes' },
  'trial.diagnose': { applies: theirProjects, admin: 'yes', engineer: 'yes', reviewer: 'yes' },
  'report.edit': { applies: theirProjects, admin: 'yes', engineer: 'own' },
  'report.decide': { applies: theirProjects, admin: 'yes', decision_maker: 'yes' },
  'result.export': { applies: theirProjects, admin: 'yes', engineer: 'yes', decision_maker: 'yes' },
  'chat.use': {
    applies: theirProjects,
    admin: 'yes',
    engineer: 'yes',
    author: 'yes',
    reviewer: 'yes',
    decision_maker: 'yes',
  },
  'chat.details': { applies: theirProjects, admin: 'yes', engineer: 'yes', decision_maker: 'yes' },
  'config.live': { applies: theirProjects, admin: 'yes', engineer: 'yes', decision_maker: 'yes' },
  'api.manage': { applies: theirProjects, admin: 'yes', engineer: 'yes' },
  'item.archive': { applies: theirProjects, admin: 'yes', engineer: 'own', author: 'own' },
  'item.delete': { applies: everywhere, admin: 'yes' },
} as const satisfies Record<string, Row>;

export type Permission = keyof typeof permissions;

function isPermission(name: string): name is Permission {
  return name in permissions;
}

export const permissionNames = Object.keys(permissions).filter(isPermission);

/** A permission held only in the projects where the person has a role. */
export type ProjectPermission = {
  [P in Permission]: (typeof permissions)[P]['applies'] extends 'their-projects' ? P : never;
}[Permission];

export type PlatformPermission = Exclude<Permission, ProjectPermission>;
export type RoleName = 'admin' | 'engineer' | 'author' | 'reviewer' | 'decision_maker';

/** What someone holds. A permission that is not in it is refused. */
export type Grants = Partial<Record<Permission, Grant>>;

/** What the roles give together, on the rows of one kind. */
export function grantsOf(
  roles: string[],
  applies: Row['applies'],
  custom?: ReadonlyMap<string, Grants>,
): Grants {
  const grants: Grants = {};
  for (const role of roles) {
    for (const permission of permissionNames) {
      const row: Row = permissions[permission];
      const builtIn = ['admin', 'engineer', 'author', 'reviewer', 'decision_maker'].find(
        (name): name is RoleName => name === role,
      );
      const grant = builtIn ? row[builtIn] : custom?.get(role)?.[permission];
      if (row.applies !== applies || !grant) continue;
      const held = grants[permission] ?? grant;
      // Roles add up: what I made and what I did not make is everything.
      grants[permission] = held === grant ? grant : 'yes';
    }
  }
  return grants;
}
