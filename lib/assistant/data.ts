import { prisma } from '@/lib/prisma';
import { isRazorpayConfigured } from '@/lib/razorpay';
import { getSiteContact } from '@/lib/data/siteSettings';
import type { AssistantData, MentorRow } from '@/lib/assistant/tools';
import { cleanConsent, leadMessage } from '@/lib/assistant/leads';
import { rememberVisitor } from '@/lib/assistant/profile';
import { notifyLeadAssigned, notifyNewLead } from '@/lib/mail/notify';
import { counsellorFor } from '@/lib/leadRouting';
import { claimOffer } from '@/lib/assistant/offers';
import { offerNote } from '@/lib/assistant/offer';
import { mergeFaqs, type CourseRow, type FaqRow, type ResourceRow } from '@/lib/assistant/search';
import type { Course as PrismaCourse } from '@prisma/client';
import { HELPDESK_FAQS } from '@/data/helpdeskFaqs';

const DAY_MS = 24 * 60 * 60 * 1000;

function toCourseRow(c: PrismaCourse): CourseRow {
  return {
    id: c.id,
    slug: c.slug,
    title: c.title,
    category: c.category,
    targetExam: c.targetExam,
    badge: c.badge,
    instructor: (c.instructor as CourseRow['instructor']) ?? null,
    duration: c.duration,
    lessonsCount: c.lessonsCount,
    language: c.language,
    originalPrice: c.originalPrice,
    discountPrice: c.discountPrice,
    features: c.features,
    popular: c.popular,
    studentsEnrolled: c.studentsEnrolled,
    syllabusOverview: Array.isArray(c.syllabusOverview) ? (c.syllabusOverview as CourseRow['syllabusOverview']) : null,
    startDate: c.startDate,
  };
}

export const leadRef = (id: string) => `GYN-${id.slice(-6).toUpperCase()}`;

