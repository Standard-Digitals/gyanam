/**
 * The academy's public name and contact details. The admin Settings page edits them (SiteSettings); the
 * website and the assistant read them from here.
 *
 * A SiteSettings row that still holds the schema's placeholder defaults (the admin never edited it) must
 * not put a fake phone number on the public site, so those values fall back to the real details below.
 */

export interface SiteSettingsRow {
  academyName: string;
  tagline: string;
  supportEmail: string;
  supportPhone: string;
}

export interface SiteContact {
  academyName: string;
  tagline: string;
  phone: string;
  phoneHref: string;
  email: string;
  hours: string;
}

export const FALLBACK_CONTACT = {
  academyName: 'GYANM Academy',
  tagline: 'Government Jobs Made Easy',
  phone: '+91 9117 34 34 34',
  email: 'support@gyanam.co.in',
  hours: 'Mon - Sat: 7:00 AM - 8:00 PM',
} as const;

// The values SiteSettings is created with when nobody has edited it.
const PLACEHOLDERS = {
  academyName: ['GYANAM Academy'],
  phone: ['+91 98765 43210'],
  email: ['help@gyanam.in'],
};

const isPlaceholder = (value: string, list: string[]) => list.some((p) => p.toLowerCase() === value.trim().toLowerCase());

function usable(value: string | undefined | null, placeholders: string[]): string | null {
  const v = value?.trim();
  return v && !isPlaceholder(v, placeholders) ? v : null;
}

export function phoneToHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  return `tel:${digits}`;
}

export function resolveSiteContact(row: SiteSettingsRow | null | undefined): SiteContact {
  const phone = usable(row?.supportPhone, PLACEHOLDERS.phone) ?? FALLBACK_CONTACT.phone;
  return {
    academyName: usable(row?.academyName, PLACEHOLDERS.academyName) ?? FALLBACK_CONTACT.academyName,
    tagline: row?.tagline?.trim() || FALLBACK_CONTACT.tagline,
    phone,
    phoneHref: phoneToHref(phone),
    email: usable(row?.supportEmail, PLACEHOLDERS.email) ?? FALLBACK_CONTACT.email,
    hours: FALLBACK_CONTACT.hours,
  };
}
