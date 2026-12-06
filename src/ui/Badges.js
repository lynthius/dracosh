import { t } from "../i18n.js";
import { Fragment, useEffect, useState } from "react";
import { Box, useInput } from "ink";
import { cutToWidth, html, KeyHints, readable, Text, theme, usePanelWidth, useWindow } from "./kit.js";
import { badgeColor, BadgeIcon, ICON_WIDTH } from "./icons.js";

// A narrow window gets two columns, so the names aren't cut, but only when it's tall enough for the
// longer list: the screen moves (a fresh badge lights up, the arrows), and a frame taller than the
// window makes Ink clear the terminal. Never one column.
const MAX_COLUMNS = 3;
const MIN_COLUMNS = 2;
const ROWS_FOR_TWO_COLUMNS = 30;
const COLUMN_WIDTH = 22; // fits "❯ ● " plus the longest badge name

// badges won since the last visit light up one after another
const FRAME_MS = 90;
const STAGGER = 7; // frames between two badges
const FLASH_FRAMES = [2, 4];
const LIT_FROM = 5;

// a hidden badge reveals nothing until it's won
const secret = () => ({ name: t("badgesScreen.secretName"), desc: t("badgesScreen.secretDesc") });
const display = (badge) => (badge.hidden && !badge.unlockedOn ? { ...badge, ...secret() } : badge);

// where a fresh badge is in its little animation: "waiting" (still looks locked), "flash", or "lit"
function phaseOf(freshIndex, frame) {
  if (freshIndex < 0) return "lit";
  const local = frame - freshIndex * STAGGER;
  if (FLASH_FRAMES.includes(local)) return "flash";
  return local >= LIT_FROM ? "lit" : "waiting";
}

// Up to three columns of badges with a pixel-icon preview of the selected one. Badges in `fresh`
// (won since /badges was last opened) light up in order, and the preview follows them until
// a key is pressed. ↑/↓ walk a column, ←/→ jump between columns, esc closes.
export function Badges({ badges, fresh = [], onClose }) {
  const panel = usePanelWidth();
  const firstFresh = badges.findIndex((b) => b.id === fresh[0]);
  const [selected, setSelected] = useState(firstFresh >= 0 ? firstFresh : 0);
  const [following, setFollowing] = useState(fresh.length > 0);
  const [frame, setFrame] = useState(0);
  const { rows: windowRows } = useWindow();
  const tall = !windowRows || windowRows >= ROWS_FOR_TWO_COLUMNS;
  const columns = tall ? Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Math.floor((panel - 6) / COLUMN_WIDTH))) : MAX_COLUMNS;
  const columnWidth = Math.min(COLUMN_WIDTH, Math.floor((panel - 6) / columns));
  const rows = Math.ceil(badges.length / columns);
  const animationEnd = (fresh.length - 1) * STAGGER + LIT_FROM;

  useEffect(() => {
    if (!fresh.length) return undefined;
    const timer = setInterval(() => {
      setFrame((f) => {
        if (f >= animationEnd) clearInterval(timer);
        return f + 1;
      });
    }, FRAME_MS);
    return () => clearInterval(timer);
  }, []);

  // the preview jumps to each fresh badge as it starts to light up
  useEffect(() => {
    if (!following || frame % STAGGER !== 0) return;
    const index = badges.findIndex((b) => b.id === fresh[frame / STAGGER]);
    if (index >= 0) setSelected(index);
  }, [frame, following]);

  useInput((input, key) => {
    if (key.escape || input === "q") return onClose();
    setFollowing(false);
    if (key.upArrow) return setSelected((s) => Math.max(0, s - 1));
    if (key.downArrow) return setSelected((s) => Math.min(badges.length - 1, s + 1));
    if (key.leftArrow) return setSelected((s) => Math.max(0, s - rows));
    if (key.rightArrow) return setSelected((s) => Math.min(badges.length - 1, s + rows));
  });

  const unlocked = badges.filter((b) => b.unlockedOn).length;
  const badge = display(badges[selected]);
  const phase = phaseOf(fresh.indexOf(badge.id), frame);
  const shownUnlocked = badge.unlockedOn && phase === "lit";

  return html`
    <${Fragment}>
      <${Box} flexDirection="column" borderStyle="round" borderColor=${theme.accent} paddingX=${2} width=${panel}>
        <${Box}>
          <${Text} bold color=${theme.accent}>${t("badgesScreen.title")}<//>
          <${Text} dimColor>  ${unlocked}/${badges.length}<//>
          ${fresh.length > 0 && html`<${Text} color=${theme.warn}>${t("badgesScreen.new", { count: fresh.length })}<//>`}
        <//>

        <${Box} marginTop=${1}>
          <${Box} flexDirection="column" width=${ICON_WIDTH + 3} flexShrink=${0}>
            <${BadgeIcon} id=${badge.id} locked=${!badge.unlockedOn || phase === "waiting"} flash=${phase === "flash"} secret=${badge.hidden && !badge.unlockedOn} />
          <//>
          <${Box} flexDirection="column" justifyContent="center">
            <${Box}><${Text} bold color=${shownUnlocked ? readable(badgeColor(badge.id)) : undefined} dimColor=${!shownUnlocked}>${badge.name}<//><//>
            <${Box}><${Text}>${badge.desc}<//><//>
            <${Box}><${Text} dimColor>${badge.unlockedOn ? t("badgesScreen.unlocked", { day: badge.unlockedOn }) : t("badgesScreen.locked")}<//><//>
          <//>
        <//>

        <${Box} marginTop=${1}>
          ${Array.from({ length: columns }, (_, column) => column).map(
            (column) => html`
              <${Box} key=${column} flexDirection="column" width=${columnWidth}>
                ${badges.slice(column * rows, column * rows + rows).map((b, r) => {
                  const index = column * rows + r;
                  const current = index === selected;
                  const rowPhase = phaseOf(fresh.indexOf(b.id), frame);
                  const shown = b.unlockedOn && rowPhase !== "waiting";
                  const dotColor = !shown ? undefined : rowPhase === "flash" ? theme.flash : readable(badgeColor(b.id));
                  const nameColor = current ? theme.accent : rowPhase === "flash" ? theme.flash : shown ? theme.text : undefined;
                  return html`
                    <${Box} key=${b.id}>
                      <${Text} bold=${current} dimColor=${!current && !shown} wrap="truncate">
                        <${Text} color=${current ? theme.accent : undefined}>${current ? "❯" : " "} <//>
                        <${Text} color=${dotColor ?? (b.unlockedOn ? theme.locked : undefined)}>${shown ? "●" : "○"} <//>
                        <${Text} color=${nameColor}>${cutToWidth(display(b).name, columnWidth - 4)}<//>
                      <//>
                    <//>
                  `;
                })}
              <//>
            `
          )}
        <//>
      <//>
      <${Box} paddingX=${1}><${KeyHints} text=${t("keyHints.badges")} /><//>
    <//>
  `;
}
