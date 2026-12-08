import {
  ShieldCheck, FileCheck2, Boxes, Vote, CheckCircle2, ArrowRight,
  Users, Lock, Database, HandCoins,
} from 'lucide-react';
import { Container, Button, VerifyBadge, Hash } from '../components/ui/primitives.jsx';

/* The on-chain trail is a genuine sequence of events, so a numbered/stepped treatment is honest here. */
const trail = [
  { icon: ShieldCheck, title: 'Campaign approved', body: 'A verification organization reviews the campaign; its approval is written to the ledger.' },
  { icon: HandCoins, title: 'Donation recorded', body: 'Each captured payment produces a cryptographic proof, anchored on-chain — not just a row in a database.' },
  { icon: Vote, title: 'Milestone approved', body: 'Creators submit evidence per milestone; reviewers approve it, and the decision plus evidence hashes are recorded.' },
  { icon: CheckCircle2, title: 'Funds released & closed', body: 'Fund-transfer references and completion are anchored, so the whole trail can be replayed and checked.' },
];

const split = [
  { icon: Database, tone: 'off', title: 'Off-chain (PostgreSQL)', items: ['Profiles & campaign content', 'Uploaded documents & images', 'Payment references', 'Personal information'] },
  { icon: Boxes, tone: 'on', title: 'On-chain (Hyperledger Fabric)', items: ['Approval & milestone decisions', 'Donation & document hashes', 'Fund-transfer references', 'Transaction & block metadata'] },
];

const roles = [
  { title: 'Contributors', body: 'Donate with UPI, card or net-banking, then verify your donation landed on the ledger.' },
  { title: 'Campaign creators', body: 'Raise funds in milestones, submit evidence, and let supporters see progress they can trust.' },
  { title: 'Administrators', body: 'Review and approve campaigns, monitor activity, and keep the platform accountable.' },
  { title: 'Auditors', body: 'Independently inspect records and confirm each one matches its blockchain commitment.' },
];

export default function Landing() {
  return (
    <>
      {/* ---------- Hero ---------- */}
      <section className="relative overflow-hidden">
        <Container className="grid items-center gap-14 py-16 lg:grid-cols-[1.05fr_0.95fr] lg:py-24">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-sm text-ink-700">
              <Lock size={14} className="text-brand" /> Permissioned blockchain · conventional INR payments
            </p>
            <h1 className="mt-6 font-display text-[2.6rem] font-semibold leading-[1.05] tracking-tight sm:text-6xl">
              Crowdfunding you<br />don't have to trust.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted">
              Donate the ordinary way. Behind every campaign, FundTrace anchors approvals, donations and
              milestone decisions on a permissioned ledger — so you can independently verify the record
              instead of taking our word for it.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button to="/campaigns">Explore campaigns <ArrowRight size={18} /></Button>
              <Button to="/explorer" variant="outline">Open the ledger explorer</Button>
            </div>
          </div>

          {/* Proof panel — the one bold element. An illustrative example of a verified record. */}
          <div className="relative">
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-[0_24px_60px_-28px_rgba(13,27,42,0.35)]">
              <div className="flex items-center justify-between">
                <p className="text-sm text-muted">Example record</p>
                <VerifyBadge state="verified"><CheckCircle2 size={13} /> Verified on-chain</VerifyBadge>
              </div>
              <h3 className="mt-3 font-display text-lg font-semibold">Rebuild the Krishnanagar school library</h3>
              <p className="text-sm text-muted">Milestone 2 of 3 — “Purchase & install shelving” approved</p>

              <dl className="mt-5 divide-y divide-line rounded-xl border border-line">
                <Row label="Event">Milestone approved</Row>
                <Row label="Transaction"><Hash value="a3f1c9b7e2d84f60ab12cd34ef567890a3f1c9b7e2d84f60" /></Row>
                <Row label="Block">#1,284</Row>
                <Row label="Evidence (SHA-256)"><Hash value="9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08" /></Row>
                <Row label="Endorsed by">Admin · Verification · Auditor</Row>
              </dl>

              <Button to="/explorer" variant="outline" size="sm" className="mt-5 w-full">
                <FileCheck2 size={16} /> Verify this record
              </Button>
            </div>
            <p className="mt-3 text-center text-xs text-muted">
              Illustrative example. Real records link to live Fabric transactions.
            </p>
          </div>
        </Container>
      </section>

      {/* ---------- The verifiable trail (genuine sequence) ---------- */}
      <section className="border-y border-line bg-surface py-16">
        <Container>
          <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">The trail every campaign leaves</h2>
          <p className="mt-2 max-w-2xl text-muted">
            Four moments matter most in a fundraiser. FundTrace commits each one to the blockchain as it happens,
            in order, so the history is tamper-evident.
          </p>
          <ol className="mt-10 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
            {trail.map((s, i) => (
              <li key={s.title} className="bg-surface p-6">
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-50 text-brand"><s.icon size={18} /></span>
                  <span className="font-mono text-sm text-muted">{String(i + 1).padStart(2, '0')}</span>
                </div>
                <h3 className="mt-4 font-display font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      {/* ---------- On-chain vs off-chain ---------- */}
      <section className="py-16">
        <Container className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:items-center">
          <div>
            <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              Private where it should be, public where it counts
            </h2>
            <p className="mt-3 text-muted">
              Sensitive data stays off-chain. Only cryptographic hashes and the metadata needed to verify a record
              go on the ledger — the two are linked by those hashes.
            </p>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            {split.map((c) => (
              <div key={c.title} className={`rounded-2xl border p-6 ${c.tone === 'on' ? 'border-verify/30 bg-verify-50/50' : 'border-line bg-surface'}`}>
                <span className={`grid h-10 w-10 place-items-center rounded-lg ${c.tone === 'on' ? 'bg-verify text-white' : 'bg-ink text-white'}`}>
                  <c.icon size={20} />
                </span>
                <h3 className="mt-4 font-display font-semibold">{c.title}</h3>
                <ul className="mt-3 space-y-2 text-sm text-ink-700">
                  {c.items.map((it) => (
                    <li key={it} className="flex items-start gap-2">
                      <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${c.tone === 'on' ? 'bg-verify' : 'bg-muted'}`} />
                      {it}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Container>
      </section>

      {/* ---------- Roles ---------- */}
      <section className="border-t border-line bg-surface py-16">
        <Container>
          <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">Built for everyone in the loop</h2>
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {roles.map((r) => (
              <div key={r.title}>
                <div className="flex items-center gap-2 text-brand"><Users size={18} /><span className="font-display font-semibold text-ink">{r.title}</span></div>
                <p className="mt-2 text-sm leading-relaxed text-muted">{r.body}</p>
              </div>
            ))}
          </div>
        </Container>
      </section>

      {/* ---------- Closing CTA ---------- */}
      <section className="py-16">
        <Container>
          <div className="overflow-hidden rounded-3xl bg-ink px-8 py-14 text-center text-white sm:px-14">
            <h2 className="mx-auto max-w-2xl font-display text-2xl font-semibold tracking-tight sm:text-4xl">
              Raise funds people can believe in.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-white/70">
              Create a campaign, break it into milestones, and let every supporter verify where their money goes.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button to="/register" className="bg-white text-ink hover:bg-white/90">Start a campaign</Button>
              <Button to="/campaigns" variant="ghost" className="text-white hover:bg-white/10">Browse first</Button>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-right text-sm font-medium text-ink">{children}</dd>
    </div>
  );
}
