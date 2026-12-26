/**
 * The Helpdesk page's FAQs. The /faq page and the website assistant both read this list (the assistant also
 * searches the FAQs admins add under Admin > FAQ), so a policy is never answered two different ways.
 */
export interface ExpandedFAQ {
  id: string;
  category: string;
  question: string;
  answer: string;
  popular?: boolean;
  helpfulCount: number;
  tags: string[];
}

export const HELPDESK_FAQS: ExpandedFAQ[] = [
  // General & Admissions
  {
    id: 'faq-1',
    category: 'Admissions & Batches',
    question: 'Why is GYANM Academy considered India\'s premier government exam preparation portal?',
    answer: 'GYANM combines over 14 years of offline classroom heritage with state-of-the-art digital learning: 100% TCS-pattern mock test engines, author-written printed study materials, daily current affairs compendiums, and personal 1-on-1 mentorship from top rankers and ex-government officers.',
    popular: true,
    helpfulCount: 482,
    tags: ['about gyanam', 'reputation', 'results']
  },
  {
    id: 'faq-2',
    category: 'Admissions & Batches',
    question: 'How do I join an Offline Classroom Batch or Online Live App Batch?',
    answer: 'You can register directly on our website or mobile app by selecting your target exam (SSC CGL, Banking PO/Clerk, Assam ADRE, Punjab Patwari, Railway NTPC, UPSC/State PSC) and clicking "Enroll Now". For offline centers in Chandigarh, Guwahati, Amritsar, Bathinda, or Delhi, you can also walk in or request a free counseling call.',
    popular: true,
    helpfulCount: 390,
    tags: ['enrollment', 'admission process', 'offline batch']
  },
  {
    id: 'faq-3',
    category: 'Admissions & Batches',
    question: 'Are live classes interactive? What happens if I miss a live class session?',
    answer: 'Yes! All live online sessions feature real-time two-way voice and chat doubt clarification with senior faculty. If you miss a live class, complete 4K HD recorded backup videos are automatically uploaded to your GYANM App account within 2 hours, alongside downloadable class PDF annotations.',
    popular: true,
    helpfulCount: 512,
    tags: ['live class', 'recorded backup', 'missed class']
  },
  {
    id: 'faq-4',
    category: 'Admissions & Batches',
    question: 'Can I switch from an Online Live Batch to an Offline Center Batch later?',
    answer: 'Yes, batch transfer requests from Online to Offline (or vice versa) are permitted within 14 days of enrollment by adjusting the fee difference through your assigned Student Relationship Officer or center helpdesk.',
    popular: false,
    helpfulCount: 198,
    tags: ['batch transfer', 'offline to online']
  },

  // Mobile App & Technical Support
  {
    id: 'faq-5',
    category: 'Mobile App & Web',
    question: 'Can I access my GYANM courses on both Android, iOS, and Laptop Web browsers?',
    answer: 'Absolutely! Single account login works seamlessly across Android phones/tablets, iPhones/iPads, and Desktop Web Browsers. Your video watch history, bookmarked test questions, and quiz progress sync instantly across devices.',
    popular: true,
    helpfulCount: 620,
    tags: ['app login', 'ios app', 'laptop access', 'multi-device']
  },
  {
    id: 'faq-6',
    category: 'Mobile App & Web',
    question: 'What should I do if videos buffer or fail to play on the GYANM App?',
    answer: '1. Ensure your GYANM Mobile App is updated to the latest version from Play Store / App Store.\n2. In the video player settings, lower the video resolution from 1080p to 480p or Auto.\n3. Try clearing the app cache via App Settings > Storage > Clear Cache.\n4. If the issue persists, download the lecture for offline viewing within the app.',
    popular: true,
    helpfulCount: 410,
    tags: ['video playback', 'buffering', 'app update', 'cache']
  },
  {
    id: 'faq-7',
    category: 'Mobile App & Web',
    question: 'How do I download lecture notes and class PDF study files?',
    answer: 'Inside any course section on the GYANM App or Web Portal, open the specific lecture or topic card and click the "Download PDF" icon located below the video player. Downloaded PDFs can be viewed offline or printed.',
    popular: false,
    helpfulCount: 275,
    tags: ['pdf download', 'notes', 'study material']
  },

  // Mock Tests & TCS Pattern
  {
    id: 'faq-8',
    category: 'Mock Test Engine',
    question: 'Do GYANM Mock Tests accurately replicate the official TCS exam UI?',
    answer: '100% Yes. Our mock test engine matches the exact color palette, question status palette (Answered, Not Answered, Marked for Review), countdown timers, section switching logic, and keyboard shortcuts used by SSC, RRB Railways, and Banking TCS exam centers.',
    popular: true,
    helpfulCount: 780,
    tags: ['tcs pattern', 'mock test interface', 'timer']
  },
  {
    id: 'faq-9',
    category: 'Mock Test Engine',
    question: 'When are mock test rank lists and AI percentile performance reports published?',
    answer: 'Instant AI Analytics: As soon as you submit a test, you receive immediate subject-wise accuracy, speed analysis, and negative mark breakdown. All-India Percentile Ranks and topper comparison leaderboards are updated daily at 9:00 PM for all test takers.',
    popular: true,
    helpfulCount: 340,
    tags: ['rank list', 'percentile', 'ai report', 'topper comparison']
  },
  {
    id: 'faq-10',
    category: 'Mock Test Engine',
    question: 'What if a test gets interrupted due to a power outage or internet disconnect?',
    answer: 'Do not panic! Your answered responses and timer state are auto-saved to our cloud servers every 5 seconds. Simply re-open the test from your dashboard to resume right where you left off.',
    popular: false,
    helpfulCount: 220,
    tags: ['test crash', 'auto save', 'internet disconnect']
  },

  // Books & Delivery
  {
    id: 'faq-11',
    category: 'Books & Delivery',
    question: 'How many days does it take to deliver printed GYANM textbooks to my home?',
    answer: 'Printed book orders are dispatched via Express Courier (BlueDart / DTDC / SpeedPost) within 24 hours of purchase. Delivery timelines: Metro cities (2–3 working days), Tier 2/3 towns & Northeast India (4–6 working days). You will receive an SMS and WhatsApp tracking link.',
    popular: true,
    helpfulCount: 590,
    tags: ['book delivery', 'courier tracking', 'shipping time']
  },
  {
    id: 'faq-12',
    category: 'Books & Delivery',
    question: 'What if I receive a damaged book or misprinted pages?',
    answer: 'GYANM guarantees a 100% free doorstep replacement. Simply snap 2 clear photos of the damaged cover or misprinted pages and submit a ticket here or message our WhatsApp Helpdesk (+91 9117 35 35 35). Replacement copy is dispatched within 24 hours.',
    popular: false,
    helpfulCount: 185,
    tags: ['damaged book', 'replacement', 'misprint']
  },

  // Payments & Refunds
  {
    id: 'faq-13',
    category: 'Payment & EMI',
    question: 'Which payment options are supported on GYANM? Is No-Cost EMI available?',
    answer: 'We accept UPI (GPay, PhonePe, Paytm), All Bank Credit/Debit Cards, NetBanking, and Wallet payments. For flagship long-duration courses, 0% Interest No-Cost EMI is available on major credit cards and Bajaj Finserv EMI cards.',
    popular: true,
    helpfulCount: 440,
    tags: ['payment modes', 'no cost emi', 'upi', 'credit card']
  },
  {
    id: 'faq-14',
    category: 'Payment & EMI',
    question: 'Money was deducted from my account but the course is not unlocked yet. What should I do?',
    answer: 'Usually bank servers update transaction status within 5 to 15 minutes. If your course is still locked after 15 minutes, please submit your UPI Reference / Bank UTR Number via the Ticket Form below or email payments@gyanam.co.in. Our team will verify and activate your course instantly.',
    popular: true,
    helpfulCount: 670,
    tags: ['payment failure', 'money deducted', 'course activation']
  },
  {
    id: 'faq-15',
    category: 'Payment & EMI',
    question: 'How can I download my GST Fee Payment Receipt / Tax Invoice?',
    answer: 'Log into your GYANM App or Web account, go to "My Profile" > "Purchase History" > click "Download GST Invoice". A PDF receipt with full fee breakdown will be saved to your device.',
    popular: false,
    helpfulCount: 310,
    tags: ['fee receipt', 'gst invoice', 'tax receipt']
  },

  // Regional & Offline Centers
  {
    id: 'faq-16',
    category: 'State Exams & Regional',
    question: 'Does GYANM offer dedicated state exam prep for Assam (ADRE/APSC) and Punjab (Patwari/PPSC)?',
    answer: 'Yes! GYANM operates dedicated regional content wings. We offer bilingual Assamese/English courses for Assam ADRE 3.0 & APSC, as well as Punjabi/English courses for Punjab Patwari, PPSC, and Punjab Police, prepared by native expert faculty.',
    popular: true,
    helpfulCount: 520,
    tags: ['assam adre', 'punjab patwari', 'regional language', 'apsc']
  }
];
