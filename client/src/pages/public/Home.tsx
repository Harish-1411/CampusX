import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';

const lifecycle: [string, string][] = [
  ['Draft', 'An organizer sets dates, venue, capacity and team rules.'],
  ['Approval', 'The college admin reviews the event before it can go public.'],
  ['Approved', 'The event is cleared and can be scheduled.'],
  ['Published', 'It appears in the inter-college catalogue.'],
  ['Registration open', 'Students sign up solo or as teams; waitlists fill any gaps.'],
  ['Ongoing', 'QR check-in records attendance session by session.'],
  ['Completed', 'Submissions close and judges score against weighted criteria.'],
  ['Results published', 'Rankings and ties are settled by the server, not by hand.'],
  ['Certificates issued', 'Every certificate carries a number and a public verification link.'],
];

const audiences = [
  ['For colleges', 'Run your own tenant with departments, staff and a private audit trail. Other colleges can take part in your public events without ever seeing your data.'],
  ['For organizers and judges', 'Approve, register, check in, score and publish from one place. Judges see only the submissions they are assigned.'],
  ['For students', 'Find events beyond your campus, form teams, submit projects and build a record of verified achievements that follows you.'],
];

export default function Home() {
  return (
    <>
      <section className="container grid gap-12 py-14 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:py-20">
        <div>
          <h1 className="text-4xl font-semibold leading-[1.08] sm:text-5xl">
            Every inter-college event, from first draft to verified certificate.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted-foreground">
            CampusX gives colleges one secure platform for symposiums, hackathons and workshops, and gives students a verified record of what they have done.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg"><Link to="/events">Explore events</Link></Button>
            <Button asChild size="lg" variant="outline"><Link to="/apply">Register your college</Link></Button>
          </div>
          <p className="mt-4 text-sm text-muted-foreground">College applications are reviewed by a platform administrator before they go live.</p>
        </div>

        <div className="rounded-lg bg-navy p-6 text-slate-200 sm:p-8">
          <h2 className="text-lg font-semibold text-white">One path for every event</h2>
          <ol className="mt-5 space-y-0">
            {lifecycle.map(([name, text], i) => (
              <li key={name} className="relative flex gap-4 pb-5 last:pb-0">
                {i < lifecycle.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-1.25rem)] w-px bg-white/20" aria-hidden />}
                <span className="z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white">{i + 1}</span>
                <div>
                  <p className="font-medium text-white">{name}</p>
                  <p className="text-sm text-slate-400">{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="border-y bg-card">
        <div className="container grid gap-8 py-14 md:grid-cols-3">
          {audiences.map(([title, text]) => (
            <div key={title} className="border-l-2 border-primary pl-5">
              <h2 className="text-lg font-semibold">{title}</h2>
              <p className="mt-2 text-muted-foreground">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container py-16">
        <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-2xl font-semibold">See which colleges are already on CampusX</h2>
            <p className="mt-1 text-muted-foreground">Browse the directory of approved colleges.</p>
          </div>
          <Button asChild variant="navy" size="lg"><Link to="/colleges">Browse colleges</Link></Button>
        </div>
      </section>
    </>
  );
}
