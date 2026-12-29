import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { defaultLocale } from "@/i18n/config";
import type { DashboardTileData, MonthCount } from "@/lib/membership";
import { formatCalendarDate } from "@/lib/format";
import styles from "./dashboard.module.css";
import { HistoryTable } from "./HistoryTable";

const numbers = new Intl.NumberFormat(defaultLocale);
const percent = new Intl.NumberFormat(defaultLocale, { style: "percent" });
const monthName = (month: string, style: "long" | "short" | "narrow") =>
  new Intl.DateTimeFormat(defaultLocale, style === "long" ? { month: "long", year: "numeric", timeZone: "UTC" } : { month: style, timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

// The membership tiles the viewer may see (P1-22, docs/specs/membership-dashboard.md), in tile order. Month
// names are formatted in UTC because a month here is a calendar value, as formatCalendarDate does for dates.
export async function MembershipTiles(props: { tiles: DashboardTileData[]; canManagePositions: boolean }) {
  const t = await getTranslations("dashboard.tiles");
  return <TileCards {...props} t={t} />;
}

/** The tiles' cards, given the dashboard.tiles messages; separate from MembershipTiles so a unit test can render it. */
export function TileCards({ tiles, canManagePositions, t }: { tiles: DashboardTileData[]; canManagePositions: boolean; t: Translate }) {
  return tiles.map((data) => {
    const id = `tile-${data.tile}`;
    const head = (title: string) => (
      <h2 id={id} className="ma-card-title">
        {title}
      </h2>
    );
    switch (data.tile) {
      case "members":
        return (
          <section key={id} className="ma-card" aria-labelledby={id}>
            {head(t("members.title"))}
            <p className={`ma-title-1 ${styles.figure}`}>{numbers.format(data.members)}</p>
            <p className="ma-muted">{data.members ? t("members.body", { count: data.members }) : t("members.empty")}</p>
          </section>
        );
      case "movement":
        return (
          <section key={id} className="ma-card" aria-labelledby={id}>
            {head(t("movement.title"))}
            <p className="ma-muted">
              {t("movement.period", { start: formatCalendarDate(data.period.start), end: formatCalendarDate(data.period.end) })}
            </p>
            <dl className="ma-facts">
              <dt>{t("movement.new")}</dt>
              <dd className="ma-num">{numbers.format(data.new)}</dd>
              <dt>{t("movement.renewed")}</dt>
              <dd className="ma-num">{numbers.format(data.renewed)}</dd>
              <dt>{t("movement.lapsed")}</dt>
              <dd className="ma-num">{numbers.format(data.lapsed)}</dd>
            </dl>
          </section>
        );
      case "history":
        return (
          <section key={id} className={`ma-card ${styles.wide}`} aria-labelledby={id}>
            {head(t("history.title"))}
            <History history={data.history} t={t} />
          </section>
        );
      case "officers":
        return (
          <section key={id} className="ma-card" aria-labelledby={id}>
            {head(t("officers.title"))}
            {data.officers.length ? (
              <dl className="ma-facts">
                {data.officers.map((officer) => [
                  <dt key={`${officer.positionId}-p`}>{officer.positionName}</dt>,
                  <dd key={`${officer.positionId}-h`}>{officer.personName ?? t("officers.vacant")}</dd>,
                ])}
              </dl>
            ) : (
              <>
                <p className="ma-muted">{t("officers.empty")}</p>
                {canManagePositions && (
                  <p>
                    <Link className="ma-link" href="/admin/positions">
                      {t("officers.addPositions")}
                    </Link>
                  </p>
                )}
              </>
            )}
          </section>
        );
      case "arrl":
        return (
          <section key={id} className="ma-card" aria-labelledby={id}>
            {head(t("arrl.title"))}
            {data.share === null ? (
              <p className="ma-muted">{t("arrl.empty")}</p>
            ) : (
              <>
                <p className={`ma-title-1 ${styles.figure}`}>{percent.format(data.share)}</p>
                <p className="ma-muted">{t("arrl.body", { arrl: data.arrl, voting: data.voting })}</p>
              </>
            )}
          </section>
        );
    }
  });
}

export type Translate = Awaited<ReturnType<typeof getTranslations<"dashboard.tiles">>>;

// A bar per month, hidden from screen readers: the sentence and the table below say the same.
function History({ history, t }: { history: MonthCount[]; t: Translate }) {
  const first = history[0]!;
  const last = history.at(-1)!;
  const highest = Math.max(1, ...history.map((entry) => entry.members));
  const months = history.map((entry) => ({
    ...entry,
    short: monthName(entry.month, "short"),
    narrow: monthName(entry.month, "narrow"),
    long: monthName(entry.month, "long"),
    count: numbers.format(entry.members),
  }));
  return (
    <figure className={styles.chart}>
      <figcaption className="ma-muted">
        {t("history.summary", {
          members: last.members,
          month: monthName(last.month, "long"),
          first: first.members,
          firstMonth: monthName(first.month, "long"),
        })}
      </figcaption>
      <div className={styles.bars} aria-hidden="true">
        {months.map((entry) => (
          <div key={entry.month} className={styles.bar}>
            <span className={styles.barFill} style={{ blockSize: `${(entry.members / highest) * 100}%` }} />
            <span className={`ma-small ${styles.barLabel}`}>
              <span className={styles.narrow}>{entry.narrow}</span>
              <span className={styles.short}>{entry.short}</span>
            </span>
          </div>
        ))}
      </div>
      <HistoryTable
        rows={months.map((entry) => ({ id: entry.month, month: entry.long, members: entry.count }))}
        labels={{ show: t("history.show"), table: t("history.table"), month: t("history.month"), members: t("history.members"), empty: t("history.empty") }}
      />
    </figure>
  );
}
