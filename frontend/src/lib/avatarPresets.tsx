// ============================================================
// Academix AI — Built-in profile pictures
//
// Users pick one of these instead of uploading a photo. The choice is stored
// in profiles.avatar_url as "preset:<id>", so no storage bucket is involved
// and an unknown id simply falls back to initials.
// Each drawing is flat SVG on a 64×64 canvas; the round background is added
// by <UserAvatar>.
// ============================================================
import type { ReactNode } from 'react'

export type AvatarGroup = 'students' | 'teachers' | 'academix' | 'animals' | 'science'

export interface AvatarPreset {
  id: string
  label: string
  group: AvatarGroup
  bg: string
  art: ReactNode
}

export const AVATAR_GROUPS: { id: AvatarGroup; label: string }[] = [
  { id: 'students', label: 'Fun picks for students' },
  { id: 'teachers', label: 'Classic picks for teachers' },
  { id: 'academix', label: 'Academix' },
  { id: 'animals', label: 'Animals' },
  { id: 'science', label: 'Science and ideas' },
]

const INK = '#263238'

export const AVATAR_PRESETS: AvatarPreset[] = [
  // ── Students ──
  {
    id: 'astronaut', label: 'Astronaut', group: 'students', bg: '#1A237E',
    art: <>
      <circle cx="12" cy="14" r="1.2" fill="#fff" /><circle cx="52" cy="10" r="1" fill="#fff" /><circle cx="54" cy="30" r="1.2" fill="#fff" />
      <path d="M14 64 C14 50 22 44 32 44 C42 44 50 50 50 64 Z" fill="#ECEFF1" />
      <rect x="27" y="50" width="10" height="7" rx="1.5" fill="#90A4AE" /><circle cx="30" cy="53.5" r="1.2" fill="#EF5350" /><circle cx="34" cy="53.5" r="1.2" fill="#66BB6A" />
      <rect x="13" y="25" width="4" height="8" rx="2" fill="#B0BEC5" /><rect x="47" y="25" width="4" height="8" rx="2" fill="#B0BEC5" />
      <circle cx="32" cy="28" r="16" fill="#ECEFF1" />
      <rect x="20" y="20" width="24" height="17" rx="8.5" fill="#263238" />
      <path d="M24 24 Q28 21.5 33 22" stroke="#80DEEA" strokeWidth="2.2" fill="none" strokeLinecap="round" />
    </>,
  },
  {
    id: 'gamer', label: 'Gamer', group: 'students', bg: '#7E57C2',
    art: <>
      <path d="M14 26 C14 22 17 20 21 20 H43 C47 20 50 22 50 26 L54 40 C55.5 46 49 49 45.5 44 L42 39 H22 L18.5 44 C15 49 8.5 46 10 40 Z" fill="#ECEFF1" />
      <path d="M21 27 V35 M17 31 H25" stroke="#37474F" strokeWidth="3" strokeLinecap="round" />
      <circle cx="41" cy="27" r="2.4" fill="#EF5350" /><circle cx="46" cy="31.5" r="2.4" fill="#42A5F5" />
      <circle cx="36" cy="31.5" r="2.4" fill="#FFCA28" /><circle cx="41" cy="36" r="2.4" fill="#66BB6A" />
    </>,
  },
  {
    id: 'headphones', label: 'Music lover', group: 'students', bg: '#F06292',
    art: <>
      <path d="M15 38 V32 C15 22 22.5 14 32 14 C41.5 14 49 22 49 32 V38" stroke="#263238" strokeWidth="4.5" fill="none" strokeLinecap="round" />
      <rect x="10" y="33" width="11" height="17" rx="5" fill="#263238" /><rect x="43" y="33" width="11" height="17" rx="5" fill="#263238" />
      <rect x="13" y="36" width="5" height="11" rx="2.5" fill="#FFD54F" /><rect x="46" y="36" width="5" height="11" rx="2.5" fill="#FFD54F" />
      <path d="M29 30 V44 M29 30 L37 28 V41" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      <circle cx="27" cy="44.5" r="2.6" fill="#fff" /><circle cx="35" cy="41.5" r="2.6" fill="#fff" />
    </>,
  },
  {
    id: 'dino', label: 'Dino', group: 'students', bg: '#C5E1A5',
    art: <>
      <path d="M23 20 L27 9 L31 18 L35 9 L39 18 L42 12 L43 22 Z" fill="#2E7D32" />
      <ellipse cx="32" cy="36" rx="19" ry="18" fill="#43A047" />
      <ellipse cx="32" cy="45" rx="13" ry="8" fill="#A5D6A7" />
      <circle cx="25" cy="31" r="5.2" fill="#fff" /><circle cx="39" cy="31" r="5.2" fill="#fff" />
      <circle cx="26" cy="31.5" r="2.7" fill="#263238" /><circle cx="38" cy="31.5" r="2.7" fill="#263238" />
      <circle cx="27" cy="30.3" r="0.9" fill="#fff" /><circle cx="39" cy="30.3" r="0.9" fill="#fff" />
      <ellipse cx="28.5" cy="42" rx="1.2" ry="0.9" fill="#1B5E20" /><ellipse cx="35.5" cy="42" rx="1.2" ry="0.9" fill="#1B5E20" />
      <path d="M25.5 47 Q32 52 38.5 47" stroke="#1B5E20" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      <path d="M29.5 48.6 L31 51.2 L32.5 49" fill="#fff" />
      <circle cx="18.5" cy="40" r="2.6" fill="#F48FB1" opacity=".75" /><circle cx="45.5" cy="40" r="2.6" fill="#F48FB1" opacity=".75" />
    </>,
  },
  {
    id: 'unicorn', label: 'Unicorn', group: 'students', bg: '#E1BEE7',
    art: <>
      <path d="M17 24 L20 9 L28 19 Z M47 24 L44 9 L36 19 Z" fill="#FAFAFA" />
      <path d="M19.5 20 L21 13 L25 18 Z M44.5 20 L43 13 L39 18 Z" fill="#F8BBD0" />
      <path d="M44 22 C51 27 51 39 46 46 C46.5 37 44 30 39 25 Z" fill="#F06292" />
      <ellipse cx="32" cy="37" rx="16.5" ry="17.5" fill="#FAFAFA" />
      <path d="M32 3 L36 20 H28 Z" fill="#FFCA28" />
      <path d="M29.6 15 L35 13.4 M30.6 10 L34 9" stroke="#F9A825" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M17 31 C16 21 24 15 31 19 C27 21 24 25 23 31 Z" fill="#BA68C8" />
      <path d="M23 24 C27 18 34 17 38 21 C33 21 29 24 27.5 28 Z" fill="#4FC3F7" />
      <ellipse cx="32" cy="46.5" rx="10.5" ry="6.8" fill="#FCE4EC" />
      <circle cx="28.5" cy="46" r="1.3" fill="#EC407A" /><circle cx="35.5" cy="46" r="1.3" fill="#EC407A" />
      <path d="M21.5 35 Q25 31.5 28.5 35 M35.5 35 Q39 31.5 42.5 35" stroke="#263238" strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M21.5 35 L20 33.5 M42.5 35 L44 33.5" stroke="#263238" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="21" cy="40.5" r="2.5" fill="#F48FB1" opacity=".8" /><circle cx="43" cy="40.5" r="2.5" fill="#F48FB1" opacity=".8" />
    </>,
  },
  {
    id: 'pizza', label: 'Pizza', group: 'students', bg: '#FFCCBC',
    art: <>
      <path d="M32 56 L12 18 C24 12 40 12 52 18 Z" fill="#FFD54F" />
      <path d="M12 18 C24 12 40 12 52 18 L50 23 C39 17.5 25 17.5 14 23 Z" fill="#D7A048" />
      <circle cx="26" cy="27" r="4" fill="#E53935" /><circle cx="38" cy="29" r="4" fill="#E53935" /><circle cx="32" cy="40" r="3.6" fill="#E53935" />
      <circle cx="33" cy="24.5" r="1.4" fill="#2E7D32" /><circle cx="27" cy="35" r="1.4" fill="#2E7D32" /><circle cx="37" cy="36" r="1.4" fill="#2E7D32" />
    </>,
  },
  {
    id: 'ninja', label: 'Ninja', group: 'students', bg: '#90CAF9',
    art: <>
      <path d="M49 30 L60 23 L57 31 L62 35 L50 34" fill="#E53935" />
      <circle cx="32" cy="34" r="19" fill="#263238" />
      <rect x="13.5" y="27" width="37" height="6" fill="#E53935" />
      <rect x="17" y="34" width="30" height="10" rx="5" fill="#FFE0B2" />
      <path d="M21 37.5 L27 39.5 M43 37.5 L37 39.5" stroke="#263238" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="26" cy="40.5" r="1.8" fill="#263238" /><circle cx="38" cy="40.5" r="1.8" fill="#263238" />
    </>,
  },
  {
    id: 'skater', label: 'Skater', group: 'students', bg: '#FFF176',
    art: <>
      <path d="M8 38 Q8 34 12 34 H52 Q56 34 56 38 Q56 41 52 41 H12 Q8 41 8 38 Z" fill="#26A69A" />
      <path d="M14 37.5 H50" stroke="#fff" strokeWidth="1.6" strokeDasharray="3 3" />
      <rect x="16" y="41" width="8" height="3" fill="#78909C" /><rect x="40" y="41" width="8" height="3" fill="#78909C" />
      <circle cx="20" cy="47" r="4.5" fill="#FF7043" /><circle cx="44" cy="47" r="4.5" fill="#FF7043" />
      <circle cx="20" cy="47" r="1.6" fill="#FFCCBC" /><circle cx="44" cy="47" r="1.6" fill="#FFCCBC" />
      <path d="M20 26 L26 22 M30 24 L38 20 M42 26 L48 22" stroke="#F9A825" strokeWidth="2" strokeLinecap="round" />
    </>,
  },
  // ── Teachers ──
  {
    id: 'professor', label: 'Professor', group: 'teachers', bg: '#B0BEC5',
    art: <>
      <path d="M12 64 C12 50 20 46 32 46 C44 46 52 50 52 64 Z" fill="#37474F" />
      <path d="M26 46 L32 54 L38 46 Z" fill="#fff" />
      <path d="M26 51 L32 54 L26 57 Z M38 51 L32 54 L38 57 Z" fill="#C62828" /><circle cx="32" cy="54" r="1.6" fill="#B71C1C" />
      <circle cx="32" cy="31" r="13" fill="#FFCC80" />
      <path d="M19 30 C17 19 24 15 32 15 C40 15 47 19 45 30 C44 25 41 22 37 23 C33 19 25 21 19 30 Z" fill="#ECEFF1" />
      <circle cx="26.5" cy="32" r="4" fill="none" stroke="#37474F" strokeWidth="1.8" /><circle cx="37.5" cy="32" r="4" fill="none" stroke="#37474F" strokeWidth="1.8" />
      <path d="M30.5 32 H33.5" stroke="#37474F" strokeWidth="1.8" />
      <path d="M27 39 Q32 38 37 39 Q35 42 32 42 Q29 42 27 39 Z" fill="#ECEFF1" />
    </>,
  },
  {
    id: 'gradcap', label: 'Graduate', group: 'teachers', bg: '#C5CAE9',
    art: <>
      <path d="M20 30 V40 C20 45 26 48 32 48 C38 48 44 45 44 40 V30 Z" fill="#283593" />
      <path d="M6 26 L32 15 L58 26 L32 37 Z" fill="#1A237E" />
      <path d="M32 26 L50 30 V44" stroke="#FFC107" strokeWidth="2" fill="none" />
      <path d="M47 44 H53 L52 52 H48 Z" fill="#FFC107" />
      <circle cx="32" cy="26" r="2.2" fill="#FFC107" />
    </>,
  },
  {
    id: 'globe', label: 'Globe', group: 'teachers', bg: '#B2DFDB',
    art: <>
      <path d="M32 47 V54 M22 56 H42" stroke="#6D4C41" strokeWidth="3" strokeLinecap="round" />
      <path d="M17 24 A17 17 0 0 0 45 44" stroke="#8D6E63" strokeWidth="2.4" fill="none" />
      <circle cx="32" cy="30" r="15" fill="#42A5F5" />
      <path d="M22 22 C26 20 29 23 27 27 C25 31 28 34 25 38 C21 36 19 30 22 22 Z M34 17 C40 17 44 21 45.5 26 C41 27 40 31 36 30 C33 29 35 24 33 21 Z M36 36 C39 35 42 36 41 40 C39 42 36 41 36 36 Z" fill="#66BB6A" />
    </>,
  },
  {
    id: 'microscope', label: 'Scientist', group: 'teachers', bg: '#DCEDC8',
    art: <>
      <rect x="14" y="52" width="36" height="5" rx="2" fill="#455A64" />
      <path d="M38 52 C46 50 48 40 44 34" stroke="#455A64" strokeWidth="4" fill="none" strokeLinecap="round" />
      <rect x="22" y="44" width="18" height="3.5" rx="1.5" fill="#78909C" />
      <rect x="26" y="14" width="8" height="24" rx="2" fill="#607D8B" transform="rotate(-25 30 26)" />
      <rect x="22.5" y="9" width="11" height="5" rx="2" fill="#37474F" transform="rotate(-25 28 11.5)" />
      <path d="M34 37 L35.5 43" stroke="#37474F" strokeWidth="3" strokeLinecap="round" />
      <circle cx="42" cy="34" r="4" fill="#455A64" />
    </>,
  },
  {
    id: 'coffee', label: 'Coffee first', group: 'teachers', bg: '#D7CCC8',
    art: <>
      <path d="M27 12 Q24 16 27 20 Q30 24 27 28 M35 12 Q32 16 35 20 Q38 24 35 28" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" opacity=".8" />
      <path d="M43 36 H46 C51 36 51 46 46 46 H42" stroke="#ECEFF1" strokeWidth="3.5" fill="none" />
      <path d="M17 32 H45 V46 C45 52 40 55 34 55 H28 C22 55 17 52 17 46 Z" fill="#ECEFF1" />
      <path d="M17 32 H45 V35 H17 Z" fill="#6D4C41" />
      <path d="M26 42 C26 39.5 29.5 39 31 41.5 C32.5 39 36 39.5 36 42 C36 45 31 48 31 48 C31 48 26 45 26 42 Z" fill="#E57373" />
    </>,
  },
  {
    id: 'apple', label: 'Apple', group: 'teachers', bg: '#FFE082',
    art: <>
      <rect x="12" y="46" width="40" height="6" rx="1.5" fill="#1565C0" /><rect x="14" y="40" width="36" height="6" rx="1.5" fill="#2E7D32" />
      <rect x="14" y="47.5" width="36" height="1.4" fill="#fff" opacity=".6" />
      <path d="M32 18 C26 14 18 17 18 26 C18 34 24 40 32 39 C40 40 46 34 46 26 C46 17 38 14 32 18 Z" fill="#E53935" />
      <path d="M32 18 V12" stroke="#5D4037" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M33 14 C36 9 42 10 43 12 C40 15 36 15 33 14 Z" fill="#66BB6A" />
      <path d="M23 24 Q24 21 27 20" stroke="#FFCDD2" strokeWidth="2.2" fill="none" strokeLinecap="round" />
    </>,
  },
  {
    id: 'chalkboard', label: 'Chalkboard', group: 'teachers', bg: '#FFCCBC',
    art: <>
      <path d="M20 46 L16 56 M44 46 L48 56" stroke="#6D4C41" strokeWidth="2.6" strokeLinecap="round" />
      <rect x="9" y="14" width="46" height="32" rx="2" fill="#8D6E63" />
      <rect x="12" y="17" width="40" height="26" fill="#2E7D32" />
      <text x="16" y="31" fontSize="9" fill="#fff" fontFamily="Georgia, serif" fontStyle="italic">a²+b²</text>
      <path d="M16 37 H33 M43 34 L48 39 M48 34 L43 39" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" opacity=".8" />
      <rect x="40" y="43" width="7" height="2.4" rx="1" fill="#fff" />
    </>,
  },
  {
    id: 'compass', label: 'Geometry', group: 'teachers', bg: '#B3E5FC',
    art: <>
      <path d="M12 54 A22 22 0 0 1 52 54" stroke="#0277BD" strokeWidth="1.6" fill="none" strokeDasharray="3 3" />
      <path d="M32 14 L20 52 M32 14 L44 52" stroke="#607D8B" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M44 52 L45.5 56" stroke="#FFA000" strokeWidth="3" strokeLinecap="round" />
      <path d="M25.5 35 H38.5" stroke="#455A64" strokeWidth="2" />
      <circle cx="32" cy="12" r="3.5" fill="#455A64" />
    </>,
  },
  // ── Academix ──
  {
    id: 'brain', label: 'AI brain', group: 'academix', bg: '#BBDEFB',
    art: <>
      <path d="M32 15 C28 11 20 12 19 18 C13 19 11 26 14 30 C10 34 12 42 18 43 C19 49 26 51 32 47 Z" fill="#F48FB1" />
      <path d="M32 15 C36 11 44 12 45 18 C51 19 53 26 50 30 C54 34 52 42 46 43 C45 49 38 51 32 47 Z" fill="#F06292" />
      <path d="M32 15 V47" stroke="#C2185B" strokeWidth="1.6" />
      <path d="M20 24 Q25 25 26 30 M18 36 Q23 34 26 37 M44 24 Q39 25 38 30 M46 36 Q41 34 38 37" stroke="#C2185B" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <path d="M32 47 V54 M26 54 H38" stroke="#1565C0" strokeWidth="2" strokeLinecap="round" />
      <circle cx="26" cy="54" r="2.2" fill="#1565C0" /><circle cx="38" cy="54" r="2.2" fill="#1565C0" /><circle cx="32" cy="57.5" r="2.2" fill="#1565C0" />
    </>,
  },
  {
    id: 'quiz', label: 'Quiz ace', group: 'academix', bg: '#C8E6C9',
    art: <>
      <rect x="16" y="11" width="32" height="44" rx="4" fill="#fff" />
      <rect x="25" y="8" width="14" height="7" rx="2" fill="#78909C" />
      <path d="M21 24 L23.5 26.5 L28 22 M21 34 L23.5 36.5 L28 32 M21 44 L23.5 46.5 L28 42" stroke="#43A047" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M32 24 H43 M32 34 H43 M32 44 H38" stroke="#B0BEC5" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="46" cy="48" r="8" fill="#FFC107" /><text x="46" y="51.2" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#fff">A+</text>
    </>,
  },
  {
    id: 'trophy', label: 'Top scorer', group: 'academix', bg: '#FFE0B2',
    art: <>
      <path d="M22 16 H14 C14 26 18 30 24 30 M42 16 H50 C50 26 46 30 40 30" stroke="#FFA000" strokeWidth="3" fill="none" />
      <path d="M21 12 H43 V24 C43 32 38 37 32 37 C26 37 21 32 21 24 Z" fill="#FFC107" />
      <rect x="29" y="37" width="6" height="7" fill="#FFA000" />
      <rect x="22" y="44" width="20" height="8" rx="2" fill="#6D4C41" />
      <path d="M32 17 L33.8 21 L38 21.3 L34.8 24 L35.8 28 L32 25.8 L28.2 28 L29.2 24 L26 21.3 L30.2 21 Z" fill="#FFF8E1" />
    </>,
  },
  {
    id: 'target', label: 'On target', group: 'academix', bg: '#F8BBD0',
    art: <>
      <circle cx="30" cy="34" r="19" fill="#fff" /><circle cx="30" cy="34" r="14" fill="#E53935" />
      <circle cx="30" cy="34" r="9" fill="#fff" /><circle cx="30" cy="34" r="4.5" fill="#E53935" />
      <path d="M30 34 L50 14" stroke="#37474F" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M48 10 L55 9 L54 16 Z" fill="#1E88E5" />
    </>,
  },
  {
    id: 'fox', label: 'Fox', group: 'animals', bg: '#FFE0B2',
    art: <>
      <path d="M12 20 L21 8 L27 22 H37 L43 8 L52 20 L50 37 Q32 58 14 37 Z" fill="#EF6C00" />
      <path d="M19 12 L22 20 L17 21 Z M45 12 L42 20 L47 21 Z" fill="#4E342E" opacity=".35" />
      <path d="M14 36 Q24 38 32 48 Q40 38 50 36 Q46 51 32 54 Q18 51 14 36 Z" fill="#FFF8F0" />
      <circle cx="25" cy="31" r="2.6" fill={INK} /><circle cx="39" cy="31" r="2.6" fill={INK} />
      <ellipse cx="32" cy="46" rx="3" ry="2.2" fill={INK} />
    </>,
  },
  {
    id: 'owl', label: 'Owl', group: 'animals', bg: '#D7CCC8',
    art: <>
      <path d="M16 16 L22 24 L14 26 Z M48 16 L42 24 L50 26 Z" fill="#5D4037" />
      <ellipse cx="32" cy="38" rx="18" ry="20" fill="#795548" />
      <ellipse cx="32" cy="46" rx="10" ry="10" fill="#BCAAA4" />
      <circle cx="25" cy="31" r="7" fill="#fff" /><circle cx="39" cy="31" r="7" fill="#fff" />
      <circle cx="25" cy="31" r="3.2" fill={INK} /><circle cx="39" cy="31" r="3.2" fill={INK} />
      <path d="M29 37 H35 L32 42 Z" fill="#FFA000" />
    </>,
  },
  {
    id: 'panda', label: 'Panda', group: 'animals', bg: '#DCEDC8',
    art: <>
      <circle cx="18" cy="19" r="7" fill={INK} /><circle cx="46" cy="19" r="7" fill={INK} />
      <circle cx="32" cy="35" r="20" fill="#fff" />
      <ellipse cx="24" cy="33" rx="5" ry="6.5" fill={INK} transform="rotate(-25 24 33)" />
      <ellipse cx="40" cy="33" rx="5" ry="6.5" fill={INK} transform="rotate(25 40 33)" />
      <circle cx="24.5" cy="32" r="1.8" fill="#fff" /><circle cx="39.5" cy="32" r="1.8" fill="#fff" />
      <ellipse cx="32" cy="42" rx="3.2" ry="2.2" fill={INK} />
      <path d="M29 46 Q32 48.5 35 46" stroke={INK} strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </>,
  },
  {
    id: 'cat', label: 'Cat', group: 'animals', bg: '#B3E5FC',
    art: <>
      <path d="M13 14 L26 22 L14 30 Z M51 14 L38 22 L50 30 Z" fill="#78909C" />
      <ellipse cx="32" cy="36" rx="19" ry="17" fill="#90A4AE" />
      <ellipse cx="24" cy="33" rx="3" ry="4" fill="#AED581" /><ellipse cx="40" cy="33" rx="3" ry="4" fill="#AED581" />
      <ellipse cx="24" cy="33" rx="1.2" ry="3.2" fill={INK} /><ellipse cx="40" cy="33" rx="1.2" ry="3.2" fill={INK} />
      <path d="M30 40 H34 L32 42.5 Z" fill="#F48FB1" />
      <path d="M15 40 H25 M15 44 L25 42 M49 40 H39 M49 44 L39 42" stroke="#ECEFF1" strokeWidth="1.2" strokeLinecap="round" />
    </>,
  },
  {
    id: 'penguin', label: 'Penguin', group: 'animals', bg: '#BBDEFB',
    art: <>
      <ellipse cx="32" cy="38" rx="18" ry="21" fill={INK} />
      <path d="M32 24 C22 24 19 34 21 44 C23 54 41 54 43 44 C45 34 42 24 32 24 Z" fill="#fff" />
      <circle cx="26.5" cy="33" r="2.4" fill={INK} /><circle cx="37.5" cy="33" r="2.4" fill={INK} />
      <path d="M28 38 H36 L32 43 Z" fill="#FFA000" />
      <circle cx="23" cy="40" r="2.2" fill="#F8BBD0" /><circle cx="41" cy="40" r="2.2" fill="#F8BBD0" />
    </>,
  },
  {
    id: 'bear', label: 'Bear', group: 'animals', bg: '#FFECB3',
    art: <>
      <circle cx="17" cy="20" r="7" fill="#8D6E63" /><circle cx="47" cy="20" r="7" fill="#8D6E63" />
      <circle cx="17" cy="20" r="3.5" fill="#D7CCC8" /><circle cx="47" cy="20" r="3.5" fill="#D7CCC8" />
      <circle cx="32" cy="35" r="19" fill="#8D6E63" />
      <ellipse cx="32" cy="42" rx="9" ry="7" fill="#D7CCC8" />
      <circle cx="25" cy="31" r="2.4" fill={INK} /><circle cx="39" cy="31" r="2.4" fill={INK} />
      <ellipse cx="32" cy="39.5" rx="3" ry="2.2" fill={INK} />
      <path d="M32 41.5 V44 M29 45 Q32 47 35 45" stroke={INK} strokeWidth="1.4" fill="none" strokeLinecap="round" />
    </>,
  },
  {
    id: 'koala', label: 'Koala', group: 'animals', bg: '#E1BEE7',
    art: <>
      <circle cx="15" cy="26" r="10" fill="#90A4AE" /><circle cx="49" cy="26" r="10" fill="#90A4AE" />
      <circle cx="15" cy="26" r="5.5" fill="#ECEFF1" /><circle cx="49" cy="26" r="5.5" fill="#ECEFF1" />
      <ellipse cx="32" cy="37" rx="17" ry="18" fill="#B0BEC5" />
      <circle cx="25" cy="33" r="2.3" fill={INK} /><circle cx="39" cy="33" r="2.3" fill={INK} />
      <ellipse cx="32" cy="41" rx="5" ry="6.5" fill="#37474F" />
    </>,
  },
  {
    id: 'rabbit', label: 'Rabbit', group: 'animals', bg: '#F8BBD0',
    art: <>
      <ellipse cx="24" cy="15" rx="5" ry="13" fill="#FAFAFA" /><ellipse cx="40" cy="15" rx="5" ry="13" fill="#FAFAFA" />
      <ellipse cx="24" cy="15" rx="2.2" ry="9" fill="#F48FB1" /><ellipse cx="40" cy="15" rx="2.2" ry="9" fill="#F48FB1" />
      <circle cx="32" cy="39" r="17" fill="#FAFAFA" />
      <circle cx="26" cy="36" r="2.3" fill={INK} /><circle cx="38" cy="36" r="2.3" fill={INK} />
      <path d="M30 42 H34 L32 44 Z" fill="#EC407A" />
      <path d="M32 44 V46 M29 47 Q32 49 35 47" stroke={INK} strokeWidth="1.3" fill="none" strokeLinecap="round" />
    </>,
  },
  {
    id: 'rocket', label: 'Rocket', group: 'science', bg: '#283593',
    art: <>
      <circle cx="14" cy="16" r="1.3" fill="#fff" /><circle cx="50" cy="12" r="1" fill="#fff" />
      <circle cx="52" cy="40" r="1.3" fill="#fff" /><circle cx="11" cy="44" r="1" fill="#fff" />
      <path d="M32 48 L27 58 H37 Z" fill="#FFB300" /><path d="M32 50 L29.5 56 H34.5 Z" fill="#FFF176" />
      <path d="M24 38 L17 47 L24 46 Z M40 38 L47 47 L40 46 Z" fill="#E53935" />
      <path d="M32 8 C40 16 41 32 39 48 H25 C23 32 24 16 32 8 Z" fill="#ECEFF1" />
      <path d="M32 8 C35.5 11.5 37.5 15 38.5 19 H25.5 C26.5 15 28.5 11.5 32 8 Z" fill="#E53935" />
      <circle cx="32" cy="29" r="5" fill="#42A5F5" stroke="#90A4AE" strokeWidth="2" />
    </>,
  },
  {
    id: 'planet', label: 'Planet', group: 'science', bg: '#4527A0',
    art: <>
      <circle cx="14" cy="14" r="1.2" fill="#fff" /><circle cx="50" cy="50" r="1.2" fill="#fff" /><circle cx="52" cy="16" r="0.9" fill="#fff" />
      <path d="M10 40 C4 46 18 46 32 40" stroke="#FFE082" strokeWidth="3.5" fill="none" strokeLinecap="round" />
      <circle cx="32" cy="32" r="14" fill="#FFB74D" />
      <path d="M19 28 Q32 25 45 28 M18.5 35 Q32 32 45.5 35" stroke="#F57C00" strokeWidth="2.2" fill="none" />
      <path d="M32 40 C46 34 60 22 54 20" stroke="#FFE082" strokeWidth="3.5" fill="none" strokeLinecap="round" />
    </>,
  },
  {
    id: 'atom', label: 'Atom', group: 'science', bg: '#B2EBF2',
    art: <>
      <g fill="none" stroke="#00838F" strokeWidth="2.4">
        <ellipse cx="32" cy="32" rx="22" ry="8.5" />
        <ellipse cx="32" cy="32" rx="22" ry="8.5" transform="rotate(60 32 32)" />
        <ellipse cx="32" cy="32" rx="22" ry="8.5" transform="rotate(-60 32 32)" />
      </g>
      <circle cx="32" cy="32" r="4.5" fill="#E53935" />
      <circle cx="54" cy="32" r="2.4" fill="#00838F" />
    </>,
  },
  {
    id: 'bulb', label: 'Bright idea', group: 'science', bg: '#FFF59D',
    art: <>
      <path d="M32 10 C21 10 15 18 15 26 C15 33 20 37 23 42 V46 H41 V42 C44 37 49 33 49 26 C49 18 43 10 32 10 Z" fill="#FFCA28" />
      <path d="M26 30 L29 36 L32 30 L35 36 L38 30" stroke="#F57F17" strokeWidth="2" fill="none" strokeLinejoin="round" />
      <path d="M29 36 V46 M35 36 V46" stroke="#F57F17" strokeWidth="2" />
      <rect x="23" y="46" width="18" height="5" rx="2" fill="#78909C" />
      <rect x="25" y="51" width="14" height="4" rx="2" fill="#607D8B" />
      <path d="M21 20 Q24 15 29 14" stroke="#FFF8E1" strokeWidth="2.4" fill="none" strokeLinecap="round" />
    </>,
  },
  {
    id: 'book', label: 'Bookworm', group: 'science', bg: '#C5CAE9',
    art: <>
      <path d="M32 20 C26 15 17 14 10 16 V48 C17 46 26 47 32 52 Z" fill="#fff" />
      <path d="M32 20 C38 15 47 14 54 16 V48 C47 46 38 47 32 52 Z" fill="#F5F5F5" />
      <path d="M32 20 V52" stroke="#9FA8DA" strokeWidth="1.5" />
      <path d="M15 24 Q21 23 27 25 M15 30 Q21 29 27 31 M15 36 Q21 35 27 37 M37 25 Q43 23 49 24 M37 31 Q43 29 49 30 M37 37 Q43 35 49 36" stroke="#9FA8DA" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <path d="M44 14 V26 L47 23.5 L50 26 V14" fill="#E53935" />
    </>,
  },
  {
    id: 'mountain', label: 'Summit', group: 'science', bg: '#B3E5FC',
    art: <>
      <circle cx="46" cy="18" r="6" fill="#FFD54F" />
      <path d="M4 54 L24 24 L44 54 Z" fill="#546E7A" />
      <path d="M24 24 L18.5 32.5 L22 31 L24 34 L27 30.5 L29.5 32.5 Z" fill="#fff" />
      <path d="M26 54 L42 32 L60 54 Z" fill="#78909C" />
      <path d="M42 32 L37.5 38.2 L40.5 37 L43 39.5 L45.5 37 Z" fill="#fff" />
      <rect x="4" y="52" width="56" height="4" fill="#689F38" />
    </>,
  },
  {
    id: 'robot', label: 'Robot', group: 'science', bg: '#CFD8DC',
    art: <>
      <path d="M32 9 V16" stroke="#546E7A" strokeWidth="2.4" /><circle cx="32" cy="8" r="3" fill="#EF5350" />
      <rect x="10" y="28" width="5" height="12" rx="2.5" fill="#546E7A" /><rect x="49" y="28" width="5" height="12" rx="2.5" fill="#546E7A" />
      <rect x="15" y="16" width="34" height="32" rx="9" fill="#ECEFF1" stroke="#90A4AE" strokeWidth="2" />
      <rect x="20" y="23" width="24" height="12" rx="6" fill="#37474F" />
      <circle cx="27" cy="29" r="2.6" fill="#4DD0E1" /><circle cx="37" cy="29" r="2.6" fill="#4DD0E1" />
      <path d="M26 41 H38" stroke="#90A4AE" strokeWidth="2.4" strokeLinecap="round" />
    </>,
  },
  {
    id: 'cactus', label: 'Cactus', group: 'science', bg: '#FFE0B2',
    art: <>
      <path d="M28 46 V18 a4 4 0 0 1 8 0 V46 Z" fill="#43A047" />
      <path d="M28 36 H22 a3 3 0 0 1 -3 -3 V26 a3 3 0 0 1 6 0 V30 H28 Z M36 32 H40 V24 a3 3 0 0 1 6 0 V30 a3 3 0 0 1 -3 3 H36 Z" fill="#43A047" />
      <path d="M32 18 V44" stroke="#2E7D32" strokeWidth="1.4" />
      <circle cx="32" cy="13" r="2.6" fill="#EC407A" />
      <path d="M20 44 H44 L41 57 H23 Z" fill="#D84315" />
      <rect x="18" y="42" width="28" height="5" rx="1.5" fill="#BF360C" />
    </>,
  },
]

export const PRESET_PREFIX = 'preset:'

export function findPreset(avatarUrl?: string | null): AvatarPreset | undefined {
  if (!avatarUrl?.startsWith(PRESET_PREFIX)) return undefined
  const id = avatarUrl.slice(PRESET_PREFIX.length)
  return AVATAR_PRESETS.find(p => p.id === id)
}
