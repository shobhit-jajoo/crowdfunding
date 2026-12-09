// Privacy notice and cookie notice. Keep this page in step with what the code actually does
// (docs/SECURITY.md "Privacy"): if a data flow changes, change this page in the same commit.
import { Link } from 'react-router-dom';
import { Container } from '../components/ui/primitives.jsx';
import { PageHeader } from './_shared.jsx';

const UPDATED = '9 December 2026';

function Section({ id, title, children }) {
  return (
    <section id={id} className="scroll-mt-24">
      <h2 className="font-display text-xl font-semibold tracking-tight">{title}</h2>
      <div className="mt-3 space-y-3 text-[0.95rem] leading-relaxed text-ink-700">{children}</div>
    </section>
  );
}

const th = 'border-b border-line px-3 py-2 text-left font-medium';
const td = 'border-b border-line px-3 py-2 align-top';

export default function Privacy() {
  return (
    <>
      <PageHeader title="Privacy & cookies" lead={`How FundTrace handles your personal data. Last updated ${UPDATED}.`} />
      <Container className="max-w-3xl space-y-10 py-10">
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          FundTrace is an academic project. Payments run in the Razorpay test sandbox and no real money moves.
          This notice describes how the software is built to treat personal data; before any real launch it
          would be reviewed and published by the operating organisation, with a named grievance officer.
        </div>

        <Section id="summary" title="In short">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>We collect only what is needed to run your account, process donations and keep campaigns accountable.</li>
            <li>We use <strong>one cookie</strong>, and only to keep you signed in. No advertising or analytics cookies, no trackers.</li>
            <li>The blockchain ledger never holds your name, email, bank details or documents: only cryptographic hashes and IDs.</li>
            <li>You can download your data or delete your account from <Link to="/account/security" className="text-brand hover:underline">Account security</Link>.</li>
          </ul>
        </Section>

        <Section id="data" title="What we collect and why">
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead className="bg-paper"><tr><th className={th}>Data</th><th className={th}>Why</th></tr></thead>
              <tbody>
                <tr><td className={td}>Name, email, password (stored only as a bcrypt hash)</td><td className={td}>Your account and sign-in; email confirmation and messages about your donations or campaigns.</td></tr>
                <tr><td className={td}>Passkey public keys, two-step verification secret (encrypted), recovery codes (hashed)</td><td className={td}>Secure sign-in. Your passkey's private key never leaves your device.</td></tr>
                <tr><td className={td}>Google account ID (if you use Google sign-in)</td><td className={td}>To recognise you when you sign in with Google.</td></tr>
                <tr><td className={td}>Donations: amount, campaign, optional message, anonymity choice, payment references</td><td className={td}>Processing and confirming payments, receipts, refunds, and the public campaign record (shown without your name if you chose anonymous).</td></tr>
                <tr><td className={td}>Campaigns, photos and evidence documents you upload</td><td className={td}>Running the campaign and proving how funds are used. Evidence files are encrypted at rest and never public.</td></tr>
                <tr><td className={td}>IP address and browser type for sign-ins and security events</td><td className={td}>Fraud prevention, account security and the audit trail. Removed from session records after 30 days.</td></tr>
              </tbody>
            </table>
          </div>
          <p>We do not sell your data and do not use it for advertising.</p>
        </Section>

        <Section id="cookies" title="Cookies and browser storage">
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead className="bg-paper"><tr><th className={th}>Name</th><th className={th}>Purpose</th><th className={th}>Lifetime</th></tr></thead>
              <tbody>
                <tr>
                  <td className={`${td} font-mono`}>ft_refresh</td>
                  <td className={td}>Keeps you signed in. Strictly necessary. HttpOnly (page scripts cannot read it), SameSite=Strict (not sent from other sites), Secure on https, sent only to the sign-in API. It holds a random value; the server stores only its hash.</td>
                  <td className={td}>Replaced on every use; ends after 30 minutes idle, at most 7 days, or when you sign out.</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p>Because this cookie is strictly necessary for a service you ask for, there is no cookie banner: there is nothing optional to accept or refuse.</p>
          <p>Your short-lived access token is kept in the page's memory only, not in local storage. Google sign-in is configured to keep nothing in your browser's storage.</p>
          <p>Third-party services that open on their own domains may set their own cookies there, under their own policies:
            the Razorpay checkout window (payments), Google (if you choose Google sign-in) and Cloudflare Turnstile (the bot check on sign-up and sign-in).</p>
        </Section>

        <Section id="sharing" title="Who else receives data">
          <ul className="list-disc space-y-1.5 pl-5">
            <li><strong>Razorpay</strong>: payment processing and refunds. Card and bank details are entered on Razorpay's checkout and never reach FundTrace.</li>
            <li><strong>Google (Firebase Authentication)</strong>: only if you use Google sign-in.</li>
            <li><strong>Cloudflare Turnstile</strong>: checks that sign-ups and sign-ins come from a person.</li>
            <li><strong>Email provider</strong>: delivers confirmation emails to your address.</li>
            <li><strong>The three ledger organisations</strong> (platform, verification, auditor): see only hashes, IDs and amounts in paise, never personal details.</li>
          </ul>
        </Section>

        <Section id="ledger" title="The blockchain ledger">
          <p>Records on the ledger cannot be edited or deleted; that is what makes them trustworthy. For that reason we never put personal data on it.
            A ledger entry is a SHA-256 hash of a record plus minimal metadata, so it proves a record existed unchanged without revealing it.
            When you delete your account, the hashes stay, but they no longer lead to anything that identifies you.</p>
        </Section>

        <Section id="retention" title="How long we keep data">
          <p>Account data is kept while your account is open. Financial records (donation amounts, refunds, payouts and the hash-chained ledger and audit trail)
            are kept after account deletion because financial and accountability rules require it; they are no longer linked to your name or email.</p>
        </Section>

        <Section id="rights" title="Your rights">
          <p>Under India's Digital Personal Data Protection Act, 2023 you can access, correct and erase your personal data and withdraw consent.</p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li><strong>Access</strong>: “Download my data” on Account security gives you a copy of everything we hold about you.</li>
            <li><strong>Correction</strong>: change your email or password on Account security.</li>
            <li><strong>Erasure</strong>: “Delete my account” erases your name, email, password and sign-in methods and makes your donations anonymous.
              Staff accounts and creators with live campaigns are closed through the platform team instead, so open campaigns stay accountable.</li>
          </ul>
        </Section>

        <Section id="security" title="Security">
          <p>Connections use TLS. Passwords are hashed, evidence files and two-step secrets are encrypted, sessions are short-lived,
            and sensitive actions ask you to confirm it's you again. Every important event is recorded in a tamper-evident audit trail.</p>
        </Section>
      </Container>
    </>
  );
}
