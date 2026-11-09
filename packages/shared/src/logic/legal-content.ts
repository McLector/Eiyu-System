export type LegalDocumentId = 'privacy' | 'terms';

// Notice versions (S03b, P3b). The server accepts exactly these strings (migrations 066 and 070); any later change to the matching
// text needs a new version on both sides, which asks people again for that one item only.
export const TERMS_VERSION = '2026-11-09-terms-v3';
export const ADULT_NOTICE_VERSION = '2026-11-08-adult-v1';
export const AI_NOTICE_VERSION = '2026-11-09-ai-notice-v3';

/**
 * The two boxes next to the AI weekly review. `age-screening` is the purpose name the server kept for the
 * "I'm 18 or older" declaration; it stores a yes and a date, never a birthday.
 */
export const PROCESSING_NOTICES = {
  'age-screening': {
    version: ADULT_NOTICE_VERSION,
    label: "I'm 18 or older.",
    body: 'Eiyu stores only that you said yes and the date, never a birthday. It is needed only for the AI weekly review; everything else works without it. This is your own statement and we do not check it.',
  },
  'weekly-debrief': {
    version: AI_NOTICE_VERSION,
    label: 'I agree to Eiyu sending my habits, their schedules, completions and progress, including sensitive information I chose to include, to Groq to make and save AI reviews and suggestions.',
    body: 'The AI features are optional and for people 18 or older, with a verified email. They are the weekly review, suggestions such as easier versions of a quest, and stage suggestions for long quests. Groq processes your habits, their schedules, completions and progress that you chose to include. Eiyu saves the weekly review. We give no permission to train on it. Turning this off stops new reviews and suggestions; it does not request deletion of saved history. Your other quests work without it. You can request your information or deletion at privacy@eiyusystem.app.',
  },
} as const;

/** Response to an export or deletion request (decision 8). Replace the bracketed choice per request type before sending. */
export const DATA_REQUEST_RESPONSE = [
  'Thanks for your request. We checked it is from your account. This is what we did and what you should know.',
  "Active records: we have [exported / removed] your account, profile, quests, progress and saved AI reviews from Eiyu's live database. We aim to acknowledge requests within 7 days and finish within 30 days.",
  'Backups and logs: no automatic backups are kept by our database host. Our hosting and email services may keep operating logs and delivery records for a limited time under their own rules; these expire on their schedule and we cannot promise a date for each. Any manual export we make follows the same retention periods as the live records.',
  'Email already sent: a verification or recovery email we delivered stays in your inbox. We cannot recall it, and the email service keeps its own delivery record for a while.',
  'Your own copies: files you exported and anything stored on your phone, browser or an old app version are not under our control. Sign out and remove the app if you want them gone from your device.',
  'AI: our AI provider does not keep the text we send for training. We do not control any separate usage record it keeps, and we cannot remove reviews already shown to you elsewhere.',
  'If anything here is wrong, or you want something corrected, reply to this message. We will never ask for your password, a code or an ID.',
].join('\n\n');
/** Said after custom permission is withdrawn: only future reminders were canceled. Copies the OS already delivered are not recalled. */
export const DELIVERED_REMINDER_NOTICE = 'Reminders already delivered to this device stay there until you clear them. Only future reminders were canceled.';

export interface LegalSection {
  heading: string;
  body: string;
}

export interface LegalDocument {
  id: LegalDocumentId;
  title: string;
  sections: LegalSection[];
}