/** The assistant's window onto our database. */
export function prismaAssistantData(): AssistantData {
  return {
    async listCourses() {
      return (await prisma.course.findMany({ orderBy: { createdAt: 'asc' } })).map(toCourseRow);
    },
    async getCourse(slugOrId) {
      const c = await prisma.course.findFirst({ where: { OR: [{ slug: slugOrId }, { id: slugOrId }] } });
      return c ? toCourseRow(c) : null;
    },
    async listMentors(): Promise<MentorRow[]> {
      return prisma.mentor.findMany({
        orderBy: { rating: 'desc' },
        select: { name: true, title: true, subject: true, experienceYears: true, qualification: true, exRole: true },
      });
    },
    async listFaqs(): Promise<FaqRow[]> {
      const rows = await prisma.fAQItem.findMany({ orderBy: { createdAt: 'asc' } });
      const admin: FaqRow[] = rows.map((f) => ({ id: f.id, category: f.category, question: f.question, answer: f.answer, tags: [], linkUrl: f.linkUrl }));
      return mergeFaqs(admin, HELPDESK_FAQS.map((f) => ({ id: f.id, category: f.category, question: f.question, answer: f.answer, tags: f.tags, linkUrl: null })));
    },
    async listResources(): Promise<ResourceRow[]> {
      const rows = await prisma.freeResource.findMany({
        orderBy: { createdAt: 'asc' },
        select: { id: true, title: true, type: true, category: true, targetExams: true, price: true, language: true, description: true },
      });
      return rows;
    },
    async findOrder(orderNumber) {
      return prisma.order.findUnique({
        where: { orderNumber },
        select: { orderNumber: true, mobile: true, orderStatus: true, paymentStatus: true, paymentMethod: true, grandTotal: true, createdAt: true },
      });
    },
    async saveLead(input) {
      const consentChannels = cleanConsent(input.consentChannels, input.trigger);
      // The same person asking twice in a day is one lead: add the new note to it instead of a second row.
      const existing = await prisma.lead.findFirst({
        where: { phone: input.phone, source: 'AI_ASSISTANT', createdAt: { gt: new Date(Date.now() - DAY_MS) } },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) {
        const note = leadMessage(input);
        if (!existing.message?.includes(note)) {
          await prisma.lead.update({ where: { id: existing.id }, data: { message: `${existing.message ?? ''}\n[Follow-up] ${note}`.trim() } });
        }
        if (input.visitorId) await rememberVisitor(input.visitorId, { name: existing.fullName, phone: existing.phone, leadId: existing.id }).catch(() => undefined);
        return { refId: leadRef(existing.id), duplicate: true, offer: existing.offerCode && existing.offerPercent ? { code: existing.offerCode, percent: existing.offerPercent, validUntil: existing.offerExpiresAt?.toISOString() ?? null } : null };
      }
      // The course they were last shown in the chat says what they are interested in, and who looks after it.
      const convo = input.conversationId ? await prisma.assistantConversation.findUnique({ where: { id: input.conversationId }, select: { lastCourseSlug: true } }).catch(() => null) : null;
      const wantedSlug = convo?.lastCourseSlug ?? input.courseSlug ?? null;
      const course = wantedSlug ? await prisma.course.findUnique({ where: { slug: wantedSlug }, select: { slug: true, title: true, targetExam: true } }).catch(() => null) : null;
      const routed = await counsellorFor({ courseSlug: course?.slug, exam: input.targetExam });
      const message = leadMessage(input, course?.title ?? null);
      const lead = await prisma.lead.create({
        data: {
          fullName: input.fullName,
          phone: input.phone,
          email: input.email ?? undefined,
          targetExam: input.targetExam ?? course?.targetExam ?? undefined,
          courseSlug: course?.slug,
          courseTitle: course?.title,
          assignedTo: routed?.counsellor,
          message,
          source: 'AI_ASSISTANT',
          conversationId: input.conversationId ?? undefined,
          captureTrigger: input.trigger,
          consentChannels,
          consentAt: new Date(),
        },
      });
      const refId = leadRef(lead.id);
      // The offer is only good if it is still inside its time limit right now, when the details arrive.
      let offer: { code: string; percent: number; validUntil: Date } | null = null;
      let finalMessage = message;
      if (input.offerId && input.visitorId) {
        offer = await claimOffer(input.offerId, input.visitorId, { id: lead.id, phone: lead.phone }).catch((e) => {
          console.error(`[assistant] could not claim offer: ${e instanceof Error ? e.message : e}`);
          return null;
        });
        if (offer) {
          finalMessage = `${message}\n${offerNote(offer.percent, offer.code, offer.validUntil)}`;
          await prisma.lead
            .update({ where: { id: lead.id }, data: { offerCode: offer.code, offerPercent: offer.percent, offerExpiresAt: offer.validUntil, message: finalMessage } })
            .catch((e) => console.error(`[assistant] could not write the offer on the lead: ${e instanceof Error ? e.message : e}`));
        }
      }
      // Neither of these may fail the visitor's request: the lead is already saved.
      if (input.visitorId) await rememberVisitor(input.visitorId, { name: lead.fullName, phone: lead.phone, leadId: lead.id }).catch((e) => console.error(`[assistant] could not remember visitor: ${e instanceof Error ? e.message : e}`));
      const alert = {
        id: lead.id,
        fullName: lead.fullName,
        phone: lead.phone,
        email: lead.email,
        targetExam: lead.targetExam,
        message: finalMessage,
        source: 'AI_ASSISTANT',
        courseTitle: course?.title ?? null,
        assignedTo: routed?.counsellor ?? null,
        consentChannels,
        offerCode: offer?.code ?? null,
        offerExpiresAt: offer?.validUntil ?? null,
      };
      await notifyNewLead(alert, refId);
      if (routed) await notifyLeadAssigned(routed.counsellor, alert, refId);
      return { refId, duplicate: false, offer: offer ? { code: offer.code, percent: offer.percent, validUntil: offer.validUntil.toISOString() } : null };
    },
    async noteForVisitorLead(visitorId, note) {
      const profile = await prisma.visitorProfile.findUnique({ where: { visitorId }, select: { leadId: true } });
      if (!profile?.leadId) return false;
      const lead = await prisma.lead.findUnique({ where: { id: profile.leadId }, select: { message: true } });
      if (!lead) return false;
      if (!lead.message?.includes(note)) {
        await prisma.lead.update({ where: { id: profile.leadId }, data: { message: `${lead.message ?? ''}\n[Follow-up] ${note}`.trim() } });
      }
      return true;
    },
    async callbackForKnownLead(visitorId, input) {
      const profile = await prisma.visitorProfile.findUnique({ where: { visitorId }, select: { leadId: true } });
      if (!profile?.leadId) return null;
      const lead = await prisma.lead.findUnique({ where: { id: profile.leadId }, select: { id: true, message: true } });
      if (!lead) return null;
      const note = leadMessage({ trigger: 'chat', note: input.note ?? (input.targetExam ? `Exam: ${input.targetExam}` : null) });
      await prisma.lead.update({ where: { id: lead.id }, data: { message: `${lead.message ?? ''}\n[Follow-up] ${note}`.trim() } });
      return { refId: leadRef(lead.id) };
    },
    contact: getSiteContact,
    paymentsLive: isRazorpayConfigured,
  };
}
