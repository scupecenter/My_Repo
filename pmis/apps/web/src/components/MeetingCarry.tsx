import { ListPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useCarryMeetingActions, useMeetingCarryState } from "@/api/meetingCarry";
import { errText } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/** 0.15.6021 (item 29): the "Recurrence of" chip of a record. Hidden when the record has no earlier occurrence. */
export function RecurrenceChip({ registerKey, of }: { registerKey: string; of: { id: string; state: string } | null | undefined }) {
  const { t } = useTranslation();
  if (!of) return null;
  return (
    <p className="flex items-center gap-2 text-sm" data-testid="reg-recurrence">
      <span className="chip bg-card2" title={t("meetingCarry.recurrence_title")}>{t("meetingCarry.recurrence")}</span>
      <Link className="font-semibold underline" data-testid="reg-recurrence-link" to={`/registers/${registerKey}/records/${of.id}`}>{of.id.slice(0, 8)}</Link>
    </p>
  );
}

/** 0.15.6021 (item 29): the Carry open actions button of a meeting in entry, and where its actions were carried to. Shown only while the switch is on. */
export function MeetingCarryPanel({ recordId, state }: { recordId: string; state: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMeetingCarryState(recordId, state === "entry" || state === "approved");
  const run = useCarryMeetingActions(recordId);
  const c = q.data;
  if (!c || !c.enabled) return null;
  if (!c.can_carry && !c.carried_to.length && !(c.previous && c.carried_count)) return null;
  return (
    <div className="space-y-2 rounded-md bg-card2 p-3 text-sm" data-testid="meeting-carry">
      {c.can_carry && c.previous && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn" data-testid="meeting-carry-run" disabled={run.isPending}
            onClick={() => run.mutate(undefined, { onSuccess: (r) => toast(t("meetingCarry.done", { carried: r.carried })) })}>
            <ListPlus size={14} aria-hidden />{run.isPending ? t("meetingCarry.btn_busy") : t("meetingCarry.btn")}
          </button>
          <span className="text-mute" data-testid="meeting-carry-info">{t("meetingCarry.info", { open: c.open_count, title: c.previous.title ?? "", date: c.previous.meeting_date ?? "", carried: c.carried_count })}</span>
        </div>
      )}
      {run.isError && <p role="alert" className="text-lateInk" data-testid="meeting-carry-fail">{errText(run.error, t)}</p>}
      {c.carried_to.length > 0 && (
        <ul className="list-disc ps-5" data-testid="meeting-carry-to">
          {[...new Map(c.carried_to.map((x) => [x.record_id, x])).values()].map((x) => <li key={x.record_id}>{t("meetingCarry.carried_to", { title: x.title ?? "", date: x.meeting_date ?? "" })}</li>)}
        </ul>
      )}
    </div>
  );
}
