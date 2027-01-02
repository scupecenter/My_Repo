import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { setSwipe, swipeOn } from "@/lib/swipe";
import { celebrateOn, onAirBoardOn, setCelebrate, setOnAirBoard } from "@/lib/celebrate";
import { applyMotion, currentMotion, type MotionPref } from "@/lib/motion";
import { SettingRow } from "@/components/ChangedBadge";
import { Toggle } from "@/components/Toggle";
import { SaveModelNote } from "@/components/SaveModelNote";
import { useToast } from "@/components/Toast";

const CHOICES: MotionPref[] = ["auto", "reduced"];

/**
 * Settings, Screens, Motion (item 2): one motion system for the whole app (styles/motion.css). "Automatic" follows the operating system; "Reduced" turns every
 * transition and animation off, including the charts and the map pulse. Saved in this browser, like the theme and the language.
 */
export function MotionSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const [pref, setPref] = useState<MotionPref>(currentMotion);
  const [replay, setReplay] = useState(0);
  const [swipe, setSw] = useState(swipeOn);
  const [celebrate, setCel] = useState(celebrateOn);
  const [board, setBoard] = useState(onAirBoardOn);
  const choose = (p: MotionPref) => {
    applyMotion(p);
    setPref(p);
    setReplay((n) => n + 1);
  };
  const flip = (which: "swipe" | "celebrate", on: boolean) => {
    if (which === "swipe") { setSwipe(on); setSw(on); } else { setCelebrate(on); setCel(on); }
    toast(t(on ? "sui.enabled" : "sui.disabled", { name: t(which === "swipe" ? "motion.swipe_label" : "motion.celebrate_label") }), "ok");
  };
  const flip = (which: "swipe" | "celebrate" | "board", on: boolean) => {
    if (which === "swipe") { setSwipe(on); setSw(on); } else if (which === "celebrate") { setCelebrate(on); setCel(on); } else { setOnAirBoard(on); setBoard(on); }
    toast(t(on ? "sui.enabled" : "sui.disabled", { name: t(which === "swipe" ? "motion.swipe_label" : which === "celebrate" ? "motion.celebrate_label" : "motion.onair_board_label") }), on ? "enabled" : "disabled");
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-motion-settings">
      <h2 className="font-bold">{t("motion.title")}</h2>
      <SaveModelNote model="instant" />
      <p className="text-sm text-mute">{t("motion.note")}</p>
      <fieldset className="space-y-2" data-testid="motion-choices">
        <legend className="sr-only">{t("motion.title")}</legend>
        {CHOICES.map((c) => (
          <label key={c} aria-label={t(`motion.${c}`)} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="motion"
              className="mt-1"
              checked={pref === c}
              data-testid={`motion-${c}`}
              onChange={() => choose(c)}
            />
            <span>
              <b>{t(`motion.${c}`)}</b>
              <span className="block text-mute">{t(`motion.${c}_note`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <SettingRow label={t("motion.swipe_label")} hint={t("motion.swipe_note")} value={swipe} def={true} format={(v) => t(v ? "common.yes" : "common.no")} onReset={() => flip("swipe", true)} testid="motion-swipe-row">
        <Toggle checked={swipe} onChange={(v) => flip("swipe", v)} ariaLabel={t("motion.swipe_label")} testid="motion-swipe" />
      </SettingRow>
      <SettingRow label={t("motion.celebrate_label")} hint={t("motion.celebrate_note")} value={celebrate} def={true} format={(v) => t(v ? "common.yes" : "common.no")} onReset={() => flip("celebrate", true)} testid="motion-celebrate-row">
        <Toggle checked={celebrate} onChange={(v) => flip("celebrate", v)} ariaLabel={t("motion.celebrate_label")} testid="motion-celebrate" />
      </SettingRow>
      <label aria-label={t('motion.onair_board_label')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={board} data-testid="motion-onair-board" onChange={(e) => { setOnAirBoard(e.target.checked); setBoard(e.target.checked); }} />
        <span><b>{t("motion.onair_board_label")}</b><span className="block text-mute">{t("motion.onair_board_note")}</span></span>
      </label>
      <SettingRow label={t("motion.swipe_label")} hint={t("motion.swipe_note")} value={swipe} def={true} format={(v) => t(v ? "common.yes" : "common.no")} onReset={() => flip("swipe", true)} testid="motion-swipe-row">
        <Toggle checked={swipe} onChange={(v) => flip("swipe", v)} ariaLabel={t("motion.swipe_label")} testid="motion-swipe" />
      </SettingRow>
      <SettingRow label={t("motion.celebrate_label")} hint={t("motion.celebrate_note")} value={celebrate} def={true} format={(v) => t(v ? "common.yes" : "common.no")} onReset={() => flip("celebrate", true)} testid="motion-celebrate-row">
        <Toggle checked={celebrate} onChange={(v) => flip("celebrate", v)} ariaLabel={t("motion.celebrate_label")} testid="motion-celebrate" />
      </SettingRow>
      <SettingRow label={t("motion.onair_board_label")} hint={t("motion.onair_board_note")} value={board} def={true} format={(v) => t(v ? "common.yes" : "common.no")} onReset={() => flip("board", true)} testid="motion-onair-board-row">
        <Toggle checked={board} onChange={(v) => flip("board", v)} ariaLabel={t("motion.onair_board_label")} testid="motion-onair-board" />
      </SettingRow>
      <div className="flex flex-wrap items-center gap-3">
        <div
          key={replay}
          className="motion-pop card px-4 py-2 text-sm"
          data-testid="motion-preview"
        >
          {t("motion.preview")}
        </div>
        <button className="btn" data-testid="motion-replay" onClick={() => setReplay((n) => n + 1)}>
          {t("motion.replay")}
        </button>
      </div>
      <p className="text-sm">
        <Link className="text-accent hover:underline" to="/admin/settings/screens/tables" data-testid="motion-link-display">
          {t("motion.link_display")}
        </Link>
      </p>
    </section>
  );
}
