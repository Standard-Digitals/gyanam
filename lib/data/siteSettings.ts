import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { resolveSiteContact, type SiteContact } from '@/lib/siteContact';

/** The academy's name and contact details as edited in admin Settings (with safe fallbacks). */
export const getSiteContact = cache(async (): Promise<SiteContact> => {
  try {
    const row = await prisma.siteSettings.findUnique({ where: { id: 'default' } });
    return resolveSiteContact(row);
  } catch (err) {
    console.error(`[site] could not read site settings: ${err instanceof Error ? err.message : String(err)}`);
    return resolveSiteContact(null);
  }
});
