import { Link } from "react-router-dom";
import { ArrowLeft, CalendarDays, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useWorkshops } from "@/lib/queries/workshops";
import { meetingFullDate } from "@/lib/workshops";

/**
 * Home-page teaser: one card per published workshop, linking to its section on /workshops.
 * Renders nothing while loading, on error, or when nothing is published, so the home page never
 * shows a broken block.
 */
export default function WorkshopsStrip() {
  const { user, loading } = useAuth();
  const { data: workshops = [] } = useWorkshops(user?.id, !loading);
  const published = workshops.filter((w) => w.is_published);
  if (!published.length) return null;

  return (
    <section className="border-b border-border py-12 md:py-16" dir="rtl">
      <div className="container mx-auto max-w-5xl px-5 md:px-6">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-3xl font-black">סדנאות</h2>
            <p className="mt-2 text-muted-foreground">4 מפגשים · ימי שני ב־18:00 · עד 12 סטודנטים למפגש</p>
          </div>
          <Button asChild variant="outline">
            <Link to="/workshops">
              כל הסדנאות והרשמה
              <ArrowLeft />
            </Link>
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {published.map((w) => {
            const first = w.meetings.find((m) => !m.is_cancelled && m.starts_at)
              ?? w.meetings.find((m) => !m.is_cancelled)
              ?? w.meetings[0];
            return (
              <Link
                key={w.id}
                to={`/workshops#${w.id}`}
                className="group overflow-hidden rounded-lg border border-border bg-card transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {w.image_url ? (
                  <img src={w.image_url} alt={w.title} loading="lazy" width={1200} height={800}
                    className="aspect-[3/2] w-full object-cover" />
                ) : (
                  <div className="flex aspect-[3/2] items-center justify-center bg-muted">
                    <Sparkles className="h-10 w-10 text-accent" />
                  </div>
                )}
                <div className="p-4">
                  <h3 className="text-xl font-black group-hover:text-primary">{w.title}</h3>
                  <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                    <CalendarDays className="h-4 w-4" />
                    {first?.starts_at ? `מתחילים ב־${meetingFullDate(first.starts_at)}` : "מועד: טרם נקבע (TBD)"}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
