import type { Metadata } from "next";

// The public privacy page (no sign-in): what Gen does with connected social accounts. Google asks for
// its address before a YouTube app can be published. Keep it true to lib/social when that changes.

export const metadata: Metadata = {
  title: "Privacy: Gen",
  description: "What Gen stores and does when you connect a social account to it.",
};

const SECTIONS: { title: string; items: React.ReactNode[] }[] = [
  {
    title: "Who runs it",
    items: [
      "Gen is a self-hosted studio. This copy runs on its owner's own server, and only people the owner lets in can sign in.",
      "For questions, write to the support address shown on the Google sign-in screen.",
    ],
  },
  {
    title: "What it reads",
    items: [
      "Only accounts you connect yourself: YouTube, Instagram, a Facebook Page or LinkedIn.",
      "The account's name and ID, so you can choose where to post.",
      "From YouTube and Instagram: views, watch time, likes, comments, shares and follower counts, for the account and for its posts, with each post's title and link.",
      "LinkedIn's numbers come only from an export file you import.",
    ],
  },
  {
    title: "What it does with your account",
    items: [
      "Uploads a video or image, with its text, thumbnail and first comment, only when you press Post now or schedule it.",
      "Shows you the numbers on the Analytics page and beside your posts.",
      "It doesn't sell your data, use it for ads, or give it to anyone else. Your posts go only to the platform you chose.",
    ],
  },
  {
    title: "How it's kept",
    items: [
      "In the database on the owner's server. Sign-ins are stored encrypted, and Gen never sees your password.",
      "A cookie keeps you signed in to Gen.",
    ],
  },
  {
    title: "How to stop",
    items: [
      "Disconnect the account on Gen's Keys page. That deletes the stored sign-in and cancels its scheduled posts.",
      "Numbers already fetched stay in the database until you ask the owner to delete them.",
      <>
        You can also take back Gen&apos;s access to YouTube in{" "}
        <Out href="https://myaccount.google.com/permissions">your Google account&apos;s settings</Out>.
      </>,
    ],
  },
  {
    title: "YouTube",
    items: [
      <>
        Gen uses YouTube API Services. By connecting a channel you agree to the <Out href="https://www.youtube.com/t/terms">YouTube Terms of Service</Out>, and{" "}
        <Out href="https://policies.google.com/privacy">Google&apos;s Privacy Policy</Out> applies.
      </>,
      <>
        Gen&apos;s use of information received from Google APIs follows the{" "}
        <Out href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</Out>, including the Limited Use requirements.
      </>,
    ],
  },
];

function Out({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="text-ink underline underline-offset-4">
      {children}
    </a>
  );
}

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16 sm:px-8">
      <a href="/landing" className="text-body text-ink-muted hover:text-ink">
        Gen
      </a>
      <h1 className="mt-4 text-[2.25rem] leading-tight font-semibold tracking-[-0.02em]">Privacy</h1>
      <p className="mt-3 text-lead text-ink-muted">What Gen stores and does when you connect a social account to it.</p>
      {SECTIONS.map((s) => (
        <section key={s.title} className="mt-10">
          <h2 className="text-lead font-semibold">{s.title}</h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-body text-ink-muted">
            {s.items.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
      <p className="mt-12 text-caption text-ink-faint">Last changed on 25 December 2026.</p>
    </main>
  );
}
