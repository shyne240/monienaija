import React from 'react';

/** Drawn icons for the navigation rail. Text symbols rendered blank where a font lacked them. */
const PATHS: Record<string, React.ReactNode> = {
  home: <path d="M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10M10 19.5v-5h4v5" />,
  decide: <path d="M4 5h16v14H4zM8 12l3 3 5-6" />,
  servicing: (
    <>
      <circle cx="9" cy="8.5" r="3.5" />
      <path d="M2.5 19.5c.6-3.6 3-5.5 6.5-5.5s5.900 1.900 6.500 5.500M15.500 5.300a3.500 3.500 0 0 1 0 6.400M18 14.500c2 .8 3.200 2.500 3.500 5" />
    </>
  ),
  agents: (
    <path d="M4 10 5.500 4.500h13L20 10M4 10a2.700 2.700 0 0 0 5.300 0 2.700 2.700 0 0 0 5.400 0A2.700 2.700 0 0 0 20 10M5.500 12.800v6.700h13v-6.700M10 19.500V15h4v4.500" />
  ),
  institutions: (
    <path d="M3.500 9.500 12 4.500l8.500 5zM5.500 10v7M10 10v7M14 10v7M18.500 10v7M3.500 19.500h17" />
  ),
  money: <path d="M4 8.500h15M15 4.500l4 4-4 4M20 15.500H5M9 11.500l-4 4 4 4" />,
  finance: <path d="M7 19.500v-15l10 15v-15M4 10h16M4 14h16" />,
  commercial: (
    <>
      <path d="M18.500 5.500l-13 13" />
      <circle cx="7.500" cy="7.500" r="2.500" />
      <circle cx="16.500" cy="16.500" r="2.500" />
    </>
  ),
  compliance: (
    <path d="M12 3.500 19.500 6v6c0 4.300-3 7.200-7.500 8.500C7.500 19.200 4.500 16.300 4.500 12V6zM9 12l2.200 2.200L15.200 10" />
  ),
  support: <path d="M4 5h16v11h-8l-4.500 3.500V16H4zM8 9.200h8M8 12.200h5" />,
  staff: (
    <>
      <rect x="4" y="5" width="16" height="14.500" rx="2" />
      <circle cx="9" cy="11" r="2" />
      <path d="M6 16.200c.5-1.500 1.600-2.200 3-2.200s2.500.7 3 2.200M14.500 10h3M14.500 13.500h3" />
    </>
  ),
  platform: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M18.400 5.600l-2.100 2.100M7.700 16.300l-2.100 2.100" />
    </>
  ),
  signOut: <path d="M14 4.500H5v15h9M10 12h11M17 8l4 4-4 4" />,
};

export const NavIcon: React.FC<{ name: string }> = ({ name }) => (
  <svg
    className="one-rail__icon"
    viewBox="0 0 24 24"
    width="21"
    height="21"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {PATHS[name] ?? PATHS.home}
  </svg>
);
