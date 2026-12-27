// Who may do what. This table is the only place that knows it: everybody else asks for a permission, and never for a role.
export const ROLES = ['customer', 'staff', 'manager'] as const;
export type Role = (typeof ROLES)[number];

const MAY = {
  customer: [],
  staff: ['mark sold out', 'handle orders'],
  manager: ['mark sold out', 'handle orders', 'change the menu', 'manage staff', 'set the hours', 'unblock customers'],
} as const satisfies Record<Role, readonly string[]>;

export type Permission = (typeof MAY)[Role][number];

export const may = (role: Role, what: Permission) => (MAY[role] as readonly Permission[]).includes(what);
