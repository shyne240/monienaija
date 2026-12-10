export const colors = {
  primary: {
    dark: '#032B14',
    main: '#0A3D25', // Forest Green - represents trust, growth, prosperity
    light: '#1B5E3A',
    lightest: '#E6F0EB',
  },
  secondary: {
    dark: '#C88B00',
    main: '#FFB703', // Golden Amber - warmth, reliability, speed
    light: '#FFD166',
    lightest: '#FFF8E6',
  },
  /**
   * ARENA 4 customer banking surface palette: forest green, cream/white neutrals and a restrained
   * gold. Additive only — existing tokens are unchanged so no other screen shifts visually.
   */
  surface: {
    cream: '#FBF7EC',
    creamDeep: '#F4EDDC',
    white: '#FFFFFF',
    mist: '#EEF3EE',
    forestDeep: '#052A18',
    forest: '#0A3D25',
    forestSoft: '#14512F',
    gold: '#C8A44A',
    goldSoft: '#F0E3C2',
    goldInk: '#6B5320',
    hairline: '#E4E0D2',
  },
  /**
   * ARENA 20 — approved six-board palette, sampled from the board PNGs. Additive only: these are
   * the exact fills the approved frames use (vivid action green, pale mint surfaces, cream
   * highlights, share orange). Existing tokens stay untouched.
   */
  board: {
    green: '#019650', // primary action buttons (Send money, Get help)
    greenDeep: '#017A43', // pressed / dark accent on green
    mint: '#DFF7EB', // pale mint surfaces (hero cards, pale buttons)
    mintSoft: '#E2F8ED', // circular icon tiles in rows
    mintStrong: '#B1F1CA', // circular icon tile inside the detail hero
    mintChip: '#E7F9F1', // filter chips
    mintLine: '#B7E6CC', // mint hairlines / scalloped receipt outline
    pill: '#BDF6C3', // human status pill background
    pillInk: '#157A3C', // human status pill text
    cream: '#FEF2D2', // highlighted Total row
    creamTile: '#FEF2D1', // warm icon tiles (History, Cards)
    peach: '#FEEAC0', // decorative balance-card blobs
    orange: '#FD7118', // Share button
    tileMint: '#E5F8EF', // Recipients tile
    tileWarm: '#FEEFE2', // Settings tile
    moneyIn: '#16A34A', // incoming amounts
    hairline: '#EEF1F0', // row dividers on white
    ink: '#0B1210', // board headline black
  },
  neutral: {
    black: '#0A0F0D',
    charcoal: '#1E293B',
    slate: '#475569',
    gray: '#94A3B8',
    lightGray: '#E2E8F0',
    offWhite: '#F8FAFC',
    white: '#FFFFFF',
  },
  feedback: {
    success: '#10B981',
    successLight: '#D1FAE5',
    error: '#EF4444',
    errorLight: '#FEE2E2',
    warning: '#F59E0B',
    warningLight: '#FEF3C7',
    info: '#3B82F6',
    infoLight: '#DBEAFE',
  },
};
