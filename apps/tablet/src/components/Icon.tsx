/**
 * Jeu d'icônes de l'application : trait 1,75 px sur une grille de 24, extrémités
 * arrondies, couleur héritée du texte. Toujours décoratives (`aria-hidden`) : le
 * libellé du bouton porte le sens.
 */
import type { ReactElement } from "react";

const PATHS = {
  back: <path d="M15 5l-7 7 7 7" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  edit: <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19l-4 1zM14.5 6.5l3 3" />,
  radio: (
    <>
      <circle cx="12" cy="12" r="1.8" />
      <path d="M8 8a5.7 5.7 0 000 8M16 8a5.7 5.7 0 010 8M5 5a10 10 0 000 14M19 5a10 10 0 010 14" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.3" fill="currentColor" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" />
      <circle cx="18.5" cy="12" r="1.3" fill="currentColor" />
    </>
  ),
  undo: <path d="M8 6L3.5 10.5 8 15M4 10.5h9.5a5 5 0 010 10H9" />,
  redo: <path d="M16 6l4.5 4.5L16 15M20 10.5h-9.5a5 5 0 000 10H15" />,
  select: <path d="M6 3.5l12 6.8-5.2 1.5-2 5.4z" />,
  wall: <rect x="3.5" y="9.5" width="17" height="5" rx="1" />,
  door: (
    <>
      <path d="M7 20V4.5h10V20M4 20h16" />
      <circle cx="14.3" cy="12.5" r=".7" fill="currentColor" />
    </>
  ),
  exit: <path d="M14 4h5.5v16H14M4 12h10M10 7.5l4.5 4.5-4.5 4.5" />,
  enter: <path d="M10 4H4.5v16H10M20 12h-10M15 7.5l-4.5 4.5 4.5 4.5" />,
  extinguisher: (
    <>
      <path d="M9 9h6v11a1 1 0 01-1 1h-4a1 1 0 01-1-1zM10.5 9V6h3v3M8.5 4.5h5" />
      <path d="M13.5 6.5c3 0 4.5 1.2 4.5 4v1" />
    </>
  ),
  room: <rect x="4" y="5" width="16" height="14" rx="2" />,
  stairs: <path d="M4 20h4.5v-4.5H13V11h4.5V6.5H20" />,
  route: <path d="M4 12h15M14 6l6 6-6 6" />,
  text: <path d="M5.5 7V5h13v2M12 5v14M9 19h6" />,
  pin: (
    <>
      <path d="M12 21s6.5-5.7 6.5-11A6.5 6.5 0 005.5 10c0 5.3 6.5 11 6.5 11z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  ruler: <path d="M3.5 15l11.5-11.5 5.5 5.5L9 20.5zM8 10.5l2 2M11 7.5l1.5 1.5M5.5 13l1.5 1.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  rotateLeft: <path d="M4 4v5h5M4.6 9A8 8 0 1112 20" />,
  rotateRight: <path d="M20 4v5h-5M19.4 9A8 8 0 1012 20" />,
  home: <path d="M4 11l8-7 8 7M6 9.5V20h4.5v-5.5h3V20H18V9.5" />,
  camera: (
    <>
      <path d="M4 8h3.2l1.6-2.5h6.4L16.8 8H20v11H4z" />
      <circle cx="12" cy="13.2" r="3.4" />
    </>
  ),
  folder: <path d="M4 7a1 1 0 011-1h4.2l2 2.2H19a1 1 0 011 1V18a1 1 0 01-1 1H5a1 1 0 01-1-1z" />,
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.5 11v5.5M13.5 11v5.5" />,
  layers: <path d="M12 4l9 5-9 5-9-5zM3 14l9 5 9-5" />,
  download: <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14" />,
  play: <path d="M8 5.5l11 6.5-11 6.5z" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />,
  userPlus: (
    <>
      <circle cx="9.5" cy="8" r="3.5" />
      <path d="M3 20a6.5 6.5 0 0113 0M18.5 8v6M15.5 11h6" />
    </>
  ),
  warn: <path d="M12 4l9.5 16h-19zM12 10v4.5M12 17.4v.1" />,
  battery: (
    <>
      <rect x="3" y="7.5" width="16" height="9" rx="2" />
      <path d="M21.5 10.5v3" />
    </>
  ),
  siren: <path d="M7 18v-5.5a5 5 0 0110 0V18M5 18h14M12 3.5V5M4.8 6.8l1 1M19.2 6.8l-1 1" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="3.8" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
    </>
  ),
  moon: <path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z" />,
  gauge: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 12l3.5-3.5" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M4 4l16 16M10.6 5.6A9.6 9.6 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 01-3 3.7M6.6 6.7C3.9 8.4 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1" />
      <path d="M9.9 9.9a3 3 0 004.2 4.2" />
    </>
  ),
  chevron: <path d="M9 5l7 7-7 7" />,
  next: <path d="M5 12h14M13 6l6 6-6 6" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.3a2.5 2.5 0 014.8.9c0 1.7-2.4 2.2-2.4 3.8M12 17.2v.1" />
    </>
  ),
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="ico"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
