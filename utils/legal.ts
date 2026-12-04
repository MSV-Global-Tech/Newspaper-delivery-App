/**
 * utils/legal.ts
 * Shared Terms & Conditions and Privacy Policy content, used by the
 * login/signup screen and the customer Profile screen so both always match.
 */

export interface LegalSection {
  title: string;
  body: string;
}

export const CONTACT_PHONE = '9972505709';

export const TERMS_SECTIONS: LegalSection[] = [
  {
    title: 'Acceptance of Terms',
    body: 'By creating an account or using the Newspaper Delivery application ("the App"), you agree to these Terms & Conditions. If you do not agree, please do not use the App.',
  },
  {
    title: 'Account Registration',
    body: 'You must sign up with a valid 10-digit Indian mobile number, a password, your full name and your delivery address. Your mobile number is your unique account identifier. You are responsible for keeping your password confidential and for all activity that happens under your account.',
  },
  {
    title: 'Subscription Process',
    body: 'To start a newspaper subscription, contact the owner via phone or WhatsApp to confirm your delivery details, then pay the one-time subscription fee of ₹50 through our secure payment partner, Razorpay.',
  },
  {
    title: 'Deliveries',
    body: 'Your newspaper will be delivered to your doorstep as per the schedule confirmed with the owner. For any further delivery issues or concerns, please contact us and we will help resolve them. We are not responsible for delays caused by extreme weather, strikes or supply issues.',
  },
  {
    title: 'Payments & Refunds',
    body: 'The subscription fee is a one-time payment processed through Razorpay. Once paid, the fee is non-refundable when the issue is from your side (for example, a wrong or incomplete address, unavailability to receive the paper, or a change of mind). We are not responsible for any failure, interruption or technical problem on your device, network or app that occurs while making the payment. For any payment-related issue, please contact us and we will help you resolve it.',
  },
  {
    title: 'Account & Data Deletion',
    body: 'You can permanently delete your account at any time from Profile → Delete My Account. For your security, we ask you to re-enter your password before deleting. Deleting your account permanently removes your profile, delivery history, payment records and login details — this cannot be undone. The owner/administrator may also remove accounts that have been inactive for a long period.',
  },
  {
    title: 'Data Security',
    body: 'We take the safety of your data seriously. Your account is protected by a password that only you know, your information is sent over encrypted connections, and it is stored securely with access limited to you and the administrator (who can only see what is needed to manage deliveries and billing).',
  },
  {
    title: 'Contact Information',
    body: `For support, billing inquiries or delivery issues, contact us at ${CONTACT_PHONE}.`,
  },
  {
    title: 'Governing Law',
    body: 'These terms and conditions are governed by the laws of India. Any disputes shall be subject to the exclusive jurisdiction of the courts in India.',
  },
];

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    title: 'Information We Collect',
    body: 'Your name, mobile number, delivery address and the delivery location you share with us; your newspaper subscription and order details; and your payment records.',
  },
  {
    title: 'How We Use Your Information',
    body: 'To register and secure your account, arrange and confirm deliveries, manage your subscription and billing, and provide customer support.',
  },
  {
    title: 'How We Protect Your Information',
    body: 'Your account is protected by a password that only you know. Your personal information is sent over encrypted connections and stored securely, with access limited to you and the administrator (who can only see what is needed to manage deliveries and billing).',
  },
  {
    title: 'Third-Party Services',
    body: 'We use trusted third-party providers for secure payment processing (Razorpay) and to store your data safely. These providers process your data under their own privacy policies. Payment information is handled by Razorpay and is not stored on our servers.',
  },
  {
    title: 'Data Retention & Deletion',
    body: 'We keep your data for as long as your account is active. When you delete your account, your profile, delivery history, payment records and login details are permanently removed. The administrator may also delete accounts that have been inactive for a long period.',
  },
  {
    title: 'Sharing Your Information',
    body: 'We do not sell your personal information and we do not share it with third parties for marketing. We only share what is necessary with the service providers listed above to run the App, or when required by law.',
  },
  {
    title: 'Children',
    body: 'The App is not intended for children under 13, and we do not knowingly collect data from them.',
  },
  {
    title: 'Changes to This Policy',
    body: 'We may update this privacy policy as the App evolves. Continued use of the App after an update means you accept the revised policy.',
  },
  {
    title: 'Contact Us',
    body: `If you have any questions about this privacy policy, contact us at ${CONTACT_PHONE}.`,
  },
];
