import { EmptyState } from '@/components/States';
import { ArrowDown, ArrowUp, Star, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { usePinList } from "@/api/pins";
import { useDashboardSettings } from "@/api/dashboardSettings";
import { cardPinKey } from "@/lib/pinKeys";
import { Card } from "./dashboardBits";

/**
 * Pinned dashboard cards (pin proposal item 6 of 2026-12-01): a star on every dashboard card pins it into the nav pins
 * (card.<code> keys in the profile's sidebar pins, the same store as the site / view / settings pins); the pinned cards are listed in this
 * strip on the dashboard home, where they can be ordered and unpinned. Personal: the pins are the caller's own profile, no server change.
 */

/** The pin state of one card code. */
export function useCardPin(code: string): { pinned: boolean; toggle: () => void } {
  const key = cardPinKey(code);
  const { pins, setPins } = usePinList();
  const pinned = pins.includes(key);
  const toggle = () => setPins(pinned ? pins.filter((p) => p !== key) : [...pins, key]);
  return { pinned, toggle };
}

/** The star toggle shown on a dashboard card (absolute top-end of the card's cell). */
export function CardPinToggle({ code, label }: { code: string; label: string }) {
  const { t } = useTranslation();
  const { pinned, toggle } = useCardPin(code);
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={pinned}
      aria-label={`${pinned ? t("dash.pins.unpin_card") : t("dash.pins.pin_card")}: ${label}`}
      title={pinned ? t("dash.pins.unpin_card") : t("dash.pins.pin_card")}
      data-testid={`card-pin-${code}`}
      className="absolute end-1 top-1 z-10 rounded p-1 text-mute hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <Star size={14} aria-hidden fill={pinned ? "currentColor" : "none"} className={pinned ? "text-accent" : undefined} />
    </button>
  );
}

/** The strip on the dashboard home: the pinned cards, in pin order, with order and unpin controls. */
export function PinnedCardsCard() {
  const { t, i18n } = useTranslation();
  const { pins, setPins, ready } = usePinList();
  const settings = useDashboardSettings();
  const labels = new Map((settings.data?.catalogue.cards ?? []).map((c) => [c.code, (i18n.language === "ar" && c.label_ar) || c.label_en]));
  const keys = pins.filter((p) => p.startsWith("card."));
  // Swap with the adjacent card pin inside the full pin list, so the other pin kinds keep their places.
  const move = (key: string, dir: -1 | 1) => {
    const at = pins.indexOf(key);
    const cardIdxs = pins.map((p, i) => (p.startsWith("card.") ? i : -1)).filter((i) => i >= 0);
    const swapWith = cardIdxs[cardIdxs.indexOf(at) + dir];
    if (swapWith === undefined) return;
    const next = [...pins];
    [next[at], next[swapWith]] = [next[swapWith], next[at]];
    setPins(next);
  };
  const unpin = (key: string) => setPins(pins.filter((p) => p !== key));
  return (
    <Card title={t("dash.pins.cards_title")} testid="dash-pinned-cards" basisNote={t("dash.pins.cards_hint")}>
      {!ready ? (
        <p className="text-mute" role="status" data-testid="dash-card-pins-loading">{t("common.loading")}</p>
      ) : keys.length === 0 ? (
        <EmptyState compact testid="dash-card-pins-empty" title={t("dash.pins.cards_empty")} />
      ) : (
        <ul className="space-y-0.5" data-testid="dash-card-pins-list">
          {keys.map((key, i) => {
            const code = key.slice("card.".length);
            return (
              <li key={key} data-testid={`dash-card-pin-row-${code}`} className="flex items-center gap-1 rounded px-1 py-1 text-sm">
                <Star size={12} aria-hidden className="shrink-0 text-accent" fill="currentColor" />
                <span className="flex-1 truncate" data-testid={`dash-card-pin-label-${code}`}>{labels.get(code) ?? code}</span>
                <button type="button" onClick={() => move(key, -1)} disabled={i === 0} aria-label={t("nav.move_up")} data-testid={`dash-card-pin-up-${code}`} className="rounded p-1 text-mute hover:bg-hover disabled:opacity-40">
                  <ArrowUp size={12} aria-hidden />
                </button>
                <button type="button" onClick={() => move(key, 1)} disabled={i === keys.length - 1} aria-label={t("nav.move_down")} data-testid={`dash-card-pin-down-${code}`} className="rounded p-1 text-mute hover:bg-hover disabled:opacity-40">
                  <ArrowDown size={12} aria-hidden />
                </button>
                <button type="button" onClick={() => unpin(key)} aria-label={t("dash.pins.unpin_card")} data-testid={`dash-card-pin-unpin-${code}`} className="rounded p-1 text-mute hover:bg-hover">
                  <X size={12} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
