/** The staff roles an admin account can have. One list, used by the invite form, the change-role menu and the APIs that save a role. */
export const ADMIN_ROLES = ['super', 'editor', 'course_manager', 'counsellor'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ADMIN_ROLE_LABELS: Record<string, string> = {
  super: 'Super Admin',
  editor: 'Content Editor',
  course_manager: 'Course Manager',
  counsellor: 'Counsellor',
};
