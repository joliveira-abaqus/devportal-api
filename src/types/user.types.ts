export interface PublicUser {
  id: string;
  name: string;
  email: string;
}

export const PUBLIC_USER_SELECT = {
  id: true,
  name: true,
  email: true,
} as const;
