/**
 * The text of the privacy policy page. It says only what the website and the chat assistant really do, in plain words.
 * What it cannot know (how long, exactly, data is kept; the legal name and address of the company) is not made up: the
 * page uses the academy name, email and phone from the admin settings, and the owners add anything further themselves.
 */

export const POLICY_UPDATED = '29 December 2026';

export interface PolicySection {
  id: string;
  title: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface PolicyContact {
  academyName: string;
  email: string;
  phone: string;
}

export function privacySections(c: PolicyContact): PolicySection[] {
  return [
    {
      id: 'who',
      title: 'Who we are',
      paragraphs: [
        `${c.academyName} ("we", "us") prepares students for government exams. This page explains what personal details we collect when you use our website, our chat assistant and our forms, why we use them, who sees them, and the choices you have.`,
      ],
    },
    {
      id: 'collect',
      title: 'What we collect',
      bullets: [
        'Details you give us: your name, mobile number, email address (if you give one), the exam you are preparing for, and any message you write, when you fill in a form, ask for a call back, or share your details in the chat.',
        'What you type in the chat with our assistant, and the page you were on when you started it.',
        'What you agreed to: whether we may call, WhatsApp, SMS or email you, and when you agreed.',
        'A small identifier (a cookie) that lets the chat remember you on this device. If you have shared your details, it lets us greet you by your first name when you come back.',
        'If you take up a special offer in the chat: the offer code we gave you and how long it is valid.',
        'If you create an account or buy something: your account details, the courses and orders you place, and your support requests. Online payments are handled by Razorpay; we receive the payment status and reference, not your card or UPI details.',
      ],
    },
    {
      id: 'use',
      title: 'Why we use it',
      bullets: [
        'To answer your enquiry, recommend a course and call you back.',
        'To follow up with you on the ways you agreed to (call, WhatsApp, SMS, email), and to honour an offer code we gave you.',
        'To run your account, orders, payments and support requests.',
        'To keep the website and the assistant working well, safe, and free of misuse.',
        'To meet our legal obligations.',
      ],
    },
    {
      id: 'ai',
      title: 'Our chat assistant is an AI',
      paragraphs: [
        'To write its replies, what you type in the chat is sent to an AI service provider (Anthropic). The assistant can make mistakes, so please check important details such as fees and batch dates with our team.',
        'Please do not type passwords, OTPs, card numbers or other sensitive details in the chat. The assistant will never ask for them.',
        'Chats are saved so that we can follow up with you and improve our service. A member of our team may read them. If you share your details, the AI also writes a short note from your chat, so our counsellor knows what you were looking for when they call.',
      ],
    },
    {
      id: 'contact',
      title: 'When we contact you',
      paragraphs: [
        `We call, WhatsApp, SMS or email you only about your enquiry and our courses, and only in the ways you agreed to when you shared your details. You can change your mind at any time: tell the person who contacts you, or write to us at ${c.email}, and we will stop.`,
      ],
    },
    {
      id: 'share',
      title: 'Who sees your details',
      paragraphs: ['We do not sell your personal details. We share them only with:'],
      bullets: [
        'Our own staff who need them to help you. A counsellor sees the enquiries assigned to them.',
        'Companies that help us run the service, such as our hosting provider, our email provider (Google), our payment provider (Razorpay) and the AI service above. They may use your details only for that purpose.',
        'Authorities, when the law requires us to.',
      ],
    },
    {
      id: 'cookies',
      title: 'Cookies',
      bullets: [
        'A chat cookie lasts about a year. It keeps your conversation and, if you shared your details, your first name. Other websites cannot read it, and we do not use it to show you advertisements.',
        'Sign-in cookies keep students signed in to their account.',
        'You can block or clear cookies in your browser. The chat will still work, but it will not remember you.',
      ],
    },
    {
      id: 'keep',
      title: 'How long we keep it',
      paragraphs: [
        'Chats with our assistant are deleted 90 days after the last message; the short note written for our counsellor stays with your enquiry. We keep your details while we are following up on your enquiry, for as long as you are a student with us, and for as long as the law requires us to keep account and payment records. When you ask us to delete your details, we delete them unless the law requires us to keep them.',
      ],
    },
    {
      id: 'rights',
      title: 'Your choices',
      bullets: [
        'You can ask what details we hold about you.',
        'You can ask us to correct them.',
        'You can ask us to delete them.',
        'You can withdraw your agreement to be contacted, whenever you like.',
        'You can complain to us, and we will look into it.',
      ],
      paragraphs: [`To do any of this, write to ${c.email} or call ${c.phone}. We will reply, and tell you what we did.`],
    },
    {
      id: 'safety',
      title: 'Keeping it safe',
      paragraphs: [
        'We use reasonable safeguards: passwords are stored in scrambled form, only the staff who need your enquiry can open it, and the chat is protected against misuse. No website can promise perfect security, so please tell us at once if you think your account is at risk.',
      ],
    },
    {
      id: 'children',
      title: 'If you are under 18',
      paragraphs: ['Our courses are for people preparing for government exams. If you are under 18, please ask a parent or guardian to share your details with us, or to be with you when you do.'],
    },
    {
      id: 'changes',
      title: 'Changes to this page',
      paragraphs: ['We may update this page. The date at the top shows when it was last changed.'],
    },
    {
      id: 'reach',
      title: 'Questions, requests and complaints',
      paragraphs: [`${c.academyName}. Email: ${c.email}. Phone: ${c.phone}.`],
    },
  ];
}