export const LEGAL_DOCUMENTS: Record<LegalDocumentId, LegalDocument> = {
  privacy: {
    id: 'privacy',
    title: 'Privacy Policy',
    sections: [
      {
        heading: 'DATA WE COLLECT',
        body: 'Your account email, profile details, timezone and preferences, quests, and completion history. We keep the version of the Terms you accepted and when, whether you ticked the "I\'m 18 or older" box and when, and whether you gave the AI agreement and when. For the 18+ box we keep only a yes and a date, never a birthday. We also keep current-email verification status, temporary challenge information, and verification and AI usage records.',
      },
      {
        heading: "HOW IT'S USED",
        body: 'We use this data to run your account, sync your progress across your devices, decide who can use the AI weekly review, and control verification attempts and AI usage. No ads, no data selling, no third-party trackers. Supabase Auth handles authentication, Supabase stores account data, and Resend delivers verification and recovery emails through Supabase Auth. Eiyu System is operated under the name McLector Dev in the Philippines.',
      },
      {
        heading: 'SIGNING IN WITH GOOGLE',
        body: "You can create an account or sign in with Google. Google tells us your email address, whether Google has verified it, your name, your profile picture address and your Google account ID, and we keep these with your account. We never receive your Google password. A Google sign-up creates your account right away. Until you accept the Terms on the next screen, the account holds your email, name, profile picture address and Google account ID. That screen asks only one thing: to accept the Privacy Policy and Terms of Use, as a password sign-up does. If you stop before finishing, the account stays; sign in again to finish it, or write to privacy@eiyusystem.app to ask for its removal. If an Eiyu account with the same email already exists, Google is linked to it only when you have verified that email with us. Otherwise the link is refused: sign in with your password and verify your email first, then use Google. Google's own privacy policy applies to what Google processes.",
      },
      {
        heading: 'AI FEATURES',
        body: 'The AI features are optional, and all of them stay off until you turn it on. They are the weekly review, suggestions for easier versions of a quest, and stage suggestions for long quests. To turn them on you tick two boxes, "I\'m 18 or older" and the AI agreement, and you need a verified email. The 18+ box is your own statement; we do not check it, and we do not ask for IDs, selfies or documents to verify you. Your quests remain available without the AI features or a verified email. When you ask for one, Eiyu sends your habits, their schedules, completions and progress, including sensitive information you chose to include, to Groq, which hosts the OpenAI-authored openai/gpt-oss-20b model. Only what the request needs is sent: the weekly review gets quest names, their schedules, what you completed or missed and your stat totals, and a suggestion gets the name and stat of the quest it is for. Your verification code is not included. The weekly review is written when you tap Generate, up to twice a week. Reviews are saved in your account; suggestions are not saved. Turning it off stops new reviews and suggestions; it does not request deletion of saved reviews. When AI is paused or free capacity is unavailable, AI may be temporarily unavailable; quests and saved data are retained.',
      },
      {
        heading: 'CUSTOM TRACKER AND FITNESS',
        body: "Custom quest and chain names, descriptions and progress, and Gym routines, exercises, weights, workouts and optional exercise media, are saved with Supabase so your tracker works across your devices. These records can be sensitive, so add only what you want saved. Agreeing to the Terms is all they need: there is no extra permission to give. They are used for AI reviews only if you turn on the weekly AI review, which is a separate choice. Your saved records stay in your account until you delete them or your account is removed, and you can export them or ask for deletion at any time. We do not ask for IDs, selfies or documents.",
      },
      {
        heading: 'HOW LONG WE KEEP THINGS',
        body: "We keep your account and progress while your account is active, subject to a verified removal request and applicable exceptions. A short record of your Terms acceptance and of the 18+ box and AI agreement you gave or withdrew (versions and dates, no quest text) is kept while your account exists and for 12 months after you delete your account. Support correspondence is deleted 30 days after the case closes. Attachments such as IDs or selfies that someone sends us without being asked are not opened or used, and are deleted within 7 days. Email delivery services keep message and delivery records separately from the short life of a verification code. Deleting your Eiyu account does not recall delivered messages, your exports or copies held by old offline apps. No automatic backups are kept by our database host; any manual export we make follows the same retention periods, and operating logs and delivery records expire on their own schedule. Our AI provider's zero-data-retention control applies to inference content, not every usage record or the AI reviews Eiyu saves.",
      },
      {
        heading: 'YOUR CONTROL',
        body: 'You can turn the AI weekly review off in Profile and download your data from there. Changing your email can remove access to the AI weekly review until you verify the new address. Contact privacy@eiyusystem.app with privacy questions or requests concerning your data. We aim to acknowledge requests within 7 days and finish within 30 days. Our reply says what was exported or removed from live records, and what can remain: operating logs and delivery records kept by our hosting and email services for a limited time (there are no automatic backups, and a manual export we make follows the same periods), emails already delivered, files you exported, and copies on your phone, browser or an old app version. We never ask for your password, a code or an ID.',
      },
    ],
  },
  terms: {
    id: 'terms',
    title: 'Terms of Use',
    sections: [
      {
        heading: 'TERMS OF USE',
        body: 'Eiyu System is provided as-is, without warranty. Agreeing to these Terms and the Privacy Policy covers your account, your quests and chains, and Gym; there is nothing more to agree to for them. Eiyu System is operated under the name McLector Dev in the Philippines. These Terms describe how you may use the app and the website.',
      },
      {
        heading: 'WHO CAN USE EIYU',
        body: 'Eiyu is for people 13 and over. We do not ask for your age or check it when you sign up; the rule is written here and we trust you to follow it. The AI weekly review is optional and is for people 18 and over. You confirm that yourself with the 18+ box when you turn it on.',
      },
      {
        heading: 'YOUR ACCOUNT AND YOUR DATA',
        body: 'One account per person. You are responsible for what happens under your account, so keep your sign-in details to yourself, and write to privacy@eiyusystem.app if you think someone else is using it. Your quest data remains yours. You let us store it and show it back to you in the app, and nothing more. The Privacy Policy explains what we store, for how long, and how to export or remove it.',
      },
      {
        heading: 'USING EIYU FAIRLY',
        body: "Keep content respectful. Do not use Eiyu to harass or harm anyone, to break the law, to share what you have no right to share, to break or overload the service, or to reach other people's accounts or data. Eiyu is a habit and progress tracker. It is not medical, fitness or mental health advice, and you use any plan you build in it at your own risk. We may limit or close an account that is used to harm the service or other people.",
      },
      {
        heading: 'AI REVIEWS AND SUGGESTIONS',
        body: 'The AI weekly review and the AI suggestions are optional and are for people 18 and over; you confirm that yourself when you turn them on. They are written by an AI model from the information you chose to include, so they can be wrong, miss context or sound more certain than they are. They are not medical, health or professional advice and not a substitute for it. Use your own judgment and decide what to do with them. The weekly review is limited to two a week, and AI may be unavailable at times; your quests work without it.',
      },
      {
        heading: 'CHANGES, ENDING AND CONTACT',
        body: 'The app may change, pause or contain mistakes, and we do not promise it will be there at every moment. We may change these Terms. When we do, this page is updated and carries a new version, and the version you accepted is kept with your account. You can stop using Eiyu at any time and ask for your data to be exported or removed. Write to privacy@eiyusystem.app with questions about these Terms or your data.',
      },
    ],
  },
};
